import express from "express";
import cookieParser from "cookie-parser";

import * as defaultDatabase from "./db.js";
import { createAuth } from "./auth.js";
import { createAdminRouter } from "./routes/admin.js";
import { createAttemptsRouter } from "./routes/attempts.js";
import { createSubmissionsRouter } from "./routes/submissions.js";
import { enqueueSubmission as defaultEnqueueSubmission } from "./queue.js";

const developmentJwtSecret = "development-only-secret-change-me-123456";

export function createApp(options = {}) {
  const app = express();
  const database = options.database ?? defaultDatabase;
  const enqueueSubmission = options.enqueueSubmission ?? defaultEnqueueSubmission;
  const jwtSecret = options.jwtSecret ?? process.env.JWT_SECRET ?? developmentJwtSecret;
  const auth = createAuth({ database, jwtSecret });

  app.disable("x-powered-by");
  app.use(cookieParser());

  app.get("/api/health", (_request, response) => {
    response.status(200).json({ status: "ok" });
  });

  app.use(
    "/api/admin",
    createAdminRouter({
      database,
      requireUser: auth.requireUser,
      requireRole: auth.requireRole
    })
  );
  app.use(express.json({ limit: "70kb" }));
  app.use("/api/auth", auth.router);
  app.use(
    "/api",
    createAttemptsRouter({ database, requireUser: auth.requireUser })
  );
  app.use(
    "/api",
    createSubmissionsRouter({
      database,
      requireUser: auth.requireUser,
      enqueueSubmission
    })
  );

  app.use((error, _request, response, _next) => {
    if (error.type === "entity.too.large") {
      return response.status(413).json({ code: "PAYLOAD_TOO_LARGE" });
    }
    if (error.type === "entity.parse.failed") {
      return response.status(400).json({ code: "VALIDATION_ERROR" });
    }
    console.error(error);
    response.status(500).json({ code: "INTERNAL_ERROR" });
  });

  return app;
}
