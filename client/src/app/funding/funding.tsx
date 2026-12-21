"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUpRight, Banknote, CircleAlert, Clock3, CreditCard, HeartHandshake, LockKeyhole, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { operationSlot, readOperation, reserve, validAmount } from "./operation";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/fields";
import { authClient } from "@/lib/auth-client";
import { apiBase } from "@/lib/identity";
import { formatBangladeshDateTime } from "@/lib/bangladesh-time";
import { normalizeBangladeshPhone } from "@/lib/bangladesh-phone";
import { toast } from "@/lib/toast-store";

type Receipt = { tranId: string; amountMinor: number; createdAt: string; state: string; checkoutStage?: string };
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

function Status({ item }: { item: Receipt }) {
  if (item.state === "paid") return <Badge variant="success">Verified</Badge>;
  if (item.state === "failed" || item.checkoutStage === "rejected")
    return <Badge variant="destructive">{item.checkoutStage === "rejected" ? "Checkout rejected" : "Failed"}</Badge>;
  if (item.state === "canceled") return <Badge>Cancelled</Badge>;
  return <Badge variant="warning"><Clock3 aria-hidden="true" /> Pending</Badge>;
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
    <section aria-labelledby="history" className="mt-9 min-w-0">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 id="history" className="display text-2xl text-wine sm:text-3xl">Funding history</h2>
        <Button variant="outline" size="sm" disabled={history === undefined} onClick={() => setReload(reload + 1)}>
          <RefreshCw aria-hidden="true" /> {history === null ? "Retry" : "Refresh"}
        </Button>
      </div>
      {history === undefined && (
        <div role="status" className="space-y-2">
          <span className="sr-only">Loading funding history…</span>
          <Skeleton className="h-20" /><Skeleton className="h-20" />
        </div>
      )}
      {history === null && <Card role="alert">Couldn’t load funding history. Use Retry to check again.</Card>}
      {history && reference && (
        <p role="status" className="mb-3 text-sm font-medium">
          {receipt ? `Returned checkout · ${money(receipt.amountMinor / 100)} · ${receipt.state}`
            : "No matching checkout was found for this account."}
        </p>
      )}
      {history && !history.items.length && (
        <Card className="flex items-center gap-4">
          <Banknote className="shrink-0 text-primary" aria-hidden="true" />
          <div><strong>No funding attempts yet</strong>
            <p className="text-sm text-muted-foreground">Your checkout references and payment status will appear here.</p>
          </div>
        </Card>
      )}
      <ul className="grid min-w-0 gap-3 md:gap-0 md:divide-y md:rounded-3xl md:border md:bg-card md:shadow-card">
        {history?.items.map((item) => (
          <li key={item.tranId} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border bg-card p-4 md:grid-cols-[1fr_1.4fr_auto] md:rounded-none md:border-0 md:bg-transparent md:px-6 md:py-5">
            <div className="min-w-0">
              <strong className="block [overflow-wrap:anywhere] text-lg tabular-nums text-wine">{money(item.amountMinor / 100)}</strong>
              <time dateTime={item.createdAt} className="text-xs text-muted-foreground">{formatBangladeshDateTime(item.createdAt)}</time>
            </div>
            <div className="order-last col-span-full min-w-0 md:order-none md:col-span-1">
              <p className="text-xs font-medium text-muted-foreground">Transaction reference</p>
              <code className="break-all text-xs">{item.tranId}</code>
            </div>
            <div className="justify-self-end"><Status item={item} /></div>
          </li>
        ))}
      </ul>
      {history && history.total > history.pageSize && (
        <nav aria-label="Funding history" className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
          <Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span>Page {page} of {Math.ceil(history.total / history.pageSize)}</span>
          <Button size="sm" variant="outline" disabled={page * history.pageSize >= history.total} onClick={() => setPage(page + 1)}>Next</Button>
        </nav>
      )}
    </section>
  );
}

const returns = {
  success: [Clock3, "Awaiting verification", "Your checkout returned. Payment has not been confirmed. Check your history before taking further action."],
  cancel: [XCircle, "Checkout was canceled", "The gateway reported cancellation. Check the original attempt below before retrying."],
  fail: [CircleAlert, "Checkout reported a failure", "Check the saved attempt first. Only start over when the server confirms checkout was rejected."],
} as const;

const guidance = {
  checking: "Checking for an existing checkout…",
  missing: "No reservation found yet. Re-enter the original billing details to retry with the same key.",
  resume: "A checkout is already open. Continue only if you have not submitted payment.",
  unknown: "Checkout could not be confirmed. Check again or contact support with your history reference. Do not pay again.",
  expired: "The checkout link has expired. Payment is still unverified. Check your history and request a review before paying again.",
  terminal: "This attempt has ended. Review the status in your history before starting another contribution.",
  rejected: "SSLCommerz rejected checkout before a session was created. Review your details and start a new attempt.",
  storage: "Secure tab storage is unavailable or unreadable. Checkout is paused to protect against duplicates. Check history before continuing.",
  new: "",
};

type Mode = keyof typeof guidance;

export function Funding({ account, phone, notice, reference }: {
  account: string; phone: string; notice: keyof typeof returns | null; reference: string | null;
}) {
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<Mode>("checking");
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [check, setCheck] = useState(0);
  const lock = useRef(false);
  const slot = useRef("");
  const activeKey = useRef("");
  const valid = validAmount(amount);
  const editable = mode === "new" || mode === "missing";
  const [Icon, title, copy] = returns[notice ?? "success"];

  useEffect(() => {
    let active = true;
    async function restore() {
      setMode("checking");
      slot.current = await operationSlot(account);
      const saved = readOperation(slot.current);
      if (!active) return;
      if (!saved) return setMode("new");
      activeKey.current = saved.key;
      setAmount(saved.amount);
      try {
        const result = await lookup(saved.key);
        if (active) setMode(result.mode);
      } catch {
        if (active) setMode("unknown");
      }
    }
    function resetBusy(event: PageTransitionEvent) {
      if (!event.persisted) return;
      lock.current = false;
      setBusy(false);
      setCheck((n) => n + 1);
    }
    void restore().catch(() => { if (active) setMode("storage"); });
    window.addEventListener("pageshow", resetBusy);
    return () => {
      active = false;
      window.removeEventListener("pageshow", resetBusy);
    };
  }, [account, check]);

  function startAnother() {
    try {
      if (readOperation(slot.current)?.key !== activeKey.current) return setCheck(check + 1);
      sessionStorage.removeItem(slot.current);
      activeKey.current = "";
      setMode("new");
      setError("");
    } catch { setMode("storage"); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || (!editable && mode !== "resume")) return;
    const data = new FormData(event.currentTarget);
    if (!valid) return setError("Enter BDT 10 to 500,000 with up to two decimal places.");
    const mobile = normalizeBangladeshPhone(String(data.get("phone")));
    const address = String(data.get("address")).trim();
    const city = String(data.get("city")).trim();
    if (editable && !mobile) return setError("Enter a valid Bangladesh mobile number.");
    if (editable && [address, city].some((value) => !/[\p{L}\p{N}]/u.test(value)))
      return setError("Enter your billing address and city.");
    const normalized = Number(amount).toFixed(2);
    const body = JSON.stringify({ amount: normalized, currency: "BDT", phone: mobile,
      address, city, postcode: data.get("postcode") });
    lock.current = true;
    setBusy(true);
    setError("");
    let redirecting = false;
    try {
      let key;
      try {
        if (activeKey.current && readOperation(slot.current)?.key !== activeKey.current)
          return setMode("storage");
        key = editable ? await reserve(slot.current, normalized, body) : readOperation(slot.current)?.key;
      } catch { return setMode("storage"); }
      if (!key) return setError("Use the same amount and billing details as the original attempt.");
      activeKey.current = key;
      const result = editable
        ? await interpret(await fundingRequest("", {
            method: "POST", body,
            headers: { "Content-Type": "application/json", "Idempotency-Key": key },
          }))
        : await lookup(key);
      if (result.url) {
        window.location.assign(result.url);
        redirecting = true;
        return;
      }
      setMode(result.mode);
      setRefresh((n) => n + 1);
      if (result.message) toast.error(result.message, { id: "funding-checkout" });
    } catch {
      setMode("unknown");
      setRefresh((n) => n + 1);
    } finally {
      if (!redirecting) {
        lock.current = false;
        setBusy(false);
      }
    }
  }

  return (
    <div className="min-w-0">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="max-w-xl">
          <p className="eyebrow flex items-center gap-2"><HeartHandshake size={18} /> Community funding</p>
          <h2 className="display mt-2 text-4xl text-wine sm:text-5xl">Support RiskLife</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground sm:text-base">
            Help keep donor search and blood request coordination available to communities across Bangladesh.
          </p>
        </div>
        <Badge className="gap-2 bg-blush/60 text-wine"><ShieldCheck /> Hosted checkout · Sandbox</Badge>
      </header>

      {notice && (
        <div role="status" className="mb-5 flex items-start gap-3 rounded-2xl border border-primary/15 bg-blush/40 p-4 text-wine">
          <Icon className="shrink-0" aria-hidden="true" />
          <div><strong>{title}</strong><p className="mt-1 text-sm">{copy}</p></div>
        </div>
      )}

      <form onSubmit={submit} aria-busy={busy} className="grid min-w-0 items-start gap-5 xl:grid-cols-[1.55fr_1fr]">
        <Card className="min-w-0 p-5 sm:p-7">
          <fieldset disabled={!editable || busy} className="grid min-w-0 gap-4">
            <legend className="display mb-4 text-2xl text-wine">Choose your amount</legend>
            <label className="grid min-w-0 gap-2 text-sm font-semibold">
              <span className="sr-only">Amount (BDT)</span>
              <span className="relative min-w-0">
                <span aria-hidden="true" className="absolute top-1/2 left-4 -translate-y-1/2 border-r border-wine/20 pr-3 text-wine">BDT</span>
                <Input required inputMode="decimal" maxLength={9} value={amount} aria-describedby="bounds"
                  className="h-16 bg-background pl-20 text-2xl font-semibold tabular-nums text-wine md:text-3xl"
                  placeholder="0.00" onChange={(e) => { setAmount(e.target.value); setError(""); }} />
              </span>
            </label>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Quick amounts in BDT">
              {[100, 500, 1000, 2500].map((value) => (
                <Button key={value} variant={Number(amount) === value ? "primary" : "outline"}
                  aria-pressed={Number(amount) === value} className="rounded-xl px-2 tabular-nums"
                  onClick={() => { setAmount(String(value)); setError(""); }}>
                  ৳{value.toLocaleString("en-US")}
                </Button>
              ))}
            </div>
            <p id="bounds" className="text-xs text-muted-foreground">Select a preset or enter BDT 10.00 to 500,000.00.</p>
          </fieldset>
          <fieldset disabled={!editable || busy} className="mt-6 grid min-w-0 gap-4 border-t pt-5 text-sm font-semibold sm:grid-cols-2">
            <h3 className="display text-2xl font-normal text-wine sm:col-span-2">Billing details</h3>
            <label className="grid min-w-0 gap-1.5 sm:col-span-2">
              Mobile number
              <Input type="tel" name="phone" defaultValue={phone} required maxLength={20} autoComplete="tel" placeholder="01XXXXXXXXX" />
            </label>
            <label className="grid min-w-0 gap-1.5 sm:col-span-2">
              Billing address in Bangladesh
              <Input name="address" required maxLength={50} autoComplete="address-line1" placeholder="House and street" />
            </label>
            <label className="grid min-w-0 gap-1.5">City
              <Input name="city" required maxLength={50} autoComplete="address-level2" />
            </label>
            <label className="grid min-w-0 gap-1.5">Postcode
              <Input name="postcode" required inputMode="numeric" pattern="[1-9][0-9]{3}" maxLength={4} autoComplete="postal-code" />
            </label>
          </fieldset>
        </Card>

        <div className="min-w-0 space-y-5">
          <section className="rounded-3xl bg-wine p-5 text-white shadow-card sm:p-7" aria-label="Checkout summary">
            <div className="flex items-center justify-between text-sm font-medium text-blush">
              Checkout total <Banknote aria-hidden="true" />
            </div>
            <p aria-live="polite" className="mt-2 break-words text-3xl font-semibold tracking-tight tabular-nums">
              {valid ? money(Number(amount)) : "BDT —"}
            </p>
            <div className="my-5 flex flex-wrap justify-between gap-2 border-y border-white/20 py-4 text-sm">
              <span className="text-blush">Payment provider</span><strong>SSLCommerz</strong>
            </div>
            {mode !== "new" && <p role="status" className="mb-4 text-sm leading-relaxed">{guidance[mode]}</p>}
            {error && <p role="alert" className="mb-3 text-sm font-medium text-blush">{error}</p>}
            <Button type={editable || mode === "resume" ? "submit" : "button"}
              disabled={busy || mode === "checking"}
              onClick={editable || mode === "resume" ? undefined :
                mode === "terminal" || mode === "rejected" ? (event) => { event.preventDefault(); startAnother(); } : () => setCheck(check + 1)}
              className="min-h-12 w-full bg-blush px-3 text-wine hover:bg-white focus-visible:outline-white">
              {busy ? "Opening checkout…" : mode === "resume" ? "Resume checkout" :
                mode === "terminal" || mode === "rejected" ? "Start another attempt" :
                editable ? "Continue to SSLCommerz" : "Check again"}
              <ArrowUpRight aria-hidden="true" />
            </Button>
            <p className="mt-4 text-xs leading-relaxed text-blush">
              Test mode only. Your account name, email and billing details are shared with SSLCommerz.
            </p>
          </section>
          <aside className="space-y-4 px-2 text-sm leading-relaxed text-muted-foreground">
            <h3 className="font-semibold text-wine">How checkout works</h3>
            {([
              [CreditCard, "Cards, mobile banking and other methods depend on gateway availability."],
              [LockKeyhole, "Enter payment details on the hosted page. RiskLife never stores card credentials."],
              [Clock3, "Payment can remain pending until verified. Only verified payments count toward funding."],
            ] as const).map(([Symbol, text]) => (
              <div key={text} className="flex items-start gap-3">
                <Symbol size={18} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
                <p>{text}</p>
              </div>
            ))}
          </aside>
        </div>
      </form>
      <HistoryPanel key={refresh} reference={reference} />
    </div>
  );
}

type Result = { mode: Mode; url?: string; message?: string };

async function lookup(key: string): Promise<Result> {
  const response = await fundingRequest("/checkout", { headers: { "Idempotency-Key": key } });
  if (response.status === 404) return { mode: "missing" };
  return interpret(response);
}

async function interpret(response: Response): Promise<Result> {
  const data = await response.json();
  if (response.status === 422 && data.code === "CHECKOUT_REJECTED") return { mode: "rejected" };
  if (response.status === 202 && data.code === "CHECKOUT_EXPIRED") return { mode: "expired" };
  if (response.ok && ["paid", "failed", "canceled"].includes(data.state)) return { mode: "terminal" };
  if (response.ok && data.state === "pending" && typeof data.checkoutUrl === "string") {
    const url = new URL(data.checkoutUrl);
    if (url.origin === "https://sandbox.sslcommerz.com" && !url.username && !url.password)
      return { mode: "resume", url: url.href };
  }
  if (response.status === 409) return { mode: "unknown", message: "This key belongs to different details. Check your history." };
  if (response.status === 503) return { mode: "unknown", message: "Sandbox checkout is currently unavailable." };
  if (response.status === 429) return { mode: "unknown", message: "Too many attempts. Please wait a minute." };
  if (response.status === 401 || response.status === 403)
    return { mode: "unknown", message: "Sign in again to continue." };
  if (response.status === 422) return { mode: "unknown", message: "Check your billing details and account name and email (50 characters each)." };
  return { mode: "unknown" };
}
