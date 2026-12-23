import { isDeepStrictEqual } from "node:util";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { APIError } from "better-auth/api";
import { jwt } from "better-auth/plugins";
import { MongoServerError, type Db } from "mongodb";
import type { AuthSettings } from "../config/env.ts";

export const roles = ["donor", "volunteer", "admin"] as const;
export type Role = (typeof roles)[number];
export const algorithm = "EdDSA";
export const lifetime = 300;

export const userFields = {
  bloodGroup: { type: "string" as const, required: true as const },
  districtId: { type: "string" as const, required: true as const },
  upazilaId: { type: "string" as const, required: true as const },
  phoneNumber: {
    type: "string" as const,
    required: false as const,
    input: false as const,
  },
  role: {
    type: [...roles] as Role[],
    required: true,
    defaultValue: "donor",
    input: false as const,
  },
  status: {
    type: ["active", "blocked"] as ("active" | "blocked")[],
    required: true,
    defaultValue: "active",
    input: false as const,
  },
};

type AuthIndex = { key: Record<string, 1>; unique?: true; expireAfterSeconds?: 0 };

async function ensureIndexes(db: Db, name: string, required: AuthIndex[]) {
  const collection = db.collection(name);
  const existing = await collection.listIndexes().toArray().catch((error: unknown) => {
    if (error instanceof MongoServerError && error.code === 26) return []; // New collection
    throw error;
  });

  for (const { key, ...options } of required) {
    // Key order matters for compound indexes. Atlas may use custom names.
    const matching = existing.filter(index =>
      isDeepStrictEqual(Object.entries(index.key), Object.entries(key)));
    const equivalent = matching.find(index =>
      (index.unique ?? false) === (options.unique ?? false) &&
      index.expireAfterSeconds === options.expireAfterSeconds &&
      !index.sparse && !index.partialFilterExpression && !index.collation && !index.hidden);
    if (equivalent) continue;
    if (matching.length) {
      throw new Error(`Incompatible auth index on ${name}.${Object.keys(key).join(",")}`);
    }
    await collection.createIndex(key, options);
  }
}

export async function ensureAuthIndexes(db: Db) {
  await ensureIndexes(db, "user", [{ key: { email: 1 }, unique: true }]);
  await ensureIndexes(db, "session", [
    { key: { token: 1 }, unique: true },
    { key: { userId: 1 } },
    { key: { expiresAt: 1 }, expireAfterSeconds: 0 },
  ]);
  await ensureIndexes(db, "account", [
    { key: { providerId: 1, accountId: 1 }, unique: true },
    { key: { userId: 1 } },
  ]);
  await ensureIndexes(db, "rateLimit", [{ key: { key: 1 }, unique: true }]);
}

export function createAuth(db: Db, settings: AuthSettings, clientOrigin: string) {
  return betterAuth({
    appName: "RiskLife",
    baseURL: settings.issuer,
    secret: settings.secret,
    trustedOrigins: [clientOrigin],
    database: mongodbAdapter(db, { client: db.client }),
    logger: { disabled: true },
    emailAndPassword: { enabled: true, minPasswordLength: 8, maxPasswordLength: 128 },
    user: { additionalFields: userFields, changeEmail: { enabled: false } },
    session: { cookieCache: { enabled: false } },
    rateLimit: { enabled: true, storage: "database" },
    databaseHooks: {
      session: {
        create: {
          async before(session, ctx) {
            // Read inside Better Auth's signup transaction before the user has committed.
            const user = await ctx?.context.internalAdapter.findUserById(session.userId);
            if (
              !user ||
              !("status" in user) ||
              user.status !== "active" ||
              !("role" in user) ||
              !roles.some((role) => role === user.role)
            )
              throw new APIError("FORBIDDEN", { message: "Account unavailable" });
          },
        },
      },
    },
    plugins: [
      jwt({
        disableSettingJwtHeader: true,
        jwks: {
          keyPairConfig: { alg: algorithm, crv: "Ed25519" },
          rotationInterval: 30 * 86400,
          gracePeriod: 600,
        },
        jwt: {
          issuer: settings.issuer,
          audience: settings.audience,
          expirationTime: `${lifetime}s`,
          definePayload({ session, user }) {
            if (user.status !== "active" || !roles.some((role) => role === user.role)) {
              throw new APIError("FORBIDDEN", { message: "Account unavailable" });
            }
            return { sid: session.id };
          },
        },
      }),
    ],
  });
}
