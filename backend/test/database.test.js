import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closePool, query } from "../src/db.js";
import { migrate } from "../../database/migrate.js";

const expectedTables = [
  "assessment_questions",
  "assessments",
  "attempt_questions",
  "attempts",
  "questions",
  "submissions",
  "test_cases",
  "users"
];

describe("database migrations", () => {
  beforeAll(async () => {
    await migrate();
  });

  afterAll(async () => {
    await closePool();
  });

  it("creates the complete assessment schema", async () => {
    const result = await query(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
       ORDER BY table_name`
    );

    expect(result.rows.map((row) => row.table_name)).toEqual(expectedTables);
  });

  it("installs database constraints for submission idempotency", async () => {
    const result = await query(
      `SELECT indexname
       FROM pg_indexes
       WHERE schemaname = 'public' AND tablename = 'submissions'`
    );

    const indexNames = result.rows.map((row) => row.indexname);
    expect(indexNames).toContain("unique_candidate_idempotency_key");
    expect(indexNames).toContain("one_active_submission_per_question");
  });

  it("installs question lifecycle columns and lookup indexes", async () => {
    const columns = await query(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'questions'`
    );
    const indexes = await query(
      `SELECT indexname
       FROM pg_indexes
       WHERE schemaname = 'public'
         AND tablename IN ('questions', 'assessment_questions')`
    );

    expect(columns.rows.map(({ column_name }) => column_name)).toEqual(
      expect.arrayContaining(["archived_at", "archived_by"])
    );
    expect(indexes.rows.map(({ indexname }) => indexname)).toEqual(
      expect.arrayContaining([
        "questions_active_created_idx",
        "questions_archived_created_idx",
        "assessment_questions_question_idx"
      ])
    );
  });

  it("restricts submissions to known states", async () => {
    const result = await query(
      `SELECT pg_get_constraintdef(oid) AS definition
       FROM pg_constraint
       WHERE conname = 'submissions_status_check'`
    );

    expect(result.rows[0].definition).toContain("QUEUED");
    expect(result.rows[0].definition).toContain("INTERNAL_ERROR");
  });
});
