import express from "express";
import { errorHandler } from "./middleware/error-handler.ts";
import { createRuntimeApp } from "./runtime.ts";

type RuntimeInitializer = typeof createRuntimeApp;

export function createVercelHandler(initialize: RuntimeInitializer = createRuntimeApp) {
  const app = express();
  let initialized: ReturnType<typeof createRuntimeApp> | undefined;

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
