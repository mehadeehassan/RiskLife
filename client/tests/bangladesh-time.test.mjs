/* global process */
import assert from "node:assert/strict";
import test from "node:test";
import {
  bangladeshLocalDateTimeFromIso,
  bangladeshLocalDateTimeToIso,
  formatBangladeshDateLabel,
  formatBangladeshDateTime,
} from "../src/lib/bangladesh-time.ts";

test("Bangladesh local schedules convert to UTC independently of the host timezone", () => {
  process.env.TZ = "America/Los_Angeles";

  assert.equal(
    bangladeshLocalDateTimeToIso("2030-01-01", "22:00"),
    "2030-01-01T16:00:00.000Z",
  );
  assert.equal(
    bangladeshLocalDateTimeToIso("2030-01-01", "00:05"),
    "2029-12-31T18:05:00.000Z",
  );
  assert.equal(bangladeshLocalDateTimeToIso("2030-02-30", "12:00"), null);
  assert.equal(bangladeshLocalDateTimeToIso("2030-01-01", "24:00"), null);
});

test("UTC instants return BDT input values and 12-hour display text", () => {
  assert.deepEqual(
    bangladeshLocalDateTimeFromIso("2030-01-01T16:00:00.000Z"),
    { date: "2030-01-01", time: "22:00" },
  );
  assert.equal(
    formatBangladeshDateTime("2030-01-01T16:00:00.000Z"),
    "1 Jan 2030, 10:00 PM Bangladesh time",
  );
  assert.equal(formatBangladeshDateLabel("2030-01-01"), "1 Jan");
  assert.equal(formatBangladeshDateLabel("2030-02-30"), null);
  assert.equal(formatBangladeshDateTime("invalid"), null);
});
