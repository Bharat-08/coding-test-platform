import Docker from "dockerode";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";

import { executeSubmission } from "../src/executor.js";

const docker = new Docker();
const runnerLabel = "coding-platform.runner=python";

describe("Python Docker executor", () => {
  afterEach(async () => {
    const leftovers = await docker.listContainers({
      all: true,
      filters: JSON.stringify({ label: [runnerLabel] })
    });

    for (const containerInfo of leftovers) {
      await docker.getContainer(containerInfo.Id).remove({ force: true });
    }

    expect(leftovers).toHaveLength(0);

    const temporaryEntries = await readdir(tmpdir());
    expect(
      temporaryEntries.filter((entry) => entry.startsWith("coding-submission-"))
    ).toEqual([]);
  });

  it("accepts a solution only after all test cases pass", async () => {
    const result = await runPython(
      "number = int(input())\nprint(number * 2)",
      [
        { input: "5\n", expectedOutput: "10\n" },
        { input: "-3\n", expectedOutput: "-6\n" }
      ]
    );

    expect(result).toEqual(
      expect.objectContaining({
        verdict: "ACCEPTED",
        passedTests: 2,
        totalTests: 2,
        message: null
      })
    );
    expect(result.runtimeMs).toBeGreaterThanOrEqual(0);
  });

  it("stops at the first wrong answer without exposing the hidden case", async () => {
    const result = await runPython("print(0)", [
      { input: "secret-input\n", expectedOutput: "secret-output\n" }
    ]);

    expect(result.verdict).toBe("WRONG_ANSWER");
    expect(result.passedTests).toBe(0);
    expect(result.message).toBe("Output did not match expected output");
    expect(JSON.stringify(result)).not.toContain("secret-input");
    expect(JSON.stringify(result)).not.toContain("secret-output");
  });

  it("does not expose hidden input from runtime stderr", async () => {
    const result = await runPython([
      "import sys",
      "hidden = input()",
      "print(hidden, file=sys.stderr)",
      "raise SystemExit(1)"
    ].join("\n"), [
      { input: "secret-hidden-input\n", expectedOutput: "" }
    ]);

    expect(result.verdict).toBe("RUNTIME_ERROR");
    expect(result.message).toBe("Process exited with code 1");
    expect(JSON.stringify(result)).not.toContain("secret-hidden-input");
  });

  it("kills an infinite loop after the wall-time limit", async () => {
    const result = await runPython("while True:\n    pass", [
      { input: "", expectedOutput: "" }
    ], { timeLimitMs: 150 });

    expect(result.verdict).toBe("TIME_LIMIT_EXCEEDED");
    expect(result.message).toBe("Time limit exceeded");
    expect(result.runtimeMs).toBeLessThan(3000);
  });

  it("reports memory exhaustion", async () => {
    const result = await runPython(
      "value = bytearray(256 * 1024 * 1024)\nprint(len(value))",
      [{ input: "", expectedOutput: "268435456\n" }],
      { memoryLimitMb: 64 }
    );

    expect(result.verdict).toBe("MEMORY_LIMIT_EXCEEDED");
    expect(result.message).toBe("Memory limit exceeded");
  });

  it("blocks outbound networking", async () => {
    const source = [
      "import socket",
      "try:",
      "    socket.create_connection(('1.1.1.1', 53), timeout=0.2)",
      "    print('connected')",
      "except OSError:",
      "    print('blocked')"
    ].join("\n");

    const result = await runPython(source, [
      { input: "", expectedOutput: "blocked\n" }
    ]);

    expect(result.verdict).toBe("ACCEPTED");
  });

  it("runs as non-root with a read-only root and no application secrets", async () => {
    const source = [
      "import os",
      "root_blocked = False",
      "try:",
      "    open('/owned-by-candidate', 'w').write('bad')",
      "except OSError:",
      "    root_blocked = True",
      "print(os.geteuid(), root_blocked, os.getenv('DATABASE_URL', 'missing'))"
    ].join("\n");

    const result = await runPython(source, [
      { input: "", expectedOutput: "10001 True missing\n" }
    ]);

    expect(result.verdict).toBe("ACCEPTED");
  });

  it("stops retaining output after 64 KiB", async () => {
    const result = await runPython("print('x' * 70000)", [
      { input: "", expectedOutput: "" }
    ]);

    expect(result.verdict).toBe("RUNTIME_ERROR");
    expect(result.message).toBe("Output limit exceeded");
  });

  it("applies the 64 KiB output limit across stdout and stderr together", async () => {
    const source = [
      "import sys",
      "print('x' * 40000)",
      "print('y' * 40000, file=sys.stderr)"
    ].join("\n");

    const result = await runPython(source, [
      { input: "", expectedOutput: "" }
    ]);

    expect(result.verdict).toBe("RUNTIME_ERROR");
    expect(result.message).toBe("Output limit exceeded");
  });

  it("enforces the process limit", async () => {
    const source = [
      "import subprocess",
      "children = []",
      "for _ in range(100):",
      "    children.append(subprocess.Popen(['sleep', '1']))"
    ].join("\n");

    const result = await runPython(source, [
      { input: "", expectedOutput: "" }
    ]);

    expect(result.verdict).toBe("RUNTIME_ERROR");
    expect(result.message).toBe("Process exited with code 1");
  });
}, 30_000);

function runPython(source, tests, overrides = {}) {
  return executeSubmission({
    source,
    language: "python",
    tests,
    timeLimitMs: overrides.timeLimitMs ?? 1000,
    memoryLimitMb: overrides.memoryLimitMb ?? 128
  });
}
