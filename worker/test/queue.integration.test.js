import crypto from "node:crypto";

import { Queue } from "bullmq";
import Redis from "ioredis";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../../backend/src/app.js";
import { query } from "../../backend/src/db.js";
import { fixtureIds, login, resetFixtures } from "../../backend/test/helpers.js";
import { createSubmissionWorker } from "../src/worker.js";

describe("submission queue worker", () => {
  const cleanupTasks = [];

  beforeEach(async () => {
    await resetFixtures();
  });

  afterEach(async () => {
    const failures = [];
    for (const cleanup of cleanupTasks.splice(0).reverse()) {
      try {
        await cleanup();
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, "Queue integration cleanup failed");
    }
  });

  it("consumes a queued submission and persists a real Docker verdict", async () => {
    const submission = await createRunnableSubmission();
    const queueName = `submissions-integration-${crypto.randomUUID()}`;
    const workerConnection = redisConnection();
    const queueConnection = redisConnection();
    const worker = createSubmissionWorker({ queueName, connection: workerConnection });
    const queue = new Queue(queueName, { connection: queueConnection });
    registerQueueResources(queue, [worker], [queueConnection, workerConnection]);
    await worker.waitUntilReady();

    await queue.add("execute-code", { submissionId: submission.id }, { jobId: submission.id });

    const stored = await waitForSubmission(submission.id);
    expect(stored.status).toBe("ACCEPTED");
    expect(stored.verdict).toBe("ACCEPTED");
    expect(stored.passed_tests).toBe(2);
    expect(stored.total_tests).toBe(2);
  }, 20_000);

  it("persists an accepted verdict for a queued C++ submission", async () => {
    const submission = await createRunnableSubmission("cpp");
    const queueName = `submissions-cpp-${crypto.randomUUID()}`;
    const workerConnection = redisConnection();
    const queueConnection = redisConnection();
    const worker = createSubmissionWorker({ queueName, connection: workerConnection });
    const queue = new Queue(queueName, { connection: queueConnection });
    registerQueueResources(queue, [worker], [queueConnection, workerConnection]);
    await worker.waitUntilReady();

    await queue.add("execute-code", { submissionId: submission.id }, { jobId: submission.id });

    const stored = await waitForSubmission(submission.id);
    expect(stored).toEqual(
      expect.objectContaining({
        status: "ACCEPTED",
        verdict: "ACCEPTED",
        passed_tests: 2,
        total_tests: 2
      })
    );
  }, 20_000);

  it("lets two workers consume distinct jobs without duplicate processing", async () => {
    const queueName = `submissions-workers-${crypto.randomUUID()}`;
    const queueConnection = redisConnection();
    const workerOneConnection = redisConnection();
    const workerTwoConnection = redisConnection();
    const queue = new Queue(queueName, { connection: queueConnection });
    const processed = [];
    const processor = (workerName) => async (submissionId) => {
      processed.push({ submissionId, workerName });
      await new Promise((resolve) => setTimeout(resolve, 100));
      return { submissionId };
    };
    const workerOne = createSubmissionWorker({
      queueName,
      connection: workerOneConnection,
      processor: processor("one")
    });
    const workerTwo = createSubmissionWorker({
      queueName,
      connection: workerTwoConnection,
      processor: processor("two")
    });
    registerQueueResources(
      queue,
      [workerOne, workerTwo],
      [queueConnection, workerOneConnection, workerTwoConnection]
    );
    await Promise.all([workerOne.waitUntilReady(), workerTwo.waitUntilReady()]);

    const submissionIds = Array.from({ length: 4 }, () => crypto.randomUUID());
    await queue.addBulk(
      submissionIds.map((submissionId) => ({
        name: "execute-code",
        data: { submissionId },
        opts: { jobId: submissionId }
      }))
    );
    await waitUntil(async () => (await queue.getJobCounts("completed")).completed === 4);

    expect(processed.map(({ submissionId }) => submissionId).sort()).toEqual(
      [...submissionIds].sort()
    );
    expect(new Set(processed.map(({ workerName }) => workerName)).size).toBe(2);
  });

  it("does not retry a job for a missing submission", async () => {
    const queueName = `submissions-missing-${crypto.randomUUID()}`;
    const workerConnection = redisConnection();
    const queueConnection = redisConnection();
    const worker = createSubmissionWorker({ queueName, connection: workerConnection });
    const queue = new Queue(queueName, { connection: queueConnection });
    registerQueueResources(queue, [worker], [queueConnection, workerConnection]);
    await worker.waitUntilReady();

    const job = await queue.add(
      "execute-code",
      { submissionId: crypto.randomUUID() },
      { attempts: 3, backoff: { type: "fixed", delay: 10 } }
    );
    await waitUntil(async () => (await queue.getJobCounts("failed")).failed === 1);
    const failedJob = await queue.getJob(job.id);

    expect(failedJob.attemptsMade).toBe(1);
    expect(failedJob.failedReason).toContain("was not found");
  });

  it("rejects a malformed submission identifier without executing or retrying", async () => {
    const queueName = `submissions-invalid-${crypto.randomUUID()}`;
    const workerConnection = redisConnection();
    const queueConnection = redisConnection();
    const processor = vi.fn();
    const worker = createSubmissionWorker({ queueName, connection: workerConnection, processor });
    const queue = new Queue(queueName, { connection: queueConnection });
    registerQueueResources(queue, [worker], [queueConnection, workerConnection]);
    await worker.waitUntilReady();

    const job = await queue.add(
      "execute-code",
      { submissionId: "not-a-uuid" },
      { attempts: 3 }
    );
    await waitUntil(async () => (await queue.getJobCounts("failed")).failed === 1);
    const failedJob = await queue.getJob(job.id);

    expect(processor).not.toHaveBeenCalled();
    expect(failedJob.attemptsMade).toBe(1);
    expect(failedJob.failedReason).toContain("invalid submissionId");
  });

  it("reclaims a running submission when BullMQ redelivers a stalled job", async () => {
    const queueName = `submissions-stalled-${crypto.randomUUID()}`;
    const queueConnection = redisConnection();
    const firstConnection = redisConnection();
    const secondConnection = redisConnection();
    const queue = new Queue(queueName, { connection: queueConnection });
    let signalFirstStarted;
    const firstStarted = new Promise((resolve) => {
      signalFirstStarted = resolve;
    });
    const firstWorker = createSubmissionWorker({
      queueName,
      connection: firstConnection,
      processor: async () => {
        signalFirstStarted();
        await new Promise(() => {});
      },
      lockDuration: 100,
      stalledInterval: 50
    });
    registerQueueResources(
      queue,
      [firstWorker],
      [queueConnection, firstConnection, secondConnection]
    );
    await firstWorker.waitUntilReady();
    const submissionId = crypto.randomUUID();
    await queue.add("execute-code", { submissionId });
    await firstStarted;
    await firstWorker.close(true);

    const recoveryOptions = [];
    const secondWorker = createSubmissionWorker({
      queueName,
      connection: secondConnection,
      processor: async (_submissionId, options) => {
        recoveryOptions.push(options);
        return { submissionId };
      },
      lockDuration: 100,
      stalledInterval: 50
    });
    cleanupTasks.push(() => secondWorker.close());
    await secondWorker.waitUntilReady();
    await waitUntil(async () => (await queue.getJobCounts("completed")).completed === 1);

    expect(recoveryOptions).toEqual([
      {
        allowRunning: true,
        claimToken: expect.stringMatching(/^[0-9a-f-]{36}$/)
      }
    ]);
  });

  function registerQueueResources(queue, workers, connections) {
    cleanupTasks.push(async () => {
      await Promise.all(workers.map((worker) => worker.close()));
      await queue.obliterate({ force: true });
      await queue.close();
      await Promise.all(connections.map((connection) => connection.quit()));
    });
  }
});

function redisConnection() {
  return new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", {
    maxRetriesPerRequest: null
  });
}

async function createRunnableSubmission(language = "python") {
  const agent = request.agent(
    createApp({ enqueueSubmission: vi.fn().mockResolvedValue(undefined) })
  );
  await login(agent, "candidate@test.local");
  if (language === "cpp") {
    await query(
      "UPDATE questions SET supported_languages = ARRAY['python', 'cpp'] WHERE id IN ($1, $2)",
      [fixtureIds.questionOne, fixtureIds.questionTwo]
    );
  }
  const started = await agent.post(`/api/assessments/${fixtureIds.assessment}/start`);
  const question = started.body.attempt.questions[0];
  const isDouble = question.id === fixtureIds.questionOne;
  const source = language === "cpp"
    ? [
        "#include <iostream>",
        "int main() {",
        "  long long number;",
        "  std::cin >> number;",
        `  std::cout << ${isDouble ? "number * 2" : "number * number"} << '\\n';`,
        "}"
      ].join("\n")
    : isDouble
      ? "print(int(input()) * 2)"
      : "print(int(input()) ** 2)";
  await query(
    `UPDATE test_cases
     SET expected_output = CASE input WHEN '-2\n' THEN '-4\n' WHEN '-3\n' THEN '9\n' ELSE expected_output END
     WHERE question_id = $1`,
    [question.id]
  );
  const response = await agent
    .post(`/api/attempts/${started.body.attempt.id}/questions/${question.id}/submissions`)
    .set("Idempotency-Key", crypto.randomUUID())
    .send({ language, sourceCode: source });

  if (response.status !== 202) {
    throw new Error(`Submission setup failed with status ${response.status}`);
  }

  return response.body.submission;
}

async function waitForSubmission(submissionId) {
  let latest;
  await waitUntil(async () => {
    const result = await query(
      `SELECT status, verdict, passed_tests, total_tests
       FROM submissions WHERE id = $1`,
      [submissionId]
    );
    latest = result.rows[0];
    return latest && !["QUEUED", "RUNNING"].includes(latest.status);
  });
  return latest;
}

async function waitUntil(predicate, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Condition was not met within ${timeoutMs}ms`);
}
