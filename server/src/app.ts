import cors from "cors";
import express from "express";
import { env } from "./config/env.ts";
import { errorHandler } from "./middleware/error-handler.ts";
import { healthRouter } from "./modules/health/health.routes.ts";

export const app = express();

app.disable("x-powered-by");
app.use(cors({ origin: [env.clientOrigin] }));
app.use(express.json());

app.use("/api/health", healthRouter);

app.use((_req, res) => {
  res.status(404).json({ error: "Route not found" });
});
app.use(errorHandler);
