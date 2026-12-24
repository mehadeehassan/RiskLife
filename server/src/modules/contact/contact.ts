import { json, Router } from "express";
import { rateLimit } from "express-rate-limit";
import type { Db } from "mongodb";
import { MongoRateLimitStore } from "../../db/shared-state.ts";

export async function ensureContactIndexes(db: Db) {
  await db.collection("contactMessages").createIndex(
    { createdAt: -1 },
    { name: "contact_messages_created" },
  );
}

export function contactRouter(db: Db) {
  const router = Router({ caseSensitive: true, strict: true });
  const parse = json({ limit: "8kb", inflate: false });
  const limit = rateLimit({
    windowMs: 60_000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    store: new MongoRateLimitStore(db, "contact"),
  });

  router.post("/", limit, parse, async (req, res) => {
    if (!req.body || Array.isArray(req.body)) return res.status(400).json({ error: "Invalid request." });
    const allowed = ["name", "email", "message"];
    if (Object.keys(req.body).some((key) => !allowed.includes(key)))
      return res.status(400).json({ error: "Unexpected fields." });

    const fields: Record<string, string> = {};
    for (const [key, max] of [["name", 100], ["email", 254], ["message", 2000]] as const) {
      const value = req.body[key];
      if (typeof value !== "string")
        return res.status(422).json({ fields: { [key]: "This field is required." } });
      const trimmed = value.trim();
      if (!trimmed || trimmed.length > max || /\p{Cc}/u.test(trimmed))
        return res.status(422).json({ fields: { [key]: `Enter a valid value (maximum ${max} characters).` } });
      fields[key] = trimmed;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email))
      return res.status(422).json({ fields: { email: "Enter a valid email address." } });

    await db.collection("contactMessages").insertOne({
      name: fields.name,
      email: fields.email,
      message: fields.message,
      createdAt: new Date(),
    });
    res.status(201).json({ ok: true });
  });

  return router;
}
