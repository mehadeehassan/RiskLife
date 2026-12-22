import type { FundingSettings } from "../../config/env.ts";
import { normalizeBangladeshPhone, validName } from "../users/validation.ts";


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
  const name = profileName ?? submittedName;
  if (!amountMinor || body.currency !== "BDT" || !phone || !name ||
      (profileName !== null && body.name !== undefined) || !validEmail(actor.email))
    return null;
  return {
    amountMinor, currency: "BDT", phone, name, email: actor.email,
  };
}

export function checkoutUrlFor(value: unknown, gateway: string) {
  const url = typeof value === "string" ? URL.parse(value) : null;
  return url && url.origin === gateway && !url.username && !url.password ? url.href : null;
}

export async function startCheckout(
  settings: FundingSettings,
  input: NonNullable<ReturnType<typeof checkoutInput>>,
  tranId: string,
  send: typeof fetch,
) {
  const body = new URLSearchParams({
    store_id: settings.storeId, store_passwd: settings.password, tran_id: tranId,
    total_amount: (input.amountMinor / 100).toFixed(2), currency: input.currency,
    ipn_url: new URL("/api/funding/ipn", settings.callbackBase).href,
    success_url: settings.callbackBase + "/success",
    fail_url: settings.callbackBase + "/fail",
    cancel_url: settings.callbackBase + "/cancel",
    cus_name: input.name, cus_email: input.email, cus_phone: input.phone,
    shipping_method: "NO", num_of_item: "1",
    product_name: "RiskLife funding", product_category: "Donation", product_profile: "general",
  });
  const response = await send(settings.gateway + "/gwprocess/v4/api.php", {
    method: "POST", body, redirect: "error", signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("Gateway unavailable");
  const data = await response.json();
  if (!data || typeof data !== "object" || !("status" in data))
    throw new Error("Malformed gateway response");
  const key = "sessionkey" in data ? data.sessionkey : null;
  const page = "GatewayPageURL" in data ? data.GatewayPageURL : null;
  // Only an explicit negative initiation response without session evidence is terminal.
  if (data.status === "FAILED" && "failedreason" in data &&
      typeof data.failedreason === "string" && data.failedreason.trim() &&
      (key === null || key === "") && (page === null || page === ""))
    return null;
  const checkoutUrl = checkoutUrlFor(page, settings.gateway);
  if (data.status !== "SUCCESS" || !checkoutUrl ||
      typeof key !== "string" || !key.trim() || key.length > 50)
    throw new Error("Invalid checkout response");
  return { checkoutUrl, sessionKey: key };
}
