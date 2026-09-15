import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { login, resetFixtures } from "./helpers.js";

describe("admin authoring", () => {
  beforeEach(resetFixtures);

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
    expect(response.body.question.testCaseCount).toBe(2);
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
    expect(response.body.question.testCaseCount).toBe(40);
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
