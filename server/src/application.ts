import cors from "cors";
import express from "express";
import { errorHandler } from "./middleware/error-handler.ts";
import { apiSecurityHeaders } from "./middleware/security-headers.ts";
import { healthRouter } from "./modules/health/health.routes.ts";

export function createApp(
  clientOrigin: string,
  ping: () => Promise<void>,
  auth?: express.Router,
  uploads?: express.Router,
  users?: express.Router,
  requests?: express.Router,
  master?: express.Router,
  dashboard?: express.Router,
  donors?: express.Router,
  funding?: express.Router,
  chat?: express.Router,
  trustedProxyHops = 0,
  contact?: express.Router,
  content?: express.Router,
) {
  const app = express();

  app.set("trust proxy", trustedProxyHops);
  app.disable("x-powered-by");
  app.use(apiSecurityHeaders);
  app.use(cors({
    origin: [clientOrigin],
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "If-Match"],
  }));
  if (auth) app.use("/api/auth", auth);
  if (uploads) app.use("/api/uploads", uploads);
  if (users) app.use("/api/users", users);
  if (requests) app.use("/api/donation-requests", requests);
  if (master) app.use("/api/master-data", master);
  if (dashboard) app.use("/api/dashboard", dashboard);
  if (donors) app.use("/api/donors", donors);
  if (funding) app.use("/api/funding", funding);
  if (chat) app.use("/api/chat", chat);
  if (contact) app.use("/api/contact", contact);
  if (content) app.use("/api/content", content);
  app.use(express.json());

  app.use("/api", healthRouter(ping));

  app.use((_req, res) => {
    res.status(404).json({ error: "Route not found" });
  });
  app.use(errorHandler);
  return app;
}