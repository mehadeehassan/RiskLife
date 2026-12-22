import { createHash, timingSafeEqual } from "node:crypto";
import type { Db, Document, ObjectId } from "mongodb";
import type { FundingSettings } from "../../config/env.ts";
import { parseAmount } from "./checkout.ts";

export const transaction = /^[a-f0-9]{30}$/;
const identifier = /^[a-zA-Z0-9_.:-]{1,50}$/;
const validId = (value: unknown): value is string => typeof value === "string" && identifier.test(value);
const gatewayStatuses = new Set([
  "VALID", "VALIDATED", "FAILED", "CANCELLED", "CANCELED", "EXPIRED", "PENDING", "UNATTEMPTED",
]);
const reviewIssues = new Set([
  "gateway_ambiguous_transaction", "gateway_transaction_not_found", "gateway_transaction_mismatch",
  "gateway_session_mismatch", "gateway_unusable_transaction", "gateway_incomplete_transaction",
  "gateway_missing_validation", "gateway_malformed_response", "gateway_malformed_json",
  "gateway_content_type_invalid", "identity_mismatch", "amount_mismatch", "currency_mismatch",
  "merchant_mismatch", "environment_mismatch", "conflicting_evidence", "missing_validation",
  "validation_mismatch", "invalid_validation", "missing_bank_match",
]);
type Fields = Record<string, unknown>;
type GatewayQuery = { record: Fields | null; responseCategory: string };
type ReconciliationResult = {
  httpStatus: number;
  code: string;
  state?: string;
  diagnostic?: {
    issue: string;
    action: "retry" | "waiting" | "review";
    httpStatus?: number;
    responseCategory?: string;
  };
};

class GatewayError extends Error {
  readonly category: string;
  readonly retryable: boolean;
  readonly httpStatus?: number;
  readonly responseCategory?: string;

  constructor(
    category: string,
    retryable: boolean,
    httpStatus?: number,
    responseCategory?: string,
  ) {
    super(category);
    this.category = category;
    this.retryable = retryable;
    this.httpStatus = httpStatus;
    this.responseCategory = responseCategory;
  }
}

export function merchant(settings: FundingSettings) {
  return createHash("sha256").update(settings.environment + ":" + settings.storeId).digest("hex");
}

function log(event: string, tranId: string, detail?: { category?: string; httpStatus?: number; responseCategory?: string }) {
  console.info(JSON.stringify({
    module: "funding", event, reference: tranId.slice(-10),
    ...(detail?.category && { category: detail.category }),
    ...(detail?.httpStatus !== undefined && { httpStatus: detail.httpStatus }),
    ...(detail?.responseCategory && { gatewayResponseCategory: detail.responseCategory }),
  }));
}

function transactionRecords(value: unknown, depth = 0): unknown[] | undefined {
  if (depth > 4) return undefined;
  if (Array.isArray(value)) {
    return value.flatMap((item) => transactionRecords(item, depth + 1) ?? [item]);
  }
  if (!value || typeof value !== "object") return undefined;
  const record = value as Fields;
  if (typeof record.status === "string" || typeof record.tran_id === "string") return [record];
  for (const key of ["element", "data", "transactions"]) {
    if (Object.hasOwn(record, key)) return transactionRecords(record[key], depth + 1);
  }
  const entries = Object.entries(record);
  if (entries.length && entries.every(([key]) => /^\d+$/.test(key))) {
    return entries.sort(([a], [b]) => Number(a) - Number(b))
      .flatMap(([, item]) => transactionRecords(item, depth + 1) ?? [item]);
  }
  return undefined;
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

function safeResponseCategory(body: Fields) {
  if (body.APIConnect === "FAILED") return "api_connect_failed";
  if (body.APIConnect === "DONE") {
    const records = transactionRecords(body.element);
    const status = records?.[0] && typeof records[0] === "object"
      ? (records[0] as Fields).status : body.status;
    if (typeof status === "string" && gatewayStatuses.has(status.toUpperCase()))
      return "transaction_" + status.toLowerCase();
    return "api_connect_done";
  }
  if (typeof body.status === "string" && gatewayStatuses.has(body.status.toUpperCase()))
    return "validation_" + body.status.toLowerCase();
  return "unrecognized_response";
}

function credentialFailure(body: Fields) {
  const reason = typeof body.errorReason === "string" ? body.errorReason : "";
  return body.APIConnect === "FAILED" &&
    /store|credential|auth|password|merchant/i.test(reason);
}

function networkError(error: unknown, timeout: boolean, phase: "connect" | "response") {
  if (timeout || (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name)))
    return new GatewayError("gateway_timeout", true);
  const cause = error instanceof Error && error.cause && typeof error.cause === "object"
    ? error.cause as { code?: unknown }
    : undefined;
  const code = typeof cause?.code === "string" ? cause.code.toUpperCase() : "";
  if (["ENOTFOUND", "EAI_AGAIN", "ENODATA"].includes(code))
    return new GatewayError("gateway_dns_error", true);
  if (/TLS|CERT|SSL/.test(code))
    return new GatewayError("gateway_tls_error", false);
  if (/ECONN|EHOST|ENET|EPIPE/.test(code))
    return new GatewayError("gateway_connection_error", true);
  return new GatewayError(phase === "response" ? "gateway_response_error" : "gateway_network_error", true);
}

async function responseJson(response: Response, timedOut: () => boolean) {
  const contentType = response.headers.get("content-type") ?? "";
  const jsonContent = /^application\/(?:[\w.+-]*\+)?json(?:\s*;|$)/i.test(contentType);
  if (!jsonContent) {
    const category = response.status === 401 || response.status === 403
      ? "gateway_credentials_invalid"
      : response.ok ? "gateway_content_type_invalid" : "gateway_http_error";
    throw new GatewayError(category, response.status === 429 || response.status >= 500,
      response.status, response.ok ? "non_json_response" : "non_json_http_error");
  }
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > 65536)
    throw new GatewayError("gateway_response_too_large", true, response.status, "response_too_large");

  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    throw networkError(error, timedOut(), "response");
  }
  if (text.length > 65536)
    throw new GatewayError("gateway_response_too_large", true, response.status, "response_too_large");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new GatewayError("gateway_malformed_json", true, response.status, "invalid_json");
  }
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new GatewayError("gateway_malformed_response", true, response.status, "invalid_object");
  const result = body as Fields;
  const responseCategory = safeResponseCategory(result);
  if (!response.ok) {
    const credentialError = response.status === 401 || response.status === 403 || credentialFailure(result);
    throw new GatewayError(
      credentialError ? "gateway_credentials_invalid" : "gateway_http_error",
      response.status === 429 || response.status >= 500,
      response.status,
      responseCategory,
    );
  }
  return { body: result, responseCategory };
}

async function gatewayQuery(settings: FundingSettings, send: typeof fetch,
  query: { val_id: string } | { sessionkey: string } | { tran_id: string }): Promise<GatewayQuery> {
  const validation = "val_id" in query;
  const endpoint = validation ? "validationserverAPI.php" : "merchantTransIDvalidationAPI.php";
  const url = new URL("/validator/api/" + endpoint, settings.gateway);
  url.search = new URLSearchParams({
    ...query, store_id: settings.storeId, store_passwd: settings.password, format: "json", v: "1",
  }).toString();
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let phase: "connect" | "response" = "connect";
  try {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 5000);
    let response: Response;
    try {
      response = await send(url, {
        method: "GET", redirect: "error", cache: "no-store", signal: controller.signal,
      });
    } catch (error) {
      throw networkError(error, timedOut, phase);
    }
    clearTimeout(timer);
    phase = "response";
    timedOut = false;
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 5000);
    const { body, responseCategory } = await responseJson(response, () => timedOut);
    if (body.APIConnect === "FAILED") {
      throw new GatewayError(
        credentialFailure(body) ? "gateway_credentials_invalid" : "gateway_api_connect_failed",
        false, response.status, responseCategory,
      );
    }
    if (body.APIConnect !== undefined && body.APIConnect !== "DONE")
      throw new GatewayError("gateway_api_connect_failed", false, response.status, responseCategory);
    if (validation) {
      if (typeof body.status !== "string")
        throw new GatewayError("gateway_malformed_response", true, response.status, responseCategory);
      return { record: { ...body, status: body.status.toUpperCase() }, responseCategory };
    }
    if (body.APIConnect !== "DONE")
      throw new GatewayError("gateway_malformed_response", true, response.status, responseCategory);
    const reportedCount = body.no_of_trans_found;
    const count = Number.isSafeInteger(reportedCount) && (reportedCount as number) >= 0
      ? reportedCount as number
      : typeof reportedCount === "string" && /^\d+$/.test(reportedCount)
        ? Number(reportedCount) : undefined;
    const records = transactionRecords(body.element);
    if (count === 0 && (!records || records.length === 0))
      return { record: null, responseCategory: "transaction_not_found" };
    if (count !== 1 || !records || records.length !== count)
      throw new GatewayError("gateway_ambiguous_transaction", false, response.status, "ambiguous_transaction");
    const record = records[0];
    if (!record || typeof record !== "object" || Array.isArray(record) ||
        typeof (record as Fields).status !== "string")
      throw new GatewayError("gateway_malformed_response", true, response.status, "invalid_transaction_record");
    return {
      record: {
        ...(record as Fields),
        status: ((record as Fields).status as string).toUpperCase(),
        APIConnect: "DONE",
      },
      responseCategory,
    };
  } catch (error) {
    if (error instanceof GatewayError) throw error;
    throw networkError(error, timedOut, phase);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function mismatch(data: Fields, row: Document, settings: FundingSettings) {
  if (data.store_id !== undefined && data.store_id !== settings.storeId) return "merchant_mismatch";
  if (data.environment !== undefined && data.environment !== settings.environment) return "environment_mismatch";
  if (data.tran_id !== row.tranId ||
      (typeof data.sessionkey === "string" && data.sessionkey !== "" &&
        row.sessionKey && data.sessionkey !== row.sessionKey))
    return "identity_mismatch";
  const currency = data.currency ?? data.currency_type;
  if (row.currency !== "BDT" || currency !== "BDT" ||
      (data.currency !== undefined && data.currency !== "BDT") ||
      (data.currency_type !== undefined && data.currency_type !== "BDT")) return "currency_mismatch";
  const amount = data.amount ?? data.currency_amount;
  if (!Number.isSafeInteger(row.amountMinor) || parseAmount(amount) !== row.amountMinor ||
      (data.amount !== undefined && parseAmount(data.amount) !== row.amountMinor) ||
      (data.currency_amount !== undefined && parseAmount(data.currency_amount) !== row.amountMinor))
    return "amount_mismatch";
}

function transactionIssue(record: Fields | null, row: Document) {
  if (!record) return "gateway_transaction_not_found";
  if (typeof record.status !== "string" || !gatewayStatuses.has(record.status.toUpperCase()))
    return "gateway_unusable_transaction";
  if (record.tran_id !== row.tranId) return "gateway_transaction_mismatch";
  if (typeof record.sessionkey === "string" && record.sessionkey !== "" &&
      row.sessionKey && record.sessionkey !== row.sessionKey) return "gateway_session_mismatch";
  if (record.status.toUpperCase() === "VALID" || record.status.toUpperCase() === "VALIDATED") {
    if (!validId(record.val_id)) return "gateway_missing_validation";
  }
  if (record.amount === undefined && record.currency_amount === undefined)
    return "gateway_incomplete_transaction";
  if (record.currency === undefined && record.currency_type === undefined)
    return "gateway_incomplete_transaction";
}

async function lookupTransaction(settings: FundingSettings, send: typeof fetch, row: Document) {
  const errors: GatewayError[] = [];
  const sessionKey = validId(row.sessionKey) ? row.sessionKey : undefined;
  if (sessionKey) {
    try {
      const result = await gatewayQuery(settings, send, { sessionkey: sessionKey });
      const issue = transactionIssue(result.record, row);
      if (!issue)
        return { record: result.record!, responseCategory: result.responseCategory };
      errors.push(new GatewayError(issue, false, undefined, result.responseCategory));
    } catch (error) {
      errors.push(error instanceof GatewayError ? error : new GatewayError("gateway_network_error", true));
    }
  }

  if (!row.merchant && !sessionKey)
    throw new GatewayError("missing_merchant_binding", false, undefined, "transaction_query_not_attempted");

  try {
    const result = await gatewayQuery(settings, send, { tran_id: row.tranId });
    const issue = transactionIssue(result.record, row);
    if (!issue)
      return { record: result.record!, responseCategory: result.responseCategory };
    errors.push(new GatewayError(issue, false, undefined, result.responseCategory));
  } catch (error) {
    errors.push(error instanceof GatewayError ? error : new GatewayError("gateway_network_error", true));
  }
  const authentication = errors.find((error) =>
    error.category === "gateway_credentials_invalid" || error.category === "gateway_api_connect_failed");
  if (authentication) throw authentication;
  const transport = errors.find((error) => error.retryable);
  if (transport) throw transport;
  throw errors.at(-1) ?? new GatewayError("gateway_transaction_not_found", false, undefined, "transaction_not_found");
}

function diagnosticFor(error: GatewayError): ReconciliationResult["diagnostic"] {
  const responseCategory = error.responseCategory;
  return {
    issue: error.category,
    action: error.retryable ? "retry" : "review",
    ...(error.httpStatus !== undefined && { httpStatus: error.httpStatus }),
    ...(responseCategory && { responseCategory }),
  };
}

function publicCode(issue: string) {
  if (issue === "gateway_credentials_invalid" || issue === "unconfigured")
    return "gateway_configuration";
  if (["gateway_timeout", "gateway_dns_error", "gateway_tls_error", "gateway_connection_error",
      "gateway_network_error", "gateway_response_error", "gateway_http_error",
      "gateway_api_connect_failed", "gateway_content_type_invalid", "gateway_malformed_json", "gateway_malformed_response",
      "gateway_response_too_large"].includes(issue))
    return "gateway_unavailable";
  if (issue === "database_lookup_failure" || issue === "database_update_failure" ||
      issue === "database_diagnostic_failure") return "temporarily_unavailable";
  if (issue === "invalid_fields" || issue === "invalid_callback" || issue === "invalid_validation" ||
      issue === "invalid_transaction") return "invalid_request";
  if (issue === "unknown_transaction" || issue === "missing_owner") return "not_found";
  return "manual_review";
}

function stateMessageCode(state: string) {
  if (state === "paid") return "verified";
  if (state === "failed") return "failed";
  if (state === "canceled") return "canceled";
  if (state === "risk_hold" || state === "review") return "manual_review";
  return "pending";
}

// The funding document is the ledger entry. A single conditional write is the only credit.
export async function reconcile(db: Db, settings: FundingSettings | null, send: typeof fetch,
  form: Fields, source: "ipn" | "return" | "owner" | "admin", owner?: ObjectId): Promise<ReconciliationResult> {
  const id = typeof form?.tran_id === "string" ? form.tran_id : "";
  if (!transaction.test(id))
    return { httpStatus: 400, code: "invalid_request" };
  if (source === "owner" && !owner)
    return { httpStatus: 401, code: "unauthorized" };
  log("reconciliation_started", id);
  const funding = db.collection("funding");
  const environment = settings?.environment ?? "sandbox";
  const filter = { tranId: id, environment, ...(owner && { payerId: owner }) };
  let unresolvedState: "pending" | "review" | null = null;

  async function finish(
    httpStatus: number,
    issue: string,
    options: { state?: string; code?: string; diagnostic?: ReconciliationResult["diagnostic"] } = {},
  ): Promise<ReconciliationResult> {
    const diagnostic = options.diagnostic ??
      (unresolvedState && (httpStatus >= 400 || issue === "unattempted")
        ? issue === "unattempted"
          ? { issue: "gateway_pending", action: "waiting" as const, responseCategory: "transaction_pending" }
          : { issue, action: "review" as const }
        : undefined);
    log(issue, id, diagnostic && {
      category: diagnostic.issue, httpStatus: diagnostic.httpStatus,
      responseCategory: diagnostic.responseCategory,
    });
    if (unresolvedState && diagnostic) {
      try {
        const nextState = unresolvedState === "pending" && reviewIssues.has(issue) ? "review" : unresolvedState;
        const saved = await funding.updateOne({ ...filter, state: unresolvedState }, {
          $set: {
            ...(nextState !== unresolvedState && { state: nextState, updatedAt: new Date() }),
            lastCheckedAt: new Date(), reconciliationIssue: diagnostic.issue,
            reconciliationAction: diagnostic.action,
            ...(diagnostic.httpStatus !== undefined && { reconciliationHttpStatus: diagnostic.httpStatus }),
            ...(diagnostic.responseCategory && { gatewayResponseCategory: diagnostic.responseCategory }),
          },
          $unset: {
            ...(diagnostic.httpStatus === undefined && { reconciliationHttpStatus: "" }),
            ...(diagnostic.responseCategory === undefined && { gatewayResponseCategory: "" }),
          },
        });
        if (!saved.matchedCount) {
          const current = await funding.findOne(filter);
          if (current && current.state !== "pending" && current.state !== "review") {
            const state = current.state === "paid" && !(current.verifiedAt instanceof Date)
              ? "risk_hold" : current.state;
            return { httpStatus: 200, code: stateMessageCode(state), state };
          }
        } else {
          unresolvedState = nextState;
        }
      } catch {
        log("database_diagnostic_failure", id, { category: "database_diagnostic_failure" });
        return { httpStatus: 503, code: "temporarily_unavailable" };
      }
    }
    return {
      httpStatus,
      code: options.code ?? (options.state ? stateMessageCode(options.state) : publicCode(issue)),
      ...(options.state && { state: options.state }),
      ...(diagnostic && { diagnostic }),
    };
  }

  if (source === "ipn") log("ipn_received", id);
  if (Object.values(form).some((value) => typeof value !== "string"))
    return finish(400, "invalid_fields");
  let valId = form.val_id;
  if (valId === "") valId = undefined;
  if ((valId !== undefined && !validId(valId)) ||
      (source === "ipn" && !valId && !["FAILED", "CANCELLED", "CANCELED", "EXPIRED", "UNATTEMPTED", "PENDING"].includes(String(form.status))))
    return finish(400, "invalid_fields");
  if (settings && form.store_id !== undefined && form.store_id !== settings.storeId)
    return finish(400, "merchant_mismatch");
  if (settings && !signatureMatches(form, settings.password))
    return finish(400, "invalid_callback");

  try {
    const row = await funding.findOne(filter);
    if (!row) return finish(404, "unknown_transaction");
    unresolvedState = row.state === "pending" || row.state === "review" ? row.state : null;
    log("funding_record_loaded", id);
    if (row.checkoutStage === "rejected") return finish(409, "rejected_checkout");
    if (!unresolvedState) {
      if (valId && row.valId && row.valId !== valId)
        return finish(409, "validation_mismatch");
      if (row.state === "paid") log("already_verified", id);
      return finish(200, "duplicate_callback", { state: row.state });
    }
    if (!settings)
      return finish(503, "unconfigured", {
        diagnostic: { issue: "gateway_credentials_missing", action: "review" },
      });
    if (row.merchant !== undefined && row.merchant !== merchant(settings))
      return finish(409, "merchant_mismatch");

    let evidence: Fields | undefined;
    let lookup: Fields | undefined;
    let lookupCategory: string | undefined;
    let evidenceCategory: string | undefined;

    if (!valId) {
      if (row.sessionKey && !validId(row.sessionKey) && !row.merchant)
        return finish(409, "invalid_session_reference");
      let transactionResult: Awaited<ReturnType<typeof lookupTransaction>>;
      try {
        transactionResult = await lookupTransaction(settings, send, row);
      } catch (error) {
        const gatewayError = error instanceof GatewayError
          ? error
          : new GatewayError("gateway_network_error", true);
        const diagnostic = diagnosticFor(gatewayError);
        const credentials = gatewayError.category === "gateway_credentials_invalid";
        const unavailable = gatewayError.retryable || ["gateway_api_connect_failed", "gateway_tls_error"]
          .includes(gatewayError.category);
        return finish(credentials || unavailable ? 503 : 409, gatewayError.category, {
          code: credentials ? "gateway_configuration" : unavailable ? "gateway_unavailable" : "manual_review",
          diagnostic,
        });
      }
      lookup = transactionResult.record;
      lookupCategory = transactionResult.responseCategory;
      const issue = lookup && mismatch(lookup, row, settings);
      if (issue) return finish(409, issue, { diagnostic: {
        issue, action: "review", responseCategory: lookupCategory,
      } });
      if (lookup?.status === "VALID" || lookup?.status === "VALIDATED") {
        if (!validId(lookup.val_id)) return finish(409, "missing_validation");
        valId = lookup.val_id;
      } else {
        evidence = lookup ?? undefined;
        evidenceCategory = lookupCategory;
      }
    }

    if (!evidence && validId(valId)) {
      const validated = await gatewayQuery(settings, send, { val_id: valId });
      evidence = validated.record ?? undefined;
      evidenceCategory = validated.responseCategory;
      log("validation_received", id, { responseCategory: validated.responseCategory });
      if (!evidence) return finish(409, "missing_validation");
      if (evidence.status === "INVALID") return finish(409, "invalid_validation");
      if (evidence.val_id !== valId) return finish(409, "validation_mismatch");
      const issue = mismatch(evidence, row, settings);
      if (issue) return finish(409, issue);
    }
    if (!evidence) return finish(409, "missing_evidence");

    const bank = evidence.bank_tran_id;
    if (bank && !validId(bank)) return finish(409, "invalid_bank_reference");
    const checkDuplicate = async () => {
      const current = await funding.findOne(filter);
      if (current?.state === "pending" || current?.state === "review")
        return finish(503, "verification_unresolved", { code: "temporarily_unavailable" });
      if (current?.state === "paid" && (!(current.verifiedAt instanceof Date) || !validId(current.valId)))
        return finish(409, "missing_prior_evidence");
      if (!current || (valId && current.valId !== valId) ||
          (bank && current.bankTranId !== bank))
        return finish(409, "conflicting_evidence");
      return finish(200, "duplicate_callback", { state: current.state });
    };

    if (evidence.status === "VALIDATED" && !lookup) {
      try {
        const transactionResult = await lookupTransaction(settings, send, row);
        lookup = transactionResult.record;
        lookupCategory = transactionResult.responseCategory;
      } catch (error) {
        const gatewayError = error instanceof GatewayError
          ? error
          : new GatewayError("gateway_network_error", true);
        const credentials = gatewayError.category === "gateway_credentials_invalid";
        const unavailable = gatewayError.retryable || ["gateway_api_connect_failed", "gateway_tls_error"]
          .includes(gatewayError.category);
        return finish(credentials || unavailable ? 503 : 409, gatewayError.category, {
          code: credentials ? "gateway_configuration" : unavailable ? "gateway_unavailable" : "manual_review",
          diagnostic: diagnosticFor(gatewayError),
        });
      }
      const issue = mismatch(lookup, row, settings);
      if (issue) return finish(409, issue, { diagnostic: {
        issue, action: "review", responseCategory: lookupCategory,
      } });
    }
    const success = evidence.status === "VALID" || evidence.status === "VALIDATED";
    if (lookup && lookup !== evidence) {
      if (!success || (lookup.status !== "VALID" && lookup.status !== "VALIDATED") ||
          lookup.val_id !== valId || (lookup.bank_tran_id && lookup.bank_tran_id !== bank))
        return finish(409, "conflicting_evidence", { diagnostic: {
          issue: "conflicting_evidence", action: "review", responseCategory: lookupCategory,
        } });
    }
    if ((row.valId && row.valId !== valId) || (row.bankTranId && row.bankTranId !== bank))
      return finish(409, "conflicting_evidence");
    if (evidence.status === "VALIDATED" && (!validId(bank) || lookup?.bank_tran_id !== bank))
      return finish(409, "missing_bank_match");
    log("gateway_transaction_matched", id, {
      responseCategory: lookupCategory ?? evidenceCategory,
    });
    const sessionRisk = lookup?.risk_level !== undefined &&
      lookup.risk_level !== 0 && lookup.risk_level !== "0";

    let state: string;
    if (success && valId) {
      log("validation_succeeded", id);
      state = !sessionRisk && (evidence.risk_level === "0" || evidence.risk_level === 0) ? "paid" : "risk_hold";
    } else if (evidence.status === "CANCELLED" || evidence.status === "CANCELED") state = "canceled";
    else if (evidence.status === "FAILED" || evidence.status === "EXPIRED") state = "failed";
    else if (evidence.status === "UNATTEMPTED" || evidence.status === "PENDING") {
      if (row.state === "review") {
        const now = new Date();
        const diagnostic = {
          issue: "gateway_pending",
          action: "waiting" as const,
          responseCategory: "transaction_pending",
        };
        const reopened = await funding.updateOne(
          { ...filter, state: "review", payerId: row.payerId, amountMinor: row.amountMinor, currency: "BDT" },
          { $set: {
            state: "pending", updatedAt: now, lastCheckedAt: now,
            reconciliationIssue: diagnostic.issue, reconciliationAction: diagnostic.action,
            gatewayResponseCategory: diagnostic.responseCategory,
          }, $unset: { reconciliationHttpStatus: "" } },
          { writeConcern: { w: "majority" } },
        );
        if (!reopened.matchedCount) return await checkDuplicate();
        unresolvedState = null;
      }
      return finish(200, "unattempted", { state: "pending" });
    } else return finish(409, "unknown_provider_status");

    const now = new Date();
    const change = {
      state, updatedAt: now, lastCheckedAt: now,
      ...(validId(valId) && { valId }), ...(validId(bank) && { bankTranId: bank }),
      ...(state === "paid" && { verifiedAt: now, paidAt: now }),
      ...(typeof evidence.tran_date === "string" && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(evidence.tran_date)
        && { gatewayDate: evidence.tran_date }),
    };
    const result = await funding.updateOne(
      { ...filter, state: row.state, payerId: row.payerId, amountMinor: row.amountMinor, currency: "BDT" },
      { $set: change, $unset: {
        checkoutUrl: "", reconciliationIssue: "", reconciliationAction: "",
        reconciliationHttpStatus: "", gatewayResponseCategory: "",
      } },
      { writeConcern: { w: "majority" } },
    );
    if (!result.matchedCount) return await checkDuplicate();
    if (state === "risk_hold") log("manual_review_required", id);
    const code = state === "risk_hold" ? "manual_review" : stateMessageCode(state);
    return finish(200, code, { state, code });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === 11000)
      return finish(409, "duplicate_gateway_reference");
    if (error instanceof GatewayError) {
      const credentials = error.category === "gateway_credentials_invalid";
      const unavailable = error.retryable || ["gateway_api_connect_failed", "gateway_tls_error"]
        .includes(error.category);
      const diagnostic = diagnosticFor(error);
      return finish(credentials || unavailable ? 503 : 409, error.category, {
        code: credentials ? "gateway_configuration" : unavailable ? "gateway_unavailable" : "manual_review",
        diagnostic,
      });
    }
    const databaseError = new GatewayError("database_update_failure", true);
    return finish(503, databaseError.category, {
      code: "temporarily_unavailable", diagnostic: diagnosticFor(databaseError),
    });
  }
}
