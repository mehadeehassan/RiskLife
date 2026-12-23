import { rateLimit } from "express-rate-limit";
import { registration } from "./registration.ts";
import { toNodeHandler } from "better-auth/node";
import { Router, json } from "express";
import type { Db } from "mongodb";
import type { AuthSettings } from "../config/env.ts";
import { authenticate } from "../middleware/auth.ts";
import { createAuth } from "./auth.ts";
import { MongoRateLimitStore } from "../db/shared-state.ts";

export async function authRouter(
  db: Db,
  settings: AuthSettings,
  clientOrigin: string,
  guard = authenticate(db, settings),
) {
  const router = Router({ caseSensitive: true, strict: true });
  const auth = createAuth(db, settings, clientOrigin);
  await auth.$context;
  const handle = toNodeHandler(auth);

  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.get("/me", guard, (req, res) => res.json(req.actor));
  // Keep raw provider signup inaccessible. Validate before calling its server API.
  router.post(
    "/sign-up/email",
    rateLimit({
      windowMs: 60000,
      limit: 5,
      store: new MongoRateLimitStore(db, "auth-signup"),
      message: { message: "Try again in a minute." },
    }),
    json({ limit: "32kb", inflate: false }),
    registration(db, settings, clientOrigin, auth.api.signUpEmail),
  );
  router.get(["/token", "/jwks", "/get-session"], handle);
  router.post("/sign-in/email", handle);
  router.post(
    "/sign-out",
    toNodeHandler(async (request) => {
      const response = await auth.handler(request);
      if (!response.ok) return response;
      // Better Auth 1.7 can clear cookies even when session deletion fails.
      // Verify with the original cookie before relaying the clearing headers.
      const remaining = await auth.api.getSession({
        headers: request.headers,
        query: { disableCookieCache: true, disableRefresh: true },
      });
      if (remaining) return Response.json({ error: "Logout unavailable" }, { status: 503 });
      return response;
    }),
  );
  return router;
}
