import express from "express";
import { errorHandler } from "./middleware/error-handler.ts";
import { createRuntimeApp } from "./runtime.ts";

type RuntimeInitializer = typeof createRuntimeApp;

export function createVercelHandler(initialize: RuntimeInitializer = createRuntimeApp) {
  const app = express();
  let initialized: ReturnType<typeof createRuntimeApp> | undefined;

  // Standalone Server Projects can receive frontend paths directly. Do not
  // initialize MongoDB/auth for paths outside the API surface.
  app.use((req, res, next) => {
    // Keep liveness independent from MongoDB and the rest of runtime startup.
    if (req.method === "GET" && req.path === "/api/health") {
      res.set("Cache-Control", "no-store").json({ status: "ok" });
      return;
    }
    if (req.path === "/api" || req.path.startsWith("/api/")) {
      next();
      return;
    }
    res.status(404).json({ error: "Route not found" });
  });

  app.use(async (req, res, next) => {
    try {
      initialized ??= initialize().catch((error) => {
        initialized = undefined;
        throw error;
      });
      const runtime = await initialized;
      runtime.app(req, res, next);
    } catch (error) {
      next(error);
    }
  });
  app.use(errorHandler);
  return app;
}

export default createVercelHandler();
