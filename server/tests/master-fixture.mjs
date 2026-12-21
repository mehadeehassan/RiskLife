// Minimal active and inactive records for offline route tests.
export const fixtureDb = {
  collection(name) {
    const rows = {
      bloodGroups: ["A+", "AB+", "O+", "B-"]
        .map((label, i) => ({ label, code: "test" + i, sortOrder: i, isActive: true }))
        .concat({ label: "A-", code: "off", isActive: false }),
      districts: [
        { code: "1", isActive: true },
        { code: "2", isActive: false },
        { code: "3", isActive: true },
      ],
      upazilas: [
        { code: "1", districtId: "1", isActive: true },
        { code: "2", districtId: "1", isActive: false },
        { code: "3", districtId: "2", isActive: true },
      ],
      cityCorporations: [
        {
          code: "1",
          districtId: "1",
          name: "Cumilla City Corporation",
          nameBn: "কুমিল্লা সিটি কর্পোরেশন",
          isActive: true,
        },
      ],
    }[name];
    function matching(query) {
      return rows.filter((r) =>
        Object.entries(query).every(([key, v]) => {
          if (key === "$or")
            return v.some((condition) =>
              Object.entries(condition).every(([childKey, childValue]) => r[childKey] === childValue),
            );
          return v?.$in ? v.$in.includes(r[key]) : r[key] === v;
        }),
      );
    }
    return {
      findOne: (query) => matching(query)[0],
      find: (query) => ({ sort: () => ({ toArray: () => matching(query) }) }),
    };
  },
};
