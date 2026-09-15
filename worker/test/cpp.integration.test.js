import Docker from "dockerode";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";

import { executeSubmission } from "../src/executor.js";

const docker = new Docker();
const runnerLabel = "coding-platform.runner=cpp";

describe("C++ Docker executor", () => {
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

  it("compiles once and accepts after every test case passes", async () => {
    const result = await runCpp(
      [
        "#include <iostream>",
        "int main() {",
        "  long long number;",
        "  std::cin >> number;",
        "  std::cout << number * 2 << '\\n';",
        "}"
      ].join("\n"),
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
  });

  it("reports a wrong answer without exposing the hidden case", async () => {
    const result = await runCpp(
      "#include <iostream>\nint main() { std::cout << 0 << '\\n'; }",
      [{ input: "secret-input\n", expectedOutput: "secret-output\n" }]
    );

    expect(result.verdict).toBe("WRONG_ANSWER");
    expect(result.passedTests).toBe(0);
    expect(result.message).toBe("Output did not match expected output");
    expect(JSON.stringify(result)).not.toContain("secret-input");
    expect(JSON.stringify(result)).not.toContain("secret-output");
  });

  it("returns a sanitized compilation error for invalid source", async () => {
    const result = await runCpp(
      "int main() { this is not valid C++; }",
      [{ input: "", expectedOutput: "" }]
    );

    expect(result.verdict).toBe("COMPILATION_ERROR");
    expect(result.passedTests).toBe(0);
    expect(result.totalTests).toBe(1);
    expect(result.message).toMatch(/error:/i);
    expect(result.message).not.toContain("/workspace/");
    expect(Buffer.byteLength(result.message)).toBeLessThanOrEqual(4096);
  });

  it("caps compiler diagnostics without failing the worker", async () => {
    const source = Array.from(
      { length: 2500 },
      (_, index) => `#error compiler-noise-${index}`
    ).join("\n");

    const result = await runCpp(source, [{ input: "", expectedOutput: "" }]);

    expect(result.verdict).toBe("COMPILATION_ERROR");
    expect(result.message).toBe("Compiler output limit exceeded");
    expect(Buffer.byteLength(result.message)).toBeLessThanOrEqual(4096);
  });

  it("enforces a separate wall-time limit while compiling", async () => {
    const result = await runCpp(
      "int main() { return 0; }",
      [{ input: "", expectedOutput: "" }],
      { compileTimeLimitMs: 1 }
    );

    expect(result.verdict).toBe("COMPILATION_ERROR");
    expect(result.message).toBe("Compilation time limit exceeded");
    expect(result.runtimeMs).toBeLessThan(3000);
  });

  it("reports a non-zero program exit as a runtime error", async () => {
    const result = await runCpp(
      [
        "#include <cstdlib>",
        "int main() {",
        "  return EXIT_FAILURE;",
        "}"
      ].join("\n"),
      [{ input: "", expectedOutput: "" }]
    );

    expect(result.verdict).toBe("RUNTIME_ERROR");
    expect(result.passedTests).toBe(0);
    expect(result.message).toMatch(/code 1/i);
  });

  it("does not expose hidden input written to stderr before a runtime failure", async () => {
    const result = await runCpp(
      [
        "#include <iostream>",
        "#include <string>",
        "int main() {",
        "  std::string hidden;",
        "  std::getline(std::cin, hidden);",
        "  std::cerr << hidden << '\\n';",
        "  return 1;",
        "}"
      ].join("\n"),
      [{ input: "secret-hidden-input\n", expectedOutput: "" }]
    );

    expect(result.verdict).toBe("RUNTIME_ERROR");
    expect(result.message).toBe("Process exited with code 1");
    expect(JSON.stringify(result)).not.toContain("secret-hidden-input");
  });

  it("kills a C++ infinite loop after the wall-time limit", async () => {
    const result = await runCpp(
      "int main() { while (true) {} }",
      [{ input: "", expectedOutput: "" }],
      { timeLimitMs: 150 }
    );

    expect(result.verdict).toBe("TIME_LIMIT_EXCEEDED");
    expect(result.message).toBe("Time limit exceeded");
    expect(result.runtimeMs).toBeLessThan(3000);
  });

  it("reports native allocation failure as memory-limit exceeded", async () => {
    const result = await runCpp(
      [
        "#include <iostream>",
        "#include <vector>",
        "int main() {",
        "  std::vector<char> value(256 * 1024 * 1024);",
        "  std::cout << value.size() << '\\n';",
        "}"
      ].join("\n"),
      [{ input: "", expectedOutput: "268435456\n" }],
      { memoryLimitMb: 64 }
    );

    expect(result.verdict).toBe("MEMORY_LIMIT_EXCEEDED");
    expect(result.message).toBe("Memory limit exceeded");
  });
}, 30_000);

function runCpp(source, tests, overrides = {}) {
  return executeSubmission({
    source,
    language: "cpp",
    tests,
    timeLimitMs: overrides.timeLimitMs ?? 1000,
    memoryLimitMb: overrides.memoryLimitMb ?? 128,
    compileTimeLimitMs: overrides.compileTimeLimitMs
  });
}
