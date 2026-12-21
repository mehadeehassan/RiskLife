import { Router, json, type RequestHandler } from "express";
import { ObjectId, type Db } from "mongodb";
import { activeActor, actorProjection } from "../../middleware/auth.ts";
import { profileProofPath, proofCookie, verifiedAvatar } from "../uploads/avatar.ts";
import { validGroup, validArea } from "../master-data/master-data.ts";
import { normalizeBangladeshPhone, validName } from "./validation.ts";
import { userManagementRouter } from "./management.ts";

const editable = ["name", "bloodGroup", "districtId", "upazilaId", "image", "phoneNumber"];

export function usersRouter(db: Db, guard: RequestHandler, secret: string) {
  const router = Router();
  router.patch("/me", guard, json({ limit: "32kb", inflate: false }), async (req, res) => {
    const actor = req.actor;
    if (!actor) return res.status(401).json({ error: "Unauthorized" });
    const invalid = (error: string) => res.status(400).json({ error });
    const body: Record<string, unknown> = req.body;
    if (
      !body ||
      Array.isArray(body) ||
      !Object.keys(body).length ||
      Object.keys(req.query).length ||
      Object.keys(body).some((key) => !editable.includes(key))
    ) {
      return invalid("Unexpected profile fields.");
    }

    const { name, bloodGroup, districtId, upazilaId, image, phoneNumber } = body;
    const changes: Record<string, string> = {};
    if (name !== undefined) {
      if (!validName(name)) return invalid("Enter a valid full name.");
      changes.name = name.trim();
    }
    if (bloodGroup !== undefined) {
      const canonicalBloodGroup =
        typeof bloodGroup === "string" ? await validGroup(db, bloodGroup) : null;
      if (!canonicalBloodGroup)
        return invalid("Choose a valid blood group.");
      changes.bloodGroup = canonicalBloodGroup;
    }
    // Write the pair together so concurrent edits cannot split a valid location.
    if (districtId !== undefined || upazilaId !== undefined) {
      if (
        typeof districtId !== "string" ||
        typeof upazilaId !== "string" ||
        !(await validArea(db, districtId, upazilaId))
      )
        return invalid("Select an upazila in your district.");
      changes.districtId = districtId;
      changes.upazilaId = upazilaId;
    }
    if (image !== undefined) {
      if (typeof image !== "string" || !verifiedAvatar(req.get("cookie"), image, secret, actor.id))
        return invalid("Upload your photo again.");
      changes.image = image;
    }
    if (phoneNumber !== undefined) {
      const normalizedPhoneNumber = normalizeBangladeshPhone(phoneNumber);
      if (!normalizedPhoneNumber)
        return invalid("Enter a valid Bangladesh mobile number like 01XXXXXXXXX.");
      changes.phoneNumber = normalizedPhoneNumber;
    }

    const user = await db
      .collection("user")
      .findOneAndUpdate(
        { _id: new ObjectId(actor.id), status: "active", role: actor.role },
        { $set: { ...changes, updatedAt: new Date() } },
        { returnDocument: "after", projection: actorProjection },
      );
    const profile = user && activeActor(user, actor.id);
    if (!profile) return res.status(403).json({ error: "Forbidden" });
    if (image) res.clearCookie(proofCookie, { path: profileProofPath });
    return res.json(profile);
  });
  router.use(userManagementRouter(db, guard));
  return router;
}
