import crypto from "node:crypto";

import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { query, withTransaction } from "../src/db.js";
import { fixtureIds, login, resetFixtures } from "./helpers.js";

describe("submissions", () => {
  let agent;
  let enqueueSubmission;
  let attempt;

  beforeEach(async () => {
    await resetFixtures();
    enqueueSubmission = vi.fn().mockResolvedValue(undefined);
    agent = request.agent(createApp({ enqueueSubmission, database: delayedDatabase }));
    await login(agent, "candidate@test.local");
    const started = await agent.post(`/api/assessments/${fixtureIds.assessment}/start`);
    attempt = started.body.attempt;
  });

  it("persists and queues a valid submission", async () => {
    const response = await submit({ key: crypto.randomUUID() });

    expect(response.status).toBe(202);
    expect(response.body.submission.status).toBe("QUEUED");
    expect(enqueueSubmission).toHaveBeenCalledOnce();
    expect(enqueueSubmission).toHaveBeenCalledWith(response.body.submission.id);
  });

  it("requires an idempotency key", async () => {
    const response = await agent
      .post(`/api/attempts/${attempt.id}/questions/${attempt.questions[0].id}/submissions`)
      .send({ language: "python", sourceCode: "print(1)" });

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("VALIDATION_ERROR");
    expect(enqueueSubmission).not.toHaveBeenCalled();
  });

  it("returns the original submission for an idempotent replay", async () => {
    const key = crypto.randomUUID();

    const first = await submit({ key });
    const second = await submit({ key });

    expect(second.status).toBe(202);
    expect(second.body.submission.id).toBe(first.body.submission.id);
    expect(enqueueSubmission).toHaveBeenCalledOnce();
  });

  it("allows only one active submission for a question", async () => {
    await submit({ key: crypto.randomUUID() });

    const second = await submit({ key: crypto.randomUUID() });

    expect(second.status).toBe(409);
    expect(second.body.code).toBe("SUBMISSION_IN_PROGRESS");
  });

  it("serializes concurrent submissions with different idempotency keys", async () => {
    const [first, second] = await Promise.all([
      submit({ key: crypto.randomUUID() }),
      submit({ key: crypto.randomUUID() })
    ]);

    expect([first.status, second.status].sort()).toEqual([202, 409]);
    const active = await query(
      `SELECT COUNT(*)::integer AS count
       FROM submissions
       WHERE attempt_id = $1 AND question_id = $2
         AND status IN ('QUEUED', 'RUNNING')`,
      [attempt.id, attempt.questions[0].id]
    );
    expect(active.rows[0].count).toBe(1);
    expect(enqueueSubmission).toHaveBeenCalledOnce();
  });

  it("rejects unsupported languages and oversized source", async () => {
    const unsupported = await submit({ key: crypto.randomUUID(), language: "javascript" });
    const oversized = await submit({
      key: crypto.randomUUID(),
      sourceCode: "x".repeat(65_537)
    });

    expect(unsupported.status).toBe(400);
    expect(unsupported.body.code).toBe("UNSUPPORTED_LANGUAGE");
    expect(oversized.status).toBe(400);
    expect(oversized.body.code).toBe("SOURCE_TOO_LARGE");
  });

  it("queues C++ when the assigned question supports it", async () => {
    const questionId = attempt.questions[0].id;
    await query(
      "UPDATE questions SET supported_languages = ARRAY['python', 'cpp'] WHERE id = $1",
      [questionId]
    );

    const response = await submit({
      key: crypto.randomUUID(),
      language: "cpp",
      sourceCode: "int main() { return 0; }"
    });

    expect(response.status).toBe(202);
    expect(response.body.submission).toEqual(
      expect.objectContaining({ status: "QUEUED" })
    );
    expect(enqueueSubmission).toHaveBeenCalledWith(response.body.submission.id);
  });

  it("rejects submissions after the attempt expires", async () => {
    await query(
      "UPDATE attempts SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1",
      [attempt.id]
    );

    const response = await submit({ key: crypto.randomUUID() });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("ASSESSMENT_EXPIRED");
  });

  it("rejects questions that were not assigned to the attempt", async () => {
    const assignedId = attempt.questions[0].id;
    const unassignedId =
      assignedId === fixtureIds.questionOne
        ? fixtureIds.questionTwo
        : fixtureIds.questionOne;

    const response = await submit({
      key: crypto.randomUUID(),
      questionId: unassignedId
    });

    expect(response.status).toBe(404);
    expect(response.body.code).toBe("QUESTION_NOT_ASSIGNED");
  });

  it("rejects submissions after the candidate finalizes the attempt", async () => {
    await query("UPDATE attempts SET submitted_at = NOW() WHERE id = $1", [attempt.id]);

    const response = await submit({ key: crypto.randomUUID() });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("ATTEMPT_SUBMITTED");
  });

  it("enforces a five-second cooldown after a completed submission", async () => {
    const first = await submit({ key: crypto.randomUUID() });
    await query(
      `UPDATE submissions SET status = 'ACCEPTED' WHERE id = $1`,
      [first.body.submission.id]
    );

    const response = await submit({ key: crypto.randomUUID() });

    expect(response.status).toBe(429);
    expect(response.body.code).toBe("SUBMISSION_COOLDOWN");
    expect(response.body.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("enforces the question submission limit", async () => {
    const questionId = attempt.questions[0].id;
    await query("UPDATE questions SET max_submissions = 1 WHERE id = $1", [questionId]);
    const first = await submit({ key: crypto.randomUUID() });
    await query(
      `UPDATE submissions
       SET status = 'ACCEPTED', created_at = NOW() - INTERVAL '10 seconds'
       WHERE id = $1`,
      [first.body.submission.id]
    );

    const response = await submit({ key: crypto.randomUUID() });

    expect(response.status).toBe(429);
    expect(response.body.code).toBe("ATTEMPT_LIMIT_REACHED");
  });

  it("does not reveal another candidate's submission", async () => {
    const created = await submit({ key: crypto.randomUUID() });
    const anonymous = request(createApp({ enqueueSubmission }));

    const response = await anonymous.get(`/api/submissions/${created.body.submission.id}`);

    expect(response.status).toBe(401);
  });

  it("returns candidate-safe submission status", async () => {
    const created = await submit({ key: crypto.randomUUID() });
    await query(
      `UPDATE submissions
       SET status = 'WRONG_ANSWER', verdict = 'WRONG_ANSWER',
           passed_tests = 1, total_tests = 3
       WHERE id = $1`,
      [created.body.submission.id]
    );

    const response = await agent.get(`/api/submissions/${created.body.submission.id}`);

    expect(response.status).toBe(200);
    expect(response.body.submission.id).toBe(created.body.submission.id);
    expect(response.body.submission).not.toHaveProperty("sourceCode");
    expect(response.body.submission).not.toHaveProperty("passedTests");
    expect(response.body.submission).not.toHaveProperty("totalTests");
  });

  it("marks a persisted submission failed when queue publication fails", async () => {
    enqueueSubmission.mockRejectedValueOnce(new Error("Redis unavailable"));

    const response = await submit({ key: crypto.randomUUID() });

    expect(response.status).toBe(503);
    expect(response.body.code).toBe("QUEUE_UNAVAILABLE");
    const stored = await query("SELECT status FROM submissions WHERE attempt_id = $1", [attempt.id]);
    expect(stored.rows[0].status).toBe("INTERNAL_ERROR");
  });

  function submit({
    key,
    questionId = attempt.questions[0].id,
    language = attempt.questions[0].supportedLanguages[0],
    sourceCode = "print(int(input()) * 2)"
  }) {
    return agent
      .post(`/api/attempts/${attempt.id}/questions/${questionId}/submissions`)
      .set("Idempotency-Key", key)
      .send({ language, sourceCode });
  }
});

const delayedDatabase = {
  query,
  withTransaction(callback) {
    return withTransaction((client) =>
      callback({
        query: async (text, params) => {
          const result = await client.query(text, params);
          if (text.includes("BOOL_OR(status IN")) {
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          return result;
        }
      })
    );
  }
};
