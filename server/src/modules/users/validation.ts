import { readFileSync } from "node:fs";

// Both src and dist builds resolve the same data snapshot in the monorepo.
const data = new URL("../../../../client/src/data/", import.meta.url);
const groups: string[] = JSON.parse(readFileSync(new URL("blood-groups.json", data), "utf8"));
const areas: { id: string; districtId: string }[] = JSON.parse(
  readFileSync(new URL("upazilas.json", data), "utf8"),
);

export function validName(value: unknown): value is string {
  return (
    typeof value === "string" && !!value.trim() && value.length <= 100 && !/\p{Cc}/u.test(value)
  );
}

export function validGroup(value: unknown): value is string {
  return typeof value === "string" && groups.includes(value);
}

export function validArea(district: string, upazila: string) {
  return areas.some((area) => area.districtId === district && area.id === upazila);
}
