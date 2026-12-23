// Vercel's Express framework discovers src/app before other source files.
// Keep its conventional entrypoint aligned with the explicit serverless entrypoint.
export { default } from "./vercel.ts";
export { createApp } from "./application.ts";
