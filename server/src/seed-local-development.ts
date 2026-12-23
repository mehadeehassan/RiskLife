import { ObjectId, type Db, type Document } from "mongodb";
import { pathToFileURL } from "node:url";
import { createAuth } from "./auth/auth.ts";
import { readAuthEnv, readEnv } from "./config/env.ts";
import { createDatabase } from "./db/database.ts";
import { activeChoices } from "./modules/master-data/master-data.ts";

export const localSeedEmails = [
  "admin@gmail.com",
  "admin2@gmail.com",
  "admin3@gmail.com",
  "admin4@gmail.com",
  "admin5@gmail.com",
] as const;

const bloodGroups = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
const marker = "[LOCAL-DEV-SEED-2026-v1";
const syntheticPhone = "01300000000";

export function validateLocalSeedConfig(source: NodeJS.ProcessEnv, databaseName: string) {
  if (databaseName !== "risklife") throw new Error("Seed refused: database must be risklife.");
  if (source.NODE_ENV === "production" || source.VERCEL_ENV === "production" || source.VERCEL === "1")
    throw new Error("Seed refused in production or Vercel.");
  if (source.VERCEL_ENV && source.VERCEL_ENV !== "development")
    throw new Error("Seed refused outside local development.");
  const password = source.SEED_INITIAL_PASSWORD;
  if (!password || password.length < 8 || password.length > 128 || !password.trim())
    throw new Error("Seed refused: SEED_INITIAL_PASSWORD must be provided (8–128 characters).");
  return password;
}

function accountLocation(choices: Awaited<ReturnType<typeof activeChoices>>, index: number) {
  const districts = choices.districts.filter((district) =>
    choices.upazilas.some((area) => area.districtId === district.code),
  );
  const district = districts[index % districts.length];
  const upazila = choices.upazilas.find((area) => area.districtId === district?.code);
  if (!district || !upazila) throw new Error("Seed stopped: active location data is incomplete.");
  return { district, upazila };
}

export async function seedLocalData(
  db: Db,
  auth: ReturnType<typeof createAuth>,
  password: string,
  authOrigin: string,
) {
  const choices = await activeChoices(db);
  if (
    choices.bloodGroups.length < 8 ||
    choices.districts.length < 20 ||
    choices.upazilas.length < 20 ||
    bloodGroups.some((group) => !choices.bloodGroups.some((row) => row.label === group))
  )
    throw new Error("Seed refused: required active master data is incomplete.");

  const users = db.collection("user");
  const existing = await users.find({ email: { $in: [...localSeedEmails] } }).toArray();
  for (const row of existing) {
    if (row.role !== "donor" || row.status !== "active")
      throw new Error("Seed refused: a target email belongs to a non-default account.");
  }

  const userIds = new Map<string, ObjectId>();
  let usersCreated = 0;
  let usersSkipped = 0;
  for (const [index, email] of localSeedEmails.entries()) {
    let user: Document | null | undefined = existing.find((row) => row.email === email);
    if (!user) {
      const { district, upazila } = accountLocation(choices, index);
      const response = await auth.api.signUpEmail({
        body: {
          name: `Local Test Donor ${index + 1}`,
          email,
          password,
          bloodGroup: bloodGroups[index % bloodGroups.length],
          districtId: district.code,
          upazilaId: upazila.code,
        },
        headers: new Headers({ origin: authOrigin }),
        asResponse: true,
      });
      if (!response.ok) {
        const body: unknown = await response.clone().json().catch(() => null);
        const code = typeof body === "object" && body && "code" in body &&
          typeof body.code === "string" && /^[A-Z0-9_]{1,80}$/.test(body.code)
          ? body.code
          : "UNCLASSIFIED";
        throw new Error(`Seed stopped: Better Auth account creation returned HTTP ${response.status} (${code}).`);
      }
      user = await users.findOne({ email }, { projection: { _id: 1, role: 1, status: 1 } });
      if (!user || user.role !== "donor" || user.status !== "active")
        throw new Error("Seed stopped: account defaults were not donor/active.");
      if (user._id) await db.collection("session").deleteMany({ userId: user._id });
      usersCreated++;
    } else usersSkipped++;
    if (!(user._id instanceof ObjectId)) throw new Error("Seed stopped: account identity is invalid.");
    userIds.set(email, user._id);
  }

  const requests = db.collection("donationRequests");
  let requestsCreated = 0;
  let requestsSkipped = 0;
  for (const [accountIndex, email] of localSeedEmails.entries()) {
    const ownerId = userIds.get(email);
    if (!ownerId) throw new Error("Seed stopped: account ownership could not be resolved.");
    const owner = await users.findOne({ _id: ownerId }, { projection: { name: 1, email: 1 } });
    if (!owner) throw new Error("Seed stopped: account disappeared during request creation.");
    for (let requestIndex = 0; requestIndex < 4; requestIndex++) {
      const seedKey = `${marker}-${accountIndex + 1}-${requestIndex + 1}]`;
      const message = `${seedKey} Synthetic local dashboard fixture; not a real medical emergency.`;
      if (await requests.findOne({ requesterId: ownerId, message }, { projection: { _id: 1 } })) {
        requestsSkipped++;
        continue;
      }
      const location = accountLocation(choices, accountIndex * 4 + requestIndex);
      const createdAt = new Date();
      const neededAt = new Date(createdAt.getTime() + (8 + accountIndex * 4 + requestIndex) * 86400000);
      neededAt.setUTCHours(4, 0, 0, 0); // 10:00 Asia/Dhaka
      const donationDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(neededAt);
      await requests.insertOne({
        requesterId: ownerId,
        requesterName: owner.name,
        requesterEmail: owner.email,
        recipientName: `Local Test Recipient ${accountIndex + 1}-${requestIndex + 1}`,
        districtId: location.district.code,
        locationType: "upazila",
        upazilaId: location.upazila.code,
        cityCorporationId: null,
        hospital: `LOCAL TEST FIXTURE HOSPITAL ${accountIndex + 1}-${requestIndex + 1}`,
        address: `Private local dashboard fixture ${accountIndex + 1}-${requestIndex + 1}`,
        bloodGroup: bloodGroups[(accountIndex * 4 + requestIndex) % bloodGroups.length],
        donationDate,
        donationTime: "10:00",
        neededAt,
        message,
        contactNumber: syntheticPhone,
        status: "pending",
        visibility: "private",
        assignedDonorId: null,
        assignedAt: null,
        resolvedAt: null,
        resolvedBy: null,
        statusHistory: [{ fromStatus: null, toStatus: "pending", changedAt: createdAt, changedBy: ownerId }],
        deletedAt: null,
        version: 1,
        createdAt,
        updatedAt: createdAt,
      });
      requestsCreated++;
    }
  }
  return { usersCreated, usersSkipped, requestsCreated, requestsSkipped };
}

async function run() {
  const env = readEnv();
  const password = validateLocalSeedConfig(process.env, env.databaseName);
  const authSettings = readAuthEnv();
  if (!authSettings.issuer.startsWith("http://localhost:"))
    throw new Error("Seed refused outside local authentication configuration.");
  const pool = createDatabase(env);
  try {
    const db = await pool.connect();
    const result = await seedLocalData(db, createAuth(db, authSettings, env.clientOrigin), password, env.clientOrigin);
    const emailCount = await db.collection("user").countDocuments({ email: { $in: [...localSeedEmails] } });
    const requestCount = await db.collection("donationRequests").countDocuments({
      requesterEmail: { $in: [...localSeedEmails] },
      message: { $regex: /^\[LOCAL-DEV-SEED-2026-v1-/ },
    });
    console.log(JSON.stringify({ database: env.databaseName, accountCount: emailCount, seededRequestCount: requestCount, ...result }));
  } finally {
    await pool.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch(() => {
    console.error("Local development seed failed safely; credentials and database details are withheld.");
    process.exitCode = 1;
  });
}
