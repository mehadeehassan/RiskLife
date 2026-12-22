"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUpRight, Banknote, CircleAlert, Clock3, CreditCard, HeartHandshake, LockKeyhole, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  ContributionDialog,
  Directory,
  RecentContributors,
  money,
  type Contribution,
  type ContributionReceipt,
  type Ledger,
} from "./contributors";
import { operationSlot, readOperation, reserve, validAmount, validPayerEmail, validPayerName } from "./operation";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/fields";
import { authClient } from "@/lib/auth-client";
import { apiBase } from "@/lib/identity";
import { formatBangladeshDateTime } from "@/lib/bangladesh-time";
import { normalizeBangladeshPhone } from "@/lib/bangladesh-phone";
import { toast } from "@/lib/toast-store";

type Receipt = { tranId: string; amountMinor: number; createdAt: string; state: string; checkoutStage?: string;
  checkoutFailureCategory?: string; checkoutHttpStatus?: number; checkoutIssueAt?: string;
  payerName?: string; lastCheckedAt?: string; reconciliationIssue?: string; reconciliationAction?: string;
  reconciliationHttpStatus?: number; gatewayResponseCategory?: string;
};
type Environment = "sandbox" | "live";
type History = { environment: Environment; items: Receipt[]; total: number; pageSize: number };

async function fundingRequest(path: string, options: RequestInit = {}) {
  const { data } = await authClient.token();
  if (!data?.token) throw new Error("Session unavailable");
  return fetch(apiBase + "/funding" + path, {
    ...options,
    headers: { ...options.headers, Authorization: "Bearer " + data.token },
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(18000),
  });
}

function Status({ item }: { item: Receipt }) {
  if (item.state === "risk_hold") return <Badge variant="warning">Under review</Badge>;
  if (item.state === "paid") return <Badge variant="success">Verified</Badge>;
  if (item.state === "failed" || item.checkoutStage === "rejected")
    return <Badge variant="destructive">{item.checkoutStage === "rejected" ? "Checkout rejected" : "Failed"}</Badge>;
  if (item.state === "canceled") return <Badge>Cancelled</Badge>;
  return <Badge variant="warning"><Clock3 aria-hidden="true" /> Pending</Badge>;
}

function useDirectory(refresh: number) {
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [ledger, setLedger] = useState<Ledger | null>();
  useEffect(() => {
    let active = true;
    async function load() {
      setLedger(undefined);
      const response = await fundingRequest("?page=" + page);
      if (!response.ok) throw new Error();
      const result: Ledger = await response.json();
      if (!active) return;
      if (page > 1 && !result.items.length) setPage(1);
      else setLedger(result);
    }
    void load().catch(() => { if (active) setLedger(null); });
    return () => { active = false; };
  }, [page, retry, refresh]);
  return { ledger, changePage: setPage, retry: () => setRetry((n) => n + 1) };
}

function HistoryPanel({ refresh, onChange, onEnvironment, queue = false }: {
  queue?: boolean;
  refresh: number; onChange: () => void; onEnvironment: (env: Environment) => void;
}) {
  const [page, setPage] = useState(1);
  const [history, setHistory] = useState<History | null>();
  const heading = queue ? "Unresolved payments" : "Funding history";
  const section = queue ? "reconciliation" : "history";
  const [checking, setChecking] = useState("");
  async function checkPayment(id: string) {
    setChecking(id);
    try {
      const path = queue ? "/reconciliation/" + id : "/" + id + "/reconcile";
      const response = await fundingRequest(path, { method: "POST" });
      const result = await response.json() as { code?: string; state?: string };
      onChange();
      const options = { id: "funding-check" };
      if (result.code === "verified") toast.success("Payment verified successfully.", options);
      else if (result.code === "failed") toast.error("Gateway confirms payment failed.", options);
      else if (result.code === "canceled") toast.info("Gateway confirms payment was canceled.", options);
      else if (result.code === "manual_review")
        toast.warning("Payment needs manual review.", options);
      else if (result.code === "gateway_configuration")
        toast.error("Gateway credentials or configuration need attention.", options);
      else if (result.code === "gateway_unavailable")
        toast.error("Could not contact SSLCommerz; try again later.", options);
      else if (result.code === "temporarily_unavailable")
        toast.error("Payment check could not be completed; try again later.", options);
      else if (result.code === "pending") toast.info("Payment is still pending.", options);
      else if (result.code === "not_found") toast.warning("Payment record not found.", options);
      else if (!response.ok) toast.warning("Payment needs manual review.", options);
      else if (result.state === "pending") toast.info("Payment is still pending.", options);
      else toast.info("Payment status refreshed.", options);
    } catch {
      toast.error("Could not confirm payment. Check again later before paying again.", { id: "funding-check" });
    } finally { setChecking(""); }
  }

  useEffect(() => {
    let active = true;
    async function load() {
      setHistory(undefined);
      const response = await fundingRequest((queue ? "/reconciliation" : "/my") + "?page=" + page);
      if (!response.ok) throw new Error();
      const result: History = await response.json();
      if (active) {
        if (page > 1 && !result.items.length) {
          setPage(Math.max(1, Math.ceil(result.total / result.pageSize)));
          return;
        }
        setHistory(result);
        if (!queue) onEnvironment(result.environment);
      }
    }
    void load().catch(() => { if (active) setHistory(null); });
    return () => { active = false; };
  }, [page, refresh, onEnvironment, queue]);

  return (
    <section aria-labelledby={section} className="mt-9 min-w-0">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 id={section} className="display text-2xl text-wine sm:text-3xl">{heading}</h2>
        <Button variant="outline" size="sm" disabled={history === undefined} onClick={onChange}>
          <RefreshCw aria-hidden="true" /> {history === null ? "Retry" : "Refresh"}
        </Button>
      </div>
      {history === undefined && (
        <div role="status" className="space-y-2">
          <span className="sr-only">Loading {heading.toLowerCase()}…</span>
          <Skeleton className="h-20" /><Skeleton className="h-20" />
        </div>
      )}
      {history === null && <Card role="alert">Couldn’t load {heading.toLowerCase()}. Use Retry to check again.</Card>}
      {history && !history.items.length && (
        <Card className="flex items-center gap-4">
          <Banknote className="shrink-0 text-primary" aria-hidden="true" />
          <div><strong>{queue ? "No unresolved payments" : "No funding attempts yet"}</strong>
            <p className="text-sm text-muted-foreground">{queue ? "Pending checkouts will appear here." : "Your checkout references and payment status will appear here."}</p>
          </div>
        </Card>
      )}
      <ul className="grid min-w-0 gap-3 md:gap-0 md:divide-y md:rounded-3xl md:border md:bg-card md:shadow-card">
        {history?.items.map((item) => (
          <li key={item.tranId} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border bg-card p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto] md:rounded-none md:border-0 md:bg-transparent md:px-6 md:py-5">
            <div className="min-w-0">
              <strong className="block [overflow-wrap:anywhere] text-lg tabular-nums text-wine">{money(item.amountMinor / 100)}</strong>
              <time dateTime={item.createdAt} className="text-xs text-muted-foreground">{formatBangladeshDateTime(item.createdAt)}</time>
            </div>
            <div className="order-last col-span-full min-w-0 md:order-none md:col-span-1">
              {queue && <div className="mb-2 text-sm [overflow-wrap:anywhere]">
                <strong>{item.payerName}</strong>
                <p>Last check · {item.lastCheckedAt ? formatBangladeshDateTime(item.lastCheckedAt) : "No recorded check"}</p>
                {item.checkoutFailureCategory && <p className="capitalize text-wine">
                  Checkout · {item.checkoutFailureCategory.replaceAll("_", " ")}
                  {item.checkoutHttpStatus && ` · HTTP ${item.checkoutHttpStatus}`}
                  {item.checkoutIssueAt && ` · ${formatBangladeshDateTime(item.checkoutIssueAt)}`}
                </p>}
                {item.reconciliationIssue && <p className="capitalize text-wine">
                  {item.reconciliationAction} · {item.reconciliationIssue.replaceAll("_", " ")}
                  {item.reconciliationHttpStatus && ` · HTTP ${item.reconciliationHttpStatus}`}
                  {item.gatewayResponseCategory && ` · ${item.gatewayResponseCategory.replaceAll("_", " ")}`}
                </p>}
              </div>}
              <p className="text-xs font-medium text-muted-foreground">Transaction reference</p>
              <code className="break-all text-xs">{item.tranId}</code>
              {item.checkoutFailureCategory && <p className="mt-1 text-xs text-destructive">
                {failureMessage(item.checkoutFailureCategory) ?? "Checkout could not be confirmed. Check history before trying again."}
              </p>}
            </div>
            <div className="grid justify-items-end gap-1"><Status item={item} />
              {item.state === "pending" && item.checkoutStage !== "rejected" &&
                <Button size="sm" variant="outline" disabled={!!checking} onClick={() => checkPayment(item.tranId)}>
                  {checking === item.tranId ? "Checking…" : queue ? "Recheck" : "Check payment"}
                </Button>}
            </div>
          </li>
        ))}
      </ul>
      {history && history.total > history.pageSize && (
        <nav aria-label={heading} className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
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
  cancel: [XCircle, "Checkout was canceled", "The return page indicates cancellation. Check the original attempt below before retrying."],
  fail: [CircleAlert, "Checkout reported a failure", "Review the saved payment status before starting another attempt."],
} as const;

function ReturnResult({ notice, reference, onChange, refresh, onTerminal }: {
  notice: keyof typeof returns; reference: string | null; onChange: () => void; refresh: number; onTerminal: () => void;
}) {
  const [receipt, setReceipt] = useState<Receipt | null>();
  const last = useRef("");
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const delays = [2000, 4000, 8000];
    async function read(attempt: number) {
      if (!reference) return;
      const response = await fundingRequest("/" + reference);
      if (!response.ok) throw new Error();
      const item: Receipt = await response.json();
      if (!active || item.tranId !== reference) return;
      setReceipt(item);
      if (item.state === "pending" && attempt < delays.length)
        timer = setTimeout(() => run(attempt + 1), delays[attempt]);
    }
    function run(attempt: number) {
      void read(attempt).catch(() => { if (active) setReceipt(null); });
    }
    run(0);
    return () => { active = false; clearTimeout(timer); };
  }, [reference, refresh]);

  const state = receipt?.state;
  const outcome = state === "paid" ? "verified" : state === "risk_hold" ? "hold" :
    state === "failed" ? "fail" : state === "canceled" ? "cancel" : notice;
  useEffect(() => {
    if ((reference && !state) || last.current === outcome) return;
    last.current = outcome;
    const opts = { id: "funding-result" };
    if (outcome === "verified") toast.success("Funding payment confirmed.", opts);
    if (outcome === "hold") toast.warning("Payment under review.", opts);
    if (outcome === "fail") toast.error("Checkout unsuccessful. Check your history.", opts);
    if (outcome === "cancel") toast.info("Checkout cancellation reported.", opts);
    if (outcome === "success") toast.info("Confirmation is still pending.", opts);
    if (state && state !== "pending") onTerminal();
  }, [outcome, reference, state, onTerminal]);

  const [Icon, title, copy] = outcome === "verified"
    ? [ShieldCheck, "Payment verified", "Thank you for supporting RiskLife."] as const
    : outcome === "hold" ? [Clock3, "Additional verification required", "Please wait for review before paying again."] as const
    : returns[outcome];
  if (reference && receipt === undefined) return <Skeleton className="mb-5 h-24" />;
  return (
    <div role="status" className="mb-5 flex items-start gap-3 rounded-2xl border border-primary/15 bg-blush/40 p-4 text-wine">
      <Icon className="shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <strong>{receipt === null ? "Could not retrieve this payment" : title}</strong>
        {receipt !== null && <p className="mt-1 text-sm">{copy}</p>}
        {receipt && <>
          <p className="mt-2 text-sm">Returned checkout · {money(receipt.amountMinor / 100)} · {state === "risk_hold" ? "under review" : state}</p>
          <code className="break-all text-xs">{receipt.tranId}</code>
        </>}
        {reference && (!state || state === "pending") &&
          <Button className="mt-2 flex" size="sm" variant="outline" onClick={onChange}>Refresh status</Button>}
      </div>
    </div>
  );
}

const guidance = {
  hold: "Additional verification required. Wait for review before attempting another payment.",
  checking: "Checking for an existing checkout…",
  missing: "No reservation found yet. Re-enter the original amount and mobile number to retry with the same key.",
  resume: "A checkout is already open. Continue only if you have not submitted payment.",
  unknown: "Checkout could not be confirmed. Check again or contact support with your history reference. Do not pay again.",
  expired: "The checkout link has expired. Payment is still unverified. Check your history and request a review before paying again.",
  terminal: "This attempt has ended. Review the status in your history before starting another contribution.",
  rejected: "SSLCommerz rejected checkout before a session was created. Review your details and start a new attempt.",
  storage: "Secure tab storage is unavailable or unreadable. Checkout is paused to protect against duplicates. Check history before continuing.",
  new: "",
};

type Mode = keyof typeof guidance;

export function Funding({ account, name, email, phone, notice, reference, admin }: {
  admin: boolean;
  account: string; name: string; email: string; phone: string;
  notice: keyof typeof returns | null; reference: string | null;
}) {
  const [amount, setAmount] = useState("");
  const [fallbackName, setFallbackName] = useState("");
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<Mode>("checking");
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const directory = useDirectory(refresh);
  const [selected, setSelected] = useState<Contribution | null>(null);
  const [selectedReceipt, setSelectedReceipt] = useState<ContributionReceipt | null>(null);
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [receiptError, setReceiptError] = useState(false);
  const [check, setCheck] = useState(0);
  const lock = useRef(false);
  const slot = useRef("");
  const activeKey = useRef("");
  const valid = validAmount(amount);
  const profileNameValid = validPayerName(name);
  const profileEmailValid = validPayerEmail(email);
  const editable = mode === "new" || mode === "missing";
  const [environment, setEnvironment] = useState<Environment>();
  const [statusCheck, setStatusCheck] = useState(0);
  const changed = useCallback(() => {
    setRefresh((n) => n + 1);
    setCheck((n) => n + 1);
  }, []);

  const openContribution = useCallback((item: Contribution) => {
    setSelected(item);
    setSelectedReceipt(null);
    setReceiptLoading(admin && Boolean(item.tranId));
    setReceiptError(false);
  }, [admin]);

  useEffect(() => {
    if (!admin || !selected?.tranId) return;
    let active = true;
    void fundingRequest("/" + encodeURIComponent(selected.tranId))
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const receipt: ContributionReceipt = await response.json();
        if (receipt.tranId !== selected.tranId) throw new Error();
        if (active) setSelectedReceipt(receipt);
      })
      .catch(() => { if (active) setReceiptError(true); })
      .finally(() => { if (active) setReceiptLoading(false); });
    return () => { active = false; };
  }, [admin, selected]);

  const recheck = useCallback(() => {
    setStatusCheck((n) => n + 1);
    changed();
  }, [changed]);

  useEffect(() => {
    let active = true;
    async function restore() {
      setMode("checking");
      if (!environment) return;
      slot.current = await operationSlot(account, environment);
      const saved = readOperation(slot.current);
      if (!active) return;
      if (!saved) return setMode("new");
      activeKey.current = saved.key;
      setAmount(saved.amount);
      try {
        const result = await lookup(saved.key);
        if (active) {
          setMode(result.mode);
          setError(result.message ?? "");
        }
      } catch {
        if (active) {
          setMode("unknown");
          setError("Could not check the saved checkout. Check history before trying again.");
        }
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
  }, [account, check, environment]);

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
    if (editable && !mobile) return setError("Enter a valid Bangladesh mobile number.");
    if (editable && !profileEmailValid)
      return setError("Your account needs a valid email address (maximum 50 characters) before you can contribute.");
    if (editable && !profileNameValid && !validPayerName(fallbackName))
      return setError("Enter a valid full name for the payment receipt.");
    const normalized = Number(amount).toFixed(2);
    const bodyData: { amount: string; currency: string; phone: string; name?: string } = {
      amount: normalized, currency: "BDT", phone: mobile ?? "",
    };
    if (!profileNameValid) bodyData.name = fallbackName.trim();
    const body = JSON.stringify(bodyData);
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
      if (!key) return setError("Use the same amount and mobile number as the original attempt.");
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
      setError(result.message ?? "");
      setRefresh((n) => n + 1);
      if (result.message) toast.error(result.message, { id: "funding-checkout" });
    } catch {
      setMode("unknown");
      setError("Could not confirm checkout initialization. Check history before starting another attempt.");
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
        <Badge className="gap-2 bg-blush/60 text-wine"><ShieldCheck /> Hosted checkout {environment && (environment === "live" ? "· Live" : "· Sandbox")}</Badge>
      </header>

      {notice && <ReturnResult key={notice + reference} notice={notice} reference={reference} onChange={recheck} onTerminal={changed} refresh={statusCheck} />}

      <RecentContributors {...directory} open={openContribution} admin={admin} />
      <form onSubmit={submit} aria-busy={busy} className="grid min-w-0 items-start gap-5 xl:grid-cols-[1.55fr_1fr]">
        <Card className="min-w-0 p-5 sm:p-7">
          <fieldset disabled={!editable || busy} className="grid min-w-0 gap-4 text-sm font-semibold sm:grid-cols-2">
            <legend className="display mb-4 text-2xl font-normal text-wine sm:col-span-2">Your details</legend>
            <label className="grid min-w-0 gap-1.5">
              Full name
              {profileNameValid
                ? <Input value={name} readOnly autoComplete="name" />
                : <Input name="name" value={fallbackName} onChange={(event) => {
                    setFallbackName(event.target.value);
                    setError("");
                  }} required maxLength={50} autoComplete="name" placeholder="Enter your full name" />}
            </label>
            <label className="grid min-w-0 gap-1.5">
              Mobile number
              <Input type="tel" name="phone" defaultValue={phone} required maxLength={20}
                autoComplete="tel" placeholder="01XXXXXXXXX" />
            </label>
            <label className="grid min-w-0 gap-1.5 sm:col-span-2">
              Email address
              <Input type="email" value={email} readOnly autoComplete="email" />
            </label>
            {!profileEmailValid && <p role="status" className="sm:col-span-2 text-sm text-destructive">
              Your account needs a valid email address of 50 characters or fewer for SSLCommerz. Update your account email before continuing.
            </p>}
            {!profileNameValid && name.trim().length > 50 && <p className="sm:col-span-2 text-sm text-muted-foreground">
              SSLCommerz accepts up to 50 name characters. Enter a shorter name for this payment receipt.
            </p>}
          </fieldset>
          <fieldset disabled={!editable || busy} className="mt-6 grid min-w-0 gap-4 border-t pt-5">
            <legend className="display mb-4 text-2xl text-wine">Contribution amount</legend>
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
                <Button key={value} type="button" variant={amount === String(value) ? "primary" : "outline"}
                  aria-pressed={amount === String(value)} className="rounded-xl px-2 tabular-nums"
                  onClick={() => { setAmount(String(value)); setError(""); }}>
                  ৳{value.toLocaleString("en-US")}
                </Button>
              ))}
            </div>
            <p id="bounds" className="text-xs text-muted-foreground">Select a preset or enter BDT 10.00 to 500,000.00.</p>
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
            <Button key={mode} type={editable || mode === "resume" ? "submit" : "button"}
              disabled={busy || mode === "checking"}
              onClick={editable || mode === "resume" ? undefined :
                (event) => {
                  event.preventDefault();
                  if (mode === "terminal" || mode === "rejected") startAnother();
                  else setCheck(check + 1);
                }}
              className="min-h-12 w-full bg-blush px-3 text-wine hover:bg-white focus-visible:outline-white">
              {busy ? "Opening checkout…" : mode === "checking" ? "Checking checkout…" : mode === "resume" ? "Resume checkout" :
                mode === "terminal" || mode === "rejected" ? "Start another attempt" :
                editable ? "Proceed to Payment" : "Check again"}
              <ArrowUpRight aria-hidden="true" />
            </Button>
            <p className="mt-4 text-xs leading-relaxed text-blush">
              {environment === "sandbox" && "Test mode only."} Your profile name, email and mobile number are sent to SSLCommerz. No billing address is requested. After verification, members can see your name, contribution amount, funding date and verified status.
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
      <Directory {...directory} open={openContribution} admin={admin} />
      {selected && <ContributionDialog
        item={selected}
        admin={admin}
        receipt={selectedReceipt}
        loading={receiptLoading}
        error={receiptError}
        close={() => setSelected(null)}
      />}
      <HistoryPanel refresh={refresh} onChange={recheck} onEnvironment={setEnvironment} />
      {admin && <HistoryPanel queue refresh={refresh} onChange={recheck} onEnvironment={setEnvironment} />}
    </div>
  );
}

type Result = { mode: Mode; url?: string; message?: string };

const checkoutFailureMessages: Record<string, string> = {
  gateway_configuration_missing: "SSLCommerz checkout is not configured. Please contact support before trying again.",
  gateway_credentials_invalid: "SSLCommerz configuration needs attention. No payment was confirmed. Please try again later or contact support.",
  gateway_customer_data_rejected: "SSLCommerz rejected the customer information or required checkout fields. Check your profile name, email and mobile number; contact support if it persists.",
  gateway_amount_currency_rejected: "SSLCommerz rejected the amount or currency. Confirm the BDT amount and contact support if the problem continues.",
  gateway_transaction_rejected: "SSLCommerz rejected the transaction details. No payment was confirmed; contact support if it happens again.",
  gateway_parameters_rejected: "SSLCommerz rejected a checkout field. No payment was confirmed. Start a new attempt; contact support if it happens again.",
  gateway_rejected: "SSLCommerz rejected checkout initialization. No payment was confirmed. Check your profile details and contact support if it happens again.",
  gateway_http_error: "Could not confirm a connection with SSLCommerz. Your payment remains unconfirmed. Check payment history before starting another attempt.",
  gateway_timeout: "Could not confirm a connection with SSLCommerz. Your payment remains unconfirmed. Check payment history before starting another attempt.",
  gateway_dns_error: "Could not contact SSLCommerz. Your payment remains unconfirmed. Check payment history before starting another attempt.",
  gateway_tls_error: "SSLCommerz connection security could not be verified. Your payment remains unconfirmed; contact support.",
  gateway_connection_error: "Could not contact SSLCommerz. Your payment remains unconfirmed. Check payment history before starting another attempt.",
  gateway_network_error: "Could not contact SSLCommerz. Your payment remains unconfirmed. Check payment history before starting another attempt.",
  gateway_content_type_invalid: "SSLCommerz returned a response that could not be verified. Check payment history before trying again.",
  gateway_malformed_json: "SSLCommerz returned a response that could not be verified. Check payment history before trying again.",
  gateway_malformed_response: "SSLCommerz returned a response that could not be verified. Check payment history before trying again.",
  gateway_status_invalid: "SSLCommerz returned a response that could not be verified. Check payment history before trying again.",
  gateway_redirect_url_missing: "SSLCommerz did not return a usable checkout link. Check payment history before trying again.",
  gateway_redirect_url_invalid: "SSLCommerz did not return a trusted checkout link. Check payment history before trying again.",
  gateway_session_invalid: "SSLCommerz did not return a valid checkout session. Check payment history before trying again.",
};

function failureMessage(category: unknown) {
  return typeof category === "string" ? checkoutFailureMessages[category] : undefined;
}

async function lookup(key: string): Promise<Result> {
  const response = await fundingRequest("/checkout", { headers: { "Idempotency-Key": key } });
  if (response.status === 404) return { mode: "missing" };
  return interpret(response);
}

async function interpret(response: Response): Promise<Result> {
  const data = await response.json();
  const reason = failureMessage(data.checkoutFailureCategory);
  if (data.code === "GATEWAY_NOT_CONFIGURED")
    return { mode: "new", message: reason ?? "SSLCommerz checkout is not configured. Contact support." };
  if (data.code === "CHECKOUT_REJECTED")
    return { mode: "rejected", message: reason ?? "SSLCommerz rejected checkout initialization. Contact support if it happens again." };
  if (data.code === "CHECKOUT_UNCONFIRMED")
    return { mode: "unknown", message: reason ?? "Checkout could not be confirmed. Check payment history before trying again." };
  if (response.status === 202 && data.code === "CHECKOUT_EXPIRED") return { mode: "expired" };
  if (response.ok && data.state === "risk_hold") return { mode: "hold" };
  if (response.ok && ["paid", "failed", "canceled"].includes(data.state)) return { mode: "terminal" };
  if (response.ok && data.state === "pending" && typeof data.checkoutUrl === "string") {
    const url = new URL(data.checkoutUrl);
    if (url.origin === (data.environment === "live" ? "https://securepay.sslcommerz.com" : "https://sandbox.sslcommerz.com") && !url.username && !url.password)
      return { mode: "resume", url: url.href };
  }
  if (response.status === 409) return { mode: "unknown", message: "This key belongs to different details. Check your history." };
  if (response.status === 503) return { mode: "unknown", message: reason ?? "Hosted checkout is currently unavailable." };
  if (response.status === 429) return { mode: "unknown", message: "Too many attempts. Please wait a minute." };
  if (response.status === 401 || response.status === 403)
    return { mode: "unknown", message: "Sign in again to continue." };
  if (response.status === 422) return { mode: "unknown", message: "Check your contribution details and account name and email (maximum 50 characters)." };
  return { mode: "unknown" };
}
