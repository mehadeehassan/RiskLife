"use client";

import { useEffect, useSyncExternalStore } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Info,
  LoaderCircle,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  consumeNextPageToast,
  getServerToastSnapshot,
  getToastSnapshot,
  removeToast,
  subscribeToToasts,
  toast,
  type ToastEntry,
} from "@/lib/toast-store";
import styles from "./toaster.module.css";

const icons = {
  success: CheckCircle2,
  error: AlertCircle,
  warning: TriangleAlert,
  info: Info,
  loading: LoaderCircle,
} as const;

function ToastItem({ entry }: { entry: ToastEntry }) {
  const Icon = icons[entry.kind];

  useEffect(() => {
    if (entry.dismissed) {
      const timer = setTimeout(() => removeToast(entry.id), 180);
      return () => clearTimeout(timer);
    }
    if (entry.kind === "loading" || entry.duration <= 0) return;
    const timer = setTimeout(() => toast.dismiss(entry.id), entry.duration);
    return () => clearTimeout(timer);
  }, [entry]);

  return (
    <li
      data-toast-id={entry.id}
      data-toast-kind={entry.kind}
      data-closing={entry.dismissed || undefined}
      className={`${styles.toast} ${styles[entry.kind]}`}
    >
      <Icon aria-hidden="true" className={styles.icon} />
      <p
        className={styles.message}
        role={entry.kind === "error" ? "alert" : "status"}
        aria-live={entry.kind === "error" ? "assertive" : "polite"}
        aria-atomic="true"
      >
        {entry.message}
      </p>
      <button
        type="button"
        className={styles.dismiss}
        aria-label={`Dismiss ${entry.kind} notification`}
        onClick={() => toast.dismiss(entry.id)}
      >
        <X aria-hidden="true" size={17} />
      </button>
    </li>
  );
}

export function Toaster() {
  const entries = useSyncExternalStore(
    subscribeToToasts,
    getToastSnapshot,
    getServerToastSnapshot,
  );

  useEffect(() => {
    const queued = consumeNextPageToast();
    if (queued) toast[queued.kind](queued.message, { id: queued.id, duration: queued.duration });
  }, []);

  return (
    <div className={styles.viewport} role="region" aria-label="Notifications">
      <ol className={styles.list}>
        {entries.map((entry) => (
          <ToastItem key={entry.id} entry={entry} />
        ))}
      </ol>
    </div>
  );
}
