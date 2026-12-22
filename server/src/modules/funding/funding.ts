import { createHmac, randomBytes } from "node:crypto";
import { Router, json, urlencoded, type Response, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { ObjectId, type Db, type Document } from "mongodb";
import type { FundingSettings } from "../../config/env.ts";
import { authorize } from "../../middleware/auth.ts";
import {
  checkoutFailureMessage,
  CheckoutGatewayError,
  checkoutInput,
  checkoutUrlFor,
  isCheckoutFailureCategory,
  startCheckout,
} from "./checkout.ts";

import { fundingDirectory } from "./ledger.ts";
import { merchant, reconcile, transaction } from "./verification.ts";
const keyPattern = /^[A-Za-z0-9_-]{16,100}$/;
const projection = {
  paidAt: 1, verifiedAt: 1, checkoutStage: 1, checkoutFailureCategory: 1,
  checkoutHttpStatus: 1, checkoutIssueAt: 1, _id: 0, tranId: 1, amountMinor: 1,
  currency: 1, state: 1, createdAt: 1, updatedAt: 1, lastCheckedAt: 1,
  reconciliationIssue: 1, reconciliationAction: 1, reconciliationHttpStatus: 1,
  gatewayResponseCategory: 1,
};

const safeCategory = (value: unknown) =>
  typeof value === "string" && /^[a-z][a-z0-9_]{0,79}$/.test(value) ? value : undefined;

export async function ensureFundingIndexes(db: Db) {
  await db.collection("funding").createIndexes([
    { key: { tranId: 1 }, unique: true },
    { key: { environment: 1, valId: 1 }, unique: true, partialFilterExpression: { valId: { $type: "string" } } },
    { key: { environment: 1, bankTranId: 1 }, unique: true, partialFilterExpression: { bankTranId: { $type: "string" } } },
    { key: { environment: 1, state: 1, paidAt: -1, tranId: -1 } },
    { key: { environment: 1, state: 1, createdAt: 1, _id: 1 } },
    { key: { payerId: 1, idempotencyKey: 1 }, unique: true },
    { key: { payerId: 1, environment: 1, createdAt: -1, _id: -1 } },
  ]);
}

function receipt(row: Document) {
  const { tranId, amountMinor, currency, state, createdAt, updatedAt } = row;
  const checkoutDiagnostic = state === "pending" &&
    (row.checkoutStage === "rejected" || row.checkoutStage === "unknown");
  const reconciliationDiagnostic = state === "pending" || state === "review";
  return { tranId, amountMinor, currency, createdAt, updatedAt,
    state: state === "paid" && !(row.verifiedAt instanceof Date) ? "risk_hold" : state,
    ...(row.verifiedAt && { verifiedAt: row.verifiedAt, paidAt: row.paidAt }),
    ...(reconciliationDiagnostic && row.lastCheckedAt instanceof Date && { lastCheckedAt: row.lastCheckedAt }),
    ...(reconciliationDiagnostic && safeCategory(row.reconciliationIssue) && {
      reconciliationIssue: safeCategory(row.reconciliationIssue),
    }),
    ...(reconciliationDiagnostic && ["retry", "waiting", "review"].includes(row.reconciliationAction) && {
      reconciliationAction: row.reconciliationAction,
    }),
    ...(reconciliationDiagnostic && Number.isInteger(row.reconciliationHttpStatus) && {
      reconciliationHttpStatus: row.reconciliationHttpStatus,
    }),
    ...(reconciliationDiagnostic && safeCategory(row.gatewayResponseCategory) && {
      gatewayResponseCategory: safeCategory(row.gatewayResponseCategory),
    }),
    ...(row.checkoutStage === "rejected" && { checkoutStage: "rejected" }),
    ...(checkoutDiagnostic && isCheckoutFailureCategory(row.checkoutFailureCategory) && {
      checkoutFailureCategory: row.checkoutFailureCategory,
    }),
    ...(checkoutDiagnostic && Number.isInteger(row.checkoutHttpStatus) && {
      checkoutHttpStatus: row.checkoutHttpStatus,
    }),
    ...(checkoutDiagnostic && row.checkoutIssueAt instanceof Date && {
      checkoutIssueAt: row.checkoutIssueAt,
    }),
  };
}

// Never infer non-creation from a missing URL, an old record or a browser return.
function replay(row: Document, res: Response, settings: FundingSettings) {
  const summary = receipt(row);
  if (row.state !== "pending") return res.json(summary);
  if (row.checkoutStage === "rejected" && !row.sessionKey && !row.checkoutUrl)
    return res.status(422).json({
      ...summary, code: "CHECKOUT_REJECTED",
      ...(isCheckoutFailureCategory(row.checkoutFailureCategory) && {
        error: checkoutFailureMessage(row.checkoutFailureCategory),
      }),
    });
  const url = checkoutUrlFor(row.checkoutUrl, settings.gateway);
  if (url && row.sessionKey) {
    const started = row.checkoutAt ?? row.createdAt;
    if (started instanceof Date && Date.now() < started.getTime() + 15 * 60 * 1000)
      return res.json({ ...summary, environment: settings.environment, checkoutUrl: url });
    return res.status(202).json({ ...summary, code: "CHECKOUT_EXPIRED" });
  }
  return res.status(202).json({
    ...summary, code: "CHECKOUT_UNCONFIRMED",
    ...(isCheckoutFailureCategory(row.checkoutFailureCategory) && {
      error: checkoutFailureMessage(row.checkoutFailureCategory),
    }),
  });
}

function checkoutErrorStatus(error: CheckoutGatewayError) {
  if (error.category === "gateway_timeout") return 504;
  if (["gateway_dns_error", "gateway_tls_error", "gateway_connection_error", "gateway_network_error"]
    .includes(error.category) ||
      (error.category === "gateway_http_error" && (error.httpStatus === 429 || (error.httpStatus ?? 0) >= 500)))
    return 503;
  return 502;
}

export function fundingRouter(
  db: Db,
  guard: RequestHandler,
  settings: FundingSettings | null,
  clientOrigin: string,
  send: typeof fetch = fetch,
) {
  const router = Router({ caseSensitive: true, strict: true });
  const environment = settings?.environment ?? "sandbox";
  const funding = db.collection("funding");
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  const form = urlencoded({ extended: false, limit: "16kb", parameterLimit: 100, inflate: false });
  router.post("/ipn", form, async (req, res) => {
    const result = await reconcile(db, settings, send, req.body, "ipn");
    if (result.httpStatus === 503) res.set("Retry-After", "30");
    res.status(result.httpStatus).json(result.httpStatus === 200
      ? { received: true }
      : { error: "Notification not accepted." });
  });

  router.post("/return/:outcome", form, async (req, res) => {
    const outcome = req.params.outcome;
    if (!["success", "fail", "cancel"].includes(outcome)) return res.sendStatus(404);
    const page = new URL("/funding", clientOrigin);
    page.searchParams.set("outcome", outcome);
    const id = req.body?.tran_id;
    if (typeof id === "string" && transaction.test(id)) {
      await reconcile(db, settings, send, req.body, "return");
      page.searchParams.set("tranId", id);
    }
    res.redirect(303, page.href);
  });

  router.use(guard, authorize("donor", "volunteer", "admin"));
  // Restore without persisting contact details in the browser or contacting SSLCommerz.
  router.get("/checkout", async (req, res) => {
    if (!req.actor) return res.sendStatus(401);
    const idempotencyKey = req.get("Idempotency-Key");
    if (!idempotencyKey || !keyPattern.test(idempotencyKey))
      return res.status(400).json({ error: "Invalid checkout key." });
    if (!settings) return res.status(503).json({
      code: "GATEWAY_NOT_CONFIGURED",
      checkoutFailureCategory: "gateway_configuration_missing",
      error: checkoutFailureMessage("gateway_configuration_missing"),
    });
    const row = await funding.findOne({
      payerId: new ObjectId(req.actor.id), environment, idempotencyKey,
    });
    if (!row) return res.status(404).json({ error: "Checkout not found." });
    return replay(row, res, settings);
  });
  const limitCheckout = rateLimit({
    windowMs: 60_000, limit: 20, keyGenerator: (req) => req.actor!.id,
    message: { error: "Too many checkout requests. Try again later." },
  });
  router.post("/", limitCheckout, json({ limit: "4kb", inflate: false }), async (req, res) => {
    if (!req.actor) return res.sendStatus(401);
    const idempotencyKey = req.get("Idempotency-Key");
    if (!idempotencyKey || !keyPattern.test(idempotencyKey))
      return res.status(400).json({ error: "Supply a valid Idempotency-Key." });
    const input = checkoutInput(req.body, req.actor);
    if (!input) return res.status(422).json({ error: "Invalid BDT amount or payer information." });
    if (!settings) return res.status(503).json({
      code: "GATEWAY_NOT_CONFIGURED",
      checkoutFailureCategory: "gateway_configuration_missing",
      error: checkoutFailureMessage("gateway_configuration_missing"),
    });

    const payerId = new ObjectId(req.actor.id);
    const tranId = randomBytes(15).toString("hex");
    const requestFingerprint = createHmac("sha256", settings.password)
      .update(JSON.stringify([environment, settings.storeId, payerId, input])).digest("hex");
    const now = new Date();
    const attempt = {
      merchant: merchant(settings), payerId, payerName: input.name, payerEmail: input.email, tranId, environment,
      idempotencyKey, requestFingerprint, amountMinor: input.amountMinor, currency: input.currency,
      state: "pending", checkoutStage: "starting", createdAt: now, updatedAt: now,
    };
    // Only the successful insert can initiate. A crash or timeout never permits a second POST.
    try {
      await funding.insertOne(attempt, { writeConcern: { w: "majority" } });
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === 11000)) throw error;
      const existing = await funding.findOne({ payerId, idempotencyKey });
      if (!existing || existing.requestFingerprint !== requestFingerprint)
        return res.status(409).json({ error: "This key belongs to a different checkout." });
      return replay(existing, res, settings);
    }

    const reservation = { payerId, tranId, state: "pending", checkoutStage: "starting" };
    let session;
    try {
      session = await startCheckout(settings, input, tranId, send);
    } catch (error) {
      const failure = error instanceof CheckoutGatewayError
        ? error
        : new CheckoutGatewayError("gateway_network_error");
      const attemptedAt = new Date();
      const httpStatus = checkoutErrorStatus(failure);
      await funding.updateOne(reservation, {
        $set: {
          checkoutStage: "unknown",
          checkoutFailureCategory: failure.category,
          ...(failure.httpStatus !== undefined && { checkoutHttpStatus: failure.httpStatus }),
          checkoutIssueAt: attemptedAt,
          updatedAt: attemptedAt,
        },
      }, { writeConcern: { w: "majority" } });
      if (httpStatus === 503) res.set("Retry-After", "30");
      return res.status(httpStatus).json({
        code: "CHECKOUT_UNCONFIRMED",
        checkoutFailureCategory: failure.category,
        checkoutHttpStatus: failure.httpStatus,
        checkoutIssueAt: attemptedAt,
        error: checkoutFailureMessage(failure.category),
        tranId, state: "pending",
      });
    }
    const updatedAt = new Date();
    if (session.kind === "rejected") {
      const saved = await funding.updateOne(
        reservation,
        { $set: {
          checkoutStage: "rejected",
          checkoutFailureCategory: session.failureCategory,
          checkoutHttpStatus: session.httpStatus,
          checkoutIssueAt: updatedAt,
          updatedAt,
        } },
        { writeConcern: { w: "majority" } },
      );
      if (!saved.matchedCount) return res.status(409).json({ error: "Checkout changed. Check your history." });
      return replay({
        ...attempt, checkoutStage: "rejected", checkoutFailureCategory: session.failureCategory,
        checkoutHttpStatus: session.httpStatus, checkoutIssueAt: updatedAt, updatedAt,
      }, res, settings);
    }
    const saved = await funding.updateOne(
      reservation,
      { $set: {
          checkoutUrl: session.checkoutUrl,
          sessionKey: session.sessionKey,
          checkoutStage: "ready",
          checkoutAt: updatedAt,
          updatedAt,
        } },
      { writeConcern: { w: "majority" } },
    );
    if (!saved.matchedCount) return res.status(409).json({ error: "Checkout changed. Check your history." });
    res.status(201).json({ ...receipt(attempt), updatedAt, environment, checkoutUrl: session.checkoutUrl });
  });

  const recheck = (admin: boolean): RequestHandler => async (req, res) => {
    if (!req.actor) return res.sendStatus(401);
    if (req.headers["transfer-encoding"] || Number(req.headers["content-length"] ?? 0) !== 0 ||
        Object.keys(req.query).length) return res.status(400).json({ error: "No input allowed." });
    const result = await reconcile(db, settings, send, { tran_id: req.params.tranId },
      admin ? "admin" : "owner", admin ? undefined : new ObjectId(req.actor.id));
    if (result.httpStatus !== 200) {
      if (result.httpStatus === 503) res.set("Retry-After", "30");
      const message = result.code === "gateway_configuration"
        ? "Gateway credentials or configuration need attention."
        : result.code === "gateway_unavailable" || result.code === "temporarily_unavailable"
          ? "Could not contact SSLCommerz; try again later."
          : result.code === "manual_review"
            ? "We could not confirm the payment status yet. Your contribution has not been marked successful. Please try again later."
            : result.code === "not_found"
              ? "Payment record not found."
              : result.code === "unauthorized"
                ? "Authentication is required."
                : "Payment check could not be completed.";
      return res.status(result.httpStatus).json({ error: message, code: result.code });
    }
    const message = result.code === "verified" || result.state === "paid"
      ? "Payment verified successfully."
      : result.code === "failed"
        ? "Gateway confirms payment failed."
        : result.code === "canceled"
          ? "Gateway confirms payment was canceled."
          : result.code === "manual_review"
            ? "Payment needs manual review."
            : "Payment is still pending.";
    res.json({ checked: true, state: result.state, code: result.code, message });
  };
  router.post("/:tranId/reconcile", limitCheckout, recheck(false));
  router.post("/reconciliation/:tranId", authorize("admin"), limitCheckout, recheck(true));

  const list: RequestHandler = async (req, res) => {
    if (!req.actor) return res.sendStatus(401);
    const { page = "1", pageSize = "10" } = req.query;
    if (Object.keys(req.query).some((key) => !["page", "pageSize"].includes(key)) ||
        typeof page !== "string" || !/^[1-9]\d{0,4}$/.test(page) ||
        typeof pageSize !== "string" || !/^[1-9]\d?$/.test(pageSize) || Number(pageSize) > 50)
      return res.status(400).json({ error: "Invalid funding page." });
    if (req.path === "/reconciliation") {
      const filter = { environment, state: { $in: ["pending", "review"] }, checkoutStage: { $ne: "rejected" } };
      const fields = { _id: 0, payerName: 1, amountMinor: 1, tranId: 1, createdAt: 1, state: 1,
        lastCheckedAt: 1, reconciliationIssue: 1, reconciliationAction: 1,
        reconciliationHttpStatus: 1, gatewayResponseCategory: 1,
        checkoutFailureCategory: 1, checkoutHttpStatus: 1, checkoutIssueAt: 1 };
      const [rows, total] = await Promise.all([
        funding.find(filter, { projection: fields }).sort({ createdAt: 1, _id: 1 })
          .skip((Number(page) - 1) * Number(pageSize)).limit(Number(pageSize)).toArray(),
        funding.countDocuments(filter),
      ]);
      const items = rows.map(({ tranId, payerName, amountMinor, createdAt, state, lastCheckedAt,
        reconciliationIssue, reconciliationAction, reconciliationHttpStatus, gatewayResponseCategory,
        checkoutFailureCategory, checkoutHttpStatus, checkoutIssueAt }) => ({
        tranId, payerName, amountMinor, createdAt, state, lastCheckedAt, reconciliationIssue, reconciliationAction,
        reconciliationHttpStatus, gatewayResponseCategory, checkoutFailureCategory, checkoutHttpStatus, checkoutIssueAt,
      }));
      return res.json({ items, total, page: Number(page), pageSize: Number(pageSize), environment });
    }
    if (req.path === "/")
      return res.json(await fundingDirectory(
        db, environment, Number(page), Number(pageSize), req.actor.role === "admin",
      ));
    const filter = { payerId: new ObjectId(req.actor.id), environment };
    const [rows, total] = await Promise.all([
      funding.find(filter, { projection }).sort({ createdAt: -1, _id: -1 })
        .skip((Number(page) - 1) * Number(pageSize)).limit(Number(pageSize)).toArray(),
      funding.countDocuments(filter),
    ]);
    res.json({ environment, items: rows.map(receipt), page: Number(page), pageSize: Number(pageSize), total });
  };
  router.get("/reconciliation", authorize("admin"), list);
  router.get(["/", "/my"], list);

  router.get("/:tranId", async (req, res) => {
    if (!req.actor) return res.sendStatus(401);
    const tranId = req.params.tranId;
    if (!transaction.test(tranId)) return res.status(400).json({ error: "Invalid reference." });
    const filter = { environment, tranId, ...(req.actor.role !== "admin" && { payerId: new ObjectId(req.actor.id) }) };
    const row = await funding.findOne(filter, { projection });
    if (!row) return res.status(404).json({ error: "Funding record not found." });
    res.json(receipt(row));
  });
  return router;
}
