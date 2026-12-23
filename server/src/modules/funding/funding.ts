import { createHmac, randomBytes } from "node:crypto";
import { Router, json, urlencoded, type Response, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { ObjectId, type Collection, type Db, type Document } from "mongodb";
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
import { MongoRateLimitStore } from "../../db/shared-state.ts";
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
    { key: { retryOf: 1, checkoutStage: 1 }, partialFilterExpression: { retryOf: { $type: "string" } } },
    { key: { retriedBy: 1 }, partialFilterExpression: { retriedBy: { $type: "string" } } },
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

function reconciliationErrorMessage(code: string) {
  return code === "gateway_configuration"
    ? "Gateway credentials or configuration need attention."
    : code === "gateway_unavailable" || code === "temporarily_unavailable"
      ? "Could not contact SSLCommerz; try again later."
      : code === "manual_review"
        ? "We could not confirm the payment status yet. Your contribution has not been marked successful. Please try again later."
        : code === "not_found"
          ? "Payment record not found."
          : code === "unauthorized"
            ? "Authentication is required."
            : "Payment check could not be completed.";
}

async function createCheckoutAttempt({
  funding, settings, environment, payerId, idempotencyKey, input, send, res, retryOf, onReady,
}: {
  funding: Collection<Document>;
  settings: FundingSettings | null;
  environment: string;
  payerId: ObjectId;
  idempotencyKey: string;
  input: NonNullable<ReturnType<typeof checkoutInput>>;
  send: typeof fetch;
  res: Response;
  retryOf?: string;
  onReady?: (childTranId: string) => Promise<boolean>;
}) {
  if (!settings) return res.status(503).json({
    code: "GATEWAY_NOT_CONFIGURED",
    checkoutFailureCategory: "gateway_configuration_missing",
    error: checkoutFailureMessage("gateway_configuration_missing"),
  });
  const tranId = randomBytes(15).toString("hex");
  const requestFingerprint = createHmac("sha256", settings.password)
    .update(JSON.stringify([environment, settings.storeId, payerId, input])).digest("hex");
  const now = new Date();
  const attempt = {
    merchant: merchant(settings), payerId, payerName: input.name, payerEmail: input.email, tranId, environment,
    idempotencyKey, requestFingerprint, amountMinor: input.amountMinor, currency: input.currency,
    state: "pending", checkoutStage: "starting", createdAt: now, updatedAt: now,
    ...(retryOf && { retryOf }),
  };
  try {
    await funding.insertOne(attempt, { writeConcern: { w: "majority" } });
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === 11000)) throw error;
    const existing = await funding.findOne({ payerId, idempotencyKey });
    if (!existing || existing.requestFingerprint !== requestFingerprint)
      return res.status(409).json({ error: "This key belongs to a different checkout." });
    if (retryOf && onReady && existing.checkoutStage === "ready" && existing.sessionKey &&
        checkoutUrlFor(existing.checkoutUrl, settings.gateway) && !(await onReady(existing.tranId)))
      return res.status(409).json({ error: "A retry has already been linked to this payment." });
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
  if (onReady && !(await onReady(tranId)))
    return res.status(409).json({ error: "A retry has already been linked to this payment." });
  return res.status(201).json({ ...receipt(attempt), updatedAt, environment, checkoutUrl: session.checkoutUrl });
}

const retryGraphProjection = {
  _id: 1, tranId: 1, payerId: 1, environment: 1, state: 1, verifiedAt: 1, createdAt: 1,
  checkoutStage: 1, retryOf: 1, retriedBy: 1, payerName: 1, amountMinor: 1,
  lastCheckedAt: 1, reconciliationIssue: 1, reconciliationAction: 1,
  reconciliationHttpStatus: 1, gatewayResponseCategory: 1, checkoutFailureCategory: 1,
  checkoutHttpStatus: 1, checkoutIssueAt: 1,
};

async function loadRetryRows(funding: Collection<Document>, environment: string, payerId?: ObjectId) {
  const scope = { environment, ...(payerId && { payerId }) };
  const rows = await funding.find({
    ...scope,
    $or: [
      { state: { $in: ["pending", "review", "failed", "risk_hold"] } },
      { retryOf: { $type: "string" } },
      { retriedBy: { $type: "string" } },
    ],
  }, { projection: retryGraphProjection }).toArray();
  const byId = new Map<string, Document>();
  for (const row of rows) {
    if (typeof row.tranId === "string" && transaction.test(row.tranId)) byId.set(row.tranId, row);
  }

  const attempted = new Set(byId.keys());
  const collectReferences = (source: Iterable<Document>) => {
    const found = new Set<string>();
    for (const row of source) {
      for (const value of [row.retryOf, row.retriedBy]) {
        if (typeof value === "string" && transaction.test(value) && !attempted.has(value)) found.add(value);
      }
    }
    return found;
  };
  let references = collectReferences(byId.values());
  while (references.size) {
    const batch = [...references].filter((id) => !attempted.has(id));
    if (!batch.length) break;
    for (const id of batch) attempted.add(id);
    const referencedRows = await funding.find({
      ...scope, tranId: { $in: batch },
    }, { projection: retryGraphProjection }).toArray();
    for (const row of referencedRows) {
      if (typeof row.tranId === "string" && transaction.test(row.tranId)) byId.set(row.tranId, row);
    }
    references = collectReferences(referencedRows);
  }
  return [...byId.values()];
}

function analyseRetryChains(rows: Document[]) {
  const byId = new Map<string, Document>();
  for (const row of rows) {
    if (typeof row.tranId === "string" && transaction.test(row.tranId)) byId.set(row.tranId, row);
  }
  const parentById = new Map<string, string>();
  const sameRetryOwner = (parent: Document, child: Document) =>
    parent.environment === child.environment &&
    parent.payerId instanceof ObjectId && child.payerId instanceof ObjectId &&
    parent.payerId.equals(child.payerId);

  for (const child of byId.values()) {
    if (typeof child.retryOf !== "string" || !transaction.test(child.retryOf)) continue;
    const parent = byId.get(child.retryOf);
    if (parent && parent.tranId !== child.tranId && sameRetryOwner(parent, child))
      parentById.set(child.tranId, parent.tranId);
  }

  const reverseClaims = new Map<string, string[]>();
  for (const parent of byId.values()) {
    if (typeof parent.retriedBy !== "string" || !transaction.test(parent.retriedBy)) continue;
    const child = byId.get(parent.retriedBy);
    if (!child || child.retryOf !== undefined || !sameRetryOwner(parent, child)) continue;
    const claims = reverseClaims.get(child.tranId) ?? [];
    claims.push(parent.tranId);
    reverseClaims.set(child.tranId, claims);
  }
  for (const [childId, parents] of reverseClaims) {
    if (parents.length === 1 && !parentById.has(childId)) parentById.set(childId, parents[0]);
  }

  const location = new Map<string, { root: string; depth: number } | null>();
  function locate(id: string) {
    if (location.has(id)) return location.get(id) ?? null;
    const path: string[] = [];
    const visited = new Set<string>();
    let current = id;
    while (parentById.has(current)) {
      if (visited.has(current)) {
        for (const pathId of path) location.set(pathId, null);
        return null;
      }
      const known = location.get(current);
      if (known === null) {
        for (const pathId of path) location.set(pathId, null);
        return null;
      }
      if (known) {
        let resolved = known;
        for (let index = path.length - 1; index >= 0; index--) {
          resolved = { root: resolved.root, depth: resolved.depth + 1 };
          location.set(path[index], resolved);
        }
        return location.get(id) ?? null;
      }
      visited.add(current);
      path.push(current);
      current = parentById.get(current)!;
    }
    let resolved = { root: current, depth: 0 };
    location.set(current, resolved);
    for (let index = path.length - 1; index >= 0; index--) {
      resolved = { root: resolved.root, depth: resolved.depth + 1 };
      location.set(path[index], resolved);
    }
    return location.get(id) ?? null;
  }

  const depthById = new Map<string, number>();
  const groups = new Map<string, Document[]>();
  for (const id of byId.keys()) {
    const resolved = locate(id);
    const root = resolved?.root ?? id;
    depthById.set(id, resolved?.depth ?? 0);
    const group = groups.get(root) ?? [];
    group.push(byId.get(id)!);
    groups.set(root, group);
  }

  const safeParentById = new Map<string, string>();
  for (const [child, parent] of parentById) {
    const childLocation = location.get(child);
    const parentLocation = location.get(parent);
    if (childLocation && parentLocation && childLocation.root === parentLocation.root)
      safeParentById.set(child, parent);
  }
  const replacedCandidates = new Map<string, { tranId: string; distance: number }[]>();
  for (const row of byId.values()) {
    if (row.state !== "paid" || !(row.verifiedAt instanceof Date)) continue;
    let childId = row.tranId as string;
    let distance = 1;
    const visited = new Set<string>([childId]);
    while (safeParentById.has(childId)) {
      const parentId = safeParentById.get(childId)!;
      if (visited.has(parentId)) break;
      visited.add(parentId);
      const parent = byId.get(parentId)!;
      if (parent.state !== "paid") {
        const candidates = replacedCandidates.get(parentId) ?? [];
        candidates.push({ tranId: row.tranId, distance });
        replacedCandidates.set(parentId, candidates);
      }
      childId = parentId;
      distance++;
    }
  }
  const replacedBy = new Map<string, string>();
  for (const [parentId, candidates] of replacedCandidates) {
    candidates.sort((left, right) => left.distance - right.distance || left.tranId.localeCompare(right.tranId));
    replacedBy.set(parentId, candidates[0].tranId);
  }
  return { groups, depthById, replacedBy };
}

function verifiedFundingRow(row: Document) {
  return row.state === "paid" && row.verifiedAt instanceof Date;
}

function actionableFundingRow(row: Document) {
  return ["review", "failed", "risk_hold"].includes(row.state) ||
    (row.state === "pending" && row.checkoutStage !== "rejected");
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

  const limitPublicCallbacks = rateLimit({
    windowMs: 60_000,
    limit: 60,
    store: new MongoRateLimitStore(db, "funding-callback"),
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many payment callback requests. Try again later." },
  });
  const form = urlencoded({ extended: false, limit: "16kb", parameterLimit: 100, inflate: false });
  router.post("/ipn", limitPublicCallbacks, form, async (req, res) => {
    const result = await reconcile(db, settings, send, req.body, "ipn");
    if (result.httpStatus === 503) res.set("Retry-After", "30");
    res.status(result.httpStatus).json(result.httpStatus === 200
      ? { received: true }
      : { error: "Notification not accepted." });
  });

  router.post("/return/:outcome", limitPublicCallbacks, form, async (req, res) => {
    const outcome = req.params.outcome;
    if (typeof outcome !== "string" || !["success", "fail", "cancel"].includes(outcome))
      return res.sendStatus(404);
    const page = new URL("/funding", clientOrigin);
    page.searchParams.set("outcome", outcome);
    const id = req.body?.tran_id;
    if (typeof id === "string" && transaction.test(id)) {
      if (outcome !== "cancel") await reconcile(db, settings, send, req.body, "return");
      page.searchParams.set("tranId", id);
    }
    res.redirect(303, page.href);
  });

  router.use(guard, authorize("donor", "volunteer", "admin"));
  const limitCheckout = rateLimit({
    windowMs: 60_000,
    limit: 20,
    keyGenerator: (req) => req.actor!.id,
    store: new MongoRateLimitStore(db, "funding-checkout"),
    message: { error: "Too many checkout requests. Try again later." },
  });
  router.post("/", limitCheckout, json({ limit: "4kb", inflate: false }), async (req, res) => {
    if (!req.actor) return res.sendStatus(401);
    const idempotencyKey = req.get("Idempotency-Key");
    if (!idempotencyKey || !keyPattern.test(idempotencyKey))
      return res.status(400).json({ error: "Supply a valid Idempotency-Key." });
    const input = checkoutInput(req.body, req.actor);
    if (!input) return res.status(422).json({ error: "Invalid BDT amount or payer information." });
    const payerId = new ObjectId(req.actor.id);
    return createCheckoutAttempt({
      funding, settings, environment, payerId, idempotencyKey, input, send, res,
    });
  });

  router.post("/:tranId/retry", limitCheckout, json({ limit: "4kb", inflate: false }), async (req, res) => {
    if (!req.actor) return res.sendStatus(401);
    const tranId = req.params.tranId;
    if (typeof tranId !== "string" || !transaction.test(tranId))
      return res.status(400).json({ error: "Invalid reference." });
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).length !== 1 || !Object.hasOwn(body, "phone") || typeof body.phone !== "string")
      return res.status(400).json({ error: "Supply only the payer phone number." });

    const payerId = new ObjectId(req.actor.id);
    const parentFilter = { tranId, payerId, environment };
    const parent = await funding.findOne(parentFilter);
    if (!parent) return res.status(404).json({ error: "Funding record not found." });
    const originalState = parent.state;

    const checked = await reconcile(db, settings, send, { tran_id: tranId }, "owner", payerId);
    if (checked.httpStatus !== 200) {
      if (checked.httpStatus === 503) res.set("Retry-After", "30");
      const current = await funding.findOne(parentFilter);
      return res.status(checked.httpStatus).json({
        error: reconciliationErrorMessage(checked.code), code: checked.code,
        ...(current && { state: current.state }),
      });
    }

    const current = await funding.findOne(parentFilter);
    if (!current) return res.status(404).json({ error: "Funding record not found." });
    const retryAnalysis = analyseRetryChains(await loadRetryRows(funding, environment, payerId));
    const replacedBy = retryAnalysis.replacedBy.get(tranId);
    if (replacedBy) return res.status(409).json({
      error: "A newer payment in this retry chain has already been verified.",
      code: "replaced",
      state: "replaced",
      replacedBy,
    });
    if (current.retriedBy) return res.status(409).json({
      error: "A retry has already been started for this payment.",
      code: "retry_already_used",
      state: current.state,
    });
    if (originalState !== "pending" || current.checkoutStage === "rejected" ||
        checked.state !== "pending" || current.state !== "pending")
      return res.status(409).json({
        error: current.state === "paid"
          ? "Payment verified successfully."
          : "This payment is not eligible for another checkout.",
        code: current.state === "paid" ? "verified" : "not_retryable",
        state: current.state,
      });

    const input = checkoutInput({
      amount: (current.amountMinor / 100).toFixed(2),
      currency: current.currency,
      name: current.payerName,
      phone: body.phone,
    }, req.actor);
    if (!input) return res.status(422).json({ error: "A valid payer phone is required." });
    const rejectedChildren = await funding.countDocuments({
      retryOf: tranId, checkoutStage: "rejected",
    });
    const idempotencyKey = `retry:${tranId}:${rejectedChildren}`;
    const linkParent = async (childTranId: string) => {
      const update = await funding.updateOne(
        { ...parentFilter, $or: [{ retriedBy: { $exists: false } }, { retriedBy: childTranId }] },
        { $set: { retriedBy: childTranId, updatedAt: new Date() } },
        { writeConcern: { w: "majority" } },
      );
      if (update.matchedCount) return true;
      return (await funding.findOne(parentFilter))?.retriedBy === childTranId;
    };
    return createCheckoutAttempt({
      funding, settings, environment, payerId, idempotencyKey, input, send, res,
      retryOf: tranId, onReady: linkParent,
    });
  });

  const recheck = (admin: boolean): RequestHandler => async (req, res) => {
    if (!req.actor) return res.sendStatus(401);
    if (req.headers["transfer-encoding"] || Number(req.headers["content-length"] ?? 0) !== 0 ||
        Object.keys(req.query).length) return res.status(400).json({ error: "No input allowed." });
    const result = await reconcile(db, settings, send, { tran_id: req.params.tranId },
      admin ? "admin" : "owner", admin ? undefined : new ObjectId(req.actor.id));
    if (result.httpStatus !== 200) {
      if (result.httpStatus === 503) res.set("Retry-After", "30");
      return res.status(result.httpStatus).json({ error: reconciliationErrorMessage(result.code), code: result.code });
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
      const analysis = analyseRetryChains(await loadRetryRows(funding, environment));
      const candidates: Document[] = [];
      const replacedItems: { row: Document; replacedBy: string }[] = [];
      const possibleDoublePayments: { tranIds: string[] }[] = [];
      for (const group of analysis.groups.values()) {
        const verified = group.filter(verifiedFundingRow);
        if (verified.length) {
          for (const row of group) {
            const replacedBy = analysis.replacedBy.get(String(row.tranId));
            if (replacedBy && ["pending", "review"].includes(row.state) && row.checkoutStage !== "rejected")
              replacedItems.push({ row, replacedBy });
          }
          if (verified.length > 1) {
            const tranIds = verified.map((row) => String(row.tranId)).sort();
            possibleDoublePayments.push({ tranIds });
          }
          continue;
        }
        const actionable = group.filter(actionableFundingRow);
        actionable.sort((left, right) =>
          (analysis.depthById.get(String(right.tranId)) ?? 0) -
            (analysis.depthById.get(String(left.tranId)) ?? 0) ||
          (right.createdAt instanceof Date ? right.createdAt.getTime() : 0) -
            (left.createdAt instanceof Date ? left.createdAt.getTime() : 0) ||
          String(right.tranId).localeCompare(String(left.tranId)));
        if (actionable[0]) candidates.push(actionable[0]);
      }
      const compareOldest = (left: Document, right: Document) =>
        (left.createdAt instanceof Date ? left.createdAt.getTime() : 0) -
          (right.createdAt instanceof Date ? right.createdAt.getTime() : 0) ||
        String(left.tranId).localeCompare(String(right.tranId));
      candidates.sort(compareOldest);
      replacedItems.sort((left, right) => compareOldest(left.row, right.row));
      const pageNumber = Number(page);
      const size = Number(pageSize);
      const rows = candidates.slice((pageNumber - 1) * size, pageNumber * size);
      const serialize = (row: Document, replacedBy?: string) => {
        const { tranId, payerName, amountMinor, createdAt, state, lastCheckedAt,
        reconciliationIssue, reconciliationAction, reconciliationHttpStatus, gatewayResponseCategory,
        checkoutFailureCategory, checkoutHttpStatus, checkoutIssueAt, retryOf, retriedBy } = row;
        return { tranId, payerName, amountMinor, createdAt, state, lastCheckedAt, reconciliationIssue, reconciliationAction,
        reconciliationHttpStatus, gatewayResponseCategory, checkoutFailureCategory, checkoutHttpStatus, checkoutIssueAt,
        ...(typeof retryOf === "string" && transaction.test(retryOf) && { retryOf }),
        ...(typeof retriedBy === "string" && transaction.test(retriedBy) && { retriedBy }),
        ...(replacedBy && { replacedBy }),
      };
      };
      return res.json({
        items: rows.map((row) => serialize(row)),
        total: candidates.length, page: pageNumber, pageSize: size, environment,
        replacedItems: replacedItems.map(({ row, replacedBy }) => serialize(row, replacedBy)),
        possibleDoublePayments,
      });
    }
    if (req.path === "/")
      return res.json(await fundingDirectory(
        db, environment, Number(page), Number(pageSize), req.actor.role === "admin",
      ));
    const filter = {
      payerId: new ObjectId(req.actor.id),
      environment,
      $or: [
        { retriedBy: { $exists: false } },
        { state: { $in: ["paid", "risk_hold", "review"] } },
      ],
    };
    const [rows, total] = await Promise.all([
      funding.find(filter, { projection: { ...projection, ...retryGraphProjection } }).sort({ createdAt: -1, _id: -1 })
        .skip((Number(page) - 1) * Number(pageSize)).limit(Number(pageSize)).toArray(),
      funding.countDocuments(filter),
    ]);
    const analysis = analyseRetryChains(await loadRetryRows(funding, environment, new ObjectId(req.actor.id)));
    res.json({
      environment,
      items: rows.map((row) => {
        const replacedBy = analysis.replacedBy.get(String(row.tranId));
        return replacedBy && row.state !== "paid"
          ? { ...receipt(row), state: "replaced", replacedBy }
          : receipt(row);
      }),
      page: Number(page), pageSize: Number(pageSize), total,
    });
  };
  router.get("/reconciliation", authorize("admin"), list);
  router.get(["/", "/my"], list);

  router.get("/:tranId", async (req, res) => {
    if (!req.actor) return res.sendStatus(401);
    const tranId = req.params.tranId;
    if (!transaction.test(tranId)) return res.status(400).json({ error: "Invalid reference." });
    const filter = { environment, tranId, ...(req.actor.role !== "admin" && { payerId: new ObjectId(req.actor.id) }) };
    const row = await funding.findOne(filter, { projection: { ...projection, ...retryGraphProjection } });
    if (!row) return res.status(404).json({ error: "Funding record not found." });
    const analysis = await loadRetryRows(funding, environment, row.payerId instanceof ObjectId ? row.payerId : undefined);
    const replacedBy = analyseRetryChains(analysis).replacedBy.get(tranId);
    res.json(replacedBy && row.state !== "paid"
      ? { ...receipt(row), state: "replaced", replacedBy }
      : receipt(row));
  });
  return router;
}
