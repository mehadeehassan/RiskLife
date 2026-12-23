// Vercel's Express detector requires the discovered entrypoint itself to import
// Express. Re-export the single lazy app instance; do not create another one.
import express from "express";
import handler from "./vercel.ts";

const app: express.Express = handler;

export default app;
export { createApp } from "./application.ts";
