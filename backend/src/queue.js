import { Queue } from "bullmq";
import Redis from "ioredis";

let connection;
let submissionQueue;

function getQueue() {
  if (!submissionQueue) {
    connection = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379", {
      maxRetriesPerRequest: null
    });
    submissionQueue = new Queue("submissions", { connection });
  }
  return submissionQueue;
}

export async function enqueueSubmission(submissionId) {
  await getQueue().add(
    "execute-code",
    { submissionId },
    {
      jobId: submissionId,
      attempts: 2,
      backoff: { type: "exponential", delay: 1000 },
      removeOnComplete: 100,
      removeOnFail: 500
    }
  );
}

export async function closeQueue() {
  await submissionQueue?.close();
  await connection?.quit();
  submissionQueue = undefined;
  connection = undefined;
}

