import { fundingSummary } from "../funding/ledger.ts";
import { Router, type RequestHandler } from "express";
import { ObjectId, type Db, type Document } from "mongodb";
import { authorize } from "../../middleware/auth.ts";
import type { RequestStatus } from "../requests/requests.ts";
import { bangladeshLocalDateTimeToUtc } from "../requests/bangladesh-time.ts";

const requestStatuses: RequestStatus[] = ["pending", "inprogress", "done", "canceled"];
const dayMilliseconds = 24 * 60 * 60 * 1000;
const dhakaDateFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Dhaka",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

type StatusCount = { _id: string; count: number };
type DailyCount = { _id: string; count: number };
type RequestFacet = {
  statuses: StatusCount[];
  dailyRequests: DailyCount[];
};

function dhakaDateKey(date: Date) {
  const parts = dhakaDateFormatter.formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  if (!year || !month || !day) throw new Error("Could not format the dashboard date.");
  return `${year}-${month}-${day}`;
}

function startOfDhakaDay(date: Date) {
  const start = bangladeshLocalDateTimeToUtc(dhakaDateKey(date), "00:00");
  if (!start) throw new Error("Could not resolve the start of the Bangladesh day.");
  return start;
}

function statusCounts(rows: StatusCount[]) {
  const counts: Record<RequestStatus, number> = {
    pending: 0,
    inprogress: 0,
    done: 0,
    canceled: 0,
  };
  for (const row of rows) {
    const status = requestStatuses.find((value) => value === row._id);
    if (status) counts[status] = row.count;
  }
  return counts;
}

function dailySeries(rows: DailyCount[], today: Date) {
  const counts = new Map(rows.map(({ _id, count }) => [_id, count]));
  const lastDay = startOfDhakaDay(today);
  const firstDay = new Date(lastDay.getTime() - 29 * dayMilliseconds);
  return Array.from({ length: 30 }, (_, index) => {
    const date = new Date(firstDay.getTime() + index * dayMilliseconds);
    const key = dhakaDateKey(date);
    return { date: key, count: counts.get(key) ?? 0 };
  });
}

// There is at most one transition into each status. Prefer the actual history
// timestamp and use the corresponding persisted date only for legacy gaps.
function eventDate(status: RequestStatus | "$status", fallback: string) {
  return {
    $ifNull: [
      { $max: { $map: {
        input: { $cond: [{ $isArray: "$statusHistory" }, "$statusHistory", []] },
        as: "entry",
        in: { $cond: [
          { $and: [
            { $eq: ["$$entry.toStatus", status] },
            { $eq: [{ $type: "$$entry.changedAt" }, "date"] },
          ] },
          "$$entry.changedAt",
          null,
        ] },
      } } },
      fallback,
    ],
  };
}

function recentActivity(db: Db, userId: ObjectId) {
  const created = { $eq: ["$requesterId", userId] };
  return db.collection("donationRequests").aggregate([
    { $match: { deletedAt: null, $or: [{ requesterId: userId }, { assignedDonorId: userId }] } },
    { $project: {
      recipientName: 1,
      scope: { $cond: [created, "created", "assigned"] },
      events: [
        { status: "pending", at: { $cond: [created, eventDate("pending", "$createdAt"), null] } },
        { status: "inprogress", at: eventDate("inprogress", "$assignedAt") },
        { status: "$status", at: { $cond: [
          { $in: ["$status", ["done", "canceled"]] },
          eventDate("$status", "$resolvedAt"),
          null,
        ] } },
      ],
    } },
    { $unwind: "$events" },
    { $match: { "events.at": { $type: "date" } } },
    { $sort: { "events.at": -1, _id: -1 } },
    { $limit: 6 },
    { $project: {
      _id: 0, id: { $toString: "$_id" }, scope: 1, recipientName: 1,
      status: "$events.status", at: "$events.at",
    } },
  ]).toArray();
}

export function dashboardMetricsRouter(
  db: Db,
  guard: RequestHandler,
  environment?: "sandbox" | "live",
) {
  const router = Router({ caseSensitive: true, strict: true });

  router.get("/metrics", guard, authorize("donor", "admin", "volunteer"), async (req, res) => {
    if (Object.keys(req.query).length)
      return res.status(400).json({ error: "Unexpected dashboard filters." });
    if (!req.actor) return res.status(401).json({ error: "Unauthorized" });

    const now = new Date();
    const userId = new ObjectId(req.actor.id);
    const firstDay = new Date(startOfDhakaDay(now).getTime() - 29 * dayMilliseconds);
    const requestMatch: Document = { deletedAt: null };
    if (req.actor.role === "donor") requestMatch.requesterId = userId;

    const requestFacet = db.collection("donationRequests").aggregate<RequestFacet>([
      { $match: requestMatch },
      {
        $facet: {
          statuses: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
          dailyRequests: [
            { $match: { createdAt: { $gte: firstDay } } },
            {
              $group: {
                _id: {
                  $dateToString: {
                    format: "%Y-%m-%d",
                    date: "$createdAt",
                    timezone: "Asia/Dhaka",
                  },
                },
                count: { $sum: 1 },
              },
            },
            { $sort: { _id: 1 } },
          ],
        },
      },
    ]).toArray();
    const assignedStatuses =
      req.actor.role === "donor"
        ? db
            .collection("donationRequests")
            .aggregate<StatusCount>([
              { $match: { deletedAt: null, assignedDonorId: userId } },
              { $group: { _id: "$status", count: { $sum: 1 } } },
            ])
            .toArray()
        : Promise.resolve<StatusCount[]>([]);
    const activeDonors =
      req.actor.role === "donor"
        ? Promise.resolve<number | undefined>(undefined)
        : db.collection("user").countDocuments({ role: "donor", status: "active" });

    const fundingSummaryResult =
      req.actor.role === "donor" || !environment
        ? Promise.resolve(undefined)
        : fundingSummary(db, environment);
    const [facets, assignedRows, donorTotal, activity, funding] = await Promise.all([
      requestFacet,
      assignedStatuses,
      activeDonors,
      req.actor.role === "donor" ? recentActivity(db, userId) : [],
      fundingSummaryResult,
    ]);
    const facet = facets[0] ?? { statuses: [], dailyRequests: [] };
    const counts = statusCounts(facet.statuses);
    const assigned = statusCounts(assignedRows);
    const response = {
      role: req.actor.role,
      generatedAt: now.toISOString(),
      requestCounts: counts,
      totalRequests: Object.values(counts).reduce((total, count) => total + count, 0),
      dailyRequests: dailySeries(facet.dailyRequests, now),
      ...(req.actor.role === "donor"
        ? {
            assignedDonationCounts: assigned,
            totalAssigned: assigned.inprogress + assigned.done + assigned.canceled,
            recentActivity: activity,
          }
        : {
            activeDonors: donorTotal ?? 0,
            fundingAvailable: funding !== undefined,
            totalPaidMinor: funding?.totalPaidMinor ?? null,
            uniqueContributors: funding?.uniqueContributors ?? null,
            fundingEnvironment: funding ? environment : null,
          }),
    };

    res.set("Cache-Control", "no-store").json(response);
  });

  return router;
}
