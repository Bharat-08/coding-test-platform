import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { fixtureIds, login, resetFixtures } from "./helpers.js";

describe("candidate attempts", () => {
  beforeEach(resetFixtures);

  it("assigns questions once and returns the stable attempt later", async () => {
    const agent = request.agent(createApp());
    await login(agent, "candidate@test.local");

    const first = await agent.post(`/api/assessments/${fixtureIds.assessment}/start`);
    const second = await agent.post(`/api/assessments/${fixtureIds.assessment}/start`);

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(first.body.attempt.id).toBe(second.body.attempt.id);
    expect(first.body.attempt.questions).toHaveLength(1);
    expect(second.body.attempt.questions).toEqual(first.body.attempt.questions);
    expect(first.body.attempt.questions[0].testCases).toEqual([
      expect.objectContaining({ isSample: true })
    ]);
  });

  it("does not expose hidden test cases", async () => {
    const agent = request.agent(createApp());
    await login(agent, "candidate@test.local");

    const response = await agent.post(`/api/assessments/${fixtureIds.assessment}/start`);
    const question = response.body.attempt.questions[0];
    const serialized = JSON.stringify(question);

    expect(question.testCases.every((testCase) => testCase.isSample)).toBe(true);
    expect(serialized).not.toContain("hidden-double-output");
    expect(serialized).not.toContain("hidden-square-output");
  });
});
