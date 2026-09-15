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
       testcase_counts.sample_test_count,
       testcase_counts.hidden_test_count,
       locking_assessment.id AS locking_assessment_id,
       locking_assessment.title AS locking_assessment_title,
       locking_assessment.starts_at AS locking_assessment_starts_at,
       locking_assessment.ends_at AS locking_assessment_ends_at,
       locking_assessment.id IS NOT NULL AS locked
     FROM questions q
     CROSS JOIN LATERAL (
       SELECT
         COUNT(*) FILTER (WHERE tc.is_sample)::int AS sample_test_count,
         COUNT(*) FILTER (WHERE NOT tc.is_sample)::int AS hidden_test_count
       FROM test_cases tc
       WHERE tc.question_id = q.id
     ) testcase_counts
     LEFT JOIN LATERAL (
       SELECT a.id, a.title, a.starts_at, a.ends_at
       FROM assessment_questions aq
       JOIN assessments a ON a.id = aq.assessment_id
       WHERE aq.question_id = q.id AND a.starts_at <= NOW()
       ORDER BY a.starts_at DESC, a.id
       LIMIT 1
     ) locking_assessment ON TRUE
     WHERE q.id = $1`,
    [questionId]
  );
  const row = questionResult.rows[0];
  if (!row) return null;

  const testCasesResult = await database.query(
    `SELECT input, expected_output, is_sample
     FROM test_cases
     WHERE question_id = $1
     ORDER BY position, id`,
    [questionId]
  );

  return toQuestionDetail(row, testCasesResult.rows);
}

export async function createQuestion(database, _adminId, payload) {
  return database.withTransaction(async (client) => {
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

    for (const [position, testCase] of payload.testCases.entries()) {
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

    return getQuestion(client, questionId);
  });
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
