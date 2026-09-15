import { Router } from "express";
import { z } from "zod";

import { loadAttempt, startOrLoadAttempt } from "../services/assignments.js";

const attemptIdSchema = z.string().uuid();

export function createAttemptsRouter({ database, requireUser }) {
  const router = Router();

  router.post("/assessments/:assessmentId/start", requireUser, async (request, response, next) => {
    if (request.user.role !== "CANDIDATE") {
      return response.status(403).json({ code: "FORBIDDEN" });
    }

    try {
      const result = await startOrLoadAttempt(
        database,
        request.params.assessmentId,
        request.user.id
      );
      return response.status(result.created ? 201 : 200).json({ attempt: result.attempt });
    } catch (error) {
      if (error.code === "ASSESSMENT_NOT_ACTIVE") {
        return response.status(409).json({ code: error.code });
      }
      if (error.code === "QUESTION_POOL_TOO_SMALL") {
        return response.status(422).json({ code: error.code });
      }
      return next(error);
    }
  });

  router.get("/attempts/:attemptId", requireUser, async (request, response, next) => {
    if (request.user.role !== "CANDIDATE") {
      return response.status(403).json({ code: "FORBIDDEN" });
    }

    const attemptId = attemptIdSchema.safeParse(request.params.attemptId);
    if (!attemptId.success) {
      return response.status(404).json({ code: "ATTEMPT_NOT_FOUND" });
    }

    try {
      const attempt = await loadAttempt(
        database,
        attemptId.data,
        request.user.id
      );
      if (!attempt) {
        return response.status(404).json({ code: "ATTEMPT_NOT_FOUND" });
      }
      return response.json({ attempt });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}
