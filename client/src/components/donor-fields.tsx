"use client";

import type { Choices } from "@/lib/master-data";

import { useState } from "react";
import { DropdownSelect } from "@/components/ui/fields";
import type { Actor } from "@/lib/identity";

const label = "grid min-w-0 gap-1.5 text-sm font-semibold [&_select]:font-normal";

export function DonorFields({ user, data }: { user?: Actor; data: Choices }) {
  const [district, setDistrict] = useState(
    data.districts.find((d) => d.code === user?.districtId)?.code ?? "",
  );
  return (
    <>
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">Blood group</legend>
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
          {data.bloodGroups.map(({ label: group }) => (
            <label
              key={group}
              className="relative flex min-h-11 cursor-pointer items-center justify-center rounded-full border border-input text-sm font-semibold has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary"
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
        <label className={label} htmlFor="district-trigger">
          District
          <DropdownSelect
            name="districtId"
            id="district-trigger"
            aria-label="District"
            required
            value={district}
            onChange={(e) => setDistrict(e.target.value)}
          >
            <option value="">Select district</option>
            {data.districts.map((d) => (
              <option key={d.code} value={d.code}>
                {d.name}
              </option>
            ))}
          </DropdownSelect>
        </label>
        <label className={label} htmlFor="upazila-trigger">
          Upazila
          <DropdownSelect
            key={district}
            name="upazilaId"
            id="upazila-trigger"
            aria-label="Upazila"
            required
            disabled={!district}
            defaultValue={district === user?.districtId ? (user?.upazilaId ?? "") : ""}
          >
            <option value="">Select upazila</option>
            {data.upazilas
              .filter((a) => a.districtId === district)
              .map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name}
                </option>
              ))}
          </DropdownSelect>
        </label>
      </div>
    </>
  );
}
