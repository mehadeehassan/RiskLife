import { createHmac, timingSafeEqual } from "node:crypto";
import { raw, Router, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import sharp from "sharp";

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

async function decodePhoto(body: Buffer, contentType: string, square: boolean) {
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
  return photo
    .rotate()
    .resize(512, 512, square ? { fit: "cover" } : { fit: "inside", withoutEnlargement: true })
    .webp()
    .toBuffer();
}

export function avatarRouter(
  clientOrigin: string,
  secret: string,
  key?: string,
  send = fetch,
  guard?: RequestHandler,
) {
  const router = Router();
  router.post(
    "/avatar",
    rateLimit({
      windowMs: 60000,
      limit: 3,
      message: { error: "Too many uploads. Try again shortly." },
    }),
    (req, res, next) => {
      if (!req.headersDistinct.authorization) return next();
      if (!guard) return res.status(401).json({ error: "Unauthorized" });
      return guard(req, res, next);
    },
    raw({ type: "multipart/form-data", limit: limit + 16384, inflate: false }),
    async (req, res) => {
      res.set("Cache-Control", "no-store");
      if (req.get("origin") !== clientOrigin) return res.status(403).json({ error: "Forbidden" });
      if (!key) return res.status(503).json({ error: "Photo uploads are unavailable." });
      const image = Buffer.isBuffer(req.body)
        ? await decodePhoto(req.body, req.get("content-type") ?? "", !!req.actor).catch(() => null)
        : null;
      if (image === "oversize") return res.status(413).json({ error: "Photo exceeds 2 MiB." });
      if (!image)
        return res
          .status(400)
          .json({ error: "Choose a valid JPEG, PNG or WebP up to 4096 pixels per side." });

      const form = new FormData();
      form.set("key", key);
      form.set("image", new Blob([new Uint8Array(image)], { type: "image/webp" }), "avatar.webp");
      try {
        const response = await send("https://api.imgbb.com/1/upload", {
          method: "POST",
          body: form,
          redirect: "error",
          signal: AbortSignal.timeout(12000),
        });
        if (!response.ok) throw new Error();
        const result = (await response.json()) as { success?: boolean; data?: { url?: string } };
        if (result?.success !== true || typeof result.data?.url !== "string") throw new Error();
        const url = new URL(result.data.url);
        if (
          url.origin !== "https://i.ibb.co" ||
          url.username ||
          url.password ||
          url.search ||
          url.hash ||
          !/^\/[\w-]+\/[\w.-]+$/.test(url.pathname)
        )
          throw new Error();
        const expires = Date.now() + lifetime;
        res.cookie(
          proofCookie,
          `${expires}.${signature(secret, url.href, expires, req.actor?.id)}`,
          {
            httpOnly: true,
            sameSite: "strict",
            secure: clientOrigin.startsWith("https:"),
            path: req.actor ? profileProofPath : proofPath,
            maxAge: lifetime,
          },
        );
        return res.status(201).json({ url: url.href });
      } catch {
        return res.status(502).json({ error: "Photo upload failed. Retry or remove the photo." });
      }
    },
  );
  return router;
}
