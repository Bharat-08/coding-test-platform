import express, { Router } from "express";

import { parseQuestionPayload } from "../validation/questions.js";

export function createAdminRouter({ database, requireUser, requireRole }) {
  const router = Router();
  router.use(requireUser, requireRole("ADMIN"));
  router.use(express.json({ limit: "8mb" }));

  router.post("/questions", async (request, response, next) => {
    const parsed = parseQuestionPayload(request.body);
    if (!parsed.success) {
      return response.status(400).json({
        code: "VALIDATION_ERROR",
        issues: parsed.issues
      });
    }

    try {
      const question = await database.withTransaction(async (client) => {
        const inserted = await client.query(
          `INSERT INTO questions (
             title, description, supported_languages,
             time_limit_ms, memory_limit_mb, max_submissions
           ) VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, title`,
          [
            parsed.data.title,
            parsed.data.description,
            parsed.data.supportedLanguages,
            parsed.data.timeLimitMs,
            parsed.data.memoryLimitMb,
            parsed.data.maxSubmissions
          ]
        );

        for (const [position, testCase] of parsed.data.testCases.entries()) {
          await client.query(
            `INSERT INTO test_cases (
               question_id, input, expected_output, is_sample, position
             ) VALUES ($1, $2, $3, $4, $5)`,
            [
              inserted.rows[0].id,
              testCase.input,
              testCase.expectedOutput,
              testCase.isSample,
              position
            ]
          );
        }

        return {
          ...inserted.rows[0],
          testCaseCount: parsed.data.testCases.length
        };
      });

      return response.status(201).json({ question });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
