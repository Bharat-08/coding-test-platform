import { describe, expect, it } from "vitest";

import {
  VERDICTS,
  normalizeOutput,
  outputsMatch
} from "../src/evaluator.js";

describe("normalizeOutput", () => {
  it("normalizes line endings and insignificant trailing whitespace", () => {
    expect(normalizeOutput("a  \r\n b\r\n\r\n")).toBe("a\n b");
  });

  it("preserves leading and internal whitespace", () => {
    expect(normalizeOutput("  hello   world\n")).toBe("  hello   world");
  });

  it("normalizes nullish output to an empty string", () => {
    expect(normalizeOutput(null)).toBe("");
    expect(normalizeOutput(undefined)).toBe("");
  });
});

describe("outputsMatch", () => {
  it("accepts output that differs only by trailing whitespace", () => {
    expect(outputsMatch("42\n", "42")).toBe(true);
    expect(outputsMatch("42   \n\n", "42")).toBe(true);
  });

  it("rejects different values and internal whitespace", () => {
    expect(outputsMatch("41", "42")).toBe(false);
    expect(outputsMatch("4 2", "42")).toBe(false);
  });
});

describe("verdicts", () => {
  it("defines the complete terminal verdict vocabulary", () => {
    expect(VERDICTS).toEqual({
      ACCEPTED: "ACCEPTED",
      WRONG_ANSWER: "WRONG_ANSWER",
      COMPILATION_ERROR: "COMPILATION_ERROR",
      RUNTIME_ERROR: "RUNTIME_ERROR",
      TIME_LIMIT_EXCEEDED: "TIME_LIMIT_EXCEEDED",
      MEMORY_LIMIT_EXCEEDED: "MEMORY_LIMIT_EXCEEDED",
      INTERNAL_ERROR: "INTERNAL_ERROR"
    });
    expect(Object.isFrozen(VERDICTS)).toBe(true);
  });
});

