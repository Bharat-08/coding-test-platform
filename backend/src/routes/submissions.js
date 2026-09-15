import { Router } from "express";
import { z } from "zod";

import { isRunnableLanguage } from "../languages.js";

const submissionSchema = z.object({
  language: z.string().min(1),
  sourceCode: z.string().min(1)
});
const idempotencySchema = z.string().uuid();

const policyStatus = {
  ATTEMPT_NOT_FOUND: 404,
  QUESTION_NOT_ASSIGNED: 404,
  ASSESSMENT_EXPIRED: 409,
  ATTEMPT_SUBMITTED: 409,
  UNSUPPORTED_LANGUAGE: 400,
  SOURCE_TOO_LARGE: 400,
  SUBMISSION_IN_PROGRESS: 409,
  SUBMISSION_COOLDOWN: 429,
  ATTEMPT_LIMIT_REACHED: 429
};

export function createSubmissionsRouter({ database, requireUser, enqueueSubmission }) {
  const router = Router();
  router.use(requireUser);

  router.post(
    "/attempts/:attemptId/questions/:questionId/submissions",
    async (request, response, next) => {
      if (request.user.role !== "CANDIDATE") {
        return response.status(403).json({ code: "FORBIDDEN" });
      }

      const parsed = submissionSchema.safeParse(request.body);
      const key = idempotencySchema.safeParse(request.get("Idempotency-Key"));
      if (!parsed.success || !key.success) {
        return response.status(400).json({ code: "VALIDATION_ERROR" });
      }

      if (Buffer.byteLength(parsed.data.sourceCode, "utf8") > 65_536) {
        return response.status(400).json({ code: "SOURCE_TOO_LARGE" });
      }

      try {
        const result = await createSubmission(database, {
          candidateId: request.user.id,
          attemptId: request.params.attemptId,
          questionId: request.params.questionId,
          idempotencyKey: key.data,
          language: parsed.data.language,
          sourceCode: parsed.data.sourceCode
        });

        if (result.created) {
          try {
            await enqueueSubmission(result.submission.id);
          } catch (error) {
            await database.query(
              `UPDATE submissions
               SET status = 'INTERNAL_ERROR', verdict = 'INTERNAL_ERROR',
                   message = 'Unable to queue submission', completed_at = NOW()
               WHERE id = $1 AND status = 'QUEUED'`,
              [result.submission.id]
            );
            return response.status(503).json({ code: "QUEUE_UNAVAILABLE" });
          }
        }

        return response.status(202).json({ submission: result.submission });
      } catch (error) {
        if (policyStatus[error.code]) {
          const body = { code: error.code };
          if (error.retryAfterSeconds) {
            body.retryAfterSeconds = error.retryAfterSeconds;
          }
          return response.status(policyStatus[error.code]).json(body);
        }
        return next(error);
      }
    }
  );

  router.get("/submissions/:submissionId", async (request, response, next) => {
    try {
      const result = await database.query(
        `SELECT id, status, verdict, attempt_number, passed_tests,
                total_tests, runtime_ms, memory_kb, message,
                created_at, started_at, completed_at
         FROM submissions
         WHERE id = $1 AND candidate_id = $2`,
        [request.params.submissionId, request.user.id]
      );

      if (!result.rows[0]) {
        return response.status(404).json({ code: "SUBMISSION_NOT_FOUND" });
      }

      return response.json({ submission: toPublicSubmission(result.rows[0]) });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

async function createSubmission(database, input) {
  return database.withTransaction(async (client) => {
    const fastExisting = await findExisting(client, input.candidateId, input.idempotencyKey);
    if (fastExisting) {
      return { created: false, submission: toPublicSubmission(fastExisting) };
    }

    const attemptResult = await client.query(
      `SELECT id, expires_at, submitted_at
       FROM attempts
       WHERE id = $1 AND candidate_id = $2
       FOR UPDATE`,
      [input.attemptId, input.candidateId]
    );
    const attempt = attemptResult.rows[0];
    if (!attempt) throw policyError("ATTEMPT_NOT_FOUND");

    const existing = await findExisting(client, input.candidateId, input.idempotencyKey);
    if (existing) {
      return { created: false, submission: toPublicSubmission(existing) };
    }

    if (attempt.submitted_at) throw policyError("ATTEMPT_SUBMITTED");
    if (new Date(attempt.expires_at) <= new Date()) {
      throw policyError("ASSESSMENT_EXPIRED");
    }

    const questionResult = await client.query(
      `SELECT q.supported_languages, q.max_submissions
       FROM attempt_questions aq
       JOIN questions q ON q.id = aq.question_id
       WHERE aq.attempt_id = $1 AND aq.question_id = $2`,
      [input.attemptId, input.questionId]
    );
    const question = questionResult.rows[0];
    if (!question) throw policyError("QUESTION_NOT_ASSIGNED");
    if (
      !question.supported_languages.includes(input.language) ||
      !isRunnableLanguage(input.language)
    ) {
      throw policyError("UNSUPPORTED_LANGUAGE");
    }

    const historyResult = await client.query(
      `SELECT
         COUNT(*)::integer AS submission_count,
         MAX(created_at) AS latest_created_at,
         BOOL_OR(status IN ('QUEUED', 'RUNNING')) AS has_active
       FROM submissions
       WHERE attempt_id = $1 AND question_id = $2`,
      [input.attemptId, input.questionId]
    );
    const history = historyResult.rows[0];

    if (history.has_active) throw policyError("SUBMISSION_IN_PROGRESS");
    if (history.submission_count >= question.max_submissions) {
      throw policyError("ATTEMPT_LIMIT_REACHED");
    }

    if (history.latest_created_at) {
      const elapsedMs = Date.now() - new Date(history.latest_created_at).getTime();
      if (elapsedMs < 5000) {
        const error = policyError("SUBMISSION_COOLDOWN");
        error.retryAfterSeconds = Math.ceil((5000 - elapsedMs) / 1000);
        throw error;
      }
    }

    const inserted = await client.query(
      `INSERT INTO submissions (
         candidate_id, attempt_id, question_id, idempotency_key,
         language, source_code, status, attempt_number
       ) VALUES ($1, $2, $3, $4, $5, $6, 'QUEUED', $7)
       RETURNING *`,
      [
        input.candidateId,
        input.attemptId,
        input.questionId,
        input.idempotencyKey,
        input.language,
        input.sourceCode,
        history.submission_count + 1
      ]
    );

    return { created: true, submission: toPublicSubmission(inserted.rows[0]) };
  });
}

async function findExisting(client, candidateId, idempotencyKey) {
  const result = await client.query(
    `SELECT * FROM submissions
     WHERE candidate_id = $1 AND idempotency_key = $2`,
    [candidateId, idempotencyKey]
  );
  return result.rows[0];
}

function policyError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function toPublicSubmission(row) {
  return {
    id: row.id,
    status: row.status,
    verdict: row.verdict,
    attemptNumber: row.attempt_number,
    passedTests: row.passed_tests,
    totalTests: row.total_tests,
    runtimeMs: row.runtime_ms,
    memoryKb: row.memory_kb,
    message: row.message,
    createdAt: row.created_at,
    startedAt: row.started_at,
    completedAt: row.completed_at
  };
}
