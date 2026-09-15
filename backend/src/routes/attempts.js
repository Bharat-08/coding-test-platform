import { Router } from "express";

import { startOrLoadAttempt } from "../services/assignments.js";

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

  return router;
}

