import type { RequestHandler } from "express";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { ObjectId, type Db, type Document } from "mongodb";
import { algorithm, lifetime, roles, type Role } from "../auth/auth.ts";
import type { AuthSettings } from "../config/env.ts";

type Actor = {
  id: string;
  bloodGroup: string | null;
  districtId: string | null;
  upazilaId: string | null;
  name: string;
  email: string;
  image: string | null;
  phoneNumber: string | null;
  role: Role;
  status: "active";
};

declare module "express-serve-static-core" {
  interface Request {
    actor?: Actor;
  }
}

export const actorProjection = {
  name: 1,
  email: 1,
  image: 1,
  phoneNumber: 1,
  role: 1,
  status: 1,
  bloodGroup: 1,
  districtId: 1,
  upazilaId: 1,
};

export function activeActor(user: Document, id: string): Actor | undefined {
  const role = roles.find((value) => value === user.role);
  if (user.status !== "active" || !role) return;
  return {
    id,
    name: typeof user.name === "string" ? user.name : "",
    email: typeof user.email === "string" ? user.email : "",
    image: user.image ?? null,
    phoneNumber: typeof user.phoneNumber === "string" ? user.phoneNumber : null,
    bloodGroup: user.bloodGroup ?? null,
    districtId: user.districtId ?? null,
    upazilaId: user.upazilaId ?? null,
    role,
    status: "active",
  };
}

const objectId = /^[a-f0-9]{24}$/;

export function authenticate(
  db: Db,
  { issuer, audience }: Pick<AuthSettings, "issuer" | "audience">,
  keys: JWTVerifyGetKey = createRemoteJWKSet(new URL("/api/auth/jwks", issuer), {
    cooldownDuration: 5000,
    cacheMaxAge: 300000,
    timeoutDuration: 3000,
  }),
): RequestHandler {
  return async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const reject = () => res.status(401).json({ error: "Unauthorized" });
    const header = req.headersDistinct.authorization;
    const match = header?.length === 1 && /^Bearer ([^\s,]+)$/i.exec(header[0]);
    if (!match) return reject();

    let userId: ObjectId;
    let sessionId: ObjectId;
    try {
      const { payload, protectedHeader } = await jwtVerify(match[1], keys, {
        algorithms: [algorithm],
        issuer,
        audience,
        maxTokenAge: lifetime,
        requiredClaims: ["sub", "sid", "iat", "exp"],
      });
      const { sub, sid, iat, exp } = payload;
      if (
        !protectedHeader.kid ||
        typeof sub !== "string" ||
        !objectId.test(sub) ||
        typeof sid !== "string" ||
        !objectId.test(sid) ||
        !iat ||
        !exp ||
        exp <= iat ||
        exp - iat > lifetime
      )
        return reject();
      userId = new ObjectId(sub);
      sessionId = new ObjectId(sid);
    } catch {
      return reject();
    }

    const session = await db
      .collection("session")
      .findOne(
        { _id: sessionId, userId, expiresAt: { $gt: new Date() } },
        { projection: { _id: 1 } },
      );
    if (!session) return reject();
    const user = await db
      .collection("user")
      .findOne({ _id: userId }, { projection: actorProjection });
    if (!user) return reject();
    req.actor = activeActor(user, userId.toHexString());
    if (!req.actor) return res.status(403).json({ error: "Forbidden" });
    next();
  };
}

export function authorize(...allowed: Role[]): RequestHandler {
  return (req, res, next) => {
    if (!req.actor) return res.status(401).json({ error: "Unauthorized" });
    if (req.actor.status !== "active" || !allowed.includes(req.actor.role)) {
      return res.status(403).json({ error: "Forbidden" });
    }
    next();
  };
}
