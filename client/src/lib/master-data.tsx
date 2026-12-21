"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { apiBase } from "./identity";

type Place = { code: string; name: string; nameBn: string };
export type RequestLocationType = "upazila" | "cityCorporation";
export type Choices = {
  bloodGroups: { code: string; label: string }[];
  districts: Place[];
  upazilas: (Place & { districtId: string })[];
  cityCorporations: (Place & { districtId: string })[];
};

export function isValidLocation(data: Choices, districtId: string, upazilaId: string) {
  return data.upazilas.some((a) => a.districtId === districtId && a.code === upazilaId);
}

export function isValidRequestLocation(
  data: Choices,
  districtId: string,
  locationType: string,
  upazilaId: string,
  cityCorporationId: string,
) {
  if (locationType === "upazila") return isValidLocation(data, districtId, upazilaId);
  return (
    locationType === "cityCorporation" &&
    data.cityCorporations.some(
      (area) => area.districtId === districtId && area.code === cityCorporationId,
    )
  );
}

let pending: Promise<Choices> | undefined;
async function read(retry: boolean) {
  const response = await fetch(apiBase + "/master-data", {
    credentials: "omit",
    redirect: "error",
    cache: retry ? "reload" : "default",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error();
  const data: Choices = await response.json();
  if (
    ![data.bloodGroups, data.districts, data.upazilas, data.cityCorporations].every(
      (rows) => Array.isArray(rows) && rows.length,
    )
  )
    throw new Error();
  return data;
}

export function useMasterData() {
  const [data, setData] = useState<Choices | null>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    // Share concurrent reads. Freshness across pages is bounded by the API cache header.
    pending ??= read(attempt > 0).finally(() => {
      pending = undefined;
    });
    pending.then(
      (value) => {
        if (active) setData(value);
      },
      () => {
        if (active) setData(null);
      },
    );
    return () => {
      active = false;
    };
  }, [attempt]);
  const notice = data ? null : data === undefined ? (
    <p role="status" className="py-4">
      Loading blood groups and locations…
    </p>
  ) : (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-xl bg-card p-4 text-foreground"
    >
      Couldn’t load blood groups and locations.
      <Button
        variant="outline"
        onClick={() => {
          setData(undefined);
          setAttempt(attempt + 1);
        }}
      >
        Retry
      </Button>
    </div>
  );
  return { data, notice };
}
