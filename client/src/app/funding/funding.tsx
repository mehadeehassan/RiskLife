"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUpRight, LockKeyhole, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/fields";
import { authClient } from "@/lib/auth-client";
import { apiBase } from "@/lib/identity";
import { formatBangladeshDateTime } from "@/lib/bangladesh-time";
import { normalizeBangladeshPhone } from "@/lib/bangladesh-phone";
import { toast } from "@/lib/toast-store";

type Receipt = { tranId: string; amountMinor: number; createdAt: string; state: string };
type History = { items: Receipt[]; total: number; pageSize: number };

async function fundingRequest(path: string, options: RequestInit = {}) {
  const { data } = await authClient.token();
  if (!data?.token) throw new Error("Session unavailable");
  return fetch(apiBase + "/funding" + path, {
    ...options,
    headers: { ...options.headers, Authorization: "Bearer " + data.token },
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(18000),
  });
}

function money(amount: number) {
  return "BDT " + amount.toLocaleString("en-BD", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function HistoryPanel({ reference }: { reference: string | null }) {
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [history, setHistory] = useState<History | null>();
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      setHistory(undefined);
      const response = await fundingRequest("/my?page=" + page);
      if (!response.ok) throw new Error();
      const result: History = await response.json();
      let own = result.items.find((item) => item.tranId === reference);
      if (reference && !own) {
        const detail = await fundingRequest("/" + reference);
        if (detail.ok) own = await detail.json();
      }
      if (active) {
        setHistory(result);
        setReceipt(own ?? null);
      }
    }
    void load().catch(() => { if (active) setHistory(null); });
    return () => { active = false; };
  }, [page, reload, reference]);

  return (
    <Card className="min-w-0 self-start">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="display text-2xl">My funding</h2>
        <Button variant="ghost" size="sm" disabled={history === undefined} onClick={() => setReload(reload + 1)}>
          <RefreshCw aria-hidden="true" /> {history === null ? "Retry" : "Refresh"}
        </Button>
      </div>
      <p className="mt-2 text-sm text-muted-foreground">Pending attempts do not count toward verified funding.</p>
      {history === undefined && <p role="status" className="mt-6">Loading funding history…</p>}
      {history === null && <p role="alert" className="mt-6">Couldn’t load funding history.</p>}
      {history && reference && (
        <p role="status" className="mt-4 rounded-xl bg-blush p-3 text-sm text-wine">
          {receipt ? `Returned checkout · ${money(receipt.amountMinor / 100)} · ${receipt.state}`
            : "No matching checkout was found for this account."}
        </p>
      )}
      {history && !history.items.length && <p className="mt-6 border-t pt-6">No funding attempts yet.</p>}
      <ul className="mt-4 divide-y">
        {history?.items.map((item) => (
          <li key={item.tranId} className="space-y-1 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong>{money(item.amountMinor / 100)}</strong>
              <Badge variant="warning" className="capitalize">{item.state}</Badge>
            </div>
            <p className="text-sm text-muted-foreground">{formatBangladeshDateTime(item.createdAt)}</p>
            <p className="break-all font-mono text-xs text-muted-foreground">{item.tranId}</p>
          </li>
        ))}
      </ul>
      {history && history.total > history.pageSize && (
        <nav aria-label="Funding history" className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
          <Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span>Page {page} of {Math.ceil(history.total / history.pageSize)}</span>
          <Button size="sm" variant="outline" disabled={page * history.pageSize >= history.total} onClick={() => setPage(page + 1)}>Next</Button>
        </nav>
      )}
    </Card>
  );
}

export function Funding({ phone, notice, reference }: {
  phone: string; notice: string | null; reference: string | null;
}) {
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const operation = useRef<{ body: string; key: string } | null>(null);
  const valid = /^[1-9]\d{0,5}(?:\.\d{1,2})?$/.test(amount) && Number(amount) >= 10 && Number(amount) <= 500000;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    if (!valid) return setError("Enter BDT 10 to 500,000 with up to two decimal places.");
    const mobile = normalizeBangladeshPhone(String(data.get("phone")));
    if (!mobile) return setError("Enter a valid Bangladesh mobile number.");
    const body = JSON.stringify({
      amount: Number(amount).toFixed(2), currency: "BDT", phone: mobile,
      address: String(data.get("address")).trim(), city: String(data.get("city")).trim(),
      postcode: data.get("postcode"),
    });
    if (operation.current?.body !== body) operation.current = { body, key: crypto.randomUUID() };
    setBusy(true);
    setError("");
    let message = "Checkout could not be confirmed. Check your history before retrying.";
    try {
      const response = await fundingRequest("", {
        method: "POST", body,
        headers: { "Content-Type": "application/json", "Idempotency-Key": operation.current.key },
      });
      if (response.status === 429) message = "Too many attempts. Please wait a minute.";
      if (response.status === 503) message = "Sandbox checkout is currently unavailable.";
      if (response.status === 422) message = "Check your billing details and account name and email (50 characters each).";
      if (response.status === 401 || response.status === 403) message = "Sign in again to continue.";
      if (response.status === 409) message = "Checkout details changed. Check your history first.";
      if (response.ok && response.status !== 202) {
        const { checkoutUrl } = await response.json();
        const url = new URL(checkoutUrl);
        if (url.origin === "https://sandbox.sslcommerz.com" && !url.username && !url.password) {
          window.location.assign(url.href);
          return;
        }
      }
    } catch {
      // An interrupted request may already have reserved this key.
    }
    setRefresh((value) => value + 1);
    setBusy(false);
    toast.error(message, { id: "funding-checkout" });
  }

  return (
    <div className="space-y-5">
      {notice && <Card role="status" className="border-primary/20 bg-blush text-wine">{notice}</Card>}
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Card className="min-w-0">
          <p className="eyebrow">SSLCommerz · Sandbox</p>
          <h2 className="display mt-2 text-3xl">Give Fund</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Try a contribution in test mode. Use sandbox details only. Your account name, email and billing details go to SSLCommerz.
          </p>
          <form onSubmit={submit} className="mt-6" aria-busy={busy}>
            <fieldset disabled={busy} className="grid min-w-0 gap-4 text-sm font-semibold">
              <label className="grid gap-1.5">
                Amount (BDT)
                <Input required inputMode="decimal" maxLength={9} value={amount}
                  placeholder="10.00 – 500,000.00" onChange={(e) => { setAmount(e.target.value); setError(""); }} />
              </label>
              <label className="grid gap-1.5">
                Mobile number
                <Input type="tel" name="phone" defaultValue={phone} required maxLength={20} autoComplete="tel" />
              </label>
              <label className="grid gap-1.5">
                Billing address in Bangladesh
                <Input name="address" required maxLength={50} autoComplete="address-line1" />
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="grid min-w-0 gap-1.5">
                  City
                  <Input name="city" required maxLength={50} autoComplete="address-level2" />
                </label>
                <label className="grid min-w-0 gap-1.5">
                  Postcode
                  <Input name="postcode" required inputMode="numeric" pattern="[1-9][0-9]{3}" maxLength={4} autoComplete="postal-code" />
                </label>
              </div>
              <div className="flex flex-wrap justify-between gap-2 rounded-xl bg-blush p-4 text-wine" aria-live="polite">
                <span>Checkout total</span><strong>{valid ? money(Number(amount)) : "—"}</strong>
              </div>
              {error && <p role="alert" className="text-destructive">{error}</p>}
              <Button type="submit" className="w-full whitespace-normal">
                {busy ? "Opening checkout…" : "Continue to SSLCommerz"} <ArrowUpRight aria-hidden="true" />
              </Button>
            </fieldset>
          </form>
          <p className="mt-4 flex gap-2 text-xs text-muted-foreground">
            <LockKeyhole size={16} className="shrink-0" aria-hidden="true" />
            Enter payment details only on the hosted sandbox page.
          </p>
        </Card>
        <HistoryPanel key={refresh} reference={reference} />
      </div>
    </div>
  );
}
