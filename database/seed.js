import bcrypt from "bcryptjs";

import { closePool, withTransaction } from "../backend/src/db.js";
import { migrate } from "./migrate.js";

const ids = {
  admin: "00000000-0000-4000-8000-000000000001",
  candidate: "00000000-0000-4000-8000-000000000002",
  assessment: "00000000-0000-4000-8000-000000000010",
  question: "00000000-0000-4000-8000-000000000020"
};

async function seed() {
  await migrate();
  const passwordHash = await bcrypt.hash("password123", 10);

  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO users (id, email, name, password_hash, role)
       VALUES
         ($1, 'admin@example.com', 'Demo Admin', $3, 'ADMIN'),
         ($2, 'candidate@example.com', 'Demo Candidate', $3, 'CANDIDATE')
       ON CONFLICT (id) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
      [ids.admin, ids.candidate, passwordHash]
    );

    await client.query(
      `INSERT INTO questions (
         id, title, description, supported_languages,
         time_limit_ms, memory_limit_mb, max_submissions
       )
       VALUES ($1, 'Double a Number',
         'Read one integer and print twice its value.',
         ARRAY['python', 'cpp'], 2000, 128, 20)
       ON CONFLICT (id) DO NOTHING`,
      [ids.question]
    );

    await client.query(
      `INSERT INTO test_cases (question_id, input, expected_output, is_sample, position)
       SELECT $1, values.input, values.expected_output, values.is_sample, values.position
       FROM (VALUES
         ('5\n', '10\n', TRUE, 0),
         ('-3\n', '-6\n', FALSE, 1),
         ('100\n', '200\n', FALSE, 2)
       ) AS values(input, expected_output, is_sample, position)
       WHERE NOT EXISTS (
         SELECT 1 FROM test_cases WHERE question_id = $1
       )`,
      [ids.question]
    );

    await client.query(
      `INSERT INTO assessments (
         id, title, starts_at, ends_at, duration_minutes,
         questions_per_candidate
       )
       VALUES ($1, 'Demo Coding Round', NOW() - INTERVAL '1 day',
         NOW() + INTERVAL '30 days', 60, 1)
       ON CONFLICT (id) DO UPDATE SET ends_at = EXCLUDED.ends_at`,
      [ids.assessment]
    );

    await client.query(
      `INSERT INTO assessment_questions (assessment_id, question_id)
       VALUES ($1, $2)
       ON CONFLICT DO NOTHING`,
      [ids.assessment, ids.question]
    );
  });
}

seed()
  .then(() => console.log("Demo data seeded"))
  .finally(() => closePool());
