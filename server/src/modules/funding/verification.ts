import { createHash, timingSafeEqual } from "node:crypto";
import type { Db, Document, ObjectId } from "mongodb";
import type { FundingSettings } from "../../config/env.ts";
import { parseAmount } from "./checkout.ts";

export const transaction = /^[a-f0-9]{30}$/;
const identifier = /^[a-zA-Z0-9_.:-]{1,50}$/;
const validId = (value: unknown): value is string => typeof value === "string" && identifier.test(value);
type Fields = Record<string, unknown>;

export function merchant(settings: FundingSettings) {
  return createHash("sha256").update(settings.environment + ":" + settings.storeId).digest("hex");
}

function log(event: string, tranId: string) {
  console.info(JSON.stringify({ module: "funding", event, reference: tranId.slice(-10) }));
}

// Provider-defined form integrity check when present. It never authorizes payment.
function signatureMatches(form: Fields, password: string) {
  if (form.verify_sign === undefined && form.verify_key === undefined) return true;
  if (typeof form.verify_key !== "string" || typeof form.verify_sign !== "string" ||
      !/^[a-f0-9]{32}$/i.test(form.verify_sign)) return false;
  const keys = form.verify_key.split(",");
  if (!keys.includes("tran_id") || (form.val_id && !keys.includes("val_id")) ||
      keys.some((key) => !/^\w+$/.test(key) || key === "store_passwd" || typeof form[key] !== "string"))
    return false;
  const md5 = (value: string) => createHash("md5").update(value).digest("hex");
  const fields = { ...form, store_passwd: md5(password) } as Fields;
  const hash = md5([...keys, "store_passwd"].sort().map((key) => key + "=" + fields[key]).join("&"));
  return timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(form.verify_sign, "hex"));
}

async function gatewayQuery(settings: FundingSettings, send: typeof fetch,
  query: { val_id: string } | { sessionkey: string }) {
  const api = "val_id" in query ? "validationserverAPI.php" : "merchantTransIDvalidationAPI.php";
  const url = new URL("/validator/api/" + api, settings.gateway);
  url.search = new URLSearchParams({
    ...query, store_id: settings.storeId, store_passwd: settings.password, format: "json", v: "1",
  }).toString();
  const response = await send(url, {
    method: "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("Gateway unavailable");
  const result = await response.json();
  if (!result || typeof result !== "object" || Array.isArray(result) ||
      !("status" in result) || typeof result.status !== "string" ||
      ("APIConnect" in result && result.APIConnect !== "DONE"))
    throw new Error("Unexpected validation response");
  return result as Fields;
}

function mismatch(data: Fields, row: Document, settings: FundingSettings) {
  if (data.tran_id !== row.tranId ||
      (data.store_id !== undefined && data.store_id !== settings.storeId) ||
      (data.environment !== undefined && data.environment !== settings.environment) ||
      (data.sessionkey && row.sessionKey && data.sessionkey !== row.sessionKey))
    return "identity_mismatch";
  if (row.currency !== "BDT" || (data.currency ?? data.currency_type) !== "BDT" ||
      (data.currency_type !== undefined && data.currency_type !== "BDT")) return "currency_mismatch";
  if (parseAmount(data.amount) !== row.amountMinor ||
      (data.currency_amount !== undefined && parseAmount(data.currency_amount) !== row.amountMinor))
    return "amount_mismatch";
}

// The funding document is the ledger entry. A single conditional write is the only credit.
export async function reconcile(db: Db, settings: FundingSettings | null, send: typeof fetch,
  form: Fields, source: "ipn" | "return" | "owner", owner?: ObjectId) {
  const id = form?.tran_id;
  if (typeof id !== "string" || !transaction.test(id)) return 400;
  const finish = (status: number, event: string) => {
    log(event, id);
    return status;
  };
  if (source === "ipn") log("ipn_received", id);
  if (!settings) return finish(503, "unconfigured");
  let valId = form.val_id;
  if (valId === "") valId = undefined;
  if (Object.values(form).some((value) => typeof value !== "string") ||
      (valId !== undefined && !validId(valId)) ||
      (source === "ipn" && !valId && !["FAILED", "CANCELLED", "EXPIRED", "UNATTEMPTED"].includes(String(form.status))))
    return finish(400, "invalid_fields");
  if ((form.store_id !== undefined && form.store_id !== settings.storeId) ||
      !signatureMatches(form, settings.password)) return finish(400, "invalid_callback");

  const funding = db.collection("funding");
  const filter = { tranId: id, environment: settings.environment, ...(owner && { payerId: owner }) };
  try {
    const row = await funding.findOne(filter);
    if (!row) return finish(404, "unknown_transaction");
    log("transaction_found", id);
    if (row.merchant && row.merchant !== merchant(settings)) return finish(409, "merchant_mismatch");
    if (row.checkoutStage === "rejected") return finish(409, "rejected_checkout");
    if (row.state !== "pending") {
      if (valId && row.valId && row.valId !== valId) return finish(409, "validation_mismatch");
      if (!valId || row.state !== "paid") return finish(200, "duplicate_callback");
    }

    let evidence: Fields | undefined;
    let sessionRisk = false;
    if (!valId) {
      if (!validId(row.sessionKey)) return finish(503, "missing_session");
      const query = await gatewayQuery(settings, send, { sessionkey: row.sessionKey });
      log("session_query_received", id);
      if (query.APIConnect !== "DONE") return finish(503, "session_query_failed");
      sessionRisk = query.risk_level !== undefined && query.risk_level !== 0 && query.risk_level !== "0";
      const issue = mismatch(query, row, settings);
      if (issue) return finish(409, issue);
      if (query.sessionkey !== row.sessionKey) return finish(409, "session_mismatch");
      if (query.status === "VALID" || query.status === "VALIDATED") {
        if (!validId(query.val_id)) return finish(503, "missing_validation");
        valId = query.val_id;
      } else evidence = query;
    }
    if (!evidence && validId(valId)) {
      evidence = await gatewayQuery(settings, send, { val_id: valId });
      log("validation_received", id);
      if (evidence.status === "INVALID") return finish(400, "invalid_validation");
      if (evidence.val_id !== valId) return finish(409, "validation_mismatch");
      const issue = mismatch(evidence, row, settings);
      if (issue) return finish(409, issue);
    }
    if (!evidence) return finish(503, "missing_evidence");
    const bank = evidence.bank_tran_id;
    if (bank && !validId(bank)) return finish(409, "invalid_bank_reference");
    const checkDuplicate = async () => {
      const current = await funding.findOne(filter);
      if (current?.state === "pending") return finish(503, "verification_unresolved");
      if (current?.state === "paid" && (!(current.verifiedAt instanceof Date) || !validId(current.valId)))
        return finish(409, "missing_prior_evidence");
      if (!current || (valId && current.valId !== valId) ||
          (bank && current.bankTranId !== bank)) return finish(409, "conflicting_evidence");
      return finish(200, "duplicate_callback");
    };
    if (row.state === "paid" || evidence.status === "VALIDATED") return await checkDuplicate();

    let state: string;
    if (evidence.status === "VALID" && valId) {
      state = !sessionRisk && (evidence.risk_level === "0" || evidence.risk_level === 0) ? "paid" : "risk_hold";
    } else if (evidence.status === "CANCELLED") state = "canceled";
    else if (evidence.status === "FAILED" || evidence.status === "EXPIRED") state = "failed";
    else if (evidence.status === "UNATTEMPTED") return finish(200, "unattempted");
    else return finish(503, "unknown_provider_status");

    const now = new Date();
    const change = {
      state, updatedAt: now, lastCheckedAt: now,
      ...(validId(valId) && { valId }), ...(validId(bank) && { bankTranId: bank }),
      ...(state === "paid" && { verifiedAt: now, paidAt: now }),
      ...(typeof evidence.tran_date === "string" && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(evidence.tran_date)
        && { gatewayDate: evidence.tran_date }),
    };
    const result = await funding.updateOne(
      { ...filter, state: "pending", payerId: row.payerId, amountMinor: row.amountMinor, currency: "BDT" },
      { $set: change, $unset: { checkoutUrl: "" } }, { writeConcern: { w: "majority" } },
    );
    if (!result.matchedCount) return await checkDuplicate();
    return finish(200, state === "paid" ? "verified" : state);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === 11000)
      return finish(409, "duplicate_gateway_reference");
    return finish(503, error instanceof Error && error.name === "TimeoutError" ? "timeout" : "gateway_or_storage_failure");
  }
}

export function paidFilter(environment: string) {
  return { environment, state: "paid", currency: "BDT", verifiedAt: { $type: "date" } };
}

export async function totalPaidMinor(db: Db, environment: string) {
  const [sum] = await db.collection("funding").aggregate<{ total: number }>([
    { $match: paidFilter(environment) }, { $group: { _id: null, total: { $sum: "$amountMinor" } } },
  ]).toArray();
  return sum?.total ?? 0;
}
