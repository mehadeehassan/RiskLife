import { Router, json, type RequestHandler, type Response } from "express";
import { MongoServerError, ObjectId, type ClientSession, type Db, type Document } from "mongodb";
import { authorize } from "../../../middleware/auth.ts";
import { roles, type Role } from "../../../auth/auth.ts";

const controlId = "role-status";
const queryKeys = new Set(["page", "pageSize", "status"]);
const objectIdPattern = /^[a-f\d]{24}$/i;
const pagePattern = /^[1-9]\d*$/;
const userProjection = {
  _id: 1,
  name: 1,
  email: 1,
  image: 1,
  role: 1,
  status: 1,
  createdAt: 1,
};
type AdminControl = Document & { _id: string };

function controlCollection(db: Db) {
  return db.collection<AdminControl>("adminControl");
}

class AdminOperationError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function pageValue(value: unknown, fallback: number, maximum: number) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !pagePattern.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= maximum ? parsed : null;
}

function safeUser(row: Document) {
  if (
    !(row._id instanceof ObjectId) ||
    typeof row.name !== "string" ||
    typeof row.email !== "string" ||
    !roles.includes(row.role) ||
    (row.status !== "active" && row.status !== "blocked") ||
    (row.image !== undefined && row.image !== null && typeof row.image !== "string")
  )
    throw new Error("Invalid user record in management query.");
  return {
    id: row._id.toHexString(),
    name: row.name,
    email: row.email,
    image: row.image ?? null,
    role: row.role,
    status: row.status,
  };
}

async function ensureControlDocument(db: Db) {
  try {
    await controlCollection(db).updateOne(
      { _id: controlId },
      { $setOnInsert: { revision: 0, createdAt: new Date() } },
      { upsert: true },
    );
  } catch (error) {
    if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
    const control = await db
      .collection<AdminControl>("adminControl")
      .findOne({ _id: controlId }, { projection: { _id: 1 } });
    if (!control) throw error;
  }
}

export async function ensureAdminControl(db: Db) {
  await ensureControlDocument(db);
}

export async function ensureUserManagementIndexes(db: Db) {
  const users = db.collection("user");
  await users.createIndex(
    { status: 1, createdAt: -1, _id: -1 },
    { name: "admin_users_status_created" },
  );
  await users.createIndex(
    { createdAt: -1, _id: -1 },
    { name: "admin_users_created" },
  );
}

async function withAdminLock<T>(
  db: Db,
  action: (session: ClientSession) => Promise<T>,
): Promise<T> {
  const session = db.client.startSession();
  try {
    return await session.withTransaction(
      async () => {
        const control = await controlCollection(db).findOneAndUpdate(
          { _id: controlId },
          { $inc: { revision: 1 } },
          { session, returnDocument: "after", projection: { _id: 1 } },
        );
        if (!control) throw new Error("Admin control record is not initialized.");
        return action(session);
      },
      {
        readConcern: { level: "snapshot" },
        writeConcern: { w: "majority" },
        readPreference: "primary",
      },
    );
  } finally {
    await session.endSession();
  }
}

async function withActiveAdmin<T>(
  db: Db,
  actorId: string,
  action: (session: ClientSession) => Promise<T>,
) {
  return withAdminLock(db, async (session) => {
    const actor = await db.collection("user").findOne(
      { _id: new ObjectId(actorId), role: "admin", status: "active" },
      { session, projection: { _id: 1 } },
    );
    if (!actor) throw new AdminOperationError(403, "Forbidden");
    return action(session);
  });
}

function handleAdminError(error: unknown, res: Response) {
  if (!(error instanceof AdminOperationError)) throw error;
  return res.status(error.status).json({ error: error.message });
}

function parseTargetId(value: unknown) {
  if (typeof value !== "string" || !objectIdPattern.test(value))
    throw new AdminOperationError(400, "Invalid user ID.");
  return new ObjectId(value);
}

function isRole(value: unknown): value is Role {
  return typeof value === "string" && roles.some((role) => role === value);
}

function roleChangeAllowed(current: Role, next: Role) {
  return current !== next;
}

export async function bootstrapFirstAdmin(db: Db, userId: string, email: string) {
  if (!objectIdPattern.test(userId) || typeof email !== "string" || !email || email.length > 254)
    throw new AdminOperationError(400, "Provide the exact user ID and normalized email.");
  if (email !== email.trim().toLowerCase() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    throw new AdminOperationError(400, "Provide the exact user ID and normalized email.");

  const id = new ObjectId(userId);
  await ensureControlDocument(db);
  return withAdminLock(db, async (session) => {
    const control = await controlCollection(db).findOne(
      { _id: controlId, firstAdminCompletedAt: { $exists: true } },
      { session, projection: { _id: 1 } },
    );
    if (control) throw new AdminOperationError(409, "First administrator is already set.");

    const adminCount = await db.collection("user").countDocuments(
      { role: "admin" },
      { session },
    );
    if (adminCount !== 0)
      throw new AdminOperationError(409, "An administrator already exists.");

    const candidate = await db.collection("user").findOne(
      { _id: id, email, role: "donor", status: "active" },
      { session, projection: { _id: 1 } },
    );
    if (!candidate) throw new AdminOperationError(409, "The selected active donor is unavailable.");

    const now = new Date();
    const promoted = await db.collection("user").updateOne(
      { _id: id, email, role: "donor", status: "active" },
      { $set: { role: "admin", updatedAt: now } },
      { session },
    );
    if (promoted.modifiedCount !== 1)
      throw new AdminOperationError(409, "The selected account changed; verify it and retry.");

    const recorded = await controlCollection(db).updateOne(
      { _id: controlId, firstAdminCompletedAt: { $exists: false } },
      {
        $set: { firstAdminUserId: id, firstAdminCompletedAt: now },
        $inc: { revision: 1 },
      },
      { session },
    );
    if (recorded.modifiedCount !== 1)
      throw new AdminOperationError(409, "First administrator is already set.");

    await db.collection("session").deleteMany({ userId: id }, { session });
    return { id: id.toHexString(), role: "admin", status: "active", completedAt: now };
  });
}

export function userManagementRouter(db: Db, guard: RequestHandler) {
  const router = Router();
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  router.get("/", guard, authorize("admin"), async (req, res) => {
    const query = req.query;
    if (Object.keys(query).some((key) => !queryKeys.has(key)))
      return res.status(400).json({ error: "Invalid user query." });

    const page = pageValue(query.page, 1, 10_000);
    const pageSize = pageValue(query.pageSize, 10, 50);
    const status = query.status;
    if (
      page === null ||
      pageSize === null ||
      (status !== undefined && status !== "active" && status !== "blocked")
    )
      return res.status(400).json({ error: "Invalid user query." });

    const filter = status === undefined ? {} : { status };
    const [rows, total, activeAdminCount] = await Promise.all([
      db
        .collection("user")
        .find(filter, { projection: userProjection })
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .toArray(),
      db.collection("user").countDocuments(filter),
      db.collection("user").countDocuments({ role: "admin", status: "active" }),
    ]);
    return res.json({ items: rows.map(safeUser), page, pageSize, total, activeAdminCount });
  });

  router.patch(
    "/:id/role",
    guard,
    authorize("admin"),
    json({ limit: "32kb", inflate: false }),
    async (req, res) => {
      const { actor } = req;
      if (!actor) return res.status(401).json({ error: "Unauthorized" });
      if (
        Object.keys(req.query).length ||
        !req.body ||
        Array.isArray(req.body) ||
        Object.keys(req.body).length !== 1 ||
        !Object.hasOwn(req.body, "role")
      )
        return res.status(400).json({ error: "Provide only a valid role." });
      const role = req.body.role;
      if (!isRole(role))
        return res.status(400).json({ error: "Provide only a valid role." });

      try {
        const id = parseTargetId(req.params.id);
        if (id.toHexString() === actor.id)
          throw new AdminOperationError(403, "You cannot change your own role.");
        const result = await withActiveAdmin(db, actor.id, async (session) => {
          const users = db.collection("user");
          const target = await users.findOne(
            { _id: id },
            { session, projection: { _id: 1, role: 1, status: 1 } },
          );
          if (!target) throw new AdminOperationError(404, "User not found.");
          if (target.status !== "active" || !roles.includes(target.role) ||
            !roleChangeAllowed(target.role, role))
            throw new AdminOperationError(409, "This role transition is not allowed.");

          if (target.role === "admin" && role !== "admin") {
            const activeAdmins = await users.countDocuments(
              { role: "admin", status: "active" },
              { session },
            );
            if (activeAdmins <= 1)
              throw new AdminOperationError(409, "The last active administrator cannot be demoted.");
          }

          const changed = await users.updateOne(
            { _id: id, role: target.role, status: "active" },
            { $set: { role, updatedAt: new Date() } },
            { session },
          );
          if (changed.modifiedCount !== 1)
            throw new AdminOperationError(409, "The account changed; refresh and try again.");
          const updated = await users.findOne({ _id: id }, { session, projection: userProjection });
          if (!updated) throw new Error("Updated user could not be read.");
          const activeAdminCount = await users.countDocuments(
            { role: "admin", status: "active" },
            { session },
          );
          return { ...safeUser(updated), activeAdminCount };
        });
        return res.json(result);
      } catch (error) {
        return handleAdminError(error, res);
      }
    },
  );

  router.patch(
    "/:id/status",
    guard,
    authorize("admin"),
    json({ limit: "32kb", inflate: false }),
    async (req, res) => {
      const { actor } = req;
      if (!actor) return res.status(401).json({ error: "Unauthorized" });
      if (
        Object.keys(req.query).length ||
        !req.body ||
        Array.isArray(req.body) ||
        Object.keys(req.body).length !== 1 ||
        !Object.hasOwn(req.body, "status")
      )
        return res.status(400).json({ error: "Provide only a valid account status." });
      const status = req.body.status;
      if (status !== "active" && status !== "blocked")
        return res.status(400).json({ error: "Provide only a valid account status." });

      try {
        const id = parseTargetId(req.params.id);
        if (id.toHexString() === actor.id)
          throw new AdminOperationError(403, "You cannot change your own account status.");
        const result = await withActiveAdmin(db, actor.id, async (session) => {
          const users = db.collection("user");
          const target = await users.findOne(
            { _id: id },
            { session, projection: { _id: 1, role: 1, status: 1 } },
          );
          if (!target) throw new AdminOperationError(404, "User not found.");
          if (!roles.includes(target.role) || target.status === status)
            throw new AdminOperationError(409, "This account status change is not allowed.");
          if (status === "blocked" && target.status !== "active")
            throw new AdminOperationError(409, "Only active accounts can be blocked.");

          if (status === "blocked" && target.role === "admin") {
            const activeAdmins = await users.countDocuments(
              { role: "admin", status: "active" },
              { session },
            );
            if (activeAdmins <= 1)
              throw new AdminOperationError(409, "The last active administrator cannot be blocked.");
          }

          const changed = await users.updateOne(
            { _id: id, role: target.role, status: target.status },
            { $set: { status, updatedAt: new Date() } },
            { session },
          );
          if (changed.modifiedCount !== 1)
            throw new AdminOperationError(409, "The account changed; refresh and try again.");
          if (status === "blocked")
            await db.collection("session").deleteMany({ userId: id }, { session });

          const updated = await users.findOne({ _id: id }, { session, projection: userProjection });
          if (!updated) throw new Error("Updated user could not be read.");
          const activeAdminCount = await users.countDocuments(
            { role: "admin", status: "active" },
            { session },
          );
          return { ...safeUser(updated), activeAdminCount };
        });
        return res.json(result);
      } catch (error) {
        return handleAdminError(error, res);
      }
    },
  );

  return router;
}
