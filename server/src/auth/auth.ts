import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { APIError } from "better-auth/api";
import { jwt } from "better-auth/plugins";
import type { Db } from "mongodb";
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

export async function ensureAuthIndexes(db: Db) {
  await db.collection("user").createIndex({ email: 1 }, { unique: true });
  await db.collection("session").createIndex({ token: 1 }, { unique: true });
  await db.collection("session").createIndex({ userId: 1 });
  await db.collection("session").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  await db.collection("account").createIndex({ providerId: 1, accountId: 1 }, { unique: true });
  await db.collection("account").createIndex({ userId: 1 });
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
    rateLimit: { enabled: true },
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
