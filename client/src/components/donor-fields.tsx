"use client";

import { useState } from "react";
import { NativeSelect } from "@/components/ui/fields";
import { bloodGroups } from "@/lib/blood-groups";
import type { Actor } from "@/lib/identity";
import { getDistricts, getUpazilasByDistrict } from "@/lib/locations";

const label = "grid min-w-0 gap-1.5 text-sm font-semibold [&_select]:font-normal";

export function DonorFields({ user }: { user?: Actor }) {
  const [district, setDistrict] = useState(user?.districtId ?? "");
  return (
    <>
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">Blood group</legend>
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
          {bloodGroups.map((group) => (
            <label
              key={group}
              className="relative flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-input text-sm font-semibold has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary"
            >
              <input
                className="absolute inset-0 size-full cursor-pointer opacity-0"
                type="radio"
                name="bloodGroup"
                defaultChecked={group === user?.bloodGroup}
                value={group}
                required
              />
              {group}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={label}>
          District
          <NativeSelect
            name="districtId"
            required
            value={district}
            onChange={(e) => setDistrict(e.target.value)}
          >
            <option value="">Select district</option>
            {getDistricts().map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className={label}>
          Upazila
          <NativeSelect
            key={district}
            name="upazilaId"
            required
            disabled={!district}
            defaultValue={district === user?.districtId ? (user?.upazilaId ?? "") : ""}
          >
            <option value="">Select upazila</option>
            {getUpazilasByDistrict(district).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </NativeSelect>
        </label>
      </div>
    </>
  );
}
