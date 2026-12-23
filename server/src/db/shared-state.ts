import type { Db } from "mongodb";
import type {
  ClientRateLimitInfo,
  IncrementResponse,
  Options,
  Store,
} from "express-rate-limit";

const rateLimitCollection = "rateLimits";
const counterCollection = "applicationCounters";

type SharedRow = {
  _id: string;
  namespace?: string;
  count: number;
  expiresAt: Date;
};

type CounterRow = SharedRow & {
  allowed: boolean;
};

export async function ensureSharedStateIndexes(db: Db) {
  await Promise.all([
    db.collection(rateLimitCollection).createIndex(
      { expiresAt: 1 },
      { expireAfterSeconds: 0, name: "shared_rate_limit_expiry" },
    ),
    db.collection(counterCollection).createIndex(
      { expiresAt: 1 },
      { expireAfterSeconds: 0, name: "shared_counter_expiry" },
    ),
  ]);
}

export class MongoRateLimitStore implements Store {
  readonly localKeys = false;
  private windowMs = 60_000;
  private readonly db: Db;
  private readonly namespace: string;

  constructor(db: Db, namespace: string) {
    this.db = db;
    this.namespace = namespace;
  }

  init(options: Options) {
    this.windowMs = options.windowMs;
  }

  async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    const row = await this.db.collection<SharedRow>(rateLimitCollection).findOne({
      _id: `${this.namespace}:${key}`,
    });
    if (
      !row ||
      !(row.expiresAt instanceof Date) ||
      row.expiresAt.getTime() <= Date.now() ||
      !Number.isSafeInteger(row.count)
    )
      return;
    return { totalHits: row.count, resetTime: row.expiresAt };
  }

  async increment(key: string): Promise<IncrementResponse> {
    const now = new Date();
    const resetAt = new Date(now.getTime() + this.windowMs);
    const expired = {
      $or: [
        { $eq: [{ $type: "$expiresAt" }, "missing"] },
        { $lte: ["$expiresAt", now] },
      ],
    };
    const row = await this.db.collection<SharedRow>(rateLimitCollection).findOneAndUpdate(
      { _id: `${this.namespace}:${key}` },
      [
        {
          $set: {
            namespace: this.namespace,
            count: {
              $cond: [
                expired,
                1,
                { $add: [{ $ifNull: ["$count", 0] }, 1] },
              ],
            },
            expiresAt: {
              $cond: [expired, resetAt, "$expiresAt"],
            },
          },
        },
      ],
      { upsert: true, returnDocument: "after" },
    );
    if (!(row?.expiresAt instanceof Date) || !Number.isSafeInteger(row.count))
      throw new Error("Shared rate-limit counter did not return a valid result.");
    return { totalHits: row.count, resetTime: row.expiresAt };
  }

  async decrement(key: string) {
    await this.db.collection<SharedRow>(rateLimitCollection).findOneAndUpdate(
      { _id: `${this.namespace}:${key}` },
      [
        {
          $set: {
            count: {
              $max: [0, { $subtract: [{ $ifNull: ["$count", 0] }, 1] }],
            },
          },
        },
      ],
    );
  }

  async resetKey(key: string) {
    await this.db.collection<SharedRow>(rateLimitCollection).deleteOne({
      _id: `${this.namespace}:${key}`,
    });
  }

  async resetAll() {
    await this.db.collection<SharedRow>(rateLimitCollection).deleteMany({
      namespace: this.namespace,
    });
  }
}

export async function consumeSharedDailyCounter(
  db: Db,
  key: string,
  limit: number,
  now = new Date(),
) {
  const nextMidnight = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
  );
  const expired = {
    $or: [
      { $eq: [{ $type: "$expiresAt" }, "missing"] },
      { $lte: ["$expiresAt", now] },
    ],
  };
  const currentCount = { $ifNull: ["$count", 0] };
  const row = await db.collection<CounterRow>(counterCollection).findOneAndUpdate(
    { _id: key },
    [
      {
        $set: {
          count: {
            $cond: [
              expired,
              1,
              {
                $cond: [
                  { $lt: [currentCount, limit] },
                  { $add: [currentCount, 1] },
                  currentCount,
                ],
              },
            ],
          },
          expiresAt: {
            $cond: [expired, nextMidnight, "$expiresAt"],
          },
          allowed: {
            $cond: [
              expired,
              true,
              { $lt: [currentCount, limit] },
            ],
          },
        },
      },
    ],
    { upsert: true, returnDocument: "after" },
  );
  const result = row;
  if (
    !result ||
    typeof result.allowed !== "boolean" ||
    !Number.isSafeInteger(result.count) ||
    !(result.expiresAt instanceof Date)
  )
    throw new Error("Shared daily counter did not return a valid result.");
  return {
    allowed: result.allowed,
    count: result.count,
    resetAt: result.expiresAt,
  };
}
