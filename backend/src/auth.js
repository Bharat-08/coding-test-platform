import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";

const credentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1)
});

export function createAuth({ database, jwtSecret }) {
  const router = Router();

  router.post("/login", async (request, response, next) => {
    try {
      const parsed = credentialsSchema.safeParse(request.body);
      if (!parsed.success) {
        return response.status(400).json({ code: "VALIDATION_ERROR" });
      }

      const result = await database.query(
        `SELECT id, email, name, password_hash, role
         FROM users
         WHERE lower(email) = lower($1)`,
        [parsed.data.email]
      );
      const user = result.rows[0];

      if (!user || !(await bcrypt.compare(parsed.data.password, user.password_hash))) {
        return response.status(401).json({ code: "INVALID_CREDENTIALS" });
      }

      const token = jwt.sign({ sub: user.id, role: user.role }, jwtSecret, {
        expiresIn: "2h"
      });

      response.cookie("session", token, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: 2 * 60 * 60 * 1000
      });

      return response.json({
        user: { id: user.id, email: user.email, name: user.name, role: user.role }
      });
    } catch (error) {
      return next(error);
    }
  });

  function requireUser(request, response, next) {
    const token = request.cookies?.session;
    if (!token) {
      return response.status(401).json({ code: "UNAUTHENTICATED" });
    }

    try {
      const payload = jwt.verify(token, jwtSecret);
      request.user = { id: payload.sub, role: payload.role };
      return next();
    } catch {
      return response.status(401).json({ code: "UNAUTHENTICATED" });
    }
  }

  function requireRole(role) {
    return (request, response, next) => {
      if (request.user?.role !== role) {
        return response.status(403).json({ code: "FORBIDDEN" });
      }
      return next();
    };
  }

  return { router, requireUser, requireRole };
}

