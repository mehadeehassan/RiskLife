import { STATUS_CODES } from "node:http";
import type { ErrorRequestHandler } from "express";
import { ConfigurationError } from "../config/env.ts";

export const errorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  // Preserve HTTP errors from Express without returning request data or stack traces.
  if (
    error instanceof Error &&
    "status" in error &&
    typeof error.status === "number" &&
    Number.isInteger(error.status) &&
    error.status >= 400 &&
    error.status < 500
  ) {
    res.status(error.status).json({ error: STATUS_CODES[error.status] ?? "Bad Request" });
    return;
  }

  const errorType = error instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,49}$/.test(error.name)
    ? error.name
    : "UnknownError";
  const stackFrames = error instanceof Error && typeof error.stack === "string"
    ? error.stack
        .split("\n")
        .slice(1)
        .filter((line) => /^\s+at\s/.test(line))
        .slice(0, 12)
        .map((line) => line.trim().slice(0, 300))
    : [];
  // Log only stack locations. Error messages, request data and headers may
  // contain URIs, tokens or other sensitive input and are deliberately omitted.
  console.error(JSON.stringify({
    event: "api_unhandled_error",
    errorType,
    ...(error instanceof ConfigurationError ? { configurationMessage: error.message } : {}),
    stackFrames,
  }));
  res.status(500).json({ error: "Internal Server Error" });
};
