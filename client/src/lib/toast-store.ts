export type ToastKind = "success" | "error" | "warning" | "info" | "loading";

export type ToastEntry = {
  id: string;
  kind: ToastKind;
  message: string;
  duration: number;
  dismissed: boolean;
};

export type ToastOptions = {
  id?: string;
  duration?: number;
};

const durations: Record<ToastKind, number> = {
  success: 4500,
  error: 6500,
  warning: 5500,
  info: 4500,
  loading: 0,
};
const nextPageKey = "risklife:next-page-toast";
const maxVisibleToasts = 5;
const serverSnapshot: ToastEntry[] = [];
const listeners = new Set<() => void>();
let snapshot: ToastEntry[] = serverSnapshot;
let sequence = 0;

function isStorageException(error: unknown) {
  return typeof DOMException !== "undefined" && error instanceof DOMException;
}

export function getToastSnapshot() {
  return snapshot;
}

export function getServerToastSnapshot() {
  return serverSnapshot;
}

export function subscribeToToasts(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function publish(next: ToastEntry[]) {
  snapshot = next;
  for (const listener of listeners) listener();
}

function show(kind: ToastKind, message: string, options: ToastOptions = {}) {
  const id = options.id || `risklife-toast-${++sequence}`;
  const entry: ToastEntry = {
    id,
    kind,
    message,
    duration: options.duration ?? durations[kind],
    dismissed: false,
  };
  const index = snapshot.findIndex((toast) => toast.id === id);
  if (index >= 0) {
    const next = [...snapshot];
    next[index] = entry;
    publish(next);
  } else {
    publish([...snapshot, entry].slice(-maxVisibleToasts));
  }
  return id;
}

function dismiss(id: string) {
  const next = snapshot.map((entry) =>
    entry.id === id && !entry.dismissed ? { ...entry, dismissed: true } : entry,
  );
  if (next.some((entry, index) => entry !== snapshot[index])) publish(next);
}

export function removeToast(id: string) {
  const next = snapshot.filter((entry) => entry.id !== id);
  if (next.length !== snapshot.length) publish(next);
}

type NextPageToast = {
  kind: Exclude<ToastKind, "loading">;
  message: string;
  id?: string;
  duration?: number;
};

function queueForNextPage(
  kind: NextPageToast["kind"],
  message: string,
  options: ToastOptions = {},
) {
  if (typeof window === "undefined") return false;
  try {
    window.sessionStorage.setItem(
      nextPageKey,
      JSON.stringify({ kind, message, ...options } satisfies NextPageToast),
    );
    return true;
  } catch (error) {
    if (isStorageException(error)) return false;
    throw error;
  }
}

export function consumeNextPageToast(): NextPageToast | undefined {
  if (typeof window === "undefined") return undefined;
  let value: string | null;
  try {
    value = window.sessionStorage.getItem(nextPageKey);
    if (value !== null) window.sessionStorage.removeItem(nextPageKey);
  } catch (error) {
    if (isStorageException(error)) return undefined;
    throw error;
  }
  if (!value) return undefined;

  let queued: unknown;
  try {
    queued = JSON.parse(value);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  if (!queued || typeof queued !== "object") return undefined;
  const candidate = queued as Record<string, unknown>;
  if (
    !["success", "error", "warning", "info"].includes(String(candidate.kind)) ||
    typeof candidate.message !== "string" ||
    !candidate.message.trim() ||
    (candidate.id !== undefined && typeof candidate.id !== "string") ||
    (candidate.duration !== undefined &&
      (typeof candidate.duration !== "number" || candidate.duration < 0))
  )
    return undefined;
  return candidate as NextPageToast;
}

export const toast = {
  success: (message: string, options?: ToastOptions) => show("success", message, options),
  error: (message: string, options?: ToastOptions) => show("error", message, options),
  warning: (message: string, options?: ToastOptions) => show("warning", message, options),
  info: (message: string, options?: ToastOptions) => show("info", message, options),
  loading: (message: string, options?: ToastOptions) => show("loading", message, options),
  dismiss,
  onNextPage: queueForNextPage,
};
