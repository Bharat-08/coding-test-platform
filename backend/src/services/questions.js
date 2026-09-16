export async function listQuestions(database, filters) {
  const offset = (filters.page - 1) * filters.pageSize;
  const result = await database.query(
    `WITH filtered_questions AS (
       SELECT q.*
       FROM questions q
       WHERE ($1 = '' OR q.title ILIKE '%' || $1 || '%')
         AND (
           $2 = 'all'
           OR ($2 = 'active' AND q.archived_at IS NULL)
           OR ($2 = 'archived' AND q.archived_at IS NOT NULL)
         )
         AND ($3::text IS NULL OR $3 = ANY(q.supported_languages))
     ), paged_questions AS (
       SELECT *
       FROM filtered_questions
       ORDER BY created_at DESC, id
       LIMIT $4 OFFSET $5
     ), totals AS (
       SELECT COUNT(*)::int AS total_items FROM filtered_questions
     )
     SELECT
       q.id,
       q.title,
       q.supported_languages,
       q.time_limit_ms,
       q.memory_limit_mb,
       q.max_submissions,
       q.created_at,
       q.updated_at,
       q.archived_at,
       totals.total_items,
       testcase_counts.sample_test_count,
       testcase_counts.hidden_test_count,
       EXISTS (
         SELECT 1
         FROM assessment_questions aq
         JOIN assessments a ON a.id = aq.assessment_id
         WHERE aq.question_id = q.id AND a.starts_at <= NOW()
       ) AS locked
     FROM totals
     LEFT JOIN paged_questions q ON TRUE
     LEFT JOIN LATERAL (
       SELECT
         COUNT(*) FILTER (WHERE tc.is_sample)::int AS sample_test_count,
         COUNT(*) FILTER (WHERE NOT tc.is_sample)::int AS hidden_test_count
       FROM test_cases tc
       WHERE tc.question_id = q.id
     ) testcase_counts ON TRUE
     ORDER BY q.created_at DESC, q.id
    `,
    [filters.search, filters.status, filters.language ?? null, filters.pageSize, offset]
  );
  const totalItems = result.rows[0]?.total_items ?? 0;

  return {
    questions: result.rows.filter(({ id }) => id).map(toQuestionSummary),
    pagination: {
      page: filters.page,
      pageSize: filters.pageSize,
      totalItems,
      totalPages: totalItems === 0 ? 0 : Math.ceil(totalItems / filters.pageSize)
    }
  };
}

export async function getQuestion(database, questionId) {
  const questionResult = await database.query(
    `SELECT
       q.id,
       q.title,
       q.description,
       q.supported_languages,
       q.time_limit_ms,
       q.memory_limit_mb,
       q.max_submissions,
       q.created_at,
       q.updated_at,
       q.archived_at,
       testcase_data.sample_test_count,
       testcase_data.hidden_test_count,
       testcase_data.test_cases,
       locking_assessment.id AS locking_assessment_id,
       locking_assessment.title AS locking_assessment_title,
       locking_assessment.starts_at AS locking_assessment_starts_at,
       locking_assessment.ends_at AS locking_assessment_ends_at,
       locking_assessment.id IS NOT NULL AS locked
     FROM questions q
     CROSS JOIN LATERAL (
       SELECT
         COUNT(*) FILTER (WHERE tc.is_sample)::int AS sample_test_count,
         COUNT(*) FILTER (WHERE NOT tc.is_sample)::int AS hidden_test_count,
         COALESCE(
           JSON_AGG(
             JSON_BUILD_OBJECT(
               'input', tc.input,
               'expected_output', tc.expected_output,
               'is_sample', tc.is_sample
             ) ORDER BY tc.position, tc.id
           ),
           '[]'::json
         ) AS test_cases
       FROM test_cases tc
       WHERE tc.question_id = q.id
     ) testcase_data
     LEFT JOIN LATERAL (
       SELECT a.id, a.title, a.starts_at, a.ends_at
       FROM assessment_questions aq
       JOIN assessments a ON a.id = aq.assessment_id
       WHERE aq.question_id = q.id AND a.starts_at <= clock_timestamp()
       ORDER BY a.starts_at DESC, a.id
       LIMIT 1
     ) locking_assessment ON TRUE
     WHERE q.id = $1`,
    [questionId]
  );
  const row = questionResult.rows[0];
  if (!row) return null;
  return toQuestionDetail(row, row.test_cases);
}

export async function createQuestion(database, _adminId, payload) {
  return database.withTransaction(async (client) => {
    const questionId = await insertQuestion(client, payload);
    return getQuestion(client, questionId);
  });
}

export async function replaceQuestion(database, questionId, payload) {
  return database.withTransaction(async (client) => {
    await lockLinkedAssessments(client, questionId);
    await lockQuestion(client, questionId);
    const lockingAssessment = await findStartedAssessment(client, questionId);
    if (lockingAssessment) {
      throw domainError("QUESTION_LOCKED");
    }

    await client.query(
      `UPDATE questions
       SET title = $2,
           description = $3,
           supported_languages = $4,
           time_limit_ms = $5,
           memory_limit_mb = $6,
           max_submissions = $7,
           updated_at = NOW()
       WHERE id = $1`,
      [
        questionId,
        payload.title,
        payload.description,
        payload.supportedLanguages,
        payload.timeLimitMs,
        payload.memoryLimitMb,
        payload.maxSubmissions
      ]
    );
    await client.query("DELETE FROM test_cases WHERE question_id = $1", [questionId]);
    await insertTestCases(client, questionId, payload.testCases);

    return getQuestion(client, questionId);
  });
}

export async function duplicateQuestion(database, questionId) {
  return database.withTransaction(async (client) => {
    const sourceResult = await client.query(
      `SELECT id, title, description, supported_languages,
              time_limit_ms, memory_limit_mb, max_submissions
       FROM questions
       WHERE id = $1
       FOR SHARE`,
      [questionId]
    );
    const source = sourceResult.rows[0];
    if (!source) throw domainError("QUESTION_NOT_FOUND");

    const testCasesResult = await client.query(
      `SELECT input, expected_output, is_sample
       FROM test_cases
       WHERE question_id = $1
       ORDER BY position, id`,
      [questionId]
    );
    const suffix = " (Copy)";
    const copyId = await insertQuestion(client, {
      title: `${source.title.slice(0, 200 - suffix.length)}${suffix}`,
      description: source.description,
      supportedLanguages: source.supported_languages,
      timeLimitMs: source.time_limit_ms,
      memoryLimitMb: source.memory_limit_mb,
      maxSubmissions: source.max_submissions,
      testCases: testCasesResult.rows.map((testCase) => ({
        input: testCase.input,
        expectedOutput: testCase.expected_output,
        isSample: testCase.is_sample
      }))
    });

    return getQuestion(client, copyId);
  });
}

export async function setQuestionArchived(
  database,
  questionId,
  adminId,
  archived
) {
  return database.withTransaction(async (client) => {
    await lockLinkedAssessments(client, questionId);
    const question = await lockQuestion(client, questionId);
    if (Boolean(question.archived_at) === archived) {
      return getQuestion(client, questionId);
    }

    const activeAssessment = await findActiveAssessment(client, questionId);
    if (activeAssessment) {
      throw domainError("QUESTION_IN_ACTIVE_ASSESSMENT");
    }

    await client.query(
      `UPDATE questions
       SET archived_at = CASE WHEN $3 THEN NOW() ELSE NULL END,
           archived_by = CASE WHEN $3 THEN $2::uuid ELSE NULL END,
           updated_at = NOW()
       WHERE id = $1`,
      [questionId, adminId, archived]
    );

    return getQuestion(client, questionId);
  });
}

async function insertQuestion(client, payload) {
  const inserted = await client.query(
    `INSERT INTO questions (
       title, description, supported_languages,
       time_limit_ms, memory_limit_mb, max_submissions
     ) VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [
      payload.title,
      payload.description,
      payload.supportedLanguages,
      payload.timeLimitMs,
      payload.memoryLimitMb,
      payload.maxSubmissions
    ]
  );
  const questionId = inserted.rows[0].id;
  await insertTestCases(client, questionId, payload.testCases);
  return questionId;
}

async function insertTestCases(client, questionId, testCases) {
  for (const [position, testCase] of testCases.entries()) {
    await client.query(
      `INSERT INTO test_cases (
         question_id, input, expected_output, is_sample, position
       ) VALUES ($1, $2, $3, $4, $5)`,
      [
        questionId,
        testCase.input,
        testCase.expectedOutput,
        testCase.isSample,
        position
      ]
    );
  }
}

async function lockQuestion(client, questionId) {
  const result = await client.query(
    "SELECT id, archived_at FROM questions WHERE id = $1 FOR UPDATE",
    [questionId]
  );
  if (!result.rows[0]) throw domainError("QUESTION_NOT_FOUND");
  return result.rows[0];
}

async function lockLinkedAssessments(client, questionId) {
  await client.query(
    `SELECT a.id
     FROM assessment_questions aq
     JOIN assessments a ON a.id = aq.assessment_id
     WHERE aq.question_id = $1
     ORDER BY a.id
     FOR UPDATE OF a`,
    [questionId]
  );
}

async function findStartedAssessment(client, questionId) {
  const result = await client.query(
    `SELECT a.id
     FROM assessment_questions aq
     JOIN assessments a ON a.id = aq.assessment_id
     WHERE aq.question_id = $1 AND a.starts_at <= clock_timestamp()
     LIMIT 1`,
    [questionId]
  );
  return result.rows[0] ?? null;
}

async function findActiveAssessment(client, questionId) {
  const result = await client.query(
    `SELECT a.id
     FROM assessment_questions aq
     JOIN assessments a ON a.id = aq.assessment_id
     WHERE aq.question_id = $1
       AND a.starts_at <= clock_timestamp()
       AND a.ends_at > clock_timestamp()
     LIMIT 1`,
    [questionId]
  );
  return result.rows[0] ?? null;
}

function domainError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function toQuestionSummary(row) {
  return {
    id: row.id,
    title: row.title,
    supportedLanguages: row.supported_languages,
    timeLimitMs: row.time_limit_ms,
    memoryLimitMb: row.memory_limit_mb,
    maxSubmissions: row.max_submissions,
    status: row.archived_at ? "ARCHIVED" : "ACTIVE",
    locked: row.locked,
    sampleTestCount: row.sample_test_count,
    hiddenTestCount: row.hidden_test_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function toQuestionDetail(row, testCaseRows) {
  return {
    ...toQuestionSummary(row),
    description: row.description,
    testCases: testCaseRows.map((testCase) => ({
      input: testCase.input,
      expectedOutput: testCase.expected_output,
      isSample: testCase.is_sample
    })),
    lockingAssessment: row.locking_assessment_id
      ? {
          id: row.locking_assessment_id,
          title: row.locking_assessment_title,
          startsAt: row.locking_assessment_starts_at,
          endsAt: row.locking_assessment_ends_at
        }
      : null
  };
}
