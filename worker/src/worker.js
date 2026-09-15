import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

import { UnrecoverableError, Worker } from "bullmq";
import Redis from "ioredis";

import { closePool } from "../../backend/src/db.js";
import { processSubmission } from "./process-submission.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createSubmissionWorker({
  queueName = "submissions",
  connection,
  processor = processSubmission,
  concurrency = 1,
  lockDuration = 120_000,
  stalledInterval = 30_000,
  maxStalledCount = 1
} = {}) {
  if (!connection) {
    throw new TypeError("A Redis connection is required");
  }

  return new Worker(
    queueName,
    async (job) => {
      const submissionId = job.data?.submissionId;
      if (typeof submissionId !== "string" || !UUID_PATTERN.test(submissionId)) {
        throw new UnrecoverableError("Job has an invalid submissionId");
      }

      try {
        return await processor(submissionId, {
          allowRunning: job.attemptsStarted > 1,
          claimToken: crypto.randomUUID()
        });
      } catch (error) {
        if (error?.retryable === false) {
          throw new UnrecoverableError(error.message);
        }
        throw error;
      }
    },
    {
      connection,
      concurrency,
      lockDuration,
      stalledInterval,
      maxStalledCount
    }
  );
}

export function createWorkerConnection() {
  return new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", {
    maxRetriesPerRequest: null
  });
}

async function startWorker() {
  const connection = createWorkerConnection();
  const worker = createSubmissionWorker({ connection });
  let shuttingDown = false;

  worker.on("completed", (job, result) => {
    console.log(`Submission job ${job.id} completed with ${result?.verdict ?? "no verdict"}`);
  });
  worker.on("failed", (job, error) => {
    console.error(`Submission job ${job?.id ?? "unknown"} failed: ${error.message}`);
  });
  worker.on("error", (error) => {
    console.error("Submission worker error", error);
  });

  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}; closing submission worker`);

    await closeWorkerResources(worker, connection);
  }

  const requestShutdown = (signal) => {
    shutdown(signal).catch((error) => {
      console.error("Submission worker failed to shut down cleanly", error);
      process.exitCode = 1;
    });
  };
  process.once("SIGINT", () => requestShutdown("SIGINT"));
  process.once("SIGTERM", () => requestShutdown("SIGTERM"));

  try {
    await worker.waitUntilReady();
    console.log("Submission worker is ready");
  } catch (error) {
    await closeWorkerResources(worker, connection).catch((cleanupError) => {
      console.error("Submission worker startup cleanup failed", cleanupError);
    });
    throw error;
  }
}

async function closeWorkerResources(worker, connection) {
  const workerResults = await Promise.allSettled([worker.close()]);
  const connectionResults = await Promise.allSettled([
    connection.quit(),
    closePool()
  ]);
  const failures = [...workerResults, ...connectionResults]
    .filter((result) => result.status === "rejected")
    .map((result) => result.reason);

  if (failures.length > 0) {
    throw new AggregateError(failures, "One or more worker resources failed to close");
  }
}

const isMainModule = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMainModule) {
  startWorker().catch((error) => {
    console.error("Submission worker failed to start", error);
    process.exitCode = 1;
  });
}
