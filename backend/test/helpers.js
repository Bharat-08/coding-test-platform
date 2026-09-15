import bcrypt from "bcryptjs";

import { migrate } from "../../database/migrate.js";
import { query } from "../src/db.js";

export const fixtureIds = {
  admin: "10000000-0000-4000-8000-000000000001",
  candidate: "10000000-0000-4000-8000-000000000002",
  assessment: "10000000-0000-4000-8000-000000000010",
  questionOne: "10000000-0000-4000-8000-000000000020",
  questionTwo: "10000000-0000-4000-8000-000000000021"
};

export async function resetFixtures() {
  await migrate();
  await query("TRUNCATE submissions, attempt_questions, attempts, assessment_questions, test_cases, assessments, questions, users CASCADE");

  const passwordHash = await bcrypt.hash("password123", 4);
  await query(
    `INSERT INTO users (id, email, name, password_hash, role)
     VALUES
       ($1, 'admin@test.local', 'Test Admin', $3, 'ADMIN'),
       ($2, 'candidate@test.local', 'Test Candidate', $3, 'CANDIDATE')`,
    [fixtureIds.admin, fixtureIds.candidate, passwordHash]
  );

  await query(
    `INSERT INTO questions (
       id, title, description, supported_languages,
       time_limit_ms, memory_limit_mb, max_submissions
     ) VALUES
       ($1, 'Double', 'Print twice the input.', ARRAY['python', 'cpp'], 2000, 128, 20),
       ($2, 'Square', 'Print the square of the input.', ARRAY['python'], 2000, 128, 20)`,
    [fixtureIds.questionOne, fixtureIds.questionTwo]
  );

  await query(
    `INSERT INTO test_cases (question_id, input, expected_output, is_sample, position)
     VALUES
       ($1, '5\n', '10\n', TRUE, 0),
       ($1, '-2\n', 'hidden-double-output\n', FALSE, 1),
       ($2, '4\n', '16\n', TRUE, 0),
       ($2, '-3\n', 'hidden-square-output\n', FALSE, 1)`,
    [fixtureIds.questionOne, fixtureIds.questionTwo]
  );

  await query(
    `INSERT INTO assessments (
       id, title, starts_at, ends_at, duration_minutes, questions_per_candidate
     ) VALUES ($1, 'Test Round', NOW() - INTERVAL '1 hour', NOW() + INTERVAL '1 hour', 60, 1)`,
    [fixtureIds.assessment]
  );

  await query(
    `INSERT INTO assessment_questions (assessment_id, question_id)
     VALUES ($1, $2), ($1, $3)`,
    [fixtureIds.assessment, fixtureIds.questionOne, fixtureIds.questionTwo]
  );
}

export async function login(agent, email) {
  const response = await agent.post("/api/auth/login").send({
    email,
    password: "password123"
  });

  if (response.status !== 200) {
    throw new Error(`Login failed with status ${response.status}`);
  }
}
