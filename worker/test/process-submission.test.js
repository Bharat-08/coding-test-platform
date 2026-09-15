import crypto from "node:crypto";

import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../../backend/src/app.js";
import * as database from "../../backend/src/db.js";
import { fixtureIds, login, resetFixtures } from "../../backend/test/helpers.js";
import { VERDICTS } from "../src/evaluator.js";
import { processSubmission } from "../src/process-submission.js";

describe("processSubmission", () => {
  let submission;

  beforeEach(async () => {
    await resetFixtures();
    submission = await createQueuedSubmission();
  });

  it("atomically claims a queued submission and stores the executor result", async () => {
    let releaseExecutor;
    const executorGate = new Promise((resolve) => {
      releaseExecutor = resolve;
    });
    const executor = vi.fn(async () => {
      await executorGate;
      return {
        verdict: VERDICTS.ACCEPTED,
        passedTests: 2,
        totalTests: 2,
        runtimeMs: 37,
        memoryKb: 1024,
        message: null
      };
    });

    const processing = processSubmission(submission.id, { database, executor });
    await waitUntil(async () => {
      const current = await database.query("SELECT status FROM submissions WHERE id = $1", [
        submission.id
      ]);
      return current.rows[0].status === "RUNNING";
    });
    releaseExecutor();
    const result = await processing;

    expect(result).toMatchObject({ verdict: VERDICTS.ACCEPTED, skipped: false });
    expect(executor).toHaveBeenCalledOnce();
    expect(executor).toHaveBeenCalledWith({
      source: submission.source,
      language: submission.language,
      timeLimitMs: 2000,
      memoryLimitMb: 128,
      tests: expect.arrayContaining([
        expect.objectContaining({ input: expect.any(String), expectedOutput: expect.any(String) })
      ])
    });

    const stored = await database.query(
      `SELECT status, verdict, passed_tests, total_tests, runtime_ms, memory_kb,
              started_at, completed_at
       FROM submissions WHERE id = $1`,
      [submission.id]
    );
    expect(stored.rows[0]).toMatchObject({
      status: VERDICTS.ACCEPTED,
      verdict: VERDICTS.ACCEPTED,
      passed_tests: 2,
      total_tests: 2,
      runtime_ms: 37,
      memory_kb: 1024
    });
    expect(stored.rows[0].started_at).toBeInstanceOf(Date);
    expect(stored.rows[0].completed_at).toBeInstanceOf(Date);
  });

  it("does not execute a duplicate delivery", async () => {
    const executor = vi.fn().mockResolvedValue(acceptedResult());

    await processSubmission(submission.id, { database, executor });
    const duplicate = await processSubmission(submission.id, { database, executor });

    expect(executor).toHaveBeenCalledOnce();
    expect(duplicate).toEqual({
      skipped: true,
      status: VERDICTS.ACCEPTED,
      submissionId: submission.id
    });
  });

  it("allows only one concurrent delivery to execute", async () => {
    const executor = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return acceptedResult();
    });

    const results = await Promise.all([
      processSubmission(submission.id, { database, executor }),
      processSubmission(submission.id, { database, executor })
    ]);

    expect(executor).toHaveBeenCalledOnce();
    expect(results.filter((result) => result.skipped)).toHaveLength(1);
  });

  it("marks unexpected executor failures as a safe internal error", async () => {
    const executor = vi.fn().mockRejectedValue(new Error("hidden-double-output"));

    const result = await processSubmission(submission.id, { database, executor });

    expect(result.verdict).toBe(VERDICTS.INTERNAL_ERROR);
    const stored = await database.query(
      "SELECT status, verdict, message, completed_at FROM submissions WHERE id = $1",
      [submission.id]
    );
    expect(stored.rows[0].status).toBe(VERDICTS.INTERNAL_ERROR);
    expect(stored.rows[0].verdict).toBe(VERDICTS.INTERNAL_ERROR);
    expect(stored.rows[0].message).toBe("Execution failed unexpectedly");
    expect(stored.rows[0].message).not.toContain("hidden-double-output");
    expect(stored.rows[0].completed_at).toBeInstanceOf(Date);
  });

  it("reclaims a running submission when BullMQ retries after a terminal write failure", async () => {
    let failTerminalWrite = true;
    const flakyDatabase = {
      ...database,
      query(text, params) {
        if (failTerminalWrite && text.includes("SET status = $2")) {
          failTerminalWrite = false;
          return Promise.reject(new Error("database connection dropped"));
        }
        return database.query(text, params);
      }
    };
    const executor = vi.fn().mockResolvedValue(acceptedResult());

    await expect(
      processSubmission(submission.id, { database: flakyDatabase, executor })
    ).rejects.toThrow("database connection dropped");
    const stranded = await database.query("SELECT status FROM submissions WHERE id = $1", [
      submission.id
    ]);
    expect(stranded.rows[0].status).toBe("RUNNING");

    const retried = await processSubmission(submission.id, {
      database: flakyDatabase,
      executor,
      allowRunning: true
    });

    expect(retried.verdict).toBe(VERDICTS.ACCEPTED);
    expect(executor).toHaveBeenCalledTimes(2);
    const recovered = await database.query("SELECT status FROM submissions WHERE id = $1", [
      submission.id
    ]);
    expect(recovered.rows[0].status).toBe(VERDICTS.ACCEPTED);
  });

  it("prevents an obsolete stalled claim from overwriting its replacement", async () => {
    let releaseFirstExecutor;
    const firstExecutorGate = new Promise((resolve) => {
      releaseFirstExecutor = resolve;
    });
    const firstProcessing = processSubmission(submission.id, {
      database,
      claimToken: crypto.randomUUID(),
      executor: async () => {
        await firstExecutorGate;
        return {
          ...acceptedResult(),
          verdict: VERDICTS.WRONG_ANSWER,
          passedTests: 0,
          message: "Output did not match expected output"
        };
      }
    });
    await waitUntil(async () => {
      const current = await database.query("SELECT status FROM submissions WHERE id = $1", [
        submission.id
      ]);
      return current.rows[0].status === "RUNNING";
    });

    const replacement = await processSubmission(submission.id, {
      database,
      executor: vi.fn().mockResolvedValue(acceptedResult()),
      allowRunning: true,
      claimToken: crypto.randomUUID()
    });
    expect(replacement.verdict).toBe(VERDICTS.ACCEPTED);
    releaseFirstExecutor();
    await expect(firstProcessing).rejects.toThrow("Could not persist terminal result");

    const stored = await database.query("SELECT status, verdict FROM submissions WHERE id = $1", [
      submission.id
    ]);
    expect(stored.rows[0]).toMatchObject({
      status: VERDICTS.ACCEPTED,
      verdict: VERDICTS.ACCEPTED
    });
  });

  it("classifies a missing submission as non-retryable", async () => {
    const missingId = crypto.randomUUID();

    await expect(
      processSubmission(missingId, { database, executor: vi.fn() })
    ).rejects.toMatchObject({
      name: "SubmissionNotFoundError",
      code: "SUBMISSION_NOT_FOUND",
      retryable: false
    });
  });
});

function acceptedResult() {
  return {
    verdict: VERDICTS.ACCEPTED,
    passedTests: 2,
    totalTests: 2,
    runtimeMs: 10,
    memoryKb: null,
    message: null
  };
}

async function createQueuedSubmission() {
  const agent = request.agent(
    createApp({ enqueueSubmission: vi.fn().mockResolvedValue(undefined) })
  );
  await login(agent, "candidate@test.local");
  const started = await agent.post(`/api/assessments/${fixtureIds.assessment}/start`);
  const question = started.body.attempt.questions[0];
  const source = "print(int(input()) * 2)";
  const response = await agent
    .post(`/api/attempts/${started.body.attempt.id}/questions/${question.id}/submissions`)
    .set("Idempotency-Key", crypto.randomUUID())
    .send({ language: question.supportedLanguages[0], sourceCode: source });

  if (response.status !== 202) {
    throw new Error(`Submission setup failed with status ${response.status}`);
  }

  return {
    id: response.body.submission.id,
    language: question.supportedLanguages[0],
    source
  };
}

async function waitUntil(predicate, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Condition was not met within ${timeoutMs}ms`);
}
