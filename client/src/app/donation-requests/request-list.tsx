"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CalendarDays, MapPin } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/fields";
import { useMasterData, type RequestLocationType } from "@/lib/master-data";
import { apiBase } from "@/lib/identity";
import type { DonationRequest } from "@/lib/donation-requests";

export function DonationRequestList() {
  const { data, notice } = useMasterData();
  const [items, setItems] = useState<DonationRequest[] | null>();
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState(1);
  const [bloodGroup, setBloodGroup] = useState("");
  const [districtId, setDistrictId] = useState("");
  const [locationType, setLocationType] = useState<"" | RequestLocationType>("");
  const [upazilaId, setUpazilaId] = useState("");
  const [cityCorporationId, setCityCorporationId] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setItems(undefined);
      const params = new URLSearchParams({ page: String(page), pageSize: "10" });
      if (bloodGroup) params.set("bloodGroup", bloodGroup);
      if (districtId) params.set("districtId", districtId);
      if (locationType) params.set("locationType", locationType);
      if (locationType === "upazila" && upazilaId) params.set("upazilaId", upazilaId);
      if (locationType === "cityCorporation" && cityCorporationId)
        params.set("cityCorporationId", cityCorporationId);
      try {
        const response = await fetch(apiBase + "/donation-requests?" + params, {
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (!response.ok) throw new Error();
        const body = await response.json();
        if (!Array.isArray(body.items)) throw new Error();
        if (!controller.signal.aborted) setItems(body.items);
      } catch {
        if (!controller.signal.aborted) setItems(null);
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt, page, bloodGroup, districtId, locationType, upazilaId, cityCorporationId]);

  function clearFilters() {
    setBloodGroup("");
    setDistrictId("");
    setLocationType("");
    setUpazilaId("");
    setCityCorporationId("");
    setPage(1);
  }

  const locations =
    locationType === "cityCorporation"
      ? data?.cityCorporations.filter((area) => area.districtId === districtId) ?? []
      : data?.upazilas.filter((area) => area.districtId === districtId) ?? [];
  const selectedAreaId =
    locationType === "cityCorporation" ? cityCorporationId : upazilaId;

  return (
    <div className="mt-8">
      {data ? (
        <div className="grid gap-4 rounded-3xl border bg-card p-4 sm:grid-cols-2 sm:p-6 lg:grid-cols-4">
          <label className="grid gap-1.5 text-sm font-semibold">
            Blood group
            <NativeSelect name="bloodGroup" value={bloodGroup} onChange={(event) => { setBloodGroup(event.target.value); setPage(1); }}>
              <option value="">All groups</option>
              {data.bloodGroups.map((group) => <option key={group.code} value={group.label}>{group.label}</option>)}
            </NativeSelect>
          </label>
          <label className="grid gap-1.5 text-sm font-semibold">
            District
            <NativeSelect name="districtId" value={districtId} onChange={(event) => {
              setDistrictId(event.target.value);
              setLocationType("");
              setUpazilaId("");
              setCityCorporationId("");
              setPage(1);
            }}>
              <option value="">All districts</option>
              {data.districts.map((district) => <option key={district.code} value={district.code}>{district.name}</option>)}
            </NativeSelect>
          </label>
          <label className="grid gap-1.5 text-sm font-semibold">
            Location type
            <NativeSelect
              name="locationType"
              value={locationType}
              disabled={!districtId}
              onChange={(event) => {
                const next = event.target.value;
                setLocationType(
                  next === "upazila" || next === "cityCorporation" ? next : "",
                );
                setUpazilaId("");
                setCityCorporationId("");
                setPage(1);
              }}
            >
              <option value="">All location types</option>
              <option value="upazila">Upazila</option>
              {data.cityCorporations.some((area) => area.districtId === districtId) && (
                <option value="cityCorporation">City corporation</option>
              )}
            </NativeSelect>
          </label>
          <label className="grid gap-1.5 text-sm font-semibold">
            {locationType === "cityCorporation" ? "City corporation" : "Upazila"}
            <NativeSelect
              name={locationType === "cityCorporation" ? "cityCorporationId" : "upazilaId"}
              value={selectedAreaId}
              disabled={!districtId || !locationType || locations.length === 0}
              onChange={(event) => {
                if (locationType === "cityCorporation") setCityCorporationId(event.target.value);
                else setUpazilaId(event.target.value);
                setPage(1);
              }}
            >
              <option value="">
                {locationType
                  ? `All ${locationType === "cityCorporation" ? "city corporations" : "upazilas"}`
                  : "Choose location type"}
              </option>
              {locations.map((area) => <option key={area.code} value={area.code}>{area.name}</option>)}
            </NativeSelect>
          </label>
        </div>
      ) : notice}
      <div className="mt-6 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {items === undefined && <Card role="status">Loading donation requests…</Card>}
        {items === null && (
          <Card role="alert" className="flex items-center justify-between gap-4">
            Couldn’t load donation requests.
            <Button variant="outline" onClick={() => setAttempt(attempt + 1)}>Retry</Button>
          </Card>
        )}
        {items && items.length === 0 && (
          <Card role="status" className="md:col-span-2 lg:col-span-3">
            <h2 className="text-lg font-semibold">No pending requests</h2>
            <p className="mt-2 text-muted-foreground">No public requests match these filters right now.</p>
            {(bloodGroup || districtId || upazilaId) && <Button className="mt-4" variant="outline" onClick={clearFilters}>Clear filters</Button>}
          </Card>
        )}
        {items?.map((item) => (
          <Card key={item.id} className="space-y-4">
            <h2 className="font-display text-5xl text-primary">{item.bloodGroup}</h2>
            {data && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <MapPin size={18} />
                {data.districts.find((district) => district.code === item.districtId)?.name}
                {" · "}
                {item.locationType === "cityCorporation"
                  ? data.cityCorporations.find(
                      (area) =>
                        area.districtId === item.districtId &&
                        area.code === item.cityCorporationId,
                    )?.name
                  : data.upazilas.find(
                      (area) =>
                        area.districtId === item.districtId && area.code === item.upazilaId,
                    )?.name}
              </p>
            )}
            <p className="flex items-center gap-2 font-semibold"><MapPin size={18} />{item.hospital || "Hospital not provided"}</p>
            {item.neededAt && <p className="flex items-center gap-2 text-sm"><CalendarDays size={18} />{new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dhaka" }).format(new Date(item.neededAt))}</p>}
            <Link className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4" href={`/donation-requests/${item.id}`}>View details</Link>
          </Card>
        ))}
      </div>
      {items && items.length === 10 && (
        <div className="mt-6 flex justify-end">
          <Button variant="outline" onClick={() => setPage(page + 1)}>Next page</Button>
        </div>
      )}
    </div>
  );
}
