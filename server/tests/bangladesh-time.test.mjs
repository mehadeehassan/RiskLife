/* global process */
import assert from "node:assert/strict";
import test from "node:test";
import {
  bangladeshLocalDateTimeToUtc,
  utcToBangladeshLocalDateTime,
} from "../src/modules/requests/bangladesh-time.ts";

test("Bangladesh local schedules convert to UTC across date boundaries", () => {
  process.env.TZ = "America/Los_Angeles";
  const schedules = [
    ["22:00", "2026-12-25T16:00:00.000Z"],
    ["00:00", "2026-12-24T18:00:00.000Z"],
    ["12:00", "2026-12-25T06:00:00.000Z"],
    ["09:30", "2026-12-25T03:30:00.000Z"],
  ];
  for (const [time, expected] of schedules)
    assert.equal(
      bangladeshLocalDateTimeToUtc("2026-12-25", time)?.toISOString(),
      expected,
    );
  assert.equal(bangladeshLocalDateTimeToUtc("2030-02-30", "12:00"), null);
});

test("UTC schedules convert back to Bangladesh date and time", () => {
  assert.deepEqual(
    utcToBangladeshLocalDateTime(new Date("2030-01-01T16:00:00.000Z")),
    { date: "2030-01-01", time: "22:00" },
  );
});
