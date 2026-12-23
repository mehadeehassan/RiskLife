import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { raw, Router, type RequestHandler, type Response as ExpressResponse } from "express";
import { rateLimit } from "express-rate-limit";
import sharp from "sharp";
import type { Db } from "mongodb";
import { MongoRateLimitStore } from "../../db/shared-state.ts";

const limit = 2 * 1024 * 1024;
const lifetime = 10 * 60 * 1000;
export const proofCookie = "risklife-avatar";
export const proofPath = "/api/auth/sign-up/email";

export const profileProofPath = "/api/users/me";

function signature(secret: string, image: string, expires: number, actorId?: string) {
  const scope = actorId ? "profile-v1:" + actorId : "avatar-v1";
  return createHmac("sha256", secret).update(`${scope}:${expires}:${image}`).digest("hex");
}

export function verifiedAvatar(
  cookie: string | undefined,
  image: string,
  secret: string,
  actorId?: string,
) {
  const value = cookie?.split(/;\s*/).find((part) => part.startsWith(proofCookie + "="));
  const match = value?.slice(proofCookie.length + 1).match(/^(\d+)\.([0-9a-f]{64})$/);
  if (!match || Number(match[1]) <= Date.now()) return false;
  const expected = signature(secret, image, Number(match[1]), actorId);
  return timingSafeEqual(Buffer.from(match[2]), Buffer.from(expected));
}

async function decodePhoto(body: Buffer, contentType: string) {
  const data = await new Response(new Uint8Array(body), {
    headers: { "Content-Type": contentType },
  }).formData();
  const file = data.get("image");
  if (!(file instanceof File) || [...data.keys()].length !== 1 || !file.size) return;
  if (file.size > limit) return "oversize";
  const bytes = Buffer.from(await file.arrayBuffer());
  // Reject disguised files before invoking a decoder (including XML/SVG).
  const signatureMatches =
    (file.type === "image/jpeg" && bytes.subarray(0, 3).toString("hex") === "ffd8ff") ||
    (file.type === "image/png" && bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") ||
    (file.type === "image/webp" &&
      bytes.toString("latin1", 0, 4) === "RIFF" &&
      bytes.toString("latin1", 8, 12) === "WEBP");
  if (!signatureMatches) return;
  const photo = sharp(bytes, { limitInputPixels: 4096 ** 2, failOn: "warning" });
  const { format, width, height, pages } = await photo.metadata();
  if (
    !["jpeg", "png", "webp"].includes(format) ||
    file.type !== "image/" + format ||
    width > 4096 ||
    height > 4096 ||
    (pages ?? 1) > 1
  )
    return;
  return photo.rotate().resize(512, 512, { fit: "cover" }).webp().toBuffer();
}

// Log controlled labels only. Provider bodies and transport messages may contain secrets.
const traceUpload: RequestHandler = (_req, res, next) => {
  const requestId = randomUUID();
  const started = Date.now();
  res.set({ "X-Request-ID": requestId, "Cache-Control": "no-store" });
  res.locals.stage = "authentication";
  res.once("finish", () => {
    if (res.statusCode < 400) return;
    const category =
      res.locals.category ??
      (res.statusCode === 429
        ? "rate_limit"
        : res.statusCode >= 500
          ? "internal"
          : res.locals.stage);
    console.warn(
      JSON.stringify({
        requestId,
        stage: res.statusCode === 429 ? "rate_limit" : res.locals.stage,
        category,
        status: res.statusCode,
        upstreamStatus: res.locals.upstreamStatus ?? null,
        message: res.locals.message ?? "Avatar request rejected.",
        elapsedMs: Date.now() - started,
      }),
    );
  });
  next();
};

function fail(res: ExpressResponse, status: number, category: string, error: string) {
  res.locals.category = category;
  res.locals.message = error;
  return res.status(status).json({ error, code: "AVATAR_" + category.toUpperCase() });
}

function providerFailure(res: ExpressResponse, error: unknown) {
  const cause = error instanceof Error ? error.cause : undefined;
  const code = cause instanceof Error && "code" in cause ? String(cause.code) : "";
  if (code === "UND_ERR_CONNECT_TIMEOUT" || code === "ETIMEDOUT")
    return fail(res, 504, "connect_timeout", "Photo service connection timed out.");
  if (
    (error instanceof Error && error.name === "TimeoutError") ||
    ["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"].includes(code)
  )
    return fail(res, 504, "provider_timeout", "Photo service timed out.");
  if (["ENOTFOUND", "EAI_AGAIN"].includes(code))
    return fail(res, 503, "dns", "Photo service is unreachable.");
  if (/TLS|CERT|SSL|ISSUER/.test(code))
    return fail(res, 502, "tls", "Photo service connection failed.");
  if (res.locals.stage === "provider_response")
    return fail(res, 502, "invalid_response", "Invalid photo service response.");
  return fail(res, 502, "transport", "Photo service connection failed.");
}

export function avatarRouter(
  clientOrigin: string,
  secret: string,
  key?: string,
  send = fetch,
  guard?: RequestHandler,
  db?: Db,
) {
  const router = Router();
  router.post(
    "/avatar",
    traceUpload,
    rateLimit({
      windowMs: 60000,
      limit: 3,
      ...(db && { store: new MongoRateLimitStore(db, "avatar-upload") }),
      message: { error: "Too many uploads. Try again shortly." },
    }),
    (req, res, next) => {
      if (!req.headersDistinct.authorization) return next();
      if (!guard) return res.status(401).json({ error: "Unauthorized" });
      return guard(req, res, next);
    },
    (_req, res, next) => {
      res.locals.stage = "image";
      next();
    },
    raw({ type: "multipart/form-data", limit: limit + 16384, inflate: false }),
    async (req, res) => {
      if (req.get("origin") !== clientOrigin) return res.status(403).json({ error: "Forbidden" });
      if (!key) {
        res.locals.stage = "configuration";
        return fail(res, 503, "not_configured", "Photo uploads are unavailable.");
      }
      const image = Buffer.isBuffer(req.body)
        ? await decodePhoto(req.body, req.get("content-type") ?? "").catch(() => null)
        : null;
      if (image === "oversize") return res.status(413).json({ error: "Photo exceeds 2 MiB." });
      if (!image)
        return res
          .status(400)
          .json({ error: "Choose a valid JPEG, PNG or WebP up to 4096 pixels per side." });

      const form = new FormData();
      form.set("key", key);
      form.set("image", new Blob([new Uint8Array(image)], { type: "image/webp" }), "avatar.webp");
      res.locals.stage = "provider_request";
      let url: URL;
      try {
        const response = await send("https://api.imgbb.com/1/upload", {
          method: "POST",
          body: form,
          redirect: "error",
          signal: AbortSignal.timeout(12000),
        });
        res.locals.upstreamStatus = response.status;
        res.locals.stage = "provider_response";
        if (!response.ok) {
          await response.body?.cancel();
          return fail(
            res,
            response.status === 429 || response.status >= 500 ? 503 : 502,
            "provider_http",
            "Photo service rejected the upload.",
          );
        }
        const result = (await response.json()) as { success?: boolean; data?: { url?: string } };
        if (result?.success !== true || typeof result.data?.url !== "string") throw new Error();
        url = new URL(result.data.url);
        if (
          url.origin !== "https://i.ibb.co" ||
          url.username ||
          url.password ||
          url.search ||
          url.hash ||
          !/^\/[\w-]+\/[\w.-]+$/.test(url.pathname)
        )
          throw new Error();
      } catch (error) {
        return providerFailure(res, error);
      }
      res.locals.stage = "proof";
      const expires = Date.now() + lifetime;
      res.cookie(proofCookie, `${expires}.${signature(secret, url.href, expires, req.actor?.id)}`, {
        httpOnly: true,
        sameSite: "strict",
        secure: clientOrigin.startsWith("https:"),
        path: req.actor ? profileProofPath : proofPath,
        maxAge: lifetime,
      });
      return res.status(201).json({ url: url.href });
    },
  );
  return router;
}
