import { Router } from "express";
import type { Db } from "mongodb";

function groups(db: Db) {
  return db
    .collection("bloodGroups")
    .find({ isActive: true }, { projection: { _id: 0, code: 1, label: 1 } })
    .sort({ sortOrder: 1, code: 1 })
    .toArray();
}
function districts(db: Db, codes?: string[]) {
  return db
    .collection("districts")
    .find(
      { isActive: true, ...(codes ? { code: { $in: codes } } : {}) },
      { projection: { _id: 0, code: 1, name: 1, nameBn: 1 } },
    )
    .sort({ sortOrder: 1, code: 1 })
    .toArray();
}
function upazilas(db: Db, districtIds: string[]) {
  return db
    .collection("upazilas")
    .find(
      { isActive: true, districtId: { $in: districtIds } },
      { projection: { _id: 0, code: 1, name: 1, nameBn: 1, districtId: 1 } },
    )
    .sort({ sortOrder: 1, code: 1 })
    .toArray();
}

function cityCorporations(db: Db, districtIds: string[]) {
  return db
    .collection("cityCorporations")
    .find(
      { isActive: true, districtId: { $in: districtIds } },
      { projection: { _id: 0, code: 1, name: 1, nameBn: 1, districtId: 1 } },
    )
    .sort({ sortOrder: 1, code: 1 })
    .toArray();
}

export async function activeChoices(db: Db, districtCodes?: string[]) {
  const [bloodGroups, places] = await Promise.all([groups(db), districts(db, districtCodes)]);
  const districtIds = places.map((district) => district.code);
  const [areas, metropolitanAreas] = await Promise.all([
    upazilas(db, districtIds),
    cityCorporations(db, districtIds),
  ]);
  return {
    bloodGroups,
    districts: places,
    upazilas: areas,
    cityCorporations: metropolitanAreas,
  };
}

// Use direct indexed reads on writes, independent of browser cache lifetime.
export async function validGroup(db: Db, value: string): Promise<string | null> {
  const row = await db
    .collection("bloodGroups")
    .findOne(
      { isActive: true, $or: [{ label: value }, { code: value }] },
      { projection: { _id: 0, label: 1 } },
    );
  return typeof row?.label === "string" ? row.label : null;
}

export async function validArea(db: Db, districtId: string, upazilaId: string) {
  const [parent, child] = await Promise.all([
    db
      .collection("districts")
      .findOne({ code: districtId, isActive: true }, { projection: { _id: 1 } }),
    db
      .collection("upazilas")
      .findOne({ code: upazilaId, districtId, isActive: true }, { projection: { _id: 1 } }),
  ]);
  return !!parent && !!child;
}

export async function validCityCorporation(
  db: Db,
  districtId: string,
  cityCorporationId: string,
) {
  const [parent, cityCorporation] = await Promise.all([
    db
      .collection("districts")
      .findOne({ code: districtId, isActive: true }, { projection: { _id: 1 } }),
    db
      .collection("cityCorporations")
      .findOne(
        { code: cityCorporationId, districtId, isActive: true },
        { projection: { _id: 1 } },
      ),
  ]);
  return !!parent && !!cityCorporation;
}

export function masterRouter(db: Db) {
  const router = Router({ caseSensitive: true });
  router.get(
    ["/", "/blood-groups", "/districts", "/upazilas", "/city-corporations"],
    async (req, res) => {
      const path = req.path.replace(/\/$/, "");
      const { districtId } = req.query;
      if (
        Object.keys(req.query).some(
          (key) =>
            (path !== "/upazilas" && path !== "/city-corporations") ||
            key !== "districtId",
        ) ||
        (districtId !== undefined &&
          (typeof districtId !== "string" || !/^[1-9]\d{0,8}$/.test(districtId)))
      )
        return res.status(400).json({ error: "Invalid master data query." });
      let data;
      if (path === "/blood-groups") data = { bloodGroups: await groups(db) };
      else if (path === "/districts") data = { districts: await districts(db) };
      else if (path === "/upazilas") {
        const ids = (await districts(db, districtId ? [districtId] : undefined)).map(
          (district) => district.code,
        );
        if (districtId && !ids.includes(districtId))
          return res.status(400).json({ error: "Unknown district." });
        data = { upazilas: await upazilas(db, ids) };
      } else if (path === "/city-corporations") {
        const ids = (await districts(db, districtId ? [districtId] : undefined)).map(
          (district) => district.code,
        );
        if (districtId && !ids.includes(districtId))
          return res.status(400).json({ error: "Unknown district." });
        data = { cityCorporations: await cityCorporations(db, ids) };
      } else data = await activeChoices(db);
      return res.set("Cache-Control", "public, max-age=300").json(data);
    },
  );
  return router;
}
