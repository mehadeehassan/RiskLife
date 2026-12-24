import { Router, json, type RequestHandler } from "express";
import { ObjectId, type Db, type Document } from "mongodb";
import { authorize } from "../../middleware/auth.ts";
import {
  activeChoices,
  validArea,
  validCityCorporation,
  validGroup,
} from "../master-data/master-data.ts";
import { normalizeBangladeshPhone } from "../uploads/users/validation.ts";
import {
  bangladeshLocalDateTimeToUtc,
  utcToBangladeshLocalDateTime,
} from "./bangladesh-time.ts";

export type RequestStatus = "pending" | "inprogress" | "done" | "canceled";
export type RequestLocationType = "upazila" | "cityCorporation";

type StatusHistoryEntry = {
  fromStatus: RequestStatus | null;
  toStatus: RequestStatus;
  changedAt: Date;
  changedBy: ObjectId;
};

const statuses = new Set<RequestStatus>(["pending", "inprogress", "done", "canceled"]);
const objectId = /^[a-f0-9]{24}$/;

function text(value: unknown, name: string, max: number) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > max ||
    /\p{Cc}/u.test(value)
  )
    throw { status: 422, fields: { [name]: "Invalid value." } };
  return value.trim();
}

function contactNumber(value: unknown) {
  const normalized = normalizeBangladeshPhone(value);
  if (!normalized)
    throw {
      status: 422,
      fields: { contactNumber: "Enter a valid Bangladesh number like 01XXXXXXXXX." },
    };
  return normalized;
}

function page(value: unknown, fallback: number, max: number) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) throw { status: 400 };
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number > max) throw { status: 400 };
  return number;
}

function pageSize(value: unknown) {
  return page(value, 10, 50);
}

function version(req: Parameters<RequestHandler>[0]) {
  const value = req.get("if-match");
  if (!value) throw { status: 428 };
  const match = /^(?:"([1-9]\d*)"|([1-9]\d*))$/.exec(value);
  const expected = Number(match?.[1] ?? match?.[2]);
  if (!Number.isSafeInteger(expected)) throw { status: 400 };
  return expected;
}

function id(value: string) {
  if (!objectId.test(value)) throw { status: 400, error: "Invalid donation request ID." };
  return new ObjectId(value);
}

function param(value: string | string[]) {
  return typeof value === "string" ? value : "";
}

function neededAt(date: unknown, time: unknown, submittedInstant: unknown) {
  const donationDate = typeof date === "string" ? date : "";
  const donationTime = typeof time === "string" ? time : "";
  const result = bangladeshLocalDateTimeToUtc(donationDate, donationTime);
  if (!result)
    throw { status: 422, fields: { donationDate: "Invalid date or time." } };
  if (result.getTime() <= Date.now())
    throw { status: 422, fields: { donationDate: "Choose a future date and time." } };

  if (submittedInstant !== undefined) {
    const submitted =
      typeof submittedInstant === "string" &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(submittedInstant)
        ? new Date(submittedInstant)
        : null;
    if (
      !submitted ||
      !Number.isFinite(submitted.getTime()) ||
      submitted.toISOString() !== submittedInstant ||
      submitted.getTime() !== result.getTime()
    )
      throw { status: 422, fields: { neededAt: "Schedule must match Bangladesh local time." } };
  }
  return result;
}

async function validatedFields(db: Db, body: Record<string, unknown>, current?: Document) {
  const allowed = [
    "recipientName",
    "districtId",
    "locationType",
    "upazilaId",
    "cityCorporationId",
    "hospital",
    "address",
    "bloodGroup",
    "donationDate",
    "donationTime",
    "neededAt",
    "message",
    "contactNumber",
  ];
  if (
    Object.keys(body).some((key) =>
      !allowed.includes(key) ||
      (typeof body[key] !== "string" &&
        !(body[key] === null && ["upazilaId", "cityCorporationId"].includes(key))),
    ) ||
    (!current &&
      [
        "recipientName",
        "districtId",
        "upazilaId",
        "hospital",
        "address",
        "bloodGroup",
        "donationDate",
        "donationTime",
        "message",
        "contactNumber",
      ].some((key) => body[key] === undefined))
  )
    throw { status: 422, fields: { body: "Unexpected or missing fields." } };

  const recipientName = text(body.recipientName ?? current?.recipientName, "recipientName", 100);
  const districtId = text(body.districtId ?? current?.districtId, "districtId", 20);
  const requestedLocationType =
    body.locationType ??
    current?.locationType ??
    (typeof current?.cityCorporationId === "string" ? "cityCorporation" : "upazila");
  if (requestedLocationType !== "upazila" && requestedLocationType !== "cityCorporation")
    throw { status: 422, fields: { locationType: "Choose an available location type." } };
  const locationType: RequestLocationType = requestedLocationType;
  let upazilaId: string | null = null;
  let cityCorporationId: string | null = null;
  if (locationType === "upazila") {
    const cityInput = Object.hasOwn(body, "cityCorporationId")
      ? body.cityCorporationId
      : current?.cityCorporationId;
    if (typeof cityInput === "string" && cityInput.trim())
      throw { status: 422, fields: { cityCorporationId: "Choose one location type." } };
    const upazilaInput = Object.hasOwn(body, "upazilaId") ? body.upazilaId : current?.upazilaId;
    upazilaId = text(upazilaInput, "upazilaId", 20);
    if (!(await validArea(db, districtId, upazilaId)))
      throw { status: 422, fields: { upazilaId: "Select an upazila in the district." } };
  } else {
    const upazilaInput = Object.hasOwn(body, "upazilaId") ? body.upazilaId : current?.upazilaId;
    if (typeof upazilaInput === "string" && upazilaInput.trim())
      throw { status: 422, fields: { upazilaId: "Choose one location type." } };
    cityCorporationId = text(
      Object.hasOwn(body, "cityCorporationId")
        ? body.cityCorporationId
        : current?.cityCorporationId,
      "cityCorporationId",
      20,
    );
    if (!(await validCityCorporation(db, districtId, cityCorporationId)))
      throw {
        status: 422,
        fields: { cityCorporationId: "Select a city corporation in the district." },
      };
  }
  const hospital = text(body.hospital ?? current?.hospital, "hospital", 120);
  const address = text(body.address ?? current?.address, "address", 240);
  const bloodInput = body.bloodGroup ?? current?.bloodGroup;
  if (typeof bloodInput !== "string") throw { status: 422, fields: { bloodGroup: "Invalid value." } };
  const bloodGroup = await validGroup(db, bloodInput);
  if (!bloodGroup) throw { status: 422, fields: { bloodGroup: "Choose an active blood group." } };
  const hasContactNumber = Object.hasOwn(body, "contactNumber") || !current;
  const normalizedContactNumber = hasContactNumber
    ? contactNumber(Object.hasOwn(body, "contactNumber") ? body.contactNumber : current?.contactNumber)
    : undefined;

  let date = body.donationDate;
  let time = body.donationTime;
  if (current && date === undefined) {
    const currentDate = current.neededAt instanceof Date ? current.neededAt : undefined;
    if (!currentDate) throw { status: 422 };
    date = utcToBangladeshLocalDateTime(currentDate)?.date;
  }
  if (current && time === undefined) {
    const currentTime = current.neededAt instanceof Date ? current.neededAt : undefined;
    if (!currentTime) throw { status: 422 };
    time = utcToBangladeshLocalDateTime(currentTime)?.time;
  }
  const message = text(body.message ?? current?.message, "message", 500);
  const at = neededAt(date, time, body.neededAt);
  return {
    recipientName,
    districtId,
    locationType,
    upazilaId,
    cityCorporationId,
    hospital,
    address,
    bloodGroup,
    neededAt: at,
    message,
    ...(normalizedContactNumber ? { contactNumber: normalizedContactNumber } : {}),
  };
}

function publicRow(row: Document) {
  const locationType: RequestLocationType =
    row.locationType === "cityCorporation" ? "cityCorporation" : "upazila";
  return {
    id: row._id.toHexString(),
    recipientName: row.recipientName,
    bloodGroup: row.bloodGroup,
    districtId: row.districtId,
    locationType,
    upazilaId: locationType === "upazila" ? row.upazilaId : null,
    cityCorporationId: locationType === "cityCorporation" ? row.cityCorporationId : null,
    neededAt: row.neededAt instanceof Date ? row.neededAt.toISOString() : null,
    hospital: row.hospital,
    status: row.status,
    version: row.version,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : null,
  };
}

function safeError(res: Parameters<RequestHandler>[1], error: unknown) {
  if (typeof error === "object" && error && "status" in error) {
    const value = error as { status: number; error?: string; fields?: object };
    return res.status(value.status).json({
      error: value.error ?? "Invalid donation request.",
      ...(value.fields ? { fields: value.fields } : {}),
    });
  }
  throw error;
}

function statusUpdate(fields: Document, event: StatusHistoryEntry): Document[] {
  return [{
    $set: {
      ...fields,
      version: { $add: ["$version", 1] },
      statusHistory: {
        $concatArrays: [
          { $cond: [{ $isArray: "$statusHistory" }, "$statusHistory", []] },
          [event],
        ],
      },
    },
  }];
}

export async function ensureRequestIndexes(db: Db) {
  const collection = db.collection("donationRequests");
  await Promise.all([
    collection.createIndex({ requesterId: 1, createdAt: -1, _id: -1 }),
    collection.createIndex({ status: 1, createdAt: -1, _id: -1 }),
    collection.createIndex({ assignedDonorId: 1, createdAt: -1, _id: -1 }),
    collection.createIndex({
      status: 1,
      visibility: 1,
      deletedAt: 1,
      bloodGroup: 1,
      districtId: 1,
      locationType: 1,
      upazilaId: 1,
      cityCorporationId: 1,
      createdAt: -1,
      _id: -1,
    }, { name: "public_request_locations_v2" }),
  ]);
}

export function requestsRouter(db: Db, guard: RequestHandler) {
  const router = Router({ caseSensitive: true, strict: true });
  const parse = json({ limit: "32kb", inflate: false });

  router.get("/featured", async (req, res) => {
    if (Object.keys(req.query).length) return res.status(400).json({ error: "Unexpected filters." });
    const rows = await db
      .collection("donationRequests")
      .find(
        { status: "pending", visibility: "public", deletedAt: null },
        {
          projection: {
            _id: 1,
            recipientName: 1,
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
    const choices = await activeChoices(db);
    const items = rows.flatMap((row) => {
      const locationType: RequestLocationType =
        row.locationType === "cityCorporation" ? "cityCorporation" : "upazila";
      const validLocation =
        locationType === "upazila"
          ? choices.upazilas.some(
              (area) => area.districtId === row.districtId && area.code === row.upazilaId,
            )
          : choices.cityCorporations.some(
              (area) =>
                area.districtId === row.districtId && area.code === row.cityCorporationId,
            );
      if (
        !(row._id instanceof ObjectId) ||
        typeof row.recipientName !== "string" ||
        !row.recipientName.trim() ||
        !choices.bloodGroups.some((g) => g.label === row.bloodGroup) ||
        !validLocation ||
        !(row.neededAt instanceof Date)
      )
        return [];
      return [{
        id: row._id.toHexString(),
        recipientName: row.recipientName,
        bloodGroup: row.bloodGroup,
        districtId: row.districtId,
        locationType,
        upazilaId: locationType === "upazila" ? row.upazilaId : null,
        cityCorporationId: locationType === "cityCorporation" ? row.cityCorporationId : null,
        neededAt: row.neededAt.toISOString(),
        status: "pending" as const,
        hospital: typeof row.hospital === "string" ? row.hospital : undefined,
        description:
          typeof row.publicDescription === "string" ? row.publicDescription : undefined,
      }];
    });
    res.set("Cache-Control", "no-store").json({ items });
  });

  router.get("/", async (req, res) => {
    try {
      const pageNumber = page(req.query.page, 1, 10000);
      const pageSizeValue = pageSize(req.query.pageSize);
      if (
        Object.keys(req.query).some(
          (key) =>
            ![
              "page",
              "pageSize",
              "bloodGroup",
              "districtId",
              "locationType",
              "upazilaId",
              "cityCorporationId",
            ].includes(key),
        )
      )
        throw { status: 400 };
      const filter: Record<string, unknown> = {
        status: "pending",
        visibility: "public",
        deletedAt: null,
      };
      for (const [key, query] of [
        ["bloodGroup", req.query.bloodGroup],
        ["districtId", req.query.districtId],
        ["upazilaId", req.query.upazilaId],
        ["cityCorporationId", req.query.cityCorporationId],
      ] as const) {
        if (query !== undefined) {
          if (typeof query !== "string" || query.length > 30) throw { status: 400 };
          filter[key] = query;
        }
      }
      if (req.query.upazilaId !== undefined) {
        if (typeof req.query.districtId !== "string" || typeof req.query.upazilaId !== "string")
          throw { status: 400 };
        if (!(await validArea(db, req.query.districtId, req.query.upazilaId)))
          throw { status: 400, error: "Unknown district or upazila." };
      } else if (req.query.locationType === undefined && req.query.districtId !== undefined) {
        if (
          typeof req.query.districtId !== "string" ||
          !(await activeChoices(db, [req.query.districtId])).districts.length
        )
          throw { status: 400, error: "Unknown district." };
      }
      if (req.query.locationType !== undefined) {
        if (
          typeof req.query.locationType !== "string" ||
          !["upazila", "cityCorporation"].includes(req.query.locationType) ||
          typeof req.query.districtId !== "string"
        )
          throw { status: 400, error: "Invalid location filter." };
        if (req.query.locationType === "upazila") {
          if (req.query.cityCorporationId !== undefined)
            throw { status: 400, error: "Invalid location filter." };
          if (!req.query.upazilaId) {
            const choices = await activeChoices(db, [req.query.districtId]);
            if (!choices.districts.length) throw { status: 400, error: "Unknown district." };
            filter.upazilaId = { $ne: null };
          }
        } else {
          if (req.query.upazilaId !== undefined)
            throw { status: 400, error: "Invalid location filter." };
          if (req.query.cityCorporationId !== undefined) {
            if (
              typeof req.query.cityCorporationId !== "string" ||
              !(await validCityCorporation(
                db,
                req.query.districtId,
                req.query.cityCorporationId,
              ))
            )
              throw { status: 400, error: "Unknown city corporation." };
            filter.cityCorporationId = req.query.cityCorporationId;
          } else {
            const choices = await activeChoices(db, [req.query.districtId]);
            if (!choices.districts.length) throw { status: 400, error: "Unknown district." };
          }
          filter.locationType = "cityCorporation";
        }
      } else if (req.query.cityCorporationId !== undefined) {
        throw { status: 400, error: "A location type is required." };
      }
      if (req.query.bloodGroup !== undefined) {
        if (!(await validGroup(db, String(req.query.bloodGroup))))
          throw { status: 400, error: "Unknown blood group." };
      }
      const collection = db.collection("donationRequests");
      const [items, total] = await Promise.all([
        collection.find(filter, { projection: { requesterId: 0, requesterName: 0, requesterEmail: 0, contactNumber: 0, assignedDonorName: 0, assignedDonorEmail: 0, assignedDonorPhoneNumber: 0, address: 0, message: 0 } })
          .sort({ createdAt: -1, _id: -1 })
          .skip((pageNumber - 1) * pageSizeValue)
          .limit(pageSizeValue)
          .toArray(),
        collection.countDocuments(filter),
      ]);
      res.set("Cache-Control", "no-store").json({
        items: items.map(publicRow),
        page: pageNumber,
        pageSize: pageSizeValue,
        total,
      });
    } catch (error) {
      if (typeof error === "object" && error) safeError(res, error);
      else throw error;
    }
  });

  router.post("/", guard, authorize("donor", "admin"), parse, async (req, res) => {
    try {
      if (!req.actor) return res.sendStatus(401);
      if (!req.body || Array.isArray(req.body)) throw { status: 400 };
      const fields = await validatedFields(db, req.body);
      const now = new Date();
      const row = {
        requesterId: new ObjectId(req.actor.id),
        requesterName: req.actor.name,
        requesterEmail: req.actor.email,
        ...fields,
        donationDate: req.body.donationDate,
        donationTime: req.body.donationTime,
        status: "pending",
        visibility: "public",
        assignedDonorId: null,
        assignedAt: null,
        resolvedAt: null,
        resolvedBy: null,
        statusHistory: [
          {
            fromStatus: null,
            toStatus: "pending",
            changedAt: now,
            changedBy: new ObjectId(req.actor.id),
          },
        ],
        deletedAt: null,
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      const result = await db.collection("donationRequests").insertOne(row);
      res.status(201).json({
        id: result.insertedId.toHexString(),
        requesterName: req.actor.name,
        ...fields,
        donationDate: req.body.donationDate,
        donationTime: req.body.donationTime,
        status: "pending",
        version: 1,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      });
    } catch (error) {
      if (typeof error === "object" && error) safeError(res, error);
      else throw error;
    }
  });

  router.get("/my", guard, authorize("donor"), async (req, res) => {
    try {
      if (!req.actor) return res.sendStatus(401);
      const pageNumber = page(req.query.page, 1, 10000);
      const pageSizeValue = pageSize(req.query.pageSize);
      if (Object.keys(req.query).some((key) => !["page", "pageSize", "status", "scope"].includes(key)))
        throw { status: 400 };
      if (req.query.scope !== undefined && req.query.scope !== "assigned")
        throw { status: 400 };
      const status = req.query.status;
      if (status !== undefined && (!statuses.has(status as RequestStatus) || typeof status !== "string"))
        throw { status: 400 };
      const assigned = req.query.scope === "assigned";
      const filter: Record<string, unknown> = {
        [assigned ? "assignedDonorId" : "requesterId"]: new ObjectId(req.actor.id),
        deletedAt: null,
      };
      if (status !== undefined) filter.status = status;
      const collection = db.collection("donationRequests");
      const [items, total] = await Promise.all([
        collection.find(filter, {
          projection: {
            recipientName: 1, bloodGroup: 1, districtId: 1, locationType: 1, upazilaId: 1,
            cityCorporationId: 1, hospital: 1, neededAt: 1, createdAt: 1, status: 1, version: 1,
            ...(assigned
              ? { requesterName: 1, assignedAt: 1 }
              : {
                  assignedDonorId: 1,
                  assignedDonorName: 1,
                  assignedDonorEmail: 1,
                  assignedDonorPhoneNumber: 1,
                  assignedAt: 1,
                }),
          },
        }).sort({ [assigned ? "assignedAt" : "createdAt"]: -1, _id: -1 })
          .skip((pageNumber - 1) * pageSizeValue).limit(pageSizeValue).toArray(),
        collection.countDocuments(filter),
      ]);
      const legacyIds = assigned
        ? []
        : items
            .filter((row) => row.status === "inprogress" && row.assignedDonorId instanceof ObjectId)
            .filter((row) => !row.assignedDonorName || !row.assignedDonorEmail ||
              !Object.hasOwn(row, "assignedDonorPhoneNumber"))
            .map((row) => row.assignedDonorId as ObjectId);
      const legacyUsers = legacyIds.length
        ? await db.collection("user").find(
            { _id: { $in: legacyIds } },
            { projection: { name: 1, email: 1, phoneNumber: 1 } },
          ).toArray()
        : [];
      const legacyById = new Map(
        legacyUsers
          .filter((row) => row._id instanceof ObjectId)
          .map((row) => [row._id.toHexString(), row]),
      );
      res.set("Cache-Control", "no-store").json({
        items: items.map((row) => ({
          ...publicRow(row),
          ...(assigned && {
            assignedAt: row.assignedAt instanceof Date ? row.assignedAt.toISOString() : null,
            requesterName: row.requesterName,
          }),
          ...(!assigned && row.status === "inprogress" && row.assignedDonorId instanceof ObjectId && {
            assignedDonorName:
              row.assignedDonorName ??
              legacyById.get(row.assignedDonorId.toHexString())?.name ??
              null,
            assignedDonorEmail:
              row.assignedDonorEmail ??
              legacyById.get(row.assignedDonorId.toHexString())?.email ??
              null,
            assignedDonorPhoneNumber: Object.hasOwn(row, "assignedDonorPhoneNumber")
              ? typeof row.assignedDonorPhoneNumber === "string"
                ? row.assignedDonorPhoneNumber
                : null
              : typeof legacyById.get(row.assignedDonorId.toHexString())?.phoneNumber === "string"
                ? legacyById.get(row.assignedDonorId.toHexString())?.phoneNumber
                : null,
          }),
        })),
        page: pageNumber,
        pageSize: pageSizeValue,
        total,
      });
    } catch (error) {
      if (typeof error === "object" && error) safeError(res, error);
      else throw error;
    }
  });

  router.get("/management", guard, authorize("admin", "volunteer"), async (req, res) => {
    try {
      const allowed = ["page", "pageSize", "status", "q", "bloodGroup", "districtId"];
      if (Object.keys(req.query).some((key) => !allowed.includes(key)))
        throw { status: 400, error: "Unexpected filters." };
      const pageNumber = page(req.query.page, 1, 10000);
      const pageSizeValue = pageSize(req.query.pageSize);
      const { status, q, bloodGroup, districtId } = req.query;
      const filter: Document = { deletedAt: null };
      if (status !== undefined) {
        if (typeof status !== "string" || !statuses.has(status as RequestStatus))
          throw { status: 400, error: "Invalid status." };
        filter.status = status;
      }
      if (q !== undefined) {
        if (typeof q !== "string" || !q.trim() || q.length > 80 || /\p{Cc}/u.test(q))
          throw { status: 400, error: "Invalid search." };
        const literal = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
        filter.$or = [{ recipientName: literal }, { hospital: literal }];
      }
      if (bloodGroup !== undefined) {
        if (typeof bloodGroup !== "string" || bloodGroup.length > 20) throw { status: 400 };
        const label = await validGroup(db, bloodGroup);
        if (!label) throw { status: 400, error: "Unknown blood group." };
        filter.bloodGroup = label;
      }
      if (districtId !== undefined) {
        if (typeof districtId !== "string" || districtId.length > 20 ||
          !(await db.collection("districts").findOne(
            { code: districtId, isActive: true }, { projection: { _id: 1 } },
          )))
          throw { status: 400, error: "Unknown district." };
        filter.districtId = districtId;
      }

      const admin = req.actor?.role === "admin";
      const projection = {
        recipientName: 1, bloodGroup: 1, districtId: 1, locationType: 1,
        upazilaId: 1, cityCorporationId: 1, neededAt: 1, hospital: 1,
        status: 1, version: 1, createdAt: 1,
        ...(admin && {
          requesterName: 1,
          contactNumber: 1,
          assignedDonorId: 1,
          assignedDonorName: 1,
          assignedDonorEmail: 1,
          assignedDonorPhoneNumber: 1,
          assignedAt: 1,
        }),
      };
      const collection = db.collection("donationRequests");
      const [items, total] = await Promise.all([
        collection.find(filter, { projection }).sort({ createdAt: -1, _id: -1 })
          .skip((pageNumber - 1) * pageSizeValue).limit(pageSizeValue).toArray(),
        collection.countDocuments(filter),
      ]);
      const legacyIds = admin
        ? items
            .filter((row) => row.status === "inprogress" && row.assignedDonorId instanceof ObjectId)
            .filter((row) => !row.assignedDonorName || !row.assignedDonorEmail ||
              !Object.hasOwn(row, "assignedDonorPhoneNumber"))
            .map((row) => row.assignedDonorId as ObjectId)
        : [];
      const legacyUsers = legacyIds.length
        ? await db.collection("user").find(
            { _id: { $in: legacyIds } },
            { projection: { name: 1, email: 1, phoneNumber: 1 } },
          ).toArray()
        : [];
      const legacyById = new Map(
        legacyUsers
          .filter((row) => row._id instanceof ObjectId)
          .map((row) => [row._id.toHexString(), row]),
      );
      res.set("Cache-Control", "no-store").json({
        items: items.map((row) => ({
          ...publicRow(row),
          ...(admin && { requesterName: row.requesterName }),
          ...(admin && typeof row.contactNumber === "string" && { contactNumber: row.contactNumber }),
          ...(admin && row.status === "inprogress" && row.assignedDonorId instanceof ObjectId && {
            assignedDonorName:
              row.assignedDonorName ??
              legacyById.get(row.assignedDonorId.toHexString())?.name ??
              null,
            assignedDonorEmail:
              row.assignedDonorEmail ??
              legacyById.get(row.assignedDonorId.toHexString())?.email ??
              null,
            assignedDonorPhoneNumber: Object.hasOwn(row, "assignedDonorPhoneNumber")
              ? typeof row.assignedDonorPhoneNumber === "string"
                ? row.assignedDonorPhoneNumber
                : null
              : typeof legacyById.get(row.assignedDonorId.toHexString())?.phoneNumber === "string"
                ? legacyById.get(row.assignedDonorId.toHexString())?.phoneNumber
                : null,
          }),
        })),
        page: pageNumber,
        pageSize: pageSizeValue,
        total,
      });
    } catch (error) {
      safeError(res, error);
    }
  });

  router.get("/:id", async (req, res, next) => {
    if (req.headersDistinct.authorization) return guard(req, res, next);
    next();
  }, async (req, res) => {
    try {
      const _id = id(param(req.params.id));
      const row = await db.collection("donationRequests").findOne({ _id, deletedAt: null });
      if (!row) return res.status(404).json({ error: "Donation request not found." });
      const actor = req.actor;
      const owner = !!actor && row.requesterId?.equals(actor.id);
      const assigned = !!actor && row.assignedDonorId?.equals(actor.id);
      const admin = actor?.role === "admin";
      const publicPending = row.status === "pending" && row.visibility === "public";
      const canClaim = publicPending && !owner && !row.assignedDonorId &&
        row.neededAt > new Date() && (admin || actor?.role === "donor");
      res.set("Cache-Control", "no-store");
      if (!owner && !assigned && !admin && actor?.role !== "volunteer") {
        if (publicPending) return res.json({ ...publicRow(row), canClaim });
        return res.status(actor ? 403 : 401).json({ error: "Request unavailable." });
      }

      // Staff visibility alone never grants volunteer access to either identity.
      const canViewContact = owner || assigned || admin;
      let donor: Document | null = null;
      if ((owner || admin) && row.assignedDonorId instanceof ObjectId) {
        const hasPhoneSnapshot = Object.hasOwn(row, "assignedDonorPhoneNumber");
        if (
          !row.assignedDonorName ||
          !row.assignedDonorEmail ||
          !hasPhoneSnapshot
        ) {
          // Legacy assignments may resolve missing snapshots from their stored donor ID only.
          donor = await db.collection("user").findOne(
            { _id: row.assignedDonorId },
            { projection: { name: 1, email: 1, phoneNumber: 1, _id: 0 } },
          );
        }
        const donorPhoneNumber = hasPhoneSnapshot
          ? typeof row.assignedDonorPhoneNumber === "string"
            ? row.assignedDonorPhoneNumber
            : null
          : typeof donor?.phoneNumber === "string"
            ? donor.phoneNumber
            : null;
        if (donor) {
          donor = {
            name: row.assignedDonorName ?? donor.name,
            email: row.assignedDonorEmail ?? donor.email,
            phoneNumber: donorPhoneNumber,
          };
        } else if (hasPhoneSnapshot) {
          donor = {
            name: row.assignedDonorName,
            email: row.assignedDonorEmail,
            phoneNumber: donorPhoneNumber,
          };
        }
      }
      res.json({
        ...publicRow(row),
        canClaim,
        address: row.address,
        message: row.message,
        ...(canViewContact && {
          requesterName: row.requesterName,
          requesterEmail: row.requesterEmail,
          contactNumber: row.contactNumber,
          assignedDonorId: row.assignedDonorId?.toHexString() ?? null,
          ...((owner || admin) && row.assignedDonorId && {
            assignedDonorName: donor?.name ?? null,
            assignedDonorEmail: donor?.email ?? null,
            assignedDonorPhoneNumber: donor?.phoneNumber ?? null,
          }),
        }),
      });
    } catch (error) {
      if (typeof error === "object" && error) safeError(res, error);
      else throw error;
    }
  });

  router.delete("/:id", guard, authorize("donor", "admin"), async (req, res) => {
    try {
      if (!req.actor) return res.sendStatus(401);
      const _id = id(param(req.params.id));
      const expected = version(req);
      const row = await db.collection("donationRequests").findOne({ _id, deletedAt: null });
      if (!row) return res.status(404).json({ error: "Donation request not found." });
      if (row.version !== expected)
        return res.status(409).json({ error: "The request changed.", code: "STALE_REQUEST" });
      const actorId = new ObjectId(req.actor.id);
      const owner = row.requesterId instanceof ObjectId && row.requesterId.equals(actorId);
      if (req.actor.role !== "admin" && !owner)
        return res.status(403).json({ error: "Forbidden" });
      const filter: Document = { _id, version: expected, deletedAt: null };
      if (req.actor.role !== "admin") filter.requesterId = actorId;
      const now = new Date();
      const deleted = await db.collection("donationRequests").findOneAndUpdate(
        filter,
        {
          $set: {
            deletedAt: now,
            deletedBy: actorId,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { returnDocument: "after" },
      );
      if (!deleted)
        return res.status(409).json({ error: "The request changed.", code: "STALE_REQUEST" });
      res.status(200).json({
        id: deleted._id.toHexString(),
        deleted: true,
        version: deleted.version,
      });
    } catch (error) {
      if (typeof error === "object" && error) safeError(res, error);
      else throw error;
    }
  });

  router.patch("/:id", guard, authorize("donor", "admin"), parse, async (req, res) => {
    try {
      if (!req.actor) return res.sendStatus(401);
      const _id = id(param(req.params.id));
      const expected = version(req);
      const row = await db.collection("donationRequests").findOne({ _id, deletedAt: null });
      if (!row) return res.status(404).json({ error: "Donation request not found." });
      const owner = row.requesterId instanceof ObjectId && row.requesterId.equals(new ObjectId(req.actor.id));
      if (req.actor.role !== "admin" && !owner) return res.status(403).json({ error: "Forbidden" });
      if (row.status !== "pending") return res.status(409).json({ error: "Only pending requests can be edited." });
      if (row.version !== expected) return res.status(409).json({ error: "The request changed.", code: "STALE_REQUEST" });
      if (!req.body || Array.isArray(req.body) || !Object.keys(req.body).length)
        throw { status: 400, error: "Provide request fields to update." };
      const fields = await validatedFields(db, req.body, row);
      const now = new Date();
      const updated = await db.collection("donationRequests").findOneAndUpdate(
        { _id, status: "pending", requesterId: row.requesterId, deletedAt: null, version: expected },
        { $set: { ...fields, updatedAt: now, donationDate: req.body.donationDate ?? row.donationDate, donationTime: req.body.donationTime ?? row.donationTime }, $inc: { version: 1 } },
        { returnDocument: "after" },
      );
      if (!updated) return res.status(409).json({ error: "The request changed.", code: "STALE_REQUEST" });
      res.json({
        ...publicRow(updated),
        requesterName: updated.requesterName,
        ...(typeof updated.contactNumber === "string" ? { contactNumber: updated.contactNumber } : {}),
      });
    } catch (error) {
      if (typeof error === "object" && error) safeError(res, error);
      else throw error;
    }
  });

  router.post("/:id/confirm", guard, authorize("donor", "admin"), parse, async (req, res) => {
    try {
      if (!req.actor) return res.sendStatus(401);
      if (Object.keys(req.body ?? {}).length) throw { status: 400 };
      const _id = id(param(req.params.id));
      const expected = version(req);
      const actorId = new ObjectId(req.actor.id);
      const assignedDonorPhoneNumber = normalizeBangladeshPhone(req.actor.phoneNumber);
      const now = new Date();
      const claimed = await db.collection("donationRequests").findOneAndUpdate(
        {
          _id,
          status: "pending",
          visibility: "public",
          deletedAt: null,
          assignedDonorId: null,
          requesterId: { $ne: actorId },
          neededAt: { $gt: now },
          version: expected,
        },
        statusUpdate(
          {
            status: "inprogress",
            assignedDonorId: actorId,
            // Pipeline updates interpret strings starting with $ as field paths.
            assignedDonorName: { $literal: req.actor.name },
            assignedDonorEmail: { $literal: req.actor.email },
            assignedDonorPhoneNumber: { $literal: assignedDonorPhoneNumber ?? null },
            assignedAt: now,
            updatedAt: now,
          },
          { fromStatus: "pending", toStatus: "inprogress", changedAt: now, changedBy: actorId },
        ),
        { returnDocument: "after" },
      );
      if (!claimed) {
        const row = await db.collection("donationRequests").findOne({ _id, deletedAt: null });
        if (!row) return res.status(404).json({ error: "Donation request not found." });
        if (row.requesterId?.equals(actorId)) return res.status(403).json({ error: "You cannot claim your own request." });
        return res.status(409).json({ error: "This request is no longer available.", code: "CLAIM_CONFLICT" });
      }
      res.json({
        ...publicRow(claimed),
        status: "inprogress",
        ...(typeof claimed.contactNumber === "string" ? { contactNumber: claimed.contactNumber } : {}),
      });
    } catch (error) {
      if (typeof error === "object" && error) safeError(res, error);
      else throw error;
    }
  });

  router.patch("/:id/status", guard, authorize("donor", "admin", "volunteer"), parse, async (req, res) => {
    try {
      if (!req.actor) return res.sendStatus(401);
      const _id = id(param(req.params.id));
      const expected = version(req);
      const status = req.body?.status;
      if (status !== "done" && status !== "canceled")
        throw { status: 422, fields: { status: "Use done or canceled." } };
      if (req.body && Object.keys(req.body).some((key) => key !== "status"))
        throw { status: 400 };
      const row = await db.collection("donationRequests").findOne({ _id, deletedAt: null });
      if (!row) return res.status(404).json({ error: "Donation request not found." });
      if (row.version !== expected) return res.status(409).json({ error: "The request changed.", code: "STALE_REQUEST" });
      const actorId = new ObjectId(req.actor.id);
      const assigned = row.assignedDonorId instanceof ObjectId && row.assignedDonorId.equals(actorId);
      const requester = row.requesterId instanceof ObjectId && row.requesterId.equals(actorId);
      const staff = req.actor.role === "admin" || req.actor.role === "volunteer";
      if (row.status === "pending") {
        if (status !== "canceled")
          return res.status(409).json({ error: "Pending requests can only be canceled." });
        if (req.actor.role !== "admin" && !(req.actor.role === "donor" && requester))
          return res.status(403).json({ error: "Forbidden" });
      } else if (row.status === "inprogress") {
        if (!assigned && !requester && !staff) return res.status(403).json({ error: "Forbidden" });
      } else {
        return res.status(409).json({ error: "This request can no longer be changed." });
      }
      const now = new Date();
      const filter: Document = {
        _id,
        status: row.status,
        deletedAt: null,
        version: expected,
      };
      if (row.status === "pending" && req.actor.role !== "admin") {
        filter.requesterId = actorId;
      } else if (row.status === "inprogress" && !staff) {
        filter.$or = [{ requesterId: actorId }, { assignedDonorId: actorId }];
      }
      const updated = await db.collection("donationRequests").findOneAndUpdate(
        filter,
        statusUpdate(
          { status, resolvedAt: now, resolvedBy: actorId, updatedAt: now },
          { fromStatus: row.status, toStatus: status, changedAt: now, changedBy: actorId },
        ),
        { returnDocument: "after" },
      );
      if (!updated) return res.status(409).json({ error: "The request changed.", code: "STALE_REQUEST" });
      res.json({ ...publicRow(updated), status });
    } catch (error) {
      if (typeof error === "object" && error) safeError(res, error);
      else throw error;
    }
  });

  return router;
}
