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
  const schedules = [
    ["22:00", "2026-12-25T16:00:00.000Z"],
    ["00:00", "2026-12-24T18:00:00.000Z"],
    ["12:00", "2026-12-25T06:00:00.000Z"],
    ["09:30", "2026-12-25T03:30:00.000Z"],
  ];
  for (const timezone of ["Asia/Dhaka", "UTC", "America/New_York"]) {
    process.env.TZ = timezone;
    for (const [time, expected] of schedules)
      assert.equal(
        bangladeshLocalDateTimeToIso("2026-12-25", time),
        expected,
        timezone + " " + time,
      );
  }
  assert.equal(bangladeshLocalDateTimeToIso("2030-02-30", "12:00"), null);
  assert.equal(bangladeshLocalDateTimeToIso("2030-01-01", "24:00"), null);
  assert.equal(bangladeshLocalDateTimeToIso("", "12:00"), null);
});

test("UTC instants return BDT input values and 12-hour display text", () => {
  assert.deepEqual(
    bangladeshLocalDateTimeFromIso("2026-12-25T16:00:00.000Z"),
    { date: "2026-12-25", time: "22:00" },
  );
  assert.equal(
    formatBangladeshDateTime("2026-12-25T16:00:00.000Z"),
    "25 Dec 2026, 10:00 PM Bangladesh time",
  );
  assert.equal(formatBangladeshDateLabel("2030-01-01"), "1 Jan");
  assert.equal(formatBangladeshDateLabel("2030-02-30"), null);
  assert.equal(formatBangladeshDateTime("invalid"), null);
});
