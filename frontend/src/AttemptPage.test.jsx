/** @vitest-environment jsdom */

import "@testing-library/jest-dom/vitest";
import React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  createAdminQuestion: vi.fn(),
  createSubmission: vi.fn(),
  duplicateAdminQuestion: vi.fn(),
  getAdminQuestion: vi.fn(),
  getAttempt: vi.fn(),
  getSubmission: vi.fn(),
  listAdminQuestions: vi.fn(),
  login: vi.fn(),
  replaceAdminQuestion: vi.fn(),
  setAdminQuestionArchived: vi.fn(),
  startAssessment: vi.fn()
}));

vi.mock("./api.js", () => api);
vi.mock("@monaco-editor/react", () => ({
  default: ({ value, onChange, language }) => (
    <textarea
      aria-label="Code editor"
      data-language={language}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}));

import App from "./App.jsx";
import AttemptPage from "./pages/AttemptPage.jsx";

const attempt = {
  id: "20000000-0000-4000-8000-000000000001",
  assessmentId: "00000000-0000-4000-8000-000000000010",
  startedAt: "2026-09-15T08:00:00.000Z",
  expiresAt: "2099-09-15T09:00:00.000Z",
  submittedAt: null,
  questions: [
    {
      id: "30000000-0000-4000-8000-000000000001",
      title: "Double a Number",
      description: [
        "## Instructions",
        "",
        "Read one integer and print **twice** its value.",
        "",
        "![number line](https://images.example.test/number-line.png)"
      ].join("\n"),
      supportedLanguages: ["python", "cpp"],
      timeLimitMs: 2000,
      memoryLimitMb: 128,
      testCases: [{ input: "5\n", expectedOutput: "10\n", isSample: true }]
    },
    {
      id: "30000000-0000-4000-8000-000000000002",
      title: "Square a Number",
      description: "Read one integer and print its square.",
      supportedLanguages: ["python"],
      timeLimitMs: 1500,
      memoryLimitMb: 96,
      testCases: [{ input: "4\n", expectedOutput: "16\n", isSample: true }]
    }
  ]
};

describe("candidate coding flow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.login.mockResolvedValue({
      id: "00000000-0000-4000-8000-000000000002",
      email: "candidate@example.com",
      name: "Demo Candidate",
      role: "CANDIDATE"
    });
    api.startAssessment.mockResolvedValue(attempt);
  });

  afterEach(cleanup);

  it("logs in and opens the assigned assessment", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: /start coding/i }));

    expect(await screen.findByRole("heading", { name: "Double a Number" })).toBeVisible();
    expect(screen.getByText("Demo Candidate")).toBeVisible();
    expect(screen.getByText(/time remaining/i)).toBeVisible();
    expect(screen.getByRole("heading", { name: "Instructions" })).toBeVisible();
    expect(screen.getByRole("img", { name: "number line" })).toHaveAttribute(
      "src",
      "https://images.example.test/number-line.png"
    );
    expect(screen.getByText("Input")).toBeVisible();
    expect(screen.getByText("5")).toBeVisible();
    expect(screen.getByText("10")).toBeVisible();
  });

  it("submits edited code, disables resubmission, and polls to an accepted verdict", async () => {
    const user = userEvent.setup();
    let resolveFirstPoll;
    const firstPoll = new Promise((resolve) => {
      resolveFirstPoll = resolve;
    });
    api.createSubmission.mockResolvedValue({
      id: "40000000-0000-4000-8000-000000000001",
      status: "QUEUED",
      verdict: null,
      attemptNumber: 1
    });
    api.getSubmission
      .mockReturnValueOnce(firstPoll)
      .mockResolvedValueOnce({
        id: "40000000-0000-4000-8000-000000000001",
        status: "ACCEPTED",
        verdict: "ACCEPTED",
        attemptNumber: 1,
        passedTests: 2,
        totalTests: 2,
        runtimeMs: 34,
        memoryKb: null,
        message: null
      });
    render(<AttemptPage attempt={attempt} candidateName="Demo Candidate" pollIntervalMs={10} />);

    await user.click(screen.getByRole("button", { name: "Square a Number" }));
    expect(screen.getByRole("heading", { name: "Square a Number" })).toBeVisible();
    const editor = screen.getByRole("textbox", { name: "Code editor" });
    await user.clear(editor);
    await user.type(editor, "print(int(input()) ** 2)");
    await user.click(screen.getByRole("button", { name: /run submission/i }));

    expect(await screen.findByRole("heading", { name: "Queued" })).toBeVisible();
    expect(screen.getByRole("button", { name: /submission active/i })).toBeDisabled();
    resolveFirstPoll({
      id: "40000000-0000-4000-8000-000000000001",
      status: "RUNNING",
      verdict: null,
      attemptNumber: 1
    });
    expect(await screen.findByRole("heading", { name: "Running" })).toBeVisible();
    expect(await screen.findByRole("heading", { name: "Accepted" })).toBeVisible();
    expect(screen.queryByText("2 / 2 tests")).not.toBeInTheDocument();
    expect(screen.getByText("34 ms")).toBeVisible();
    await waitFor(() => expect(api.getSubmission).toHaveBeenCalledTimes(2));
  });

  it("continues polling an active submission after a temporary status error", async () => {
    const user = userEvent.setup();
    api.createSubmission.mockResolvedValue({
      id: "40000000-0000-4000-8000-000000000002",
      status: "QUEUED",
      verdict: null,
      attemptNumber: 1
    });
    api.getSubmission
      .mockRejectedValueOnce(new Error("Temporary status error"))
      .mockResolvedValueOnce({
        id: "40000000-0000-4000-8000-000000000002",
        status: "ACCEPTED",
        verdict: "ACCEPTED",
        attemptNumber: 1,
        passedTests: 2,
        totalTests: 2,
        runtimeMs: 40,
        memoryKb: null,
        message: null
      });
    render(<AttemptPage attempt={attempt} candidateName="Demo Candidate" pollIntervalMs={10} />);

    await user.click(screen.getByRole("button", { name: /run submission/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Temporary status error");
    expect(await screen.findByRole("heading", { name: "Accepted" })).toBeVisible();
  });

  it("disables the submit button before the create request finishes", async () => {
    const user = userEvent.setup();
    api.createSubmission.mockReturnValue(new Promise(() => {}));
    render(<AttemptPage attempt={attempt} candidateName="Demo Candidate" pollIntervalMs={10} />);

    await user.click(screen.getByRole("button", { name: /run submission/i }));

    const submittingButton = screen.getByRole("button", { name: /submitting/i });
    expect(submittingButton).toBeDisabled();
    await user.click(submittingButton);
    expect(api.createSubmission).toHaveBeenCalledTimes(1);
  });

  it("resumes polling a restored active submission after reload", async () => {
    api.getSubmission.mockResolvedValue({
      id: "40000000-0000-4000-8000-000000000003",
      status: "ACCEPTED",
      verdict: "ACCEPTED",
      attemptNumber: 1,
      passedTests: 2,
      totalTests: 2,
      runtimeMs: 45,
      memoryKb: null,
      message: null
    });
    const restoredAttempt = {
      ...attempt,
      questions: attempt.questions.map((question, index) => ({
        ...question,
        latestSubmission: index === 0
          ? {
              id: "40000000-0000-4000-8000-000000000003",
              status: "RUNNING",
              verdict: null,
              attemptNumber: 1
            }
          : null
      }))
    };

    render(
      <AttemptPage
        attempt={restoredAttempt}
        candidateName="Demo Candidate"
        pollIntervalMs={10}
      />
    );

    expect(screen.getByRole("button", { name: /submission active/i })).toBeDisabled();
    expect(await screen.findByRole("heading", { name: "Accepted" })).toBeVisible();
  });
});
