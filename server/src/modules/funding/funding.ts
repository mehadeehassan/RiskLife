import { createHmac, randomBytes } from "node:crypto";
import { Router, json, urlencoded, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { ObjectId, type Db, type Document } from "mongodb";
import type { FundingSettings } from "../../config/env.ts";
import { authorize } from "../../middleware/auth.ts";
import { checkoutInput, startCheckout } from "./checkout.ts";

const environment = "sandbox";
const transaction = /^[a-f0-9]{30}$/;
const projection = { _id: 0, tranId: 1, amountMinor: 1, currency: 1, state: 1, createdAt: 1, updatedAt: 1 };

export async function ensureFundingIndexes(db: Db) {
  await db.collection("funding").createIndexes([
    { key: { tranId: 1 }, unique: true },
    { key: { payerId: 1, idempotencyKey: 1 }, unique: true },
    { key: { payerId: 1, environment: 1, createdAt: -1, _id: -1 } },
  ]);
}

function receipt(row: Document) {
  const { tranId, amountMinor, currency, state, createdAt, updatedAt } = row;
  return { tranId, amountMinor, currency, state, createdAt, updatedAt };
}

export function fundingRouter(
  db: Db,
  guard: RequestHandler,
  settings: FundingSettings | null,
  clientOrigin: string,
  send: typeof fetch = fetch,
) {
  const router = Router({ caseSensitive: true, strict: true });
  const funding = db.collection("funding");
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  // Browser POSTs carry no authority. Never update payment state on this path.
  router.post("/return/:outcome", urlencoded({ extended: false, limit: "16kb" }), (req, res) => {
    const outcome = req.params.outcome;
    if (!["success", "fail", "cancel"].includes(outcome)) return res.sendStatus(404);
    const page = new URL("/funding", clientOrigin);
    page.searchParams.set("outcome", outcome);
    const id = req.body?.tran_id;
    if (typeof id === "string" && transaction.test(id)) page.searchParams.set("tranId", id);
    res.redirect(303, page.href);
  });

  router.use(guard, authorize("donor", "volunteer", "admin"));
  const limitCheckout = rateLimit({
    windowMs: 60_000, limit: 20, keyGenerator: (req) => req.actor!.id,
    message: { error: "Too many checkout requests. Try again later." },
  });
  router.post("/", limitCheckout, json({ limit: "4kb", inflate: false }), async (req, res) => {
    if (!req.actor) return res.sendStatus(401);
    const idempotencyKey = req.get("Idempotency-Key");
    if (!idempotencyKey || !/^[A-Za-z0-9_-]{16,100}$/.test(idempotencyKey))
      return res.status(400).json({ error: "Supply a valid Idempotency-Key." });
    const input = checkoutInput(req.body, req.actor);
    if (!input) return res.status(422).json({ error: "Invalid BDT amount or payer information." });
    if (!settings) return res.status(503).json({ error: "Sandbox checkout is not configured." });

    const payerId = new ObjectId(req.actor.id);
    const tranId = randomBytes(15).toString("hex");
    const requestFingerprint = createHmac("sha256", settings.password)
      .update(JSON.stringify([environment, settings.storeId, payerId, input])).digest("hex");
    const now = new Date();
    const attempt = {
      payerId, payerName: input.name, payerEmail: input.email, tranId, environment,
      idempotencyKey, requestFingerprint, amountMinor: input.amountMinor, currency: input.currency,
      state: "pending", createdAt: now, updatedAt: now,
    };
    // Only the successful insert can initiate. A crash or timeout never permits a second POST.
    try {
      await funding.insertOne(attempt, { writeConcern: { w: "majority" } });
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === 11000)) throw error;
      const existing = await funding.findOne({ payerId, idempotencyKey });
      if (!existing || existing.requestFingerprint !== requestFingerprint)
        return res.status(409).json({ error: "This key belongs to a different checkout." });
      const reusable = existing.state === "pending" && existing.checkoutUrl &&
        Date.now() - existing.createdAt.getTime() < 15 * 60 * 1000;
      return res.status(reusable ? 200 : 202).json({
        ...receipt(existing), ...(reusable && { checkoutUrl: existing.checkoutUrl }),
      });
    }

    let session;
    try {
      session = await startCheckout(settings, input, tranId, send);
    } catch (error) {
      const timeout = error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name);
      return res.status(timeout ? 504 : 502).json({
        error: "Checkout could not be confirmed. Check your history before trying again.",
        tranId, state: "pending",
      });
    }
    const updatedAt = new Date();
    const saved = await funding.updateOne(
      { payerId, tranId, state: "pending" },
      { $set: { ...session, updatedAt } },
      { writeConcern: { w: "majority" } },
    );
    if (!saved.matchedCount) return res.status(409).json({ error: "Checkout changed. Check your history." });
    res.status(201).json({ ...receipt(attempt), updatedAt, checkoutUrl: session.checkoutUrl });
  });

  router.get("/my", async (req, res) => {
    if (!req.actor) return res.sendStatus(401);
    const { page = "1", pageSize = "10" } = req.query;
    if (Object.keys(req.query).some((key) => !["page", "pageSize"].includes(key)) ||
        typeof page !== "string" || !/^[1-9]\d{0,4}$/.test(page) ||
        typeof pageSize !== "string" || !/^[1-9]\d?$/.test(pageSize) || Number(pageSize) > 50)
      return res.status(400).json({ error: "Invalid funding page." });
    const filter = { payerId: new ObjectId(req.actor.id), environment };
    const [rows, total] = await Promise.all([
      funding.find(filter, { projection }).sort({ createdAt: -1, _id: -1 })
        .skip((Number(page) - 1) * Number(pageSize)).limit(Number(pageSize)).toArray(),
      funding.countDocuments(filter),
    ]);
    res.json({ items: rows.map(receipt), page: Number(page), pageSize: Number(pageSize), total });
  });

  router.get("/:tranId", async (req, res) => {
    if (!req.actor) return res.sendStatus(401);
    const tranId = req.params.tranId;
    if (!transaction.test(tranId)) return res.status(400).json({ error: "Invalid reference." });
    const row = await funding.findOne({ payerId: new ObjectId(req.actor.id), environment, tranId }, { projection });
    if (!row) return res.status(404).json({ error: "Funding record not found." });
    res.json(receipt(row));
  });
  return router;
}
