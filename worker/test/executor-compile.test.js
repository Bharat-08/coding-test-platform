import { stat } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";

import { executeSubmission, sanitizeMessage } from "../src/executor.js";

describe("compiled-language orchestration", () => {
  it("compiles once before running every test case", async () => {
    const runtimeOutputs = ["10\n", "-6\n"];
    const compileWorkspaceModes = [];
    const containerRunner = vi.fn(async ({ command, user, workspace }) => {
      if (command?.[0] === "g++") {
        compileWorkspaceModes.push((await stat(workspace)).mode & 0o777);
      }

      return {
        exitCode: 0,
        oomKilled: false,
        outputExceeded: false,
        stderr: "",
        stdout: command?.[0] === "g++" ? "" : runtimeOutputs.shift(),
        timedOut: false,
        runtimeMs: 1
      };
    });

    const result = await executeSubmission(
      {
        source: "int main() { return 0; }",
        language: "cpp",
        tests: [
          { input: "5\n", expectedOutput: "10\n" },
          { input: "-3\n", expectedOutput: "-6\n" }
        ],
        timeLimitMs: 1000,
        memoryLimitMb: 128
      },
      { containerRunner }
    );

    expect(result.verdict).toBe("ACCEPTED");
    expect(containerRunner.mock.calls.map(([call]) => call.command)).toEqual([
      [
        "g++",
        "/workspace/solution.cpp",
        "-O2",
        "-std=c++20",
        "-o",
        "/workspace/solution"
      ],
      undefined,
      undefined
    ]);
    expect(compileWorkspaceModes).toEqual([0o700]);
    expect(containerRunner.mock.calls[0][0].user).toBe(expectedCompileUser());
  });
});

describe("executor diagnostics", () => {
  it("truncates diagnostics at a valid UTF-8 boundary", () => {
    const message = sanitizeMessage(`${"a".repeat(4094)}😀tail`);

    expect(Buffer.byteLength(message)).toBeLessThanOrEqual(4096);
    expect(message).toBe("a".repeat(4094));
    expect(message).not.toContain("�");
  });
});

function expectedCompileUser() {
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  return uid === 0 || uid === undefined || gid === undefined
    ? "10001:10001"
    : `${uid}:${gid}`;
}
