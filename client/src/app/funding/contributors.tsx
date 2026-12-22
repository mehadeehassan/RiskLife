"use client";

import { useEffect, useRef } from "react";
import { ArrowDown, ArrowUpRight, CircleCheck, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBangladeshDateTime } from "@/lib/bangladesh-time";

export type Contribution = {
  payerName: string;
  amountMinor: number;
  paidAt: string;
  state: "paid";
  tranId?: string;
};

export type ContributionReceipt = {
  tranId: string;
  amountMinor: number;
  currency: string;
  state: string;
  createdAt: string;
  updatedAt: string;
  paidAt?: string;
  verifiedAt?: string;
};

export type Ledger = {
  items: Contribution[];
  recent: Contribution[];
  totalPaidMinor: number;
  uniqueContributors: number;
  environment: "sandbox" | "live";
  total: number;
  page: number;
  pageSize: number;
};

type Props = {
  ledger: Ledger | null | undefined;
  open: (item: Contribution) => void;
  retry: () => void;
  admin?: boolean;
};

const date = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Dhaka",
});

export function money(amount: number) {
  return "BDT " + amount.toLocaleString("en-BD", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function Verified() {
  return <Badge variant="success" className="px-2 py-1"><CircleCheck aria-hidden />Verified</Badge>;
}

function LoadState({ retry, loading }: { retry: () => void; loading: boolean }) {
  return loading ? <div role="status"><span className="sr-only">Loading contributions…</span><Skeleton className="h-28" /></div> :
    <Card className="flex flex-wrap items-center justify-between gap-3">
      <p role="alert">Couldn’t load verified contributions.</p>
      <Button variant="outline" onClick={retry}>Retry ledger</Button>
    </Card>;
}

export function RecentContributors({ ledger, open, retry, admin = false }: Props) {
  return (
    <section className="mb-7 min-w-0" aria-labelledby="recent-contributors">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 id="recent-contributors" className="display text-2xl text-wine">Recent contributors</h3>
        <a className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary hover:underline" href="#contributors">
          All contributions <ArrowDown size={15} aria-hidden />
        </a>
      </div>
      {!ledger ? <LoadState retry={retry} loading={ledger === undefined} /> :
        ledger.recent.length === 0 ? <p className="text-sm text-muted-foreground">Verified payments will appear here.</p> :
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {ledger.recent.map((item, index) => (
            <li key={`${item.paidAt}-${item.payerName}-${item.amountMinor}-${index}`} className="min-w-0">
              <button type="button" aria-haspopup="dialog" onClick={() => open(item)}
                className="grid h-full w-full grid-cols-[1fr_auto] items-center gap-1 rounded-2xl border bg-card p-3 text-left text-sm transition-colors hover:border-primary focus-visible:outline-2 focus-visible:outline-primary sm:flex sm:flex-col sm:items-start sm:gap-2 sm:p-4">
                <span className="w-full truncate font-semibold text-wine">{item.payerName}</span>
                <Verified />
                <strong className="tabular-nums text-primary [overflow-wrap:anywhere]">{money(item.amountMinor / 100)}</strong>
                <time className="text-xs text-muted-foreground" dateTime={item.paidAt}>{date.format(new Date(item.paidAt))}</time>
                {admin && item.tranId && <span className="col-span-full w-full min-w-0">
                  <span className="block text-xs text-muted-foreground">Transaction ID</span>
                  <code className="block break-all text-xs text-muted-foreground">{item.tranId}</code>
                </span>}
              </button>
            </li>
          ))}
        </ul>}
    </section>
  );
}

export function Directory({ ledger, open, retry, changePage, admin = false }: Props & { changePage: (page: number) => void }) {
  const section = useRef<HTMLElement>(null);
  function navigate(page: number) {
    section.current?.focus({ preventScroll: true });
    section.current?.scrollIntoView({ block: "start" });
    changePage(page);
  }
  const pages = ledger ? Math.ceil(ledger.total / ledger.pageSize) : 0;
  return (
    <section ref={section} tabIndex={-1} id="contributors" className="mt-9 min-w-0 scroll-mt-20" aria-labelledby="ledger">
      <h2 id="ledger" className="display mb-4 text-2xl text-wine sm:text-3xl">Verified community funding</h2>
      {!ledger ? <LoadState retry={retry} loading={ledger === undefined} /> : <>
        <div className="grid gap-4 rounded-t-3xl bg-wine p-5 text-white sm:grid-cols-[2fr_1fr_1fr] sm:p-6">
          <div>
            <p className="text-xs font-medium tracking-wide text-blush">Verified funding</p>
            <p className="mt-1 text-lg font-semibold tabular-nums [overflow-wrap:anywhere]">
              {ledger.environment === "live" ? "Live" : "Sandbox"} total · {money(ledger.totalPaidMinor / 100)}
            </p>
          </div>
          <div><p className="text-xs text-blush">Unique contributors</p><strong className="text-xl">{ledger.uniqueContributors}</strong></div>
          <div><p className="text-xs text-blush">Verified transactions</p><strong className="text-xl">{ledger.total}</strong></div>
        </div>
        <Card className="rounded-t-none p-0 sm:p-0">
          {!ledger.total ? <p className="p-6 text-muted-foreground">No verified contributions yet.</p> :
            <table className="w-full table-fixed text-left text-sm">
              <caption className="sr-only">Verified contributions in BDT</caption>
              <tbody>
                {ledger.items.map((item, index) => (
                  <tr key={`${item.paidAt}-${item.payerName}-${item.amountMinor}-${index}`} className="border-b last:border-0">
                    <td className="p-0">
                      <button type="button" aria-haspopup="dialog" onClick={() => open(item)}
                        className="grid w-full min-w-0 gap-2 p-4 text-left [overflow-wrap:anywhere] hover:bg-blush/30 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary md:grid-cols-[1.3fr_1fr] md:items-center md:gap-5 md:p-5">
                        <span>
                          <strong className="text-wine">{item.payerName}</strong>
                          <time dateTime={item.paidAt} className="mt-1 block text-xs text-muted-foreground">{formatBangladeshDateTime(item.paidAt)}</time>
                          {admin && item.tranId && <span className="mt-2 block min-w-0">
                            <span className="block text-xs text-muted-foreground">Transaction ID</span>
                            <code className="block break-all text-xs text-muted-foreground">{item.tranId}</code>
                          </span>}
                        </span>
                        <span className="flex flex-wrap items-center gap-2 md:grid md:grid-cols-[1fr_auto] md:justify-items-end">
                          <strong className="tabular-nums">{money(item.amountMinor / 100)}</strong>
                          <span className="flex items-center gap-1"><Verified /><ArrowUpRight size={15} aria-hidden /></span>
                        </span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>}
          {pages > 1 && <nav aria-label="Ledger pages" className="flex flex-wrap items-center justify-between gap-2 border-t p-4">
            <Button variant="outline" disabled={ledger.page === 1} onClick={() => navigate(ledger.page - 1)}>Previous entries</Button>
            <span aria-live="polite" className="text-sm">Page {ledger.page} of {pages}</span>
            <Button variant="outline" disabled={ledger.page >= pages} onClick={() => navigate(ledger.page + 1)}>Next entries</Button>
          </nav>}
        </Card>
      </>}
    </section>
  );
}

export function ContributionDialog({ item, close, admin = false, receipt, loading = false, error = false }: {
  item: Contribution;
  close: () => void;
  admin?: boolean;
  receipt?: ContributionReceipt | null;
  loading?: boolean;
  error?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} onClose={close} aria-labelledby="contribution-title"
      className="m-auto max-h-[90dvh] w-[min(28rem,92vw)] overflow-auto rounded-3xl bg-card p-5 text-foreground shadow-card backdrop:bg-wine/40 sm:p-7">
      <div className="flex items-center justify-between gap-2">
        <h3 className="display text-2xl text-wine" id="contribution-title">Contribution details</h3>
        <Button size="sm" variant="outline" aria-label="Close details" onClick={() => dialog.current?.close()}><X aria-hidden /></Button>
      </div>
      <div className="my-5 rounded-2xl bg-blush/40 p-4">
        <Verified />
        <p className="mt-3 text-2xl font-semibold tabular-nums text-wine [overflow-wrap:anywhere]">{money(item.amountMinor / 100)}</p>
      </div>
      <dl className="space-y-4 text-sm [overflow-wrap:anywhere]">
        <div><dt className="text-muted-foreground">Contributor</dt><dd className="font-semibold">{item.payerName}</dd></div>
        <div><dt className="text-muted-foreground">Funding date</dt><dd>{formatBangladeshDateTime(item.paidAt)}</dd></div>
        {admin && item.tranId && <div><dt className="text-muted-foreground">Transaction ID</dt><dd><code className="break-all">{item.tranId}</code></dd></div>}
        {admin && loading && <p role="status">Loading transaction details…</p>}
        {admin && error && <p role="alert">Couldn’t load transaction details. Try again later.</p>}
        {admin && receipt && <>
          <div><dt className="text-muted-foreground">Payment state</dt><dd>{receipt.state}</dd></div>
          <div><dt className="text-muted-foreground">Currency</dt><dd>{receipt.currency}</dd></div>
          {receipt.verifiedAt && <div><dt className="text-muted-foreground">Verified at</dt><dd>{formatBangladeshDateTime(receipt.verifiedAt)}</dd></div>}
        </>}
      </dl>
    </dialog>
  );
}
