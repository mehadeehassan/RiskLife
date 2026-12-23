/* global fetch, console */
import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import express from "express";
import { errorHandler } from "../src/middleware/error-handler.ts";
import { MongoRateLimitStore } from "../src/db/shared-state.ts";
import { donorsRouter, ensureDonorSearchIndex } from "../src/modules/uploads/users/donors.ts";

const groupRows = [
  { code: "A_POSITIVE", label: "A+", isActive: true },
  { code: "B_POSITIVE", label: "B+", isActive: true },
  { code: "A_NEGATIVE", label: "A-", isActive: false },
];
const districts = [
  { code: "1", isActive: true },
  { code: "2", isActive: true },
  { code: "3", isActive: false },
];
const upazilas = [
  { code: "11", districtId: "1", isActive: true },
  { code: "22", districtId: "2", isActive: true },
  { code: "33", districtId: "1", isActive: false },
];

function matches(row, filter) {
  return Object.entries(filter).every(([key, value]) => {
    if (key === "$or")
      return value.some((condition) =>
        Object.entries(condition).every(([field, expected]) => row[field] === expected),
      );
    return row[key] === value;
  });
}

function rateLimitCollection(rows = new Map()) {
  return {
    async findOneAndUpdate(filter, update, options = {}) {
      const current = rows.get(filter._id);
      if (!current && !options.upsert) return null;

      const before = current ? { ...current } : null;
      const fields = update?.[0]?.$set;
      assert(fields, "rate-limit fixture expects a MongoDB update pipeline");
      const next = current ? { ...current } : { _id: filter._id };
      if (fields.count?.$cond) {
        const expiresAtCondition = fields.expiresAt.$cond;
        const now = expiresAtCondition[0].$or[1].$lte[2];
        const expired = !(current?.expiresAt instanceof Date) || current.expiresAt <= now;
        next.count = expired ? 1 : (current.count ?? 0) + 1;
        next.expiresAt = expired ? expiresAtCondition[1] : current.expiresAt;
      } else if (fields.count?.$max) {
        next.count = Math.max(0, (current?.count ?? 0) - 1);
      } else {
        assert.fail("rate-limit fixture received an unsupported update pipeline");
      }

      rows.set(filter._id, next);
      const value = options.returnDocument === "after" ? { ...next } : before;
      if (options.includeResultMetadata)
        return { value, ok: 1, lastErrorObject: { n: 1, updatedExisting: Boolean(current) } };
      return value;
    },
  };
}

function createDb(users = []) {
  const calls = { filter: null, projection: null, index: null };
  const rateLimits = rateLimitCollection();
  const db = {
    collection(name) {
      if (name === "bloodGroups") {
        return { findOne: (filter) => groupRows.find((row) => matches(row, filter)) ?? null };
      }
      if (name === "districts") {
        return { findOne: (filter) => districts.find((row) => matches(row, filter)) ?? null };
      }
      if (name === "upazilas") {
        return { findOne: (filter) => upazilas.find((row) => matches(row, filter)) ?? null };
      }
      if (name === "rateLimits") return rateLimits;
      assert.equal(name, "user");
      return {
        createIndex: async (keys, options) => {
          calls.index = { keys, options };
          return options.name;
        },
        find(filter, options) {
          calls.filter = filter;
          calls.projection = options.projection;
          let offset = 0;
          let size = Infinity;
          let rows = users.filter((row) => matches(row, filter));
          const cursor = {
            sort(order) {
              assert.deepEqual(order, { name: 1, _id: 1 });
              rows.sort(
                (left, right) =>
                  left.name.localeCompare(right.name) || left._id.localeCompare(right._id),
              );
              return cursor;
            },
            skip(value) {
              offset = value;
              return cursor;
            },
            limit(value) {
              size = value;
              return cursor;
            },
            async toArray() {
              return rows.slice(offset, offset + size).map((row) =>
                Object.fromEntries(
                  Object.entries(options.projection)
                    .filter(([key, enabled]) => key !== "_id" && enabled === 1)
                    .map(([key]) => [key, row[key]]),
                ),
              );
            },
          };
          return cursor;
        },
        countDocuments: async (filter) => users.filter((row) => matches(row, filter)).length,
      };
    },
  };
  return { db, calls };
}

const donor = (overrides = {}) => ({
  _id: "donor-1",
  name: "Active donor",
  email: "private@example.invalid",
  image: null,
  phoneNumber: "01712345678",
  bloodGroup: "A+",
  districtId: "1",
  upazilaId: "11",
  role: "donor",
  status: "active",
  password: "private",
  ...overrides,
});

async function start(t, db) {
  const app = express();
  app.use("/api/donors", donorsRouter(db));
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  return `http://127.0.0.1:${server.address().port}/api/donors`;
}

test("public donor search returns exact active donor matches with a private-field-free projection", async (t) => {
  const { db, calls } = createDb([
    donor(),
    donor({ _id: "donor-2", name: "Another donor", upazilaId: "22" }),
    donor({ _id: "blocked", name: "Blocked donor", status: "blocked" }),
    donor({ _id: "volunteer", name: "Volunteer", role: "volunteer" }),
    donor({ _id: "admin", name: "Admin", role: "admin" }),
  ]);
  const url = await start(t, db);
  const response = await fetch(`${url}?bloodGroup=A%2B&districtId=1&upazilaId=11`);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.deepEqual(body, {
    items: [
      {
        name: "Active donor",
        image: null,
        bloodGroup: "A+",
        districtId: "1",
        upazilaId: "11",
      },
    ],
    page: 1,
    pageSize: 10,
    total: 1,
  });
  assert.deepEqual(calls.filter, {
    role: "donor",
    status: "active",
    bloodGroup: "A+",
    districtId: "1",
    upazilaId: "11",
  });
  assert.deepEqual(calls.projection, {
    _id: 0,
    name: 1,
    image: 1,
    bloodGroup: 1,
    districtId: 1,
    upazilaId: 1,
  });
  for (const privateKey of ["email", "phoneNumber", "role", "status", "id", "_id", "password"])
    assert(!JSON.stringify(body).includes(privateKey));
  assert.equal(
    (await fetch(`${url}?bloodGroup=B%2B&districtId=1&upazilaId=11`)).status,
    200,
  );
  assert.deepEqual(
    await (
      await fetch(`${url}?bloodGroup=B%2B&districtId=1&upazilaId=11`)
    ).json(),
    { items: [], page: 1, pageSize: 10, total: 0 },
  );
});

test("public donor search paginates matching records deterministically without gaps or duplicates", async (t) => {
  const matchingNames = Array.from({ length: 8 }, (_, index) =>
    `Donor ${String(index + 1).padStart(2, "0")}`,
  );
  const users = [
    ...matchingNames.map((name, index) =>
      donor({ _id: `matching-${index + 1}`, name }),
    ),
    donor({ _id: "other-group", name: "Other group", bloodGroup: "B+" }),
    donor({ _id: "other-district", name: "Other district", districtId: "2", upazilaId: "22" }),
    donor({ _id: "other-upazila", name: "Other upazila", upazilaId: "33" }),
    donor({ _id: "inactive", name: "Inactive", status: "blocked" }),
    donor({ _id: "non-donor", name: "Non-donor", role: "volunteer" }),
  ];
  const { db } = createDb(users);
  const url = await start(t, db);
  const pages = [];

  for (const page of [1, 2, 3]) {
    const response = await fetch(
      `${url}?bloodGroup=A%2B&districtId=1&upazilaId=11&page=${page}&pageSize=3`,
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.page, page);
    assert.equal(body.pageSize, 3);
    assert.equal(body.total, matchingNames.length);
    pages.push(body);
  }

  assert.deepEqual(pages.map(({ items }) => items.length), [3, 3, 2]);
  const returnedNames = pages.flatMap(({ items }) => items.map(({ name }) => name));
  assert.deepEqual(returnedNames, matchingNames);
  assert.equal(new Set(returnedNames).size, matchingNames.length);
  assert.deepEqual(
    await (
      await fetch(`${url}?bloodGroup=A%2B&districtId=1&upazilaId=11&page=2&pageSize=3`)
    ).json(),
    pages[1],
  );

  const beyondLastPage = await fetch(
    `${url}?bloodGroup=A%2B&districtId=1&upazilaId=11&page=4&pageSize=3`,
  );
  assert.deepEqual(await beyondLastPage.json(), {
    items: [],
    page: 4,
    pageSize: 3,
    total: matchingNames.length,
  });
});

test("public donor search requires valid active filters and rejects malformed queries", async (t) => {
  const { db } = createDb([donor()]);
  const url = await start(t, db);
  const cases = [
    ["districtId=1&upazilaId=11", 400],
    ["bloodGroup=A%2B&upazilaId=11", 400],
    ["bloodGroup=A%2B&districtId=1", 400],
    ["bloodGroup=unknown&districtId=1&upazilaId=11", 400],
    ["bloodGroup=A-&districtId=1&upazilaId=11", 400],
    ["bloodGroup=A%2B&districtId=9&upazilaId=11", 400],
    ["bloodGroup=A%2B&districtId=1&upazilaId=22", 400],
    ["bloodGroup=A%2B&districtId=1&upazilaId=33", 400],
    ["bloodGroup=A%2B&districtId=3&upazilaId=11", 400],
    ["bloodGroup=A%2B&districtId=1&upazilaId=11&debug=true", 400],
    ["bloodGroup=A%2B&districtId=1&upazilaId=11&page=0", 400],
    ["bloodGroup=A%2B&districtId=1&upazilaId=11&page=10001", 400],
    ["bloodGroup=A%2B&districtId=1&upazilaId=11&pageSize=0", 400],
    ["bloodGroup=A%2B&districtId=1&upazilaId=11&pageSize=51", 400],
    ["bloodGroup=A%2B&districtId=1&upazilaId=11&limit=3", 400],
    ["bloodGroup=A%2B&districtId=1&upazilaId=11&page=1&page=2", 400],
  ];
  for (const [query, status] of cases)
    assert.equal((await fetch(`${url}?${query}`)).status, status, query);
  assert.equal(
    (await fetch(`${url}?bloodGroup=A%2B&districtId=1&upazilaId=11`, {
      headers: { Authorization: "Bearer ignored-for-public-route" },
    })).status,
    200,
  );
});

test("public donor search index is deterministic and database errors are sanitized", async (t) => {
  const { db, calls } = createDb([donor()]);
  assert.equal(await ensureDonorSearchIndex(db), undefined);
  assert.deepEqual(calls.index, {
    keys: {
      role: 1,
      status: 1,
      bloodGroup: 1,
      districtId: 1,
      upazilaId: 1,
      name: 1,
      _id: 1,
    },
    options: { name: "active_donor_directory" },
  });

  const brokenDb = {
    collection(name) {
      if (name === "bloodGroups") return { findOne: async () => ({ label: "A+" }) };
      if (name === "districts" || name === "upazilas")
        return { findOne: async () => ({ _id: "active" }) };
      if (name === "rateLimits") return rateLimitCollection();
      return {
        find: () => ({
          sort() {
            return this;
          },
          skip() {
            return this;
          },
          limit() {
            return this;
          },
          toArray: async () => {
            throw new Error("private database connection detail");
          },
        }),
        countDocuments: async () => 0,
      };
    },
  };
  const url = await start(t, brokenDb);
  const originalError = console.error;
  console.error = () => {};
  try {
    const response = await fetch(`${url}?bloodGroup=A%2B&districtId=1&upazilaId=11`);
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "Internal Server Error" });
  } finally {
    console.error = originalError;
  }
});

test("public donor search is limited to 30 requests per minute per IP", async (t) => {
  const { db } = createDb([donor()]);
  const url = await start(t, db);
  const searchUrl = `${url}?bloodGroup=A%2B&districtId=1&upazilaId=11`;
  for (let attempt = 0; attempt < 30; attempt++)
    assert.equal((await fetch(searchUrl)).status, 200);
  const limited = await fetch(searchUrl);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("cache-control"), "no-store");
  assert.deepEqual(await limited.json(), {
    error: "Too many donor searches. Try again shortly.",
  });
});

test("donor limiter fixture preserves atomic counters across collection access", async () => {
  const { db } = createDb();
  assert.strictEqual(db.collection("rateLimits"), db.collection("rateLimits"));
  const store = new MongoRateLimitStore(db, "fixture-counter");
  store.init({ windowMs: 60_000 });
  const counts = await Promise.all([
    store.increment("same-client"),
    store.increment("same-client"),
    store.increment("same-client"),
  ]);
  assert.deepEqual(counts.map(({ totalHits }) => totalHits), [1, 2, 3]);
});
