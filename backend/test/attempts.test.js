import crypto from "node:crypto";

import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { query } from "../src/db.js";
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

  it("reloads a candidate-owned attempt without exposing hidden tests", async () => {
    const agent = request.agent(createApp());
    await login(agent, "candidate@test.local");
    const started = await agent.post(`/api/assessments/${fixtureIds.assessment}/start`);

    const response = await agent.get(`/api/attempts/${started.body.attempt.id}`);

    expect(response.status).toBe(200);
    expect(response.body.attempt).toEqual(started.body.attempt);
    expect(JSON.stringify(response.body)).not.toContain("hidden-double-output");
    expect(JSON.stringify(response.body)).not.toContain("hidden-square-output");
  });

  it("exposes every supported language that has a working execution runner", async () => {
    await query(
      "UPDATE assessments SET questions_per_candidate = 2 WHERE id = $1",
      [fixtureIds.assessment]
    );
    const agent = request.agent(createApp());
    await login(agent, "candidate@test.local");

    const response = await agent.post(`/api/assessments/${fixtureIds.assessment}/start`);
    const doubleQuestion = response.body.attempt.questions.find(
      ({ id }) => id === fixtureIds.questionOne
    );

    expect(doubleQuestion.supportedLanguages).toEqual(["python", "cpp"]);
  });

  it("assigns questions whose only supported language is C++", async () => {
    await query(
      "UPDATE questions SET supported_languages = ARRAY['cpp'] WHERE id IN ($1, $2)",
      [fixtureIds.questionOne, fixtureIds.questionTwo]
    );
    const agent = request.agent(createApp());
    await login(agent, "candidate@test.local");

    const response = await agent.post(`/api/assessments/${fixtureIds.assessment}/start`);

    expect(response.status).toBe(201);
    expect(response.body.attempt.questions).toHaveLength(1);
    expect(response.body.attempt.questions[0].supportedLanguages).toEqual(["cpp"]);
  });

  it("does not count archived questions toward a new assignment pool", async () => {
    await query(
      "UPDATE questions SET archived_at = NOW(), archived_by = $2 WHERE id = $1",
      [fixtureIds.questionOne, fixtureIds.admin]
    );
    await query(
      "UPDATE assessments SET questions_per_candidate = 2 WHERE id = $1",
      [fixtureIds.assessment]
    );
    const agent = request.agent(createApp());
    await login(agent, "candidate@test.local");

    const response = await agent.post(`/api/assessments/${fixtureIds.assessment}/start`);

    expect(response.status).toBe(422);
    expect(response.body.code).toBe("QUESTION_POOL_TOO_SMALL");
  });

  it("keeps an archived question readable through an existing attempt", async () => {
    const agent = request.agent(createApp());
    await login(agent, "candidate@test.local");
    const started = await agent.post(`/api/assessments/${fixtureIds.assessment}/start`);
    const assignedQuestionId = started.body.attempt.questions[0].id;
    await query(
      "UPDATE questions SET archived_at = NOW(), archived_by = $2 WHERE id = $1",
      [assignedQuestionId, fixtureIds.admin]
    );

    const response = await agent.get(`/api/attempts/${started.body.attempt.id}`);

    expect(response.status).toBe(200);
    expect(response.body.attempt.questions.map(({ id }) => id)).toEqual([
      assignedQuestionId
    ]);
  });

  it("restores the latest candidate-safe submission for each question", async () => {
    const agent = request.agent(
      createApp({ enqueueSubmission: vi.fn().mockResolvedValue(undefined) })
    );
    await login(agent, "candidate@test.local");
    const started = await agent.post(`/api/assessments/${fixtureIds.assessment}/start`);
    const question = started.body.attempt.questions[0];
    const submitted = await agent
      .post(`/api/attempts/${started.body.attempt.id}/questions/${question.id}/submissions`)
      .set("Idempotency-Key", crypto.randomUUID())
      .send({ language: "python", sourceCode: "print(1)" });

    const response = await agent.get(`/api/attempts/${started.body.attempt.id}`);
    const restoredQuestion = response.body.attempt.questions.find(
      ({ id }) => id === question.id
    );

    expect(restoredQuestion.latestSubmission).toEqual(submitted.body.submission);
    expect(restoredQuestion.latestSubmission).not.toHaveProperty("sourceCode");
    expect(restoredQuestion.latestSubmission).not.toHaveProperty("passedTests");
    expect(restoredQuestion.latestSubmission).not.toHaveProperty("totalTests");
  });

  it("does not reveal an attempt to another candidate", async () => {
    const owner = request.agent(createApp());
    await login(owner, "candidate@test.local");
    const started = await owner.post(`/api/assessments/${fixtureIds.assessment}/start`);
    await query(
      `INSERT INTO users (id, email, name, password_hash, role)
       SELECT $1, 'other-candidate@test.local', 'Other Candidate', password_hash, 'CANDIDATE'
       FROM users WHERE id = $2`,
      [crypto.randomUUID(), fixtureIds.candidate]
    );
    const otherCandidate = request.agent(createApp());
    await login(otherCandidate, "other-candidate@test.local");

    const response = await otherCandidate.get(`/api/attempts/${started.body.attempt.id}`);

    expect(response.status).toBe(404);
    expect(response.body.code).toBe("ATTEMPT_NOT_FOUND");
  });

  it("returns not found for a malformed attempt identifier", async () => {
    const agent = request.agent(createApp());
    await login(agent, "candidate@test.local");

    const response = await agent.get("/api/attempts/not-a-uuid");

    expect(response.status).toBe(404);
    expect(response.body.code).toBe("ATTEMPT_NOT_FOUND");
  });
});
