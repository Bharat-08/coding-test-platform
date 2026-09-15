import { chmod, chown, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";

import Docker from "dockerode";

import { VERDICTS, outputsMatch } from "./evaluator.js";
import { getLanguage } from "./languages.js";

const OUTPUT_LIMIT_BYTES = 65_536;
const MESSAGE_LIMIT_BYTES = 4096;
const COMPILE_TIME_LIMIT_MS = 10_000;
const COMPILE_MEMORY_LIMIT_MB = 512;
const docker = new Docker();

export async function executeSubmission({
  source,
  language,
  tests,
  timeLimitMs,
  memoryLimitMb,
  compileTimeLimitMs = COMPILE_TIME_LIMIT_MS,
  compileMemoryLimitMb = COMPILE_MEMORY_LIMIT_MB
}, { containerRunner = runContainer } = {}) {
  const configuration = getLanguage(language);
  if (!Array.isArray(tests) || tests.length === 0) {
    throw new TypeError("At least one test case is required");
  }

  const workspace = await mkdtemp(path.join(tmpdir(), "coding-submission-"));
  const sourcePath = path.join(workspace, configuration.filename);
  const inputPath = path.join(workspace, "input.txt");
  const startedAt = performance.now();
  let passedTests = 0;

  try {
    const compileUser = configuration.compile
      ? await prepareCompileWorkspace(workspace)
      : null;
    if (!configuration.compile) {
      await chmod(workspace, 0o755);
    }
    await writeFile(sourcePath, source, { encoding: "utf8", mode: 0o444 });

    if (configuration.compile) {
      const compilation = await containerRunner({
        command: configuration.compile,
        configuration,
        user: compileUser,
        workspace,
        workspaceMode: "rw",
        timeLimitMs: compileTimeLimitMs,
        timeoutGraceMs: 0,
        memoryLimitMb: compileMemoryLimitMb
      });

      if (compilation.timedOut) {
        return result(
          VERDICTS.COMPILATION_ERROR,
          0,
          tests.length,
          startedAt,
          "Compilation time limit exceeded"
        );
      }

      if (compilation.outputExceeded) {
        return result(
          VERDICTS.COMPILATION_ERROR,
          0,
          tests.length,
          startedAt,
          "Compiler output limit exceeded"
        );
      }

      if (compilation.exitCode !== 0) {
        return result(
          VERDICTS.COMPILATION_ERROR,
          0,
          tests.length,
          startedAt,
          sanitizeMessage(compilation.stderr || "Compilation failed")
        );
      }

      await chmod(workspace, 0o755);
    }

    for (const testCase of tests) {
      await writeInput(inputPath, testCase.input);
      const execution = await containerRunner({
        configuration,
        workspace,
        timeLimitMs,
        memoryLimitMb
      });

      if (execution.timedOut) {
        return result(
          VERDICTS.TIME_LIMIT_EXCEEDED,
          passedTests,
          tests.length,
          startedAt,
          "Time limit exceeded"
        );
      }

      if (execution.outputExceeded) {
        return result(
          VERDICTS.RUNTIME_ERROR,
          passedTests,
          tests.length,
          startedAt,
          "Output limit exceeded"
        );
      }

      if (execution.oomKilled || /MemoryError/i.test(execution.stderr)) {
        return result(
          VERDICTS.MEMORY_LIMIT_EXCEEDED,
          passedTests,
          tests.length,
          startedAt,
          "Memory limit exceeded"
        );
      }

      if (execution.exitCode !== 0) {
        return result(
          VERDICTS.RUNTIME_ERROR,
          passedTests,
          tests.length,
          startedAt,
          `Process exited with code ${execution.exitCode}`
        );
      }

      if (!outputsMatch(execution.stdout, testCase.expectedOutput)) {
        return result(
          VERDICTS.WRONG_ANSWER,
          passedTests,
          tests.length,
          startedAt,
          "Output did not match expected output"
        );
      }

      passedTests += 1;
    }

    return result(
      VERDICTS.ACCEPTED,
      passedTests,
      tests.length,
      startedAt,
      null
    );
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

async function writeInput(inputPath, input) {
  await chmod(inputPath, 0o644).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  await writeFile(inputPath, input ?? "", { encoding: "utf8", mode: 0o444 });
  await chmod(inputPath, 0o444);
}

async function prepareCompileWorkspace(workspace) {
  const uid = process.getuid?.();
  const gid = process.getgid?.();

  if (uid === 0 || uid === undefined || gid === undefined) {
    await chown(workspace, 10001, 10001);
    await chmod(workspace, 0o700);
    return "10001:10001";
  }

  await chmod(workspace, 0o700);
  return `${uid}:${gid}`;
}

async function runContainer({
  command,
  configuration,
  user,
  workspace,
  workspaceMode = "ro",
  timeLimitMs,
  timeoutGraceMs = 1000,
  memoryLimitMb
}) {
  let container;
  let timedOut = false;
  let outputExceeded = false;
  let timer;

  const outputBudget = { remaining: OUTPUT_LIMIT_BYTES, exceeded: false };
  const stdout = new LimitedOutput(outputBudget, () => stopForOutput());
  const stderr = new LimitedOutput(outputBudget, () => stopForOutput());

  function stopForOutput() {
    outputExceeded = true;
    container?.kill().catch(() => {});
  }

  try {
    container = await docker.createContainer(
      buildContainerOptions({
        command,
        configuration,
        user,
        workspace,
        workspaceMode,
        memoryLimitMb
      })
    );

    const attached = await container.attach({
      stream: true,
      stdout: true,
      stderr: true
    });
    const streamFinished = new Promise((resolve) => {
      let resolved = false;
      const finish = () => {
        if (!resolved) {
          resolved = true;
          resolve();
        }
      };
      attached.once("end", finish);
      attached.once("close", finish);
      attached.once("error", finish);
    });
    container.modem.demuxStream(attached, stdout, stderr);

    const caseStartedAt = performance.now();
    await container.start();

    const timeout = new Promise((resolve) => {
      timer = setTimeout(async () => {
        timedOut = true;
        await container.kill().catch(() => {});
        resolve(null);
      }, timeLimitMs + timeoutGraceMs);
    });

    const waitResult = await Promise.race([container.wait(), timeout]);
    clearTimeout(timer);

    if (waitResult === null) {
      await container.wait().catch(() => null);
    }

    await Promise.race([
      streamFinished,
      new Promise((resolve) => setTimeout(resolve, 250))
    ]);

    const inspection = await container.inspect();
    return {
      exitCode: inspection.State.ExitCode,
      oomKilled: inspection.State.OOMKilled,
      outputExceeded,
      stderr: stderr.value(),
      stdout: stdout.value(),
      timedOut,
      runtimeMs: Math.round(performance.now() - caseStartedAt)
    };
  } finally {
    clearTimeout(timer);
    await container?.remove({ force: true }).catch(() => {});
  }
}

class LimitedOutput extends Writable {
  constructor(budget, onLimit) {
    super();
    this.buffers = [];
    this.budget = budget;
    this.onLimit = onLimit;
  }

  _write(chunk, _encoding, callback) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    const remaining = this.budget.remaining;

    if (remaining > 0) {
      const retained = buffer.subarray(0, remaining);
      this.buffers.push(retained);
      this.budget.remaining -= retained.length;
    }

    if (buffer.length > remaining && !this.budget.exceeded) {
      this.budget.exceeded = true;
      this.onLimit();
    }

    callback();
  }

  value() {
    return Buffer.concat(this.buffers).toString("utf8");
  }
}

export function buildContainerOptions({
  configuration,
  command = configuration.run,
  user = "10001:10001",
  workspace,
  workspaceMode = "ro",
  memoryLimitMb
}) {
  return {
    Image: configuration.image,
    Cmd: command,
    AttachStdout: true,
    AttachStderr: true,
    Tty: false,
    User: user,
    WorkingDir: "/workspace",
    NetworkDisabled: true,
    Labels: { "coding-platform.runner": configuration.id },
    StopTimeout: 1,
    HostConfig: {
      AutoRemove: false,
      Binds: [`${workspace}:/workspace:${workspaceMode}`],
      CapDrop: ["ALL"],
      Memory: memoryLimitMb * 1024 * 1024,
      MemorySwap: memoryLimitMb * 1024 * 1024,
      NanoCpus: 1_000_000_000,
      NetworkMode: "none",
      PidsLimit: 16,
      ReadonlyRootfs: true,
      SecurityOpt: ["no-new-privileges"],
      Tmpfs: {
        "/tmp": "rw,noexec,nosuid,size=67108864"
      }
    }
  };
}

export function sanitizeMessage(message) {
  const normalized = String(message)
    .replaceAll("/workspace/", "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  const characters = [];
  let bytes = 0;

  for (const character of normalized) {
    const characterBytes = Buffer.byteLength(character);
    if (bytes + characterBytes > MESSAGE_LIMIT_BYTES) break;
    characters.push(character);
    bytes += characterBytes;
  }

  return characters.join("");
}

function result(verdict, passedTests, totalTests, startedAt, message) {
  return {
    verdict,
    passedTests,
    totalTests,
    runtimeMs: Math.round(performance.now() - startedAt),
    memoryKb: null,
    message
  };
}
