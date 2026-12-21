import { rateLimit } from "express-rate-limit";
import { registration } from "./registration.ts";
import { toNodeHandler } from "better-auth/node";
import { Router, json } from "express";
import type { Db } from "mongodb";
import type { AuthSettings } from "../config/env.ts";
import { authenticate } from "../middleware/auth.ts";
import { createAuth } from "./auth.ts";

export async function authRouter(db: Db, settings: AuthSettings, clientOrigin: string) {
  const router = Router({ caseSensitive: true, strict: true });
  const auth = createAuth(db, settings, clientOrigin);
  await auth.$context;
  const handle = toNodeHandler(auth);

  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.get("/me", authenticate(db, settings), (req, res) => res.json(req.actor));
  // Keep raw provider signup inaccessible. Validate before calling its server API.
  router.post(
    "/sign-up/email",
    rateLimit({ windowMs: 60000, limit: 5, message: { message: "Try again in a minute." } }),
    json({ limit: "32kb", inflate: false }),
    registration(settings, clientOrigin, auth.api.signUpEmail),
  );
  router.get(["/token", "/jwks", "/get-session"], handle);
  router.post(["/sign-in/email", "/sign-out"], handle);
  return router;
}
