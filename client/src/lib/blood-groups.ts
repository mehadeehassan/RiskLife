import groups from "../data/blood-groups.json" with { type: "json" };

export type BloodGroup = `${"A" | "B" | "AB" | "O"}${"+" | "-"}`;
export const bloodGroups = groups as readonly BloodGroup[];
