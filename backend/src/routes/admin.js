import express, { Router } from "express";

import {
  createQuestion,
  duplicateQuestion,
  getQuestion,
  listQuestions,
  replaceQuestion,
  setQuestionArchived
} from "../services/questions.js";
import {
  parseQuestionId,
  parseQuestionListQuery,
  parseQuestionPayload,
  parseQuestionStatus
} from "../validation/questions.js";

export function createAdminRouter({ database, requireUser, requireRole }) {
  const router = Router();
  router.use(requireUser, requireRole("ADMIN"));
  router.use(express.json({ limit: "8mb" }));

  router.get("/questions", async (request, response, next) => {
    const parsed = parseQuestionListQuery(request.query);
    if (!parsed.success) {
      return response.status(400).json({
        code: "VALIDATION_ERROR",
        issues: parsed.issues
      });
    }

    try {
      return response.json(await listQuestions(database, parsed.data));
    } catch (error) {
      return next(error);
    }
  });

  router.get("/questions/:questionId", async (request, response, next) => {
    const questionId = parseQuestionId(request.params.questionId);
    if (!questionId.success) {
      return response.status(404).json({ code: "QUESTION_NOT_FOUND" });
    }

    try {
      const question = await getQuestion(database, questionId.data);
      if (!question) {
        return response.status(404).json({ code: "QUESTION_NOT_FOUND" });
      }
      return response.json({ question });
    } catch (error) {
      return next(error);
    }
  });

  router.post("/questions", async (request, response, next) => {
    const parsed = parseQuestionPayload(request.body);
    if (!parsed.success) {
      return response.status(400).json({
        code: "VALIDATION_ERROR",
        issues: parsed.issues
      });
    }

    try {
      const question = await createQuestion(
        database,
        request.user.id,
        parsed.data
      );

      return response.status(201).json({ question });
    } catch (error) {
      return next(error);
    }
  });

  router.put("/questions/:questionId", async (request, response, next) => {
    const questionId = parseQuestionId(request.params.questionId);
    if (!questionId.success) {
      return response.status(404).json({ code: "QUESTION_NOT_FOUND" });
    }
    const parsed = parseQuestionPayload(request.body);
    if (!parsed.success) {
      return response.status(400).json({
        code: "VALIDATION_ERROR",
        issues: parsed.issues
      });
    }

    try {
      const question = await replaceQuestion(database, questionId.data, parsed.data);
      return response.json({ question });
    } catch (error) {
      return respondToQuestionError(error, response, next);
    }
  });

  router.post(
    "/questions/:questionId/duplicate",
    async (request, response, next) => {
      const questionId = parseQuestionId(request.params.questionId);
      if (!questionId.success) {
        return response.status(404).json({ code: "QUESTION_NOT_FOUND" });
      }

      try {
        const question = await duplicateQuestion(database, questionId.data);
        return response.status(201).json({ question });
      } catch (error) {
        return respondToQuestionError(error, response, next);
      }
    }
  );

  router.patch(
    "/questions/:questionId/status",
    async (request, response, next) => {
      const questionId = parseQuestionId(request.params.questionId);
      if (!questionId.success) {
        return response.status(404).json({ code: "QUESTION_NOT_FOUND" });
      }
      const parsed = parseQuestionStatus(request.body);
      if (!parsed.success) {
        return response.status(400).json({
          code: "VALIDATION_ERROR",
          issues: parsed.issues
        });
      }

      try {
        const question = await setQuestionArchived(
          database,
          questionId.data,
          request.user.id,
          parsed.data.archived
        );
        return response.json({ question });
      } catch (error) {
        return respondToQuestionError(error, response, next);
      }
    }
  );

  return router;
}

function respondToQuestionError(error, response, next) {
  if (error.code === "QUESTION_NOT_FOUND") {
    return response.status(404).json({ code: error.code });
  }
  if (
    error.code === "QUESTION_LOCKED" ||
    error.code === "QUESTION_IN_ACTIVE_ASSESSMENT"
  ) {
    return response.status(409).json({ code: error.code });
  }
  return next(error);
}
