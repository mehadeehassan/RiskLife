import type { FundingSettings } from "../../config/env.ts";
import { normalizeBangladeshPhone, validName } from "../uploads/users/validation.ts";

export const checkoutFailureCategories = [
  "gateway_configuration_missing",
  "gateway_credentials_invalid",
  "gateway_customer_data_rejected",
  "gateway_amount_currency_rejected",
  "gateway_transaction_rejected",
  "gateway_parameters_rejected",
  "gateway_rejected",
  "gateway_http_error",
  "gateway_timeout",
  "gateway_dns_error",
  "gateway_tls_error",
  "gateway_connection_error",
  "gateway_network_error",
  "gateway_content_type_invalid",
  "gateway_malformed_json",
  "gateway_malformed_response",
  "gateway_status_invalid",
  "gateway_redirect_url_missing",
  "gateway_redirect_url_invalid",
  "gateway_session_invalid",
] as const;

export type CheckoutFailureCategory = typeof checkoutFailureCategories[number];

export function isCheckoutFailureCategory(value: unknown): value is CheckoutFailureCategory {
  return typeof value === "string" &&
    (checkoutFailureCategories as readonly string[]).includes(value);
}

export function checkoutFailureMessage(category: CheckoutFailureCategory) {
  switch (category) {
    case "gateway_configuration_missing":
      return "SSLCommerz checkout is not configured. Please contact support before trying again.";
    case "gateway_credentials_invalid":
      return "SSLCommerz configuration needs attention. No payment was confirmed. Please try again later or contact support.";
    case "gateway_customer_data_rejected":
      return "SSLCommerz rejected the customer information or required checkout fields. Check your profile name, email and mobile number; contact support if it persists.";
    case "gateway_amount_currency_rejected":
      return "SSLCommerz rejected the amount or currency. Confirm the BDT amount and contact support if the problem continues.";
    case "gateway_transaction_rejected":
    case "gateway_rejected":
      return "SSLCommerz rejected checkout initialization. No payment was confirmed. Check your profile details and contact support if it happens again.";
    case "gateway_parameters_rejected":
      return "SSLCommerz rejected a checkout field. No payment was confirmed. Start a new attempt; contact support if it happens again.";
    case "gateway_timeout":
    case "gateway_dns_error":
    case "gateway_tls_error":
    case "gateway_connection_error":
    case "gateway_network_error":
    case "gateway_http_error":
      return "Could not confirm a connection with SSLCommerz. Your payment remains unconfirmed. Check payment history before starting another attempt.";
    case "gateway_content_type_invalid":
    case "gateway_malformed_json":
    case "gateway_malformed_response":
    case "gateway_status_invalid":
    case "gateway_redirect_url_missing":
    case "gateway_redirect_url_invalid":
    case "gateway_session_invalid":
      return "SSLCommerz returned a response that could not be verified. Your payment remains unconfirmed. Check payment history before trying again.";
  }
}

export class CheckoutGatewayError extends Error {
  readonly category: CheckoutFailureCategory;
  readonly httpStatus?: number;

  constructor(
    category: CheckoutFailureCategory,
    httpStatus?: number,
  ) {
    super(category);
    this.name = "CheckoutGatewayError";
    this.category = category;
    this.httpStatus = httpStatus;
  }
}

export type CheckoutStartResult =
  | { kind: "ready"; checkoutUrl: string; sessionKey: string }
  | { kind: "rejected"; failureCategory: CheckoutFailureCategory; httpStatus: number };

export function parseAmount(value: unknown) {
  if (typeof value !== "string" || !/^[1-9]\d{0,5}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return minor >= 1000 && minor <= 50000000 ? minor : null;
}

function validText(value: unknown): value is string {
  return validName(value) && value.length <= 50 && /[\p{L}\p{N}]/u.test(value);
}

function validEmail(value: unknown): value is string {
  return typeof value === "string" && value.length <= 50 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);
}

export function checkoutInput(body: Record<string, unknown>, actor: { name: string; email: string }) {
  const allowed = ["amount", "currency", "phone", "name"];
  if (!body || Object.keys(body).some((field) => !allowed.includes(field))) return null;
  const amountMinor = parseAmount(body.amount);
  const phone = normalizeBangladeshPhone(body.phone);
  const profileName = validText(actor.name) ? actor.name.trim() : null;
  const submittedName = validText(body.name) ? body.name.trim() : null;
  const name = body.name === undefined ? profileName : submittedName;
  if (!amountMinor || body.currency !== "BDT" || !phone || !name ||
      (body.name !== undefined && !submittedName) || !validEmail(actor.email))
    return null;
  return {
    amountMinor, currency: "BDT", phone, name, email: actor.email,
  };
}

export function checkoutUrlFor(value: unknown, gateway: string) {
  const url = typeof value === "string" ? URL.parse(value) : null;
  return url && url.origin === gateway && !url.username && !url.password ? url.href : null;
}

function gatewayReasonCategory(value: unknown): CheckoutFailureCategory {
  if (typeof value !== "string") return "gateway_rejected";
  const reason = value.toLowerCase();
  if (/store.?credential|store.?id|store.?password|merchant.?credential|unauthori[sz]ed|authentication/.test(reason))
    return "gateway_credentials_invalid";
  if (/amount|currency/.test(reason)) return "gateway_amount_currency_rejected";
  if (/customer|cus_|email|phone|mobile|address/.test(reason))
    return "gateway_customer_data_rejected";
  if (/tran.?id|transaction/.test(reason)) return "gateway_transaction_rejected";
  if (/required|missing|parameter|field/.test(reason)) return "gateway_parameters_rejected";
  return "gateway_rejected";
}

function networkFailure(error: unknown): CheckoutGatewayError {
  const cause = typeof error === "object" && error !== null && "cause" in error
    ? error.cause
    : error;
  const code = typeof cause === "object" && cause !== null && "code" in cause &&
    typeof cause.code === "string" ? cause.code : "";
  const name = error instanceof Error ? error.name : "";
  if (name === "TimeoutError" || name === "AbortError" ||
      code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT")
    return new CheckoutGatewayError("gateway_timeout");
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "EAI_FAIL")
    return new CheckoutGatewayError("gateway_dns_error");
  if (/^(CERT|TLS|SSL|ERR_TLS|UNABLE_TO_VERIFY_LEAF_SIGNATURE)/.test(code))
    return new CheckoutGatewayError("gateway_tls_error");
  if (/^(ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH)/.test(code))
    return new CheckoutGatewayError("gateway_connection_error");
  return new CheckoutGatewayError("gateway_network_error");
}

function jsonContentType(response: Response) {
  return /^application\/(?:[a-z0-9.-]+\+)?json(?:\s*;|$)/i.test(
    response.headers.get("content-type") ?? "",
  );
}

async function readBoundedBody(response: Response, maxBytes: number) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        throw new CheckoutGatewayError("gateway_malformed_response", response.status);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function startCheckout(
  settings: FundingSettings,
  input: NonNullable<ReturnType<typeof checkoutInput>>,
  tranId: string,
  send: typeof fetch,
): Promise<CheckoutStartResult> {
  const body = new URLSearchParams({
    store_id: settings.storeId, store_passwd: settings.password, tran_id: tranId,
    total_amount: (input.amountMinor / 100).toFixed(2), currency: input.currency,
    ipn_url: new URL("/api/funding/ipn", settings.callbackBase).href,
    success_url: settings.callbackBase + "/success",
    fail_url: settings.callbackBase + "/fail",
    cancel_url: settings.callbackBase + "/cancel",
    cus_name: input.name, cus_email: input.email, cus_phone: input.phone,
    // Sandbox rejects this request shape without the documented address keys; never invent their values.
    cus_add1: "", cus_city: "", cus_postcode: "", cus_country: "",
    shipping_method: "NO", num_of_item: "1",
    product_name: "RiskLife funding", product_category: "Donation", product_profile: "general",
  });

  let response: Response;
  try {
    response = await send(settings.gateway + "/gwprocess/v4/api.php", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
  } catch (error) {
    throw networkFailure(error);
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403)
      return { kind: "rejected", failureCategory: "gateway_credentials_invalid", httpStatus: response.status };
    throw new CheckoutGatewayError("gateway_http_error", response.status);
  }
  if (!jsonContentType(response))
    throw new CheckoutGatewayError("gateway_content_type_invalid", response.status);
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > 65536)
    throw new CheckoutGatewayError("gateway_malformed_response", response.status);

  let data: unknown;
  try {
    const text = await readBoundedBody(response, 65536);
    data = JSON.parse(text);
  } catch (error) {
    if (error instanceof CheckoutGatewayError) throw error;
    if (error instanceof SyntaxError)
      throw new CheckoutGatewayError("gateway_malformed_json", response.status);
    throw networkFailure(error);
  }

  if (!data || typeof data !== "object" || !("status" in data) ||
      typeof data.status !== "string")
    throw new CheckoutGatewayError("gateway_malformed_response", response.status);
  const status = data.status.trim().toUpperCase();
  const key = "sessionkey" in data ? data.sessionkey : null;
  const page = "GatewayPageURL" in data ? data.GatewayPageURL : null;
  const hasSessionEvidence = (typeof key === "string" && Boolean(key.trim())) ||
    (typeof page === "string" && Boolean(page.trim()));

  if (status === "FAILED" && !hasSessionEvidence) {
    const reason = "failedreason" in data ? data.failedreason : undefined;
    return {
      kind: "rejected",
      failureCategory: gatewayReasonCategory(reason),
      httpStatus: response.status,
    };
  }
  if (status !== "SUCCESS")
    throw new CheckoutGatewayError("gateway_status_invalid", response.status);
  if (typeof key !== "string" || !/^[A-Za-z0-9_.:-]{1,50}$/.test(key))
    throw new CheckoutGatewayError("gateway_session_invalid", response.status);
  if (typeof page !== "string" || !page.trim())
    throw new CheckoutGatewayError("gateway_redirect_url_missing", response.status);
  const checkoutUrl = checkoutUrlFor(page, settings.gateway);
  if (!checkoutUrl)
    throw new CheckoutGatewayError("gateway_redirect_url_invalid", response.status);
  return { kind: "ready", checkoutUrl, sessionKey: key };
}
