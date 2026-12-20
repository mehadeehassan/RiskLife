import districtData from "../data/districts.json" with { type: "json" };
import upazilaData from "../data/upazilas.json" with { type: "json" };

export type District = Readonly<{
  id: string;
  name: string;
  bnName: string;
}>;

export type Upazila = District & { readonly districtId: string };

function byName(a: District, b: District) {
  return a.name.localeCompare(b.name, "en");
}

const districts: readonly District[] = districtData.toSorted(byName);
const upazilas: readonly Upazila[] = upazilaData.toSorted(byName);

export function getDistricts(): readonly District[] {
  return districts;
}

export function getUpazilasByDistrict(districtId: string): readonly Upazila[] {
  return upazilas.filter((area) => area.districtId === districtId);
}

export function isValidLocation(districtId: string, upazilaId: string): boolean {
  return upazilas.some((area) => area.id === upazilaId && area.districtId === districtId);
}
