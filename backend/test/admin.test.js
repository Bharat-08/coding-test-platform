import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { query } from "../src/db.js";
import { getQuestion, replaceQuestion } from "../src/services/questions.js";
import { fixtureIds, login, resetFixtures } from "./helpers.js";

describe("admin authoring", () => {
  beforeEach(resetFixtures);

  it("uses wall-clock time after locks when enforcing the content lock", async () => {
    await query(
      `UPDATE assessments
       SET starts_at = clock_timestamp() + INTERVAL '75 milliseconds',
           ends_at = clock_timestamp() + INTERVAL '1 hour'
       WHERE id = $1`,
      [fixtureIds.assessment]
    );
    const delayedDatabase = {
      query,
      withTransaction: async (callback) => {
        const { withTransaction } = await import("../src/db.js");
        return withTransaction((client) => callback({
          query: async (text, params) => {
            const result = await client.query(text, params);
            if (text.includes("FOR UPDATE OF a")) {
              await new Promise((resolve) => setTimeout(resolve, 125));
            }
            return result;
          }
        }));
      }
    };

    await expect(
      replaceQuestion(delayedDatabase, fixtureIds.questionOne, validQuestion())
    ).rejects.toMatchObject({ code: "QUESTION_LOCKED" });
  });

  it("returns question metadata and testcases from one consistent snapshot", async () => {
    let changed = false;
    const changingDatabase = {
      query: async (text, params) => {
        const result = await query(text, params);
        if (!changed && text.includes("FROM questions q")) {
          changed = true;
          await query("UPDATE questions SET title = 'Changed title' WHERE id = $1", params);
          await query(
            "UPDATE test_cases SET input = '99\\n' WHERE question_id = $1",
            params
          );
        }
        return result;
      }
    };

    const detail = await getQuestion(changingDatabase, fixtureIds.questionOne);
    const entirelyOld = detail.title === "Double" && detail.testCases[0].input === "5\n";
    const entirelyNew = detail.title === "Changed title" && detail.testCases[0].input === "99\n";

    expect(entirelyOld || entirelyNew).toBe(true);
  });

  it("forbids candidates from admin routes", async () => {
    const agent = request.agent(createApp());
    await login(agent, "candidate@test.local");

    const response = await agent.post("/api/admin/questions").send(validQuestion());

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
  });

  it("creates a validated question and its test cases", async () => {
    const agent = request.agent(createApp());
    await login(agent, "admin@test.local");

    const response = await agent.post("/api/admin/questions").send(validQuestion());

    expect(response.status).toBe(201);
    expect(response.body.question.title).toBe("Add two numbers");
    expect(response.body.question).toEqual(
      expect.objectContaining({
        status: "ACTIVE",
        locked: false,
        sampleTestCount: 1,
        hiddenTestCount: 1,
        testCases: validQuestion().testCases
      })
    );
  });

  it("rejects non-positive execution limits", async () => {
    const agent = request.agent(createApp());
    await login(agent, "admin@test.local");

    const response = await agent
      .post("/api/admin/questions")
      .send({ ...validQuestion(), timeLimitMs: 0 });

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("VALIDATION_ERROR");
  });

  it("rejects duplicate supported languages", async () => {
    const agent = request.agent(createApp());
    await login(agent, "admin@test.local");

    const response = await agent
      .post("/api/admin/questions")
      .send({ ...validQuestion(), supportedLanguages: ["python", "python"] });

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("VALIDATION_ERROR");
  });

  it.each([
    ["sample", false],
    ["hidden", true]
  ])("requires at least one %s testcase", async (_kind, isSample) => {
    const agent = request.agent(createApp());
    await login(agent, "admin@test.local");
    const payload = validQuestion();
    payload.testCases = payload.testCases.map((testCase) => ({
      ...testCase,
      isSample
    }));

    const response = await agent.post("/api/admin/questions").send(payload);

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("VALIDATION_ERROR");
  });

  it("rejects more than fifty testcases", async () => {
    const agent = request.agent(createApp());
    await login(agent, "admin@test.local");
    const payload = validQuestion();
    payload.testCases = Array.from({ length: 51 }, (_, index) => ({
      input: `${index}\n`,
      expectedOutput: `${index}\n`,
      isSample: index === 0
    }));

    const response = await agent.post("/api/admin/questions").send(payload);

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("VALIDATION_ERROR");
  });

  it("measures testcase limits in UTF-8 bytes", async () => {
    const agent = request.agent(createApp());
    await login(agent, "admin@test.local");
    const payload = validQuestion();
    payload.testCases[1].input = "😀".repeat(16_385);

    const response = await agent.post("/api/admin/questions").send(payload);

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("VALIDATION_ERROR");
    expect(response.body.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "testCases.1.input" })
      ])
    );
  });

  it.each(["http://images.example.test/a.png", "data:image/png;base64,AAAA"])(
    "rejects a non-HTTPS Markdown image source: %s",
    async (imageUrl) => {
      const agent = request.agent(createApp());
      await login(agent, "admin@test.local");

      const response = await agent
        .post("/api/admin/questions")
        .send({
          ...validQuestion(),
          description: `Add the values. ![diagram](${imageUrl})`
        });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe("VALIDATION_ERROR");
    }
  );

  it("accepts a large valid authoring payload after admin authorization", async () => {
    const agent = request.agent(createApp());
    await login(agent, "admin@test.local");
    const payload = validQuestion();
    payload.description = "## Task\n\n![diagram](https://images.example.test/add.png)";
    payload.testCases = Array.from({ length: 40 }, (_, index) => ({
      input: `${"i".repeat(1000)}${index}\n`,
      expectedOutput: `${"o".repeat(1000)}${index}\n`,
      isSample: index === 0
    }));

    const response = await agent.post("/api/admin/questions").send(payload);

    expect(response.status).toBe(201);
    expect(response.body.question.testCases).toHaveLength(40);
  });

  it("authorizes a candidate before parsing a large admin payload", async () => {
    const agent = request.agent(createApp());
    await login(agent, "candidate@test.local");
    const payload = validQuestion();
    payload.description = "x".repeat(80_000);

    const response = await agent.post("/api/admin/questions").send(payload);

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
  });

  it("keeps the public authentication payload limit small", async () => {
    const response = await request(createApp())
      .post("/api/auth/login")
      .send({ email: `${"x".repeat(80_000)}@test.local`, password: "password123" });

    expect(response.status).toBe(413);
    expect(response.body.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("returns a sanitized validation error for malformed admin JSON", async () => {
    const agent = request.agent(createApp());
    await login(agent, "admin@test.local");

    const response = await agent
      .post("/api/admin/questions")
      .set("Content-Type", "application/json")
      .send('{"title":');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ code: "VALIDATION_ERROR" });
  });

  it("lists lightweight active question summaries without testcase contents", async () => {
    const agent = request.agent(createApp());
    await login(agent, "admin@test.local");

    const response = await agent.get("/api/admin/questions");

    expect(response.status).toBe(200);
    expect(response.body.pagination).toEqual({
      page: 1,
      pageSize: 20,
      totalItems: 2,
      totalPages: 1
    });
    expect(response.body.questions).toHaveLength(2);
    expect(response.body.questions[0]).toEqual(
      expect.objectContaining({
        status: "ACTIVE",
        locked: true,
        sampleTestCount: 1,
        hiddenTestCount: 1
      })
    );
    expect(response.body.questions[0]).not.toHaveProperty("testCases");
    expect(JSON.stringify(response.body)).not.toContain("hidden-double-output");
    expect(JSON.stringify(response.body)).not.toContain("hidden-square-output");
  });

  it("filters question summaries by search, status, and language", async () => {
    await query(
      "UPDATE questions SET archived_at = NOW(), archived_by = $2 WHERE id = $1",
      [fixtureIds.questionTwo, fixtureIds.admin]
    );
    const agent = request.agent(createApp());
    await login(agent, "admin@test.local");

    const archived = await agent.get(
      "/api/admin/questions?search=square&status=archived&language=python"
    );
    const activeCpp = await agent.get(
      "/api/admin/questions?status=active&language=cpp"
    );

    expect(archived.status).toBe(200);
    expect(archived.body.questions.map(({ id }) => id)).toEqual([
      fixtureIds.questionTwo
    ]);
    expect(archived.body.questions[0].status).toBe("ARCHIVED");
    expect(activeCpp.body.questions.map(({ id }) => id)).toEqual([
      fixtureIds.questionOne
    ]);
  });

  it("returns bounded question pagination metadata", async () => {
    const agent = request.agent(createApp());
    await login(agent, "admin@test.local");

    const firstPage = await agent.get("/api/admin/questions?page=1&pageSize=1");
    const afterLastPage = await agent.get("/api/admin/questions?page=3&pageSize=1");
    const invalidPageSize = await agent.get("/api/admin/questions?pageSize=101");

    expect(firstPage.status).toBe(200);
    expect(firstPage.body.questions).toHaveLength(1);
    expect(firstPage.body.pagination).toEqual({
      page: 1,
      pageSize: 1,
      totalItems: 2,
      totalPages: 2
    });
    expect(afterLastPage.body.questions).toEqual([]);
    expect(afterLastPage.body.pagination).toEqual({
      page: 3,
      pageSize: 1,
      totalItems: 2,
      totalPages: 2
    });
    expect(invalidPageSize.status).toBe(400);
    expect(invalidPageSize.body.code).toBe("VALIDATION_ERROR");
  });

  it("returns complete ordered testcase details only to an admin", async () => {
    const agent = request.agent(createApp());
    await login(agent, "admin@test.local");

    const response = await agent.get(`/api/admin/questions/${fixtureIds.questionOne}`);

    expect(response.status).toBe(200);
    expect(response.body.question).toEqual(
      expect.objectContaining({
        id: fixtureIds.questionOne,
        title: "Double",
        locked: true,
        lockingAssessment: expect.objectContaining({
          id: fixtureIds.assessment,
          title: "Test Round"
        }),
        testCases: [
          { input: "5\n", expectedOutput: "10\n", isSample: true },
          {
            input: "-2\n",
            expectedOutput: "hidden-double-output\n",
            isSample: false
          }
        ]
      })
    );
  });

  it.each(["not-a-uuid", "20000000-0000-4000-8000-000000000099"])(
    "returns question not found for detail identifier %s",
    async (questionId) => {
      const agent = request.agent(createApp());
      await login(agent, "admin@test.local");

      const response = await agent.get(`/api/admin/questions/${questionId}`);

      expect(response.status).toBe(404);
      expect(response.body.code).toBe("QUESTION_NOT_FOUND");
    }
  );

  it("forbids candidates from reading question-bank data", async () => {
    const agent = request.agent(createApp());
    await login(agent, "candidate@test.local");

    const response = await agent.get("/api/admin/questions");

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
  });

  it("replaces an editable question and its ordered testcases atomically", async () => {
    const agent = request.agent(createApp());
    await login(agent, "admin@test.local");
    const created = await agent.post("/api/admin/questions").send(validQuestion());
    const replacement = {
      ...validQuestion(),
      title: "Add signed numbers",
      testCases: [
        { input: "7 8\n", expectedOutput: "15\n", isSample: true },
        { input: "100 -2\n", expectedOutput: "98\n", isSample: false }
      ]
    };

    const response = await agent
      .put(`/api/admin/questions/${created.body.question.id}`)
      .send(replacement);

    expect(response.status).toBe(200);
    expect(response.body.question.title).toBe("Add signed numbers");
    expect(response.body.question.testCases).toEqual(replacement.testCases);
    const storedCases = await query(
      `SELECT input, expected_output, is_sample
       FROM test_cases WHERE question_id = $1 ORDER BY position`,
      [created.body.question.id]
    );
    expect(storedCases.rows).toHaveLength(2);
    expect(storedCases.rows[0].input).toBe("7 8\n");
  });

  it("leaves stored content unchanged after an invalid replacement", async () => {
    const agent = request.agent(createApp());
    await login(agent, "admin@test.local");
    const created = await agent.post("/api/admin/questions").send(validQuestion());
    const invalid = {
      ...validQuestion(),
      title: "This must not persist",
      testCases: [
        { input: "only sample\n", expectedOutput: "x\n", isSample: true },
        { input: "also sample\n", expectedOutput: "y\n", isSample: true }
      ]
    };

    const rejected = await agent
      .put(`/api/admin/questions/${created.body.question.id}`)
      .send(invalid);
    const stored = await agent.get(`/api/admin/questions/${created.body.question.id}`);

    expect(rejected.status).toBe(400);
    expect(stored.body.question.title).toBe("Add two numbers");
    expect(stored.body.question.testCases).toEqual(validQuestion().testCases);
  });

  it("locks question content after a linked assessment starts", async () => {
    const agent = request.agent(createApp());
    await login(agent, "admin@test.local");

    const response = await agent
      .put(`/api/admin/questions/${fixtureIds.questionOne}`)
      .send({ ...validQuestion(), title: "Changed after start" });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("QUESTION_LOCKED");
    const stored = await query("SELECT title FROM questions WHERE id = $1", [
      fixtureIds.questionOne
    ]);
    expect(stored.rows[0].title).toBe("Double");
  });

  it("duplicates a locked question into an independent active copy", async () => {
    const agent = request.agent(createApp());
    await login(agent, "admin@test.local");

    const response = await agent.post(
      `/api/admin/questions/${fixtureIds.questionOne}/duplicate`
    );

    expect(response.status).toBe(201);
    expect(response.body.question).toEqual(
      expect.objectContaining({
        title: "Double (Copy)",
        status: "ACTIVE",
        locked: false,
        testCases: [
          { input: "5\n", expectedOutput: "10\n", isSample: true },
          {
            input: "-2\n",
            expectedOutput: "hidden-double-output\n",
            isSample: false
          }
        ]
      })
    );
    expect(response.body.question.id).not.toBe(fixtureIds.questionOne);
    const links = await query(
      "SELECT assessment_id FROM assessment_questions WHERE question_id = $1",
      [response.body.question.id]
    );
    expect(links.rows).toEqual([]);
  });

  it("archives and restores an unlinked question without deleting it", async () => {
    const agent = request.agent(createApp());
    await login(agent, "admin@test.local");
    const created = await agent.post("/api/admin/questions").send(validQuestion());
    const questionId = created.body.question.id;

    const archived = await agent
      .patch(`/api/admin/questions/${questionId}/status`)
      .send({ archived: true });
    const restored = await agent
      .patch(`/api/admin/questions/${questionId}/status`)
      .send({ archived: false });

    expect(archived.status).toBe(200);
    expect(archived.body.question.status).toBe("ARCHIVED");
    expect(restored.status).toBe(200);
    expect(restored.body.question.status).toBe("ACTIVE");
    expect(restored.body.question.testCases).toEqual(validQuestion().testCases);
  });

  it("rejects lifecycle changes during a linked active assessment", async () => {
    const agent = request.agent(createApp());
    await login(agent, "admin@test.local");

    const response = await agent
      .patch(`/api/admin/questions/${fixtureIds.questionOne}/status`)
      .send({ archived: true });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe("QUESTION_IN_ACTIVE_ASSESSMENT");
  });

  it.each([
    ["put", `/api/admin/questions/${fixtureIds.questionOne}`, validQuestion()],
    ["post", `/api/admin/questions/${fixtureIds.questionOne}/duplicate`, undefined],
    ["patch", `/api/admin/questions/${fixtureIds.questionOne}/status`, { archived: true }]
  ])("forbids candidates from the %s mutation %s", async (method, path, body) => {
    const agent = request.agent(createApp());
    await login(agent, "candidate@test.local");

    const pending = agent[method](path);
    const response = body === undefined ? await pending : await pending.send(body);

    expect(response.status).toBe(403);
    expect(response.body.code).toBe("FORBIDDEN");
  });
});

function validQuestion() {
  return {
    title: "Add two numbers",
    description: "Read two integers and print their sum.",
    supportedLanguages: ["python", "cpp"],
    timeLimitMs: 2000,
    memoryLimitMb: 128,
    maxSubmissions: 20,
    testCases: [
      { input: "2 3\n", expectedOutput: "5\n", isSample: true },
      { input: "-1 4\n", expectedOutput: "3\n", isSample: false }
    ]
  };
}
