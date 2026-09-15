import { isRunnableLanguage, RUNNABLE_LANGUAGES } from "../languages.js";

export async function startOrLoadAttempt(database, assessmentId, candidateId) {
  return database.withTransaction(async (client) => {
    const existing = await client.query(
      `SELECT id FROM attempts
       WHERE assessment_id = $1 AND candidate_id = $2`,
      [assessmentId, candidateId]
    );

    if (existing.rows[0]) {
      return {
        created: false,
        attempt: await loadAttempt(client, existing.rows[0].id, candidateId)
      };
    }

    const assessmentResult = await client.query(
      `SELECT id, duration_minutes, questions_per_candidate, ends_at
       FROM assessments
       WHERE id = $1 AND starts_at <= NOW() AND ends_at > NOW()
       FOR UPDATE`,
      [assessmentId]
    );
    const assessment = assessmentResult.rows[0];

    if (!assessment) {
      const error = new Error("Assessment is not active");
      error.code = "ASSESSMENT_NOT_ACTIVE";
      throw error;
    }

    const questionResult = await client.query(
      `SELECT aq.question_id
       FROM assessment_questions aq
       JOIN questions q ON q.id = aq.question_id
       WHERE aq.assessment_id = $1
         AND q.archived_at IS NULL
         AND q.supported_languages && $3::text[]
       ORDER BY random()
       LIMIT $2`,
      [assessmentId, assessment.questions_per_candidate, RUNNABLE_LANGUAGES]
    );

    if (questionResult.rows.length < assessment.questions_per_candidate) {
      const error = new Error("Assessment question pool is too small");
      error.code = "QUESTION_POOL_TOO_SMALL";
      throw error;
    }

    const attemptResult = await client.query(
      `INSERT INTO attempts (
         assessment_id, candidate_id, expires_at
       ) VALUES (
         $1,
         $2,
         LEAST($3::timestamptz, NOW() + ($4 * INTERVAL '1 minute'))
       )
       RETURNING id`,
      [assessmentId, candidateId, assessment.ends_at, assessment.duration_minutes]
    );
    const attemptId = attemptResult.rows[0].id;

    for (const [position, row] of questionResult.rows.entries()) {
      await client.query(
        `INSERT INTO attempt_questions (attempt_id, question_id, position)
         VALUES ($1, $2, $3)`,
        [attemptId, row.question_id, position]
      );
    }

    return { created: true, attempt: await loadAttempt(client, attemptId, candidateId) };
  });
}

export async function loadAttempt(client, attemptId, candidateId) {
  const attemptResult = await client.query(
    `SELECT id, assessment_id, started_at, expires_at, submitted_at
     FROM attempts WHERE id = $1 AND candidate_id = $2`,
    [attemptId, candidateId]
  );
  const attempt = attemptResult.rows[0];
  if (!attempt) return null;

  const questionsResult = await client.query(
    `SELECT
       q.id,
       q.title,
       q.description,
       q.supported_languages,
       q.time_limit_ms,
       q.memory_limit_mb,
       aq.position
     FROM attempt_questions aq
     JOIN questions q ON q.id = aq.question_id
     WHERE aq.attempt_id = $1
     ORDER BY aq.position`,
    [attemptId]
  );
  const submissionsResult = await client.query(
    `SELECT DISTINCT ON (question_id)
       id, question_id, status, verdict, attempt_number, passed_tests,
       total_tests, runtime_ms, memory_kb, message,
       created_at, started_at, completed_at
     FROM submissions
     WHERE attempt_id = $1 AND candidate_id = $2
     ORDER BY question_id, created_at DESC, id DESC`,
    [attemptId, candidateId]
  );
  const latestSubmissions = new Map(
    submissionsResult.rows.map((submission) => [
      submission.question_id,
      toPublicSubmission(submission)
    ])
  );

  const questions = [];
  for (const question of questionsResult.rows) {
    const samples = await client.query(
      `SELECT input, expected_output, is_sample
       FROM test_cases
       WHERE question_id = $1 AND is_sample = TRUE
       ORDER BY position`,
      [question.id]
    );

    questions.push({
      id: question.id,
      title: question.title,
      description: question.description,
      supportedLanguages: question.supported_languages.filter(isRunnableLanguage),
      timeLimitMs: question.time_limit_ms,
      memoryLimitMb: question.memory_limit_mb,
      testCases: samples.rows.map((sample) => ({
        input: sample.input,
        expectedOutput: sample.expected_output,
        isSample: sample.is_sample
      })),
      latestSubmission: latestSubmissions.get(question.id) ?? null
    });
  }

  return {
    id: attempt.id,
    assessmentId: attempt.assessment_id,
    startedAt: attempt.started_at,
    expiresAt: attempt.expires_at,
    submittedAt: attempt.submitted_at,
    questions
  };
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
