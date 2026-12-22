"use client";

import { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import Link from "next/link";
import { MyDonationRequests } from "@/app/dashboard/my-donation-requests/my-requests";
import { formatDonationSchedule } from "@/lib/donation-requests";
import { formatBangladeshDateLabel } from "@/lib/bangladesh-time";
import { ArrowUpRight, HeartHandshake, CircleCheck, CircleX, ClipboardList, Clock3, UsersRound } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { authClient } from "@/lib/auth-client";
import { apiBase } from "@/lib/identity";
import type { DonationRequest } from "@/lib/donation-requests";
import type { Actor } from "@/lib/identity";

type RequestStatus = DonationRequest["status"];
type Counts = Record<RequestStatus, number>;
type Activity = {
  id: string;
  scope: "created" | "assigned";
  recipientName: string;
  status: RequestStatus;
  at: string;
};
type CommonMetrics = {
  totalRequests: number;
  requestCounts: Counts;
  dailyRequests: { date: string; count: number }[];
};
type Metrics = CommonMetrics &
  (
    | { role: "donor"; assignedDonationCounts: Counts; totalAssigned: number; recentActivity: Activity[] }
    | { role: "admin" | "volunteer"; activeDonors: number; totalPaidMinor: number; uniqueContributors: number; fundingEnvironment: string }
  );
type MetricsState = Metrics | { error: string } | null | undefined;

const statuses: RequestStatus[] = ["pending", "inprogress", "done", "canceled"];
const statusNames: Record<RequestStatus, string> = {
  pending: "Pending",
  inprogress: "In progress",
  done: "Completed",
  canceled: "Canceled",
};
const chartColors = ["#B3183E", "#1D5BBF", "#0F766E", "#C22929"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isCounts(value: unknown): value is Counts {
  if (!isRecord(value)) return false;
  return statuses.every((status) => {
    const count = value[status];
    return typeof count === "number" && Number.isSafeInteger(count) && count >= 0;
  });
}

function isMetrics(value: unknown): value is Metrics {
  if (!isRecord(value)) return false;
  const metrics = value;
  const validRoleMetrics =
    metrics.role === "donor"
      ? isCounts(metrics.assignedDonationCounts) && metrics.activeDonors === undefined &&
        Number.isSafeInteger(metrics.totalAssigned) && Array.isArray(metrics.recentActivity) &&
        metrics.recentActivity.every((event) => isRecord(event) &&
          typeof event.id === "string" && /^[a-f0-9]{24}$/.test(event.id) &&
          typeof event.recipientName === "string" && typeof event.at === "string" &&
          Number.isFinite(Date.parse(event.at)) && statuses.some((s) => s === event.status) &&
          (event.scope === "assigned" || event.scope === "created"))
      : (metrics.role === "admin" || metrics.role === "volunteer") &&
        Number.isSafeInteger(metrics.totalPaidMinor) && Number.isSafeInteger(metrics.uniqueContributors) &&
        typeof metrics.activeDonors === "number" &&
        Number.isSafeInteger(metrics.activeDonors) &&
        metrics.activeDonors >= 0 &&
        metrics.assignedDonationCounts === undefined;
  return (
    (metrics.role === "donor" || metrics.role === "admin" || metrics.role === "volunteer") &&
    validRoleMetrics &&
    typeof metrics.totalRequests === "number" &&
    Number.isSafeInteger(metrics.totalRequests) &&
    metrics.totalRequests >= 0 &&
    isCounts(metrics.requestCounts) &&
    Array.isArray(metrics.dailyRequests) &&
    metrics.dailyRequests.length === 30 &&
    metrics.dailyRequests.every((entry) => {
      if (!isRecord(entry)) return false;
      return (
        typeof entry.date === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(entry.date) &&
        typeof entry.count === "number" &&
        Number.isSafeInteger(entry.count) &&
        entry.count >= 0
      );
    })
  );
}

function dhakaDateLabel(value: string) {
  return formatBangladeshDateLabel(value) ?? value;
}

function MetricCard({
  icon: Icon,
  label,
  value,
  detail,
}: {
  icon: typeof ClipboardList;
  label: string;
  value: number;
  detail?: string;
}) {
  return (
    <Card className="relative overflow-hidden border-border/80 bg-gradient-to-br from-card to-blush/20">
      <span className="grid size-11 place-items-center rounded-2xl bg-primary/10 text-primary">
        <Icon size={20} aria-hidden="true" />
      </span>
      <p className="mt-5 text-sm font-medium text-muted-foreground">{label}</p>
      <p className="display mt-1 text-4xl text-foreground">{value.toLocaleString("en-BD")}</p>
      {detail && <p className="mt-2 text-xs text-muted-foreground">{detail}</p>}
    </Card>
  );
}

function AnalyticsSkeleton() {
  return (
    <section aria-label="Loading dashboard analytics" role="status" className="mt-8 space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <Card key={index} className="space-y-4">
            <Skeleton className="size-11 rounded-2xl" />
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-9 w-1/3" />
          </Card>
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        {Array.from({ length: 3 }, (_, index) => (
          <Card key={index} className="space-y-5">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-56 w-full rounded-2xl" />
          </Card>
        ))}
      </div>
    </section>
  );
}

function StatusCharts({ metrics }: { metrics: Metrics }) {
  const statusData = statuses.map((status, index) => ({
    name: statusNames[status],
    count: metrics.requestCounts[status],
    fill: chartColors[index],
  }));
  const hasRequests = metrics.totalRequests > 0;
  const hasRecentActivity = metrics.dailyRequests.some((entry) => entry.count > 0);

  if (!hasRequests)
    return (
      <Card role="status" className="py-8 text-center">
        <p className="font-semibold">No request activity yet</p>
        <p className="mt-2 text-sm text-muted-foreground">
          Request analytics will appear when requests are created.
        </p>
      </Card>
    );

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card className="min-w-0">
        <h3 className="font-semibold">Requests by status</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {metrics.role === "donor"
            ? "Your created requests, excluding deleted records."
            : "All current non-deleted community requests."}
        </p>
        <div role="group" aria-label="Bar chart showing request counts by status" className="mt-4 h-64 min-w-0">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <BarChart data={statusData} accessibilityLayer>
              <CartesianGrid stroke="#E5DCD7" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="name" tickLine={false} axisLine={false} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={36} />
              <Tooltip />
              <Legend />
              <Bar dataKey="count" name="Requests" radius={[8, 8, 0, 0]} isAnimationActive={false}>
                {statusData.map((entry) => (
                  <Cell key={entry.name} fill={entry.fill} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
      <Card className="min-w-0">
        <h3 className="font-semibold">Request status mix</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {metrics.role === "donor"
            ? "Status share across your requests."
            : "Status share across community requests."}
        </p>
        <div role="group" aria-label="Pie chart showing the share of requests by status" className="mt-4 h-64 min-w-0">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <PieChart accessibilityLayer>
              <Pie data={statusData} dataKey="count" nameKey="name" outerRadius="72%" paddingAngle={3}>
                {statusData.map((entry) => (
                  <Cell key={entry.name} fill={entry.fill} />
                ))}
              </Pie>
              <Tooltip />
              <Legend />
            </PieChart>
          </ResponsiveContainer>
        </div>
      </Card>
      <Card className="min-w-0 xl:col-span-2">
        <h3 className="font-semibold">Request activity</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {metrics.role === "donor"
            ? "Your requests created over the last 30 Bangladesh calendar days."
            : "Requests created over the last 30 Bangladesh calendar days."}
        </p>
        {hasRecentActivity ? (
          <div
            role="group"
            aria-label="Line chart showing requests created per day over the last 30 Bangladesh calendar days"
            className="mt-4 h-64 min-w-0"
          >
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <LineChart data={metrics.dailyRequests} accessibilityLayer>
                <CartesianGrid stroke="#E5DCD7" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="date"
                  tickLine={false}
                  axisLine={false}
                  minTickGap={24}
                  tickFormatter={dhakaDateLabel}
                />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={36} />
                <Tooltip labelFormatter={(value) => dhakaDateLabel(String(value))} />
                <Legend />
                <Line
                  type="monotone"
                  dataKey="count"
                  name="Requests"
                  stroke="#B3183E"
                  strokeWidth={3}
                  dot={false}
                  activeDot={{ r: 5 }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p role="status" className="mt-5 rounded-2xl bg-muted p-5 text-sm text-muted-foreground">
            No requests were created in the last 30 days.
          </p>
        )}
      </Card>
    </div>
  );
}

export function DashboardAnalytics({ role }: { role: Actor["role"] }) {
  const [metrics, setMetrics] = useState<MetricsState>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setMetrics(undefined);
      try {
        const session = await authClient.token();
        if (!session.data?.token) {
          const message = session.error?.status === 429
            ? "Session verification is temporarily rate-limited. Wait a moment, then retry."
            : session.error?.status === 401
              ? "Your session expired. Sign in again to view dashboard analytics."
              : "Could not verify your session to view dashboard analytics.";
          throw new Error(message);
        }
        const response = await fetch(apiBase + "/dashboard/metrics", {
          headers: { Authorization: "Bearer " + session.data.token },
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (!response.ok)
          throw new Error(
            response.status === 401 || response.status === 403
              ? "Your account cannot access these dashboard analytics."
              : "Dashboard analytics are temporarily unavailable.",
          );
        const body: unknown = await response.json();
        if (!isMetrics(body) || body.role !== role)
          throw new Error("Dashboard analytics returned an invalid response.");
        if (!controller.signal.aborted) setMetrics(body);
      } catch (error) {
        if (!controller.signal.aborted)
          setMetrics({
            error: error instanceof Error ? error.message : "Dashboard analytics are unavailable.",
          });
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt, role]);

  if (metrics === undefined) return <AnalyticsSkeleton />;
  if (!metrics || "error" in metrics)
    return (
      <Card role="alert" className="mt-8 flex flex-wrap items-center justify-between gap-4">
        <span>{metrics && "error" in metrics ? metrics.error : "Dashboard analytics are unavailable."}</span>
        <Button variant="outline" onClick={() => setAttempt((current) => current + 1)}>
          Retry
        </Button>
      </Card>
    );

  if (metrics.role === "donor") {
    return (
      <section aria-label="Donor activity" className="min-w-0 space-y-6">
        <div className="grid gap-4 xl:grid-cols-2">
          <Totals counts={metrics.requestCounts} total={metrics.totalRequests} />
          <Totals assigned counts={metrics.assignedDonationCounts} total={metrics.totalAssigned} />
        </div>
        <Card>
          <h3 className="display text-3xl">Recent activity</h3>
          {metrics.recentActivity.length === 0 ? (
            <p className="mt-4 text-muted-foreground">
              No recorded activity yet. <Link className="font-semibold text-primary underline"
                href="/donation-requests">Browse donation requests</Link>
            </p>
          ) : (
            <ol className="mt-3 divide-y">
              {metrics.recentActivity.map((event) => (
                <li key={event.id + event.status} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <p className="text-sm text-muted-foreground">{eventLabel(event)}</p>
                    <Link className="font-semibold hover:underline" href={`/donation-requests/${event.id}`}>
                      {event.recipientName}
                    </Link>
                  </div>
                  <time className="text-xs text-muted-foreground" dateTime={event.at}>
                    {formatDonationSchedule(event.at)}
                  </time>
                </li>
              ))}
            </ol>
          )}
        </Card>
        <MyDonationRequests recent onChange={() => setAttempt((n) => n + 1)} />
        <StatusCharts metrics={metrics} />
      </section>
    );
  }

  const cards = [
    { icon: UsersRound, label: "Active donors", value: metrics.activeDonors },
    { icon: ClipboardList, label: "Total requests", value: metrics.totalRequests },
    { icon: Clock3, label: "Pending", value: metrics.requestCounts.pending },
    { icon: UsersRound, label: "In progress", value: metrics.requestCounts.inprogress },
    { icon: CircleCheck, label: "Completed", value: metrics.requestCounts.done },
    { icon: CircleX, label: "Canceled", value: metrics.requestCounts.canceled },
  ];

  return (
    <section aria-label="Dashboard analytics" className="mt-8 space-y-5">
      <Link href="/funding#contributors" className="group block rounded-3xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary">
        <Card className="flex flex-wrap items-center gap-5 border-wine bg-wine text-white transition-shadow hover:shadow-lg">
          <div className="min-w-0 flex-1 basis-60">
            <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-blush">
              <HeartHandshake size={19} aria-hidden /> Verified funding · {metrics.fundingEnvironment}
            </span>
            <strong className="display mt-2 block text-3xl tabular-nums [overflow-wrap:anywhere] sm:text-4xl">
              BDT {(metrics.totalPaidMinor / 100).toLocaleString("en-BD", { minimumFractionDigits: 2 })}
            </strong>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <div><strong className="block text-2xl tabular-nums">{metrics.uniqueContributors.toLocaleString("en-BD")}</strong>
              <span className="text-sm text-blush">Unique contributors</span>
            </div>
            <span className="inline-flex items-center gap-2 rounded-full bg-blush px-4 py-3 text-sm font-semibold text-wine group-hover:bg-white">
              View directory <ArrowUpRight size={16} aria-hidden />
            </span>
          </div>
        </Card>
      </Link>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((card) => (
          <MetricCard key={card.label} {...card} />
        ))}
      </div>
      <StatusCharts metrics={metrics} />
    </section>
  );
}

function eventLabel(event: Activity) {
  if (event.status === "pending") return "You created a request";
  if (event.status === "inprogress")
    return event.scope === "assigned" ? "You accepted a donation" : "A donor accepted your request";
  const subject = event.scope === "assigned" ? "Your donation" : "Your request";
  return subject + (event.status === "done" ? " was completed" : " was canceled");
}

function Totals({ counts, total, assigned = false }: { counts: Counts; total: number; assigned?: boolean }) {
  const title = assigned ? "Donations assigned to me" : "Requests created by me";
  const path = "/dashboard/my-donation-requests" + (assigned ? "?scope=assigned" : "");
  return (
    <Card role="region" aria-label={title} className={assigned ? "min-w-0 bg-blush" : "min-w-0"}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-base font-semibold">{title}</h3>
        <strong className="display text-4xl text-primary">{total}</strong>
      </div>
      <dl className="my-5 grid grid-cols-2 gap-4 border-y py-4">
        {statuses.filter((s) => !assigned || s !== "pending").map((s) => (
          <div key={s}>
            <dt className="text-sm text-muted-foreground">{statusNames[s]}</dt>
            <dd className="text-2xl font-semibold tabular-nums">{counts[s]}</dd>
          </div>
        ))}
      </dl>
      <Link className="font-semibold text-primary underline underline-offset-4" href={path}>
        {assigned ? "View donations" : "View requests"}
      </Link>
    </Card>
  );
}
