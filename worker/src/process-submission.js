import crypto from "node:crypto";

import * as defaultDatabase from "../../backend/src/db.js";
import { VERDICTS } from "./evaluator.js";
import { executeSubmission } from "./executor.js";

const TERMINAL_VERDICTS = new Set(Object.values(VERDICTS));
const INTERNAL_ERROR_MESSAGE = "Execution failed unexpectedly";

export class SubmissionNotFoundError extends Error {
  constructor(submissionId) {
    super(`Submission ${submissionId} was not found`);
    this.name = "SubmissionNotFoundError";
    this.code = "SUBMISSION_NOT_FOUND";
    this.retryable = false;
  }
}

export async function processSubmission(
  submissionId,
  {
    database = defaultDatabase,
    executor = executeSubmission,
    allowRunning = false,
    claimToken = crypto.randomUUID()
  } = {}
) {
  const claimed = await claimSubmission(database, submissionId, allowRunning, claimToken);

  if (!claimed) {
    const existing = await database.query(
      "SELECT status FROM submissions WHERE id = $1",
      [submissionId]
    );

    if (existing.rowCount === 0) {
      throw new SubmissionNotFoundError(submissionId);
    }

    return {
      skipped: true,
      status: existing.rows[0].status,
      submissionId
    };
  }

  let executionInput;
  let executionResult;
  try {
    executionInput = await loadExecutionInput(database, claimed);
    executionResult = await executor(executionInput);
    validateExecutionResult(executionResult);
  } catch (_error) {
    executionResult = {
      verdict: VERDICTS.INTERNAL_ERROR,
      passedTests: 0,
      totalTests: executionInput?.tests.length ?? null,
      runtimeMs: null,
      memoryKb: null,
      message: INTERNAL_ERROR_MESSAGE
    };
  }

  await storeResult(database, submissionId, claimToken, executionResult);
  return {
    ...executionResult,
    skipped: false,
    submissionId
  };
}

async function claimSubmission(database, submissionId, allowRunning, claimToken) {
  const result = await database.query(
    `UPDATE submissions
     SET status = 'RUNNING', started_at = NOW(), execution_token = $3
     WHERE id = $1
       AND (status = 'QUEUED' OR ($2::boolean AND status = 'RUNNING'))
     RETURNING id, question_id, source_code, language`,
    [submissionId, allowRunning, claimToken]
  );

  return result.rows[0] ?? null;
}

async function loadExecutionInput(database, submission) {
  const [question, testCases] = await Promise.all([
    database.query(
      `SELECT time_limit_ms, memory_limit_mb
       FROM questions WHERE id = $1`,
      [submission.question_id]
    ),
    database.query(
      `SELECT input, expected_output
       FROM test_cases
       WHERE question_id = $1
       ORDER BY position, id`,
      [submission.question_id]
    )
  ]);

  if (question.rowCount !== 1 || testCases.rowCount === 0) {
    throw new Error("Submission execution data is incomplete");
  }

  return {
    source: submission.source_code,
    language: submission.language,
    timeLimitMs: question.rows[0].time_limit_ms,
    memoryLimitMb: question.rows[0].memory_limit_mb,
    tests: testCases.rows.map((testCase) => ({
      input: testCase.input,
      expectedOutput: testCase.expected_output
    }))
  };
}

function validateExecutionResult(result) {
  if (!result || !TERMINAL_VERDICTS.has(result.verdict)) {
    throw new TypeError("Executor returned an invalid verdict");
  }
}

async function storeResult(database, submissionId, claimToken, result) {
  const stored = await database.query(
    `UPDATE submissions
     SET status = $2,
         verdict = $2,
         passed_tests = $3,
         total_tests = $4,
         runtime_ms = $5,
         memory_kb = $6,
         message = $7,
         completed_at = NOW(),
         execution_token = NULL
     WHERE id = $1 AND status = 'RUNNING' AND execution_token = $8`,
    [
      submissionId,
      result.verdict,
      result.passedTests ?? null,
      result.totalTests ?? null,
      result.runtimeMs ?? null,
      result.memoryKb ?? null,
      result.message?.slice(0, 4096) ?? null,
      claimToken
    ]
  );

  if (stored.rowCount !== 1) {
    throw new Error(`Could not persist terminal result for submission ${submissionId}`);
  }
}
