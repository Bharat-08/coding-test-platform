/** @vitest-environment jsdom */

import "@testing-library/jest-dom/vitest";
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  createAdminQuestion: vi.fn(),
  duplicateAdminQuestion: vi.fn(),
  getAdminQuestion: vi.fn(),
  getAttempt: vi.fn(),
  listAdminQuestions: vi.fn(),
  login: vi.fn(),
  replaceAdminQuestion: vi.fn(),
  setAdminQuestionArchived: vi.fn(),
  startAssessment: vi.fn()
}));

vi.mock("./api.js", () => api);

import App from "./App.jsx";
import AdminQuestionPage from "./pages/AdminQuestionPage.jsx";

const question = {
  id: "30000000-0000-4000-8000-000000000001",
  title: "Add two numbers",
  supportedLanguages: ["python", "cpp"],
  timeLimitMs: 2000,
  memoryLimitMb: 128,
  maxSubmissions: 20,
  status: "ACTIVE",
  locked: false,
  sampleTestCount: 1,
  hiddenTestCount: 2,
  createdAt: "2026-09-15T08:00:00.000Z",
  updatedAt: "2026-09-15T08:00:00.000Z"
};

function listResponse(overrides = {}) {
  return {
    questions: [question],
    pagination: {
      page: 1,
      pageSize: 20,
      totalItems: 1,
      totalPages: 1
    },
    ...overrides
  };
}

describe("admin question bank", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.listAdminQuestions.mockResolvedValue(listResponse());
    api.getAdminQuestion.mockResolvedValue({
      ...question,
      description: "## Add them",
      testCases: [
        { input: "2 3\n", expectedOutput: "5\n", isSample: true },
        { input: "-1 4\n", expectedOutput: "3\n", isSample: false }
      ]
    });
    api.createAdminQuestion.mockImplementation(async (payload) => ({
      ...question,
      ...payload,
      testCases: payload.testCases
    }));
    api.replaceAdminQuestion.mockImplementation(async (_id, payload) => ({
      ...question,
      ...payload,
      testCases: payload.testCases
    }));
    api.duplicateAdminQuestion.mockResolvedValue({
      ...question,
      id: "30000000-0000-4000-8000-000000000009",
      title: "Add two numbers (Copy)",
      description: "## Add them",
      testCases: [
        { input: "2 3\n", expectedOutput: "5\n", isSample: true },
        { input: "-1 4\n", expectedOutput: "3\n", isSample: false }
      ]
    });
    api.setAdminQuestionArchived.mockImplementation(async (_id, archived) => ({
      ...question,
      status: archived ? "ARCHIVED" : "ACTIVE",
      description: "## Add them",
      testCases: [
        { input: "2 3\n", expectedOutput: "5\n", isSample: true },
        { input: "-1 4\n", expectedOutput: "3\n", isSample: false }
      ]
    }));
  });

  afterEach(cleanup);

  it("routes an authenticated admin to the question bank without an assessment ID", async () => {
    const user = userEvent.setup();
    api.login.mockResolvedValue({
      id: "00000000-0000-4000-8000-000000000001",
      email: "admin@example.com",
      name: "Hiring Admin",
      role: "ADMIN"
    });
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Admin" }));
    expect(screen.queryByLabelText("Assessment ID")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /open question bank/i }));

    expect(await screen.findByRole("heading", { name: "Question bank" })).toBeVisible();
    expect(screen.getByText("Hiring Admin")).toBeVisible();
    expect(api.login).toHaveBeenCalledWith({
      email: "candidate@example.com",
      password: "password123"
    });
    expect(api.startAssessment).not.toHaveBeenCalled();
  });

  it("does not trust the selected mode when the server returns a candidate role", async () => {
    const user = userEvent.setup();
    api.login.mockResolvedValue({
      id: "00000000-0000-4000-8000-000000000002",
      email: "candidate@example.com",
      name: "Candidate",
      role: "CANDIDATE"
    });
    render(<App />);

    await user.click(screen.getByRole("button", { name: "Admin" }));
    await user.click(screen.getByRole("button", { name: /open question bank/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Sign in with an administrator account"
    );
    expect(screen.queryByRole("heading", { name: "Question bank" })).not.toBeInTheDocument();
    expect(api.listAdminQuestions).not.toHaveBeenCalled();
  });

  it("loads summaries, then fetches full detail only after selection", async () => {
    const user = userEvent.setup();
    render(<AdminQuestionPage adminName="Hiring Admin" />);

    expect(await screen.findByText("Add two numbers")).toBeVisible();
    expect(screen.getByText("1 sample · 2 hidden")).toBeVisible();
    expect(api.getAdminQuestion).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /open add two numbers/i }));

    await waitFor(() => {
      expect(screen.getAllByRole("heading", { name: "Add two numbers" })).toHaveLength(2);
    });
    expect(api.getAdminQuestion).toHaveBeenCalledWith(question.id);
  });

  it("ignores a stale detail response after a newer question is selected", async () => {
    const user = userEvent.setup();
    const secondQuestion = { ...question, id: "30000000-0000-4000-8000-000000000002", title: "Second question" };
    api.listAdminQuestions.mockResolvedValueOnce(listResponse({ questions: [question, secondQuestion] }));
    let resolveFirst;
    api.getAdminQuestion
      .mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce({ ...secondQuestion, description: "Second", testCases: [] });
    render(<AdminQuestionPage adminName="Hiring Admin" />);
    await screen.findByText("Second question");

    await user.click(screen.getByRole("button", { name: /open add two numbers/i }));
    await user.click(screen.getByRole("button", { name: /open second question/i }));
    expect(await screen.findByLabelText("Title")).toHaveValue("Second question");
    await act(async () => {
      resolveFirst({ ...question, description: "First", testCases: [] });
      await Promise.resolve();
    });
    expect(screen.getByLabelText("Title")).toHaveValue("Second question");
  });

  it("debounces search and sends status, language, and page filters", async () => {
    const user = userEvent.setup();
    api.listAdminQuestions
      .mockResolvedValueOnce(listResponse({
        pagination: { page: 1, pageSize: 20, totalItems: 40, totalPages: 2 }
      }))
      .mockResolvedValue(listResponse({
        pagination: { page: 1, pageSize: 20, totalItems: 40, totalPages: 2 }
      }));
    render(<AdminQuestionPage adminName="Hiring Admin" />);

    await screen.findByText("Add two numbers");
    await user.type(screen.getByRole("searchbox", { name: /search questions/i }), "array");
    await user.selectOptions(screen.getByLabelText("Status"), "archived");
    await user.selectOptions(screen.getByLabelText("Language"), "cpp");

    await waitFor(() => {
      expect(api.listAdminQuestions).toHaveBeenLastCalledWith({
        search: "array",
        status: "archived",
        language: "cpp",
        page: 1,
        pageSize: 20
      });
    });

    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(api.listAdminQuestions).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 2 })
    );
  });

  it("shows empty and recoverable error states", async () => {
    const user = userEvent.setup();
    api.listAdminQuestions
      .mockRejectedValueOnce(new Error("Question service unavailable"))
      .mockResolvedValueOnce(listResponse({
        questions: [],
        pagination: { page: 1, pageSize: 20, totalItems: 0, totalPages: 0 }
      }));
    render(<AdminQuestionPage adminName="Hiring Admin" />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Question service unavailable");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No questions match these filters.")).toBeVisible();
  });

  it("creates a complete question with sample and hidden testcases", async () => {
    const user = userEvent.setup();
    render(<AdminQuestionPage adminName="Hiring Admin" />);
    await screen.findByText("Add two numbers");

    await user.click(screen.getByRole("button", { name: "New question" }));
    await user.type(screen.getByLabelText("Title"), "Reverse text");
    await user.type(screen.getByLabelText("Problem statement"), "## Reverse it");
    await user.type(screen.getByLabelText("Sample testcase 1 input"), "abc");
    await user.type(screen.getByLabelText("Sample testcase 1 expected output"), "cba");
    await user.type(screen.getByLabelText("Hidden testcase 2 input"), "racecar");
    await user.type(screen.getByLabelText("Hidden testcase 2 expected output"), "racecar");
    await user.click(screen.getByRole("button", { name: "Save question" }));

    await waitFor(() => {
      expect(api.createAdminQuestion).toHaveBeenCalledWith({
        title: "Reverse text",
        description: "## Reverse it",
        supportedLanguages: ["python", "cpp"],
        timeLimitMs: 2000,
        memoryLimitMb: 128,
        maxSubmissions: 20,
        testCases: [
          { input: "abc", expectedOutput: "cba", isSample: true },
          { input: "racecar", expectedOutput: "racecar", isSample: false }
        ]
      });
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Question created");
  });

  it("validates authoring fields before calling the API", async () => {
    const user = userEvent.setup();
    render(<AdminQuestionPage adminName="Hiring Admin" />);
    await screen.findByText("Add two numbers");
    await user.click(screen.getByRole("button", { name: "New question" }));

    await user.click(screen.getByRole("button", { name: "Save question" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Title is required");
    expect(screen.getByRole("alert")).toHaveTextContent("Problem statement is required");
    expect(api.createAdminQuestion).not.toHaveBeenCalled();
  });

  it("rejects unsafe Markdown images before calling the API", async () => {
    const user = userEvent.setup();
    render(<AdminQuestionPage adminName="Hiring Admin" />);
    await screen.findByText("Add two numbers");
    await user.click(screen.getByRole("button", { name: "New question" }));
    await user.type(screen.getByLabelText("Title"), "Unsafe image");
    fireEvent.change(screen.getByLabelText("Problem statement"), {
      target: { value: "![diagram](http://example.test/image.png)" }
    });
    await user.type(screen.getByLabelText("Sample testcase 1 input"), "a");
    await user.type(screen.getByLabelText("Sample testcase 1 expected output"), "a");
    await user.type(screen.getByLabelText("Hidden testcase 2 input"), "b");
    await user.type(screen.getByLabelText("Hidden testcase 2 expected output"), "b");

    await user.click(screen.getByRole("button", { name: "Save question" }));

    expect(screen.getByRole("alert")).toHaveTextContent("images must use absolute HTTPS URLs");
    expect(api.createAdminQuestion).not.toHaveBeenCalled();
  });

  it("previews Markdown, inserts image syntax, and toggles languages", async () => {
    const user = userEvent.setup();
    render(<AdminQuestionPage adminName="Hiring Admin" />);
    await screen.findByText("Add two numbers");
    await user.click(screen.getByRole("button", { name: "New question" }));

    const description = screen.getByLabelText("Problem statement");
    await user.type(description, "## Read carefully");
    expect(screen.getByRole("heading", { name: "Read carefully" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Insert image" }));
    expect(description.value).toContain("![description](https://example.com/image.png)");
    await user.click(screen.getByLabelText("C++"));
    expect(screen.getByLabelText("Python")).toBeChecked();
    expect(screen.getByLabelText("C++")).not.toBeChecked();
  });

  it("preserves testcase pairs when reordering an edited question", async () => {
    const user = userEvent.setup();
    render(<AdminQuestionPage adminName="Hiring Admin" />);
    await screen.findByText("Add two numbers");
    await user.click(screen.getByRole("button", { name: /open add two numbers/i }));
    await screen.findByLabelText("Title");

    await user.click(screen.getByRole("button", { name: "Move testcase 2 up" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(api.replaceAdminQuestion).toHaveBeenCalledWith(
      question.id,
      expect.objectContaining({
        testCases: [
          { input: "-1 4\n", expectedOutput: "3\n", isSample: false },
          { input: "2 3\n", expectedOutput: "5\n", isSample: true }
        ]
      })
    );
  });

  it("keeps locked content read-only while allowing duplication", async () => {
    const user = userEvent.setup();
    api.getAdminQuestion.mockResolvedValueOnce({
      ...question,
      locked: true,
      lockingAssessment: { title: "September round" },
      description: "## Add them",
      testCases: [
        { input: "2 3\n", expectedOutput: "5\n", isSample: true },
        { input: "-1 4\n", expectedOutput: "3\n", isSample: false }
      ]
    });
    render(<AdminQuestionPage adminName="Hiring Admin" />);
    await screen.findByText("Add two numbers");
    await user.click(screen.getByRole("button", { name: /open add two numbers/i }));

    expect(await screen.findByLabelText("Title")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    expect(screen.getByText(/september round/i)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Duplicate question" }));

    expect(api.duplicateAdminQuestion).toHaveBeenCalledWith(question.id);
    expect(await screen.findByRole("status")).toHaveTextContent("Question duplicated");
  });

  it("requires confirmation before archive and supports restore", async () => {
    const user = userEvent.setup();
    render(<AdminQuestionPage adminName="Hiring Admin" />);
    await screen.findByText("Add two numbers");
    await user.click(screen.getByRole("button", { name: /open add two numbers/i }));
    await screen.findByLabelText("Title");

    await user.click(screen.getByRole("button", { name: "Archive question" }));
    expect(api.setAdminQuestionArchived).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Confirm archive" }));
    expect(api.setAdminQuestionArchived).toHaveBeenCalledWith(question.id, true);
    expect(await screen.findByRole("button", { name: "Restore question" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Restore question" }));
    await user.click(screen.getByRole("button", { name: "Confirm restore" }));
    expect(api.setAdminQuestionArchived).toHaveBeenLastCalledWith(question.id, false);
  });

  it("prevents duplicate saves and recovers from a mutation error", async () => {
    const user = userEvent.setup();
    let rejectSave;
    api.createAdminQuestion.mockReturnValueOnce(new Promise((_resolve, reject) => {
      rejectSave = reject;
    }));
    render(<AdminQuestionPage adminName="Hiring Admin" />);
    await screen.findByText("Add two numbers");
    await user.click(screen.getByRole("button", { name: "New question" }));
    await user.type(screen.getByLabelText("Title"), "Reverse text");
    await user.type(screen.getByLabelText("Problem statement"), "Reverse it");
    await user.type(screen.getByLabelText("Sample testcase 1 input"), "a");
    await user.type(screen.getByLabelText("Sample testcase 1 expected output"), "a");
    await user.type(screen.getByLabelText("Hidden testcase 2 input"), "b");
    await user.type(screen.getByLabelText("Hidden testcase 2 expected output"), "b");

    await user.click(screen.getByRole("button", { name: "Save question" }));
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Saving…" }));
    expect(api.createAdminQuestion).toHaveBeenCalledTimes(1);
    rejectSave(new Error("Save failed safely"));

    expect(await screen.findByRole("alert")).toHaveTextContent("Save failed safely");
    expect(screen.getByRole("button", { name: "Save question" })).toBeEnabled();
  });
});
