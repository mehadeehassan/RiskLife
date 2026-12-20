import { Router } from "express";

export function healthRouter(ping: () => Promise<void>) {
  const router = Router();

  router.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  router.get("/ready", async (_req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      await ping();
      res.json({ status: "ready" });
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });

  return router;
}
