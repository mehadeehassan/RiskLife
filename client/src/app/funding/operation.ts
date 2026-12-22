// Store no contact details, account identifiers, gateway URLs or credentials.
export type Operation = { key: string; amount: string; fingerprint: string; createdAt: number };
type OperationStore = { version: 2; activeKey: string | null; operations: Operation[] };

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

function validOperation(value: unknown): value is Operation {
  const operation = value as Operation | null;
  return typeof operation?.key === "string" && /^[a-f0-9-]{36}$/.test(operation.key) &&
    typeof operation.amount === "string" && validAmount(operation.amount) &&
    typeof operation.fingerprint === "string" && /^[a-f0-9]{64}$/.test(operation.fingerprint) &&
    Number.isSafeInteger(operation.createdAt) && operation.createdAt > 0;
}

function readStore(slot: string): OperationStore {
  const savedValue = localStorage.getItem(slot);
  const legacyValue = savedValue === null && typeof sessionStorage !== "undefined"
    ? sessionStorage.getItem(slot) : null;
  const raw = savedValue ?? legacyValue;
  if (raw === null) return { version: 2, activeKey: null, operations: [] };
  const saved = JSON.parse(raw);
  if (saved?.version === 2 && Array.isArray(saved.operations) &&
      (saved.activeKey === null || typeof saved.activeKey === "string") &&
      saved.operations.every(validOperation) &&
      new Set(saved.operations.map((item: Operation) => item.key)).size === saved.operations.length &&
      (saved.activeKey === null || saved.operations.some((item: Operation) => item.key === saved.activeKey))) {
    return {
      version: 2,
      activeKey: saved.activeKey,
      operations: saved.operations.map(({ key, amount, fingerprint, createdAt }: Operation) => ({
        key, amount, fingerprint, createdAt,
      })),
    };
  }

  // Preserve the single-operation format created by earlier RiskLife versions.
  if (saved?.version === undefined && typeof saved?.key === "string" &&
      typeof saved?.amount === "string" && typeof saved?.fingerprint === "string") {
    const migrated = {
      key: saved.key,
      amount: saved.amount,
      fingerprint: saved.fingerprint,
      createdAt: Date.now(),
    };
    if (validOperation(migrated)) {
      const store = { version: 2 as const, activeKey: migrated.key, operations: [migrated] };
      localStorage.setItem(slot, JSON.stringify(store));
      if (legacyValue !== null && typeof sessionStorage !== "undefined") sessionStorage.removeItem(slot);
      return store;
    }
  }
  throw new Error("Unreadable funding operation");
}

export function readOperations(slot: string): Operation[] {
  return readStore(slot).operations.slice().sort((a, b) => b.createdAt - a.createdAt);
}

export function readOperation(slot: string, key?: string): Operation | null {
  const store = readStore(slot);
  const selectedKey = key ?? store.activeKey;
  return selectedKey ? store.operations.find((item) => item.key === selectedKey) ?? null : null;
}

export function activateOperation(slot: string, key: string) {
  const store = readStore(slot);
  if (!store.operations.some((item) => item.key === key)) throw new Error("Unknown funding operation");
  localStorage.setItem(slot, JSON.stringify({ ...store, activeKey: key }));
}

export async function reserve(slot: string, amount: string, body: string, existingKey?: string, forceNew = false) {
  const createOrReuse = async () => {
    const store = readStore(slot);
    if (existingKey) {
      const existing = store.operations.find((item) => item.key === existingKey);
      if (!existing) throw new Error("Unknown funding operation");
      const fingerprint = await digest(existingKey + ":" + body);
      if (existing.amount !== amount || existing.fingerprint !== fingerprint) return null;
      if (store.activeKey !== existingKey)
        localStorage.setItem(slot, JSON.stringify({ ...store, activeKey: existingKey }));
      return existingKey;
    }

    const active = store.activeKey &&
      store.operations.find((item) => item.key === store.activeKey);
    if (!forceNew && active && active.amount === amount &&
        active.fingerprint === await digest(active.key + ":" + body))
      return active.key;

    const key = crypto.randomUUID();
    const operation = { key, amount, fingerprint: await digest(key + ":" + body), createdAt: Date.now() };
    localStorage.setItem(slot, JSON.stringify({
      ...store, activeKey: key, operations: [...store.operations, operation],
    }));
    return key;
  };

  if (typeof navigator !== "undefined" && navigator.locks)
    return navigator.locks.request("risklife.funding." + slot, createOrReuse);
  return createOrReuse();
}
