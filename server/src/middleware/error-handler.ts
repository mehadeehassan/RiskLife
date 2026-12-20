import { STATUS_CODES } from "node:http";
import type { ErrorRequestHandler } from "express";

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

  console.error("Unhandled API request error.");
  res.status(500).json({ error: "Internal Server Error" });
};
