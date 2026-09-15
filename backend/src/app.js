import express from "express";
import cookieParser from "cookie-parser";

import * as defaultDatabase from "./db.js";
import { createAuth } from "./auth.js";
import { createAdminRouter } from "./routes/admin.js";
import { createAttemptsRouter } from "./routes/attempts.js";

const developmentJwtSecret = "development-only-secret-change-me-123456";

export function createApp(options = {}) {
  const app = express();
  const database = options.database ?? defaultDatabase;
  const jwtSecret = options.jwtSecret ?? process.env.JWT_SECRET ?? developmentJwtSecret;
  const auth = createAuth({ database, jwtSecret });

  app.disable("x-powered-by");
  app.use(express.json({ limit: "70kb" }));
  app.use(cookieParser());

  app.get("/api/health", (_request, response) => {
    response.status(200).json({ status: "ok" });
  });

  app.use("/api/auth", auth.router);
  app.use(
    "/api/admin",
    createAdminRouter({
      database,
      requireUser: auth.requireUser,
      requireRole: auth.requireRole
    })
  );
  app.use(
    "/api",
    createAttemptsRouter({ database, requireUser: auth.requireUser })
  );

  app.use((error, _request, response, _next) => {
    console.error(error);
    response.status(500).json({ code: "INTERNAL_ERROR" });
  });

  return app;
}
