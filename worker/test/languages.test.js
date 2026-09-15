import { describe, expect, it } from "vitest";

import { getLanguage } from "../src/languages.js";

describe("language configurations", () => {
  it("defines Python as an interpreted language", () => {
    const python = getLanguage("python");

    expect(python).toEqual({
      id: "python",
      image: "coding-runner-python:3.13",
      filename: "solution.py",
      compile: null,
      run: ["python3", "/workspace/solution.py"]
    });
    expect(Object.isFrozen(python)).toBe(true);
    expect(Object.isFrozen(python.run)).toBe(true);
  });

  it("defines a fixed C++ compile and run contract", () => {
    const cpp = getLanguage("cpp");

    expect(cpp).toEqual({
      id: "cpp",
      image: "coding-runner-cpp:14",
      filename: "solution.cpp",
      compile: [
        "g++",
        "/workspace/solution.cpp",
        "-O2",
        "-std=c++20",
        "-o",
        "/workspace/solution"
      ],
      run: ["/workspace/solution"]
    });
    expect(Object.isFrozen(cpp.compile)).toBe(true);
    expect(Object.isFrozen(cpp.run)).toBe(true);
  });

  it("throws a typed error for unsupported languages", () => {
    expect(() => getLanguage("javascript")).toThrowError(
      expect.objectContaining({
        name: "UnsupportedLanguageError",
        code: "UNSUPPORTED_LANGUAGE"
      })
    );
  });

  it("does not expose a mutable shared configuration", () => {
    const python = getLanguage("python");

    expect(() => python.run.push("malicious-argument")).toThrow();
    expect(getLanguage("python").run).toEqual([
      "python3",
      "/workspace/solution.py"
    ]);
  });
});
