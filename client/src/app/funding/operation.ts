// Store no contact details, account identifiers, gateway URLs or credentials.
export type Operation = { key: string; amount: string; fingerprint: string };

async function digest(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function operationSlot(account: string, environment = "sandbox") {
  return "risklife.funding." + environment + "." + await digest(account);
}

export function validAmount(value: string) {
  return /^[1-9]\d{0,5}(?:\.\d{1,2})?$/.test(value) && Number(value) >= 10 && Number(value) <= 500000;
}

export function validPayerName(value: string) {
  const name = value.trim();
  return !!name && name.length <= 50 && !/\p{Cc}/u.test(name) && /[\p{L}\p{N}]/u.test(name);
}

export function validPayerEmail(value: string) {
  return value.length <= 50 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);
}

export function readOperation(slot: string): Operation | null {
  const raw = sessionStorage.getItem(slot);
  if (raw === null) return null;
  const saved = JSON.parse(raw);
  if (typeof saved?.key !== "string" || !/^[a-f0-9-]{36}$/.test(saved.key) ||
      typeof saved.amount !== "string" || !validAmount(saved.amount) ||
      typeof saved.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(saved.fingerprint))
    throw new Error("Unreadable funding operation");
  return saved;
}

export async function reserve(slot: string, amount: string, body: string) {
  const current = readOperation(slot);
  const key = current?.key ?? crypto.randomUUID();
  const fingerprint = await digest(key + ":" + body);
  if (current && (current.amount !== amount || current.fingerprint !== fingerprint)) return null;
  if (!current) sessionStorage.setItem(slot, JSON.stringify({ key, amount, fingerprint }));
  return key;
}
