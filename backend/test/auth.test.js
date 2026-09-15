import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";

import { createApp } from "../src/app.js";
import { resetFixtures } from "./helpers.js";

describe("authentication", () => {
  beforeEach(resetFixtures);

  it("rejects invalid credentials", async () => {
    const response = await request(createApp())
      .post("/api/auth/login")
      .send({ email: "candidate@test.local", password: "wrong" });

    expect(response.status).toBe(401);
    expect(response.body.code).toBe("INVALID_CREDENTIALS");
  });

  it("creates an HTTP-only session for valid credentials", async () => {
    const response = await request(createApp())
      .post("/api/auth/login")
      .send({ email: "candidate@test.local", password: "password123" });

    expect(response.status).toBe(200);
    expect(response.body.user.role).toBe("CANDIDATE");
    expect(response.headers["set-cookie"][0]).toContain("HttpOnly");
  });
});

