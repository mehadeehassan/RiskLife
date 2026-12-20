import assert from "node:assert/strict";
import test from "node:test";
import source from "../src/data/upazilas.json" with { type: "json" };
import { bloodGroups } from "../src/lib/blood-groups.ts";
import { getDistricts, getUpazilasByDistrict, isValidLocation } from "../src/lib/locations.ts";

test("the snapshot has 64 bilingual districts and 495 distinct upazilas", () => {
  const districts = getDistricts();
  assert.equal(districts.length, 64);
  assert.equal(new Set(districts.map((item) => item.id)).size, 64);
  assert.equal(source.length, 495);
  assert.equal(new Set(source.map((item) => item.id)).size, 495);
  for (const item of [...districts, ...source]) {
    assert.match(item.id, /^\d+$/);
    assert.match(item.name, /[A-Za-z]/);
    assert.match(item.bnName, /\p{Script=Bengali}/u);
    assert.equal(item.bnName, item.bnName.trim());
  }
});

test("every lookup returns exactly its district's children, without orphans", () => {
  let total = 0;
  for (const district of getDistricts()) {
    const children = getUpazilasByDistrict(district.id);
    assert.ok(children.length > 0);
    const ids = children.map((item) => item.id);
    const expected = source.filter((item) => item.districtId === district.id);
    assert.deepEqual(ids.sort(), expected.map((item) => item.id).sort());
    assert.equal(new Set(children.map((item) => item.name)).size, children.length);
    for (const area of source) {
      assert.equal(isValidLocation(district.id, area.id), area.districtId === district.id);
    }
    total += children.length;
  }
  assert.equal(total, source.length);
});

test("Dhaka includes Savar, changing districts invalidates it, unknown IDs are safe", () => {
  assert.equal(getDistricts().find((area) => area.id === "47")?.bnName, "ঢাকা");
  const dhaka = getUpazilasByDistrict("47");
  assert.equal(dhaka.length, 5);
  assert.equal(dhaka.find((area) => area.id === "365")?.name, "Savar");
  assert.equal(isValidLocation("1", "365"), false);
  assert.equal(isValidLocation("47", ""), false);
  assert.deepEqual(getUpazilasByDistrict("unknown"), []);
});

test("all eight blood groups are available", () => {
  assert.deepEqual(bloodGroups, ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]);
});
