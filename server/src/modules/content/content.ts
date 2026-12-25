import { json, Router, type RequestHandler } from "express";
import type { Collection, Db, Document } from "mongodb";
import { authorize } from "../../middleware/auth.ts";

const documentId = "home-feature";

type HomeContentDocument = Document & {
  _id: string;
  title: string;
  body: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
};

function text(value: unknown, minimum: number, maximum: number) {
  return typeof value === "string" &&
    value.trim().length >= minimum &&
    value.trim().length <= maximum
    ? value.trim()
    : null;
}

export function contentRouter(db: Db, guard: RequestHandler) {
  const router = Router({ caseSensitive: true, strict: true });
  const content = db.collection("siteContent") as Collection<HomeContentDocument>;

  router.get("/home", async (_req, res) => {
    const row = await content.findOne(
      { _id: documentId },
      { projection: { _id: 0, title: 1, body: 1, version: 1 } },
    );
    res.set("Cache-Control", "no-store").json({
      title: typeof row?.title === "string" ? row.title : "Featured donation requests",
      body:
        typeof row?.body === "string"
          ? row.body
          : "Find a public request from someone in the community.",
      version: typeof row?.version === "number" ? row.version : 0,
    });
  });

  router.put(
    "/home",
    guard,
    authorize("admin"),
    json({ limit: "32kb", inflate: false }),
    async (req, res) => {
      if (
        Object.keys(req.query).length ||
        !req.body ||
        Array.isArray(req.body) ||
        Object.keys(req.body).length !== 3 ||
        !Object.hasOwn(req.body, "title") ||
        !Object.hasOwn(req.body, "body") ||
        !Object.hasOwn(req.body, "version")
      )
        return res.status(400).json({ error: "Provide title, body and version." });

      const title = text(req.body.title, 1, 80);
      const body = text(req.body.body, 1, 500);
      const version = req.body.version;
      if (!title || !body || !Number.isSafeInteger(version) || version < 0)
        return res.status(422).json({ error: "Title and body are invalid." });

      const existing = await content.findOne(
        { _id: documentId },
        { projection: { version: 1 } },
      );
      if (!existing && version !== 0)
        return res.status(409).json({ error: "Content changed. Refresh and try again." });
      if (existing && existing.version !== version)
        return res.status(409).json({ error: "Content changed. Refresh and try again." });

      const now = new Date();
      const nextVersion = version + 1;
      const result = await content.updateOne(
        { _id: documentId, version: existing ? version : 0 },
        {
          $set: { title, body, version: nextVersion, updatedAt: now },
          $setOnInsert: { _id: documentId, createdAt: now },
        },
        { upsert: !existing },
      );
      if (!result.acknowledged || (!existing && result.upsertedCount !== 1) ||
        (existing && result.modifiedCount !== 1))
        return res.status(409).json({ error: "Content changed. Refresh and try again." });

      res.json({ title, body, version: nextVersion });
    },
  );

  return router;
}
