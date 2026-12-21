import { Router } from "express";
import type { Db } from "mongodb";
import { activeChoices } from "../master-data/master-data.ts";

// Never use private message, address or identity fields as public copy.
function publicText(value: unknown, max: number) {
  if (
    typeof value !== "string" ||
    value.length > max ||
    /@|https?:|\p{Cc}|[a-f\d]{24}|(?:\p{N}[\s().+-]*){7}/iu.test(value)
  )
    return;
  return value.trim() || undefined;
}

export function featuredRouter(db: Db) {
  const router = Router();
  router.get("/featured", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (Object.keys(req.query).length)
      return res.status(400).json({ error: "This feed does not accept filters." });

    const rows = await db
      .collection("donationRequests")
      .find(
        { status: "pending", visibility: "public", deletedAt: null },
        {
          projection: {
            _id: 0,
            bloodGroup: 1,
            districtId: 1,
            locationType: 1,
            upazilaId: 1,
            cityCorporationId: 1,
            neededAt: 1,
            hospital: 1,
            publicDescription: 1,
          },
        },
      )
      .sort({ createdAt: -1, _id: -1 })
      .limit(6)
      .toArray();
    if (!rows.length) return res.json({ items: [] });
    const codes = rows
      .map((r) => r.districtId)
      .filter((code): code is string => typeof code === "string");
    const choices = await activeChoices(db, codes);
    const items = rows.flatMap(
      ({
        bloodGroup,
        districtId,
        locationType: storedLocationType,
        upazilaId,
        cityCorporationId,
        neededAt,
        hospital,
        publicDescription,
      }) => {
        const locationType = storedLocationType === "cityCorporation"
          ? "cityCorporation"
          : "upazila";
        const validLocation =
          locationType === "upazila"
            ? choices.upazilas.some(
                (area) => area.districtId === districtId && area.code === upazilaId,
              )
            : choices.cityCorporations.some(
                (area) =>
                  area.districtId === districtId && area.code === cityCorporationId,
              );
        if (
          !choices.bloodGroups.some((g) => g.label === bloodGroup) ||
          !validLocation ||
          !(neededAt instanceof Date) ||
          !Number.isFinite(neededAt.getTime())
        )
          return [];
        return [
          {
            bloodGroup,
            districtId,
            locationType,
            upazilaId: locationType === "upazila" ? upazilaId : null,
            cityCorporationId:
              locationType === "cityCorporation" ? cityCorporationId : null,
            neededAt: neededAt.toISOString(),
            hospital: publicText(hospital, 120),
            description: publicText(publicDescription, 200),
          },
        ];
      },
    );
    return res.json({ items });
  });
  return router;
}
