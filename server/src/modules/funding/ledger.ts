import type { Db, Document } from "mongodb";

const verified = (environment: string) => ({
  environment, state: "paid", currency: "BDT", verifiedAt: { $type: "date" },
});

// Group by the original payer, even if their profile was removed or renamed.
// Unattributed payments still count towards the amount and transaction count.
const summary = [
  { $group: { _id: { $ifNull: ["$payerId", null] }, amount: { $sum: "$amountMinor" }, payments: { $sum: 1 } } },
  { $group: {
    _id: null, totalPaidMinor: { $sum: "$amount" }, total: { $sum: "$payments" },
    uniqueContributors: { $sum: { $cond: [{ $ne: ["$_id", null] }, 1, 0] } },
  } },
];

type Summary = { totalPaidMinor: number; uniqueContributors: number; total: number };
const empty: Summary = { totalPaidMinor: 0, uniqueContributors: 0, total: 0 };

export async function fundingSummary(db: Db, environment: string) {
  const [result] = await db.collection("funding").aggregate<Summary>([
    { $match: verified(environment) }, ...summary,
  ]).toArray();
  return result ?? empty;
}

function contribution(row: Document, includeTransactionId: boolean) {
  const name = typeof row.payerName === "string" ? row.payerName.trim() : "";
  return {
    payerName: name && !/@|(?:\p{N}[\s()+.-]*){7}/u.test(name) ? name : "Community contributor",
    amountMinor: row.amountMinor, state: "paid", paidAt: row.paidAt ?? row.verifiedAt,
    ...(includeTransactionId && { tranId: row.tranId }),
  };
}

export async function fundingDirectory(
  db: Db, environment: string, page: number, pageSize: number, includeTransactionId = false,
) {
  const [result] = await db.collection("funding").aggregate<{
    totals: Summary[]; recent: Document[]; items: Document[];
  }>([
    { $match: verified(environment) },
    { $sort: { paidAt: -1, tranId: -1 } },
    { $project: { _id: 0, payerId: 1, payerName: 1, amountMinor: 1, tranId: 1, paidAt: 1, verifiedAt: 1 } },
    { $facet: {
      totals: summary,
      recent: [{ $limit: 5 }],
      items: [{ $skip: (page - 1) * pageSize }, { $limit: pageSize }],
    } },
  ]).toArray();
  const { totalPaidMinor, uniqueContributors, total } = result.totals[0] ?? empty;
  return { environment, page, pageSize, totalPaidMinor, uniqueContributors, total,
    recent: result.recent.map((row) => contribution(row, includeTransactionId)),
    items: result.items.map((row) => contribution(row, includeTransactionId)) };
}
