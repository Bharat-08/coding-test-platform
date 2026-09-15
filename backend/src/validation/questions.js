import { z } from "zod";

const TESTCASE_LIMIT_BYTES = 65_536;
const languageSchema = z.enum(["python", "cpp"]);
const questionIdSchema = z.string().uuid();
const questionStatusSchema = z.object({ archived: z.boolean() }).strict();
const questionListSchema = z.object({
  search: z.string().trim().max(200).default(""),
  status: z.enum(["active", "archived", "all"]).default("active"),
  language: languageSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20)
});
const testcaseSchema = z.object({
  input: byteLimitedString(TESTCASE_LIMIT_BYTES),
  expectedOutput: byteLimitedString(TESTCASE_LIMIT_BYTES),
  isSample: z.boolean()
});
const questionSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().min(1).max(50_000),
    supportedLanguages: z
      .array(languageSchema)
      .min(1)
      .max(2)
      .refine(
        (languages) => new Set(languages).size === languages.length,
        "Languages must be unique"
      ),
    timeLimitMs: z.number().int().min(50).max(30_000),
    memoryLimitMb: z.number().int().min(16).max(1024),
    maxSubmissions: z.number().int().min(1).max(100),
    testCases: z.array(testcaseSchema).min(2).max(50)
  })
  .superRefine((question, context) => {
    if (!question.testCases.some(({ isSample }) => isSample)) {
      context.addIssue({
        code: "custom",
        path: ["testCases"],
        message: "At least one sample testcase is required"
      });
    }
    if (!question.testCases.some(({ isSample }) => !isSample)) {
      context.addIssue({
        code: "custom",
        path: ["testCases"],
        message: "At least one hidden testcase is required"
      });
    }
    if (!validateMarkdownImages(question.description)) {
      context.addIssue({
        code: "custom",
        path: ["description"],
        message: "Markdown images must use absolute HTTPS URLs"
      });
    }
  });

export function parseQuestionPayload(value) {
  const parsed = questionSchema.safeParse(value);
  if (parsed.success) return parsed;

  return {
    success: false,
    issues: parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message
    }))
  };
}

export function parseQuestionListQuery(value) {
  const parsed = questionListSchema.safeParse(value);
  if (parsed.success) return parsed;

  return {
    success: false,
    issues: parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message
    }))
  };
}

export function parseQuestionId(value) {
  return questionIdSchema.safeParse(value);
}

export function parseQuestionStatus(value) {
  const parsed = questionStatusSchema.safeParse(value);
  if (parsed.success) return parsed;

  return {
    success: false,
    issues: parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message
    }))
  };
}

export function validateMarkdownImages(description) {
  const imageStarts = String(description).match(/!\[/g)?.length ?? 0;
  const imagePattern = /!\[[^\]]*\]\(\s*([^\s)]+)(?:\s+["'][^"']*["'])?\s*\)/g;
  const destinations = [...String(description).matchAll(imagePattern)].map(
    (match) => match[1]
  );

  if (destinations.length !== imageStarts) return false;

  return destinations.every((destination) => {
    try {
      return new URL(destination).protocol === "https:";
    } catch {
      return false;
    }
  });
}

function byteLimitedString(maxBytes) {
  return z.string().refine(
    (value) => Buffer.byteLength(value, "utf8") <= maxBytes,
    `Must be at most ${maxBytes} bytes`
  );
}
