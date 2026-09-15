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

