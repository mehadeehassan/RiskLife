/* global process */
import assert from "node:assert/strict";
import test from "node:test";
import {
  bangladeshLocalDateTimeToUtc,
  utcToBangladeshLocalDateTime,
} from "../src/modules/requests/bangladesh-time.ts";

test("Bangladesh local schedules convert to UTC across date boundaries", () => {
  process.env.TZ = "America/Los_Angeles";

  assert.equal(
    bangladeshLocalDateTimeToUtc("2030-01-01", "22:00")?.toISOString(),
    "2030-01-01T16:00:00.000Z",
  );
  assert.equal(
    bangladeshLocalDateTimeToUtc("2030-01-01", "00:05")?.toISOString(),
    "2029-12-31T18:05:00.000Z",
  );
  assert.equal(bangladeshLocalDateTimeToUtc("2030-02-30", "12:00"), null);
});

test("UTC schedules convert back to Bangladesh date and time", () => {
  assert.deepEqual(
    utcToBangladeshLocalDateTime(new Date("2030-01-01T16:00:00.000Z")),
    { date: "2030-01-01", time: "22:00" },
  );
});
