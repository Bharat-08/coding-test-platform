import { Router } from "express";
import { z } from "zod";

const languageSchema = z.enum(["python", "cpp"]);
const questionSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1),
  supportedLanguages: z.array(languageSchema).min(1),
  timeLimitMs: z.number().int().positive().max(30_000),
  memoryLimitMb: z.number().int().positive().max(1024),
  maxSubmissions: z.number().int().positive().max(100),
  testCases: z
    .array(
      z.object({
        input: z.string().max(65_536),
        expectedOutput: z.string().max(65_536),
        isSample: z.boolean()
      })
    )
    .min(1)
});

export function createAdminRouter({ database, requireUser, requireRole }) {
  const router = Router();
  router.use(requireUser, requireRole("ADMIN"));

  router.post("/questions", async (request, response, next) => {
    const parsed = questionSchema.safeParse(request.body);
    if (!parsed.success) {
      return response.status(400).json({
        code: "VALIDATION_ERROR",
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message
        }))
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

