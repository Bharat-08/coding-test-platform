import crypto from "node:crypto";

import { Queue } from "bullmq";
import Redis from "ioredis";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { closeQueue, enqueueSubmission } from "../src/queue.js";

const connection = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", {
  maxRetriesPerRequest: null
});
const inspector = new Queue("submissions", { connection });

describe("submission queue producer", () => {
  beforeEach(async () => {
    await inspector.drain(true);
  });

  afterEach(async () => {
    await inspector.drain(true);
  });

  afterAll(async () => {
    await closeQueue();
    await inspector.close();
    await connection.quit();
  });

  it("queues only the persisted submission identifier", async () => {
    const submissionId = crypto.randomUUID();

    await enqueueSubmission(submissionId);

    const job = await inspector.getJob(submissionId);
    expect(job.name).toBe("execute-code");
    expect(job.data).toEqual({ submissionId });
  });

  it("deduplicates repeated jobs by submission identifier", async () => {
    const submissionId = crypto.randomUUID();

    await enqueueSubmission(submissionId);
    await enqueueSubmission(submissionId);

    expect(await inspector.getWaitingCount()).toBe(1);
  });
});
