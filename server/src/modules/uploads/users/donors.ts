import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import type { Db } from "mongodb";
import { validArea, validGroup } from "../../master-data/master-data.ts";
import { MongoRateLimitStore } from "../../../db/shared-state.ts";

const queryKeys = new Set(["bloodGroup", "districtId", "upazilaId", "page", "pageSize"]);
const codePattern = /^[1-9]\d{0,8}$/;

function pageValue(value: unknown, fallback: number, maximum: number) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= maximum ? parsed : null;
}

export async function ensureDonorSearchIndex(db: Db) {
  await db.collection("user").createIndex(
    { role: 1, status: 1, bloodGroup: 1, districtId: 1, upazilaId: 1, name: 1, _id: 1 },
    { name: "active_donor_directory" },
  );
}

export function donorsRouter(db: Db) {
  const router = Router();
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.get(
    "/",
    rateLimit({
      windowMs: 60000,
      limit: 30,
      store: new MongoRateLimitStore(db, "donor-search"),
      message: { error: "Too many donor searches. Try again shortly." },
    }),
    async (req, res) => {
      const query = req.query;
      if (Object.keys(query).some((key) => !queryKeys.has(key)))
        return res.status(400).json({ error: "Invalid donor search query." });

      const { bloodGroup, districtId, upazilaId } = query;
      const page = pageValue(query.page, 1, 10_000);
      const pageSize = pageValue(query.pageSize, 10, 50);
      if (
        typeof bloodGroup !== "string" ||
        !bloodGroup ||
        bloodGroup.length > 32 ||
        typeof districtId !== "string" ||
        !codePattern.test(districtId) ||
        typeof upazilaId !== "string" ||
        !codePattern.test(upazilaId) ||
        page === null ||
        pageSize === null
      )
        return res.status(400).json({ error: "Provide a blood group, district and upazila." });

      const [canonicalGroup, locationIsValid] = await Promise.all([
        validGroup(db, bloodGroup),
        validArea(db, districtId, upazilaId),
      ]);
      if (!canonicalGroup || !locationIsValid)
        return res
          .status(400)
          .json({ error: "Choose an active blood group and matching location." });

      const filter = {
        role: "donor",
        status: "active",
        bloodGroup: canonicalGroup,
        districtId,
        upazilaId,
      };
      const [rows, total] = await Promise.all([
        db
          .collection("user")
          .find(filter, {
            projection: {
              _id: 0,
              name: 1,
              image: 1,
              bloodGroup: 1,
              districtId: 1,
              upazilaId: 1,
            },
          })
          .sort({ name: 1, _id: 1 })
          .skip((page - 1) * pageSize)
          .limit(pageSize)
          .toArray(),
        db.collection("user").countDocuments(filter),
      ]);
      const items = rows.map((row) => ({
        name: typeof row.name === "string" ? row.name : "",
        image: typeof row.image === "string" ? row.image : null,
        bloodGroup: canonicalGroup,
        districtId,
        upazilaId,
      }));
      return res.json({ items, page, pageSize, total });
    },
  );
  return router;
}
