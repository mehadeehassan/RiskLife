import { readFileSync } from "node:fs";
import type { Db } from "mongodb";

type Place = { id: string; name: string; bnName: string };
type Area = Place & { districtId: string };
function source<T>(file: string): T[] {
  return JSON.parse(
    readFileSync(new URL("../../../data/" + file + ".json", import.meta.url), "utf8"),
  );
}

export function snapshot(
  groups = source<string>("blood-groups"),
  districts = source<Place>("districts"),
  areas = source<Area>("upazilas"),
  cityCorporations = source<Area>("city-corporations"),
) {
  function check(values: string[], size: number, table: string) {
    if (values.length !== size || new Set(values).size !== size)
      throw new Error("Invalid count or duplicate in " + table);
  }
  check(groups, 8, "blood groups");
  if (groups.some((g) => !/^(A|B|AB|O)[+-]$/.test(g))) throw new Error("Invalid blood group");
  check(
    districts.map((d) => d.id),
    64,
    "districts",
  );
  check(
    areas.map((a) => a.id),
    495,
    "upazilas",
  );
  check(
    cityCorporations.map((area) => area.id),
    12,
    "city corporations",
  );
  check(
    areas.map((a) => a.districtId + ":" + a.name),
    495,
    "upazila names",
  );
  check(
    cityCorporations.map((area) => area.districtId + ":" + area.name),
    12,
    "city corporation names",
  );
  const ids = new Set(districts.map((d) => d.id));
  const parents = new Set(areas.map((a) => a.districtId));
  if (
    areas.some((a) => !ids.has(a.districtId)) ||
    parents.size !== ids.size ||
    cityCorporations.some((area) => !ids.has(area.districtId))
  )
    throw new Error("Invalid district relationship");
  for (const place of [...districts, ...areas, ...cityCorporations]) {
    if (
      typeof place.id !== "string" ||
      !/^[1-9]\d*$/.test(place.id) ||
      !place.name?.trim() ||
      !/\p{Script=Bengali}/u.test(place.bnName)
    )
      throw new Error("Invalid place");
  }
  function byName(a: Place, b: Place) {
    return a.name.localeCompare(b.name, "en");
  }
  function place(p: Place, i: number) {
    return { code: p.id, name: p.name, nameBn: p.bnName, sortOrder: i + 1 };
  }
  return {
    bloodGroups: groups.map((label, i) => ({
      code: label.replace("+", "_POSITIVE").replace("-", "_NEGATIVE"),
      label,
      sortOrder: i + 1,
    })),
    districts: districts.toSorted(byName).map(place),
    upazilas: areas.toSorted(byName).map((a, i) => ({ ...place(a, i), districtId: a.districtId })),
    cityCorporations: cityCorporations
      .toSorted(byName)
      .map((area, i) => ({ ...place(area, i), districtId: area.districtId })),
  };
}

export async function seed(db: Db) {
  const tables = snapshot();
  const now = new Date();
  const counts: Record<string, { inserted: number; updated: number }> = {};
  for (const [name, rows] of Object.entries(tables)) {
    const collection = db.collection(name);
    await collection.createIndex({ code: 1 }, { unique: true });
    if (name === "bloodGroups") await collection.createIndex({ label: 1 }, { unique: true });
    if (name === "upazilas" || name === "cityCorporations")
      await collection.createIndex({ districtId: 1, isActive: 1, sortOrder: 1 });
    const existing = await collection
      .find(
        {},
        {
          projection: {
            _id: 0,
            code: 1,
            name: 1,
            nameBn: 1,
            districtId: 1,
            label: 1,
            sortOrder: 1,
          },
        },
      )
      .toArray();
    const byCode = new Map(existing.map((row) => [row.code, row]));
    const changes = rows.filter((row) => {
      const before = byCode.get(row.code);
      return !before || Object.entries(row).some(([key, value]) => before[key] !== value);
    });
    const result = changes.length
      ? await collection.bulkWrite(
          changes.map((row) => ({
            updateOne: {
              filter: { code: row.code },
              update: {
                $set: { ...row, updatedAt: now },
                $setOnInsert: { createdAt: now, isActive: true },
              },
              upsert: true,
            },
          })),
        )
      : null;
    counts[name] = { inserted: result?.upsertedCount ?? 0, updated: result?.modifiedCount ?? 0 };
  }
  return counts;
}
