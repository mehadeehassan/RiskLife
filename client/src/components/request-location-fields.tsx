"use client";

import { DropdownSelect, NativeSelect } from "@/components/ui/fields";
import type { Choices, RequestLocationType } from "@/lib/master-data";

export type RequestLocationValue = {
  districtId: string;
  locationType: RequestLocationType;
  upazilaId: string;
  cityCorporationId: string;
};

export function RequestLocationFields({
  data,
  value,
  onChange,
  disabled = false,
}: {
  data: Choices;
  value: RequestLocationValue;
  onChange: (value: RequestLocationValue) => void;
  disabled?: boolean;
}) {
  const cityCorporations = data.cityCorporations.filter(
    (area) => area.districtId === value.districtId,
  );
  const areas =
    value.locationType === "upazila"
      ? data.upazilas.filter((area) => area.districtId === value.districtId)
      : cityCorporations;
  const areaId =
    value.locationType === "upazila" ? value.upazilaId : value.cityCorporationId;
  const areaName =
    value.locationType === "upazila" ? "Upazila" : "City corporation";

  return (
    <>
      <label className="grid gap-1.5 text-sm font-semibold" htmlFor="district-trigger">
        District
        <DropdownSelect
          name="districtId"
          id="district-trigger"
          aria-label="District"
          required
          value={value.districtId}
          disabled={disabled}
          onChange={(event) =>
            onChange({
              districtId: event.target.value,
              locationType: "upazila",
              upazilaId: "",
              cityCorporationId: "",
            })
          }
        >
          <option value="">Select district</option>
          {data.districts.map((district) => (
            <option key={district.code} value={district.code}>
              {district.name}
            </option>
          ))}
        </DropdownSelect>
      </label>
      <label className="grid gap-1.5 text-sm font-semibold" htmlFor="area-trigger">
        Location type
        <NativeSelect
          name="locationType"
          required
          value={value.locationType}
          disabled={disabled || !value.districtId}
          onChange={(event) => {
            const locationType =
              event.target.value === "cityCorporation" ? "cityCorporation" : "upazila";
            onChange({ ...value, locationType, upazilaId: "", cityCorporationId: "" });
          }}
        >
          <option value="upazila">Upazila</option>
          {cityCorporations.length > 0 && (
            <option value="cityCorporation">City corporation</option>
          )}
        </NativeSelect>
      </label>
      <label className="grid gap-1.5 text-sm font-semibold">
        {areaName}
        <DropdownSelect
          name={value.locationType === "upazila" ? "upazilaId" : "cityCorporationId"}
          id="area-trigger"
          aria-label={areaName}
          required
          value={areaId}
          disabled={disabled || !value.districtId || areas.length === 0}
          onChange={(event) =>
            onChange({
              ...value,
              upazilaId: value.locationType === "upazila" ? event.target.value : "",
              cityCorporationId:
                value.locationType === "cityCorporation" ? event.target.value : "",
            })
          }
        >
          <option value="">
            {areas.length ? `Select ${areaName.toLowerCase()}` : `No ${areaName.toLowerCase()}s available`}
          </option>
          {areas.map((area) => (
            <option key={area.code} value={area.code}>
              {area.name}
            </option>
          ))}
        </DropdownSelect>
      </label>
      <input
        type="hidden"
        name={value.locationType === "upazila" ? "cityCorporationId" : "upazilaId"}
        value=""
      />
    </>
  );
}
