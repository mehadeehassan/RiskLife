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
  query: { val_id: string } | { sessionkey: string } | { tran_id: string }) {
  const api = "val_id" in query ? "validationserverAPI.php" : "merchantTransIDvalidationAPI.php";
  const url = new URL("/validator/api/" + api, settings.gateway);
  url.search = new URLSearchParams({
    ...query, store_id: settings.storeId, store_passwd: settings.password, format: "json", v: "1",
  }).toString();
  const response = await send(url, {
    method: "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("Gateway unavailable");
  const body: unknown = await response.json();
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Invalid gateway response");
  const result = body as Fields;
  if ("tran_id" in query) {
    if (result.APIConnect !== "DONE") throw new Error("Transaction lookup failed");
    if ((result.no_of_trans_found !== 1 && result.no_of_trans_found !== "1") || !Array.isArray(result.element) || result.element.length !== 1)
      return { status: "AMBIGUOUS" } as Fields;
    const entry: unknown = result.element[0];
    if (!entry || typeof entry !== "object" || !("status" in entry) || typeof entry.status !== "string") throw new Error("Incomplete gateway record");
    return { ...entry, APIConnect: "DONE" } as Fields;
  }
  if (typeof result.status !== "string" ||
      ("APIConnect" in result && result.APIConnect !== "DONE"))
    throw new Error("Unexpected validation response");
  return result;
}

function mismatch(data: Fields, row: Document, settings: FundingSettings) {
  if (data.store_id !== undefined && data.store_id !== settings.storeId) return "merchant_mismatch";
  if (data.environment !== undefined && data.environment !== settings.environment) return "environment_mismatch";
  if (data.tran_id !== row.tranId ||
      (data.sessionkey && row.sessionKey && data.sessionkey !== row.sessionKey))
    return "identity_mismatch";
  if (row.currency !== "BDT" || (data.currency ?? data.currency_type) !== "BDT" ||
      (data.currency_type !== undefined && data.currency_type !== "BDT")) return "currency_mismatch";
  if (!Number.isSafeInteger(row.amountMinor) || parseAmount(data.amount) !== row.amountMinor ||
      (data.currency_amount !== undefined && parseAmount(data.currency_amount) !== row.amountMinor))
    return "amount_mismatch";
}

// The funding document is the ledger entry. A single conditional write is the only credit.
export async function reconcile(db: Db, settings: FundingSettings | null, send: typeof fetch,
  form: Fields, source: "ipn" | "return" | "owner" | "admin", owner?: ObjectId) {
  const id = form?.tran_id;
  if (typeof id !== "string" || !transaction.test(id)) return 400;
  if (source === "owner" && !owner) return 401;
  log("reconciliation_started", id);
  const funding = db.collection("funding");
  const filter = { tranId: id, environment: settings?.environment, ...(owner && { payerId: owner }) };
  let pending = false;
  let stage = "database_lookup_failure";

  // Never let a failed attempt overwrite a concurrent settlement.
  async function finish(status: number, event: string) {
    log(event, filter.tranId);
    if (pending && status >= 400) log("validation_failed", filter.tranId);
    if (pending && (status >= 400 || event === "unattempted")) {
      const action = status === 503 ? "retry" : event === "unattempted" ? "waiting" : "review";
      if (action === "review") log("manual_review_required", filter.tranId);
      try {
        await funding.updateOne({ ...filter, state: "pending" }, {
          $set: { lastCheckedAt: new Date(), reconciliationIssue: event, reconciliationAction: action },
        });
      } catch {
        log("database_diagnostic_failure", filter.tranId);
        return 503;
      }
    }
    return status;
  }
  if (source === "ipn") log("ipn_received", id);
  if (!settings) return finish(503, "unconfigured");
  let valId = form.val_id;
  if (valId === "") valId = undefined;
  if (Object.values(form).some((value) => typeof value !== "string") ||
      (valId !== undefined && !validId(valId)) ||
      (source === "ipn" && !valId && !["FAILED", "CANCELLED", "EXPIRED", "UNATTEMPTED"].includes(String(form.status))))
    return finish(400, "invalid_fields");
  if (form.store_id !== undefined && form.store_id !== settings.storeId) return finish(400, "merchant_mismatch");
  if (!signatureMatches(form, settings.password)) return finish(400, "invalid_callback");

  try {
    const row = await funding.findOne(filter);
    if (!row) return finish(404, "unknown_transaction");
    log("transaction_found", id);
    if (row.checkoutStage === "rejected") return finish(409, "rejected_checkout");
    if (row.state !== "pending") {
      if (valId && row.valId && row.valId !== valId) return finish(409, "validation_mismatch");
      if (row.state === "paid") log("already_verified", id);
      if (!valId || row.state !== "paid") return finish(200, "duplicate_callback");
    }

    pending = row.state === "pending";
    if (row.merchant !== undefined && row.merchant !== merchant(settings)) return finish(409, "merchant_mismatch");
    stage = "gateway_unavailable";
    let evidence: Fields | undefined;
    let lookup: Fields | undefined;

    // Prefer the original session. A lost initiation response can leave only the merchant reference.
    const lookupPayment = async () => {
      if (validId(row.sessionKey)) return gatewayQuery(settings, send, { sessionkey: row.sessionKey });
      if (row.sessionKey || !row.merchant) return undefined;
      return gatewayQuery(settings, send, { tran_id: row.tranId });
    };
    const lookupIssue = (data: Fields) => {
      if (data.status === "AMBIGUOUS") return "ambiguous_reference";
      if (data.APIConnect !== "DONE") return "incomplete_query";
      if (row.sessionKey && data.sessionkey !== row.sessionKey) return "session_mismatch";
      return mismatch(data, row, settings);
    };

    if (!valId) {
      lookup = await lookupPayment();
      if (!lookup) return finish(409, "missing_session");
      const issue = lookupIssue(lookup);
      if (issue) return finish(409, issue);
      if (lookup.status === "VALID" || lookup.status === "VALIDATED") {
        if (!validId(lookup.val_id)) return finish(409, "missing_validation");
        valId = lookup.val_id;
      } else evidence = lookup;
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
    if (!pending) return await checkDuplicate();
    if (evidence.status === "VALIDATED" && !lookup) {
      lookup = await lookupPayment();
      if (!lookup) return finish(409, "missing_session");
      const issue = lookupIssue(lookup);
      if (issue) return finish(409, issue);
    }
    const success = evidence.status === "VALID" || evidence.status === "VALIDATED";
    if (lookup && lookup !== evidence) {
      if (!success || (lookup.status !== "VALID" && lookup.status !== "VALIDATED") ||
          lookup.val_id !== valId || (lookup.bank_tran_id && lookup.bank_tran_id !== bank))
        return finish(409, "conflicting_evidence");
    }
    if ((row.valId && row.valId !== valId) || (row.bankTranId && row.bankTranId !== bank))
      return finish(409, "conflicting_evidence");
    if (evidence.status === "VALIDATED" && (!validId(bank) || lookup?.bank_tran_id !== bank))
      return finish(409, "missing_bank_match");
    const sessionRisk = lookup?.risk_level !== undefined && lookup.risk_level !== 0 && lookup.risk_level !== "0";

    let state: string;
    if (success && valId) {
      log("validation_succeeded", id);
      state = !sessionRisk && (evidence.risk_level === "0" || evidence.risk_level === 0) ? "paid" : "risk_hold";
    } else if (evidence.status === "CANCELLED") state = "canceled";
    else if (evidence.status === "FAILED" || evidence.status === "EXPIRED") state = "failed";
    else if (evidence.status === "UNATTEMPTED" || evidence.status === "PENDING") return finish(200, "unattempted");
    else return finish(503, "unknown_provider_status");

    const now = new Date();
    const change = {
      state, updatedAt: now, lastCheckedAt: now,
      ...(validId(valId) && { valId }), ...(validId(bank) && { bankTranId: bank }),
      ...(state === "paid" && { verifiedAt: now, paidAt: now }),
      ...(typeof evidence.tran_date === "string" && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(evidence.tran_date)
        && { gatewayDate: evidence.tran_date }),
    };
    stage = "database_update_failure";
    const result = await funding.updateOne(
      { ...filter, state: "pending", payerId: row.payerId, amountMinor: row.amountMinor, currency: "BDT" },
      { $set: change, $unset: { checkoutUrl: "", reconciliationIssue: "", reconciliationAction: "" } }, { writeConcern: { w: "majority" } },
    );
    if (!result.matchedCount) return await checkDuplicate();
    if (state === "risk_hold") log("manual_review_required", id);
    return finish(200, state === "paid" ? "verified" : state);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === 11000)
      return finish(409, "duplicate_gateway_reference");
    return finish(503, error instanceof Error && error.name === "TimeoutError" ? "timeout" : stage);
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
