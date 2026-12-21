"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CalendarDays, MapPin } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/fields";
import { useMasterData } from "@/lib/master-data";
import { apiBase } from "@/lib/identity";
import type { DonationRequest } from "@/lib/donation-requests";

export function DonationRequestList() {
  const { data, notice } = useMasterData();
  const [items, setItems] = useState<DonationRequest[] | null>();
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState(1);
  const [bloodGroup, setBloodGroup] = useState("");
  const [districtId, setDistrictId] = useState("");
  const [upazilaId, setUpazilaId] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setItems(undefined);
      const params = new URLSearchParams({ page: String(page), pageSize: "10" });
      if (bloodGroup) params.set("bloodGroup", bloodGroup);
      if (districtId) params.set("districtId", districtId);
      if (upazilaId) params.set("upazilaId", upazilaId);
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
  }, [attempt, page, bloodGroup, districtId, upazilaId]);

  function clearFilters() {
    setBloodGroup("");
    setDistrictId("");
    setUpazilaId("");
    setPage(1);
  }

  return (
    <div className="mt-8">
      {data ? (
        <div className="grid gap-4 rounded-3xl border bg-card p-4 sm:grid-cols-3 sm:p-6">
          <label className="grid gap-1.5 text-sm font-semibold">
            Blood group
            <NativeSelect value={bloodGroup} onChange={(event) => { setBloodGroup(event.target.value); setPage(1); }}>
              <option value="">All groups</option>
              {data.bloodGroups.map((group) => <option key={group.code} value={group.label}>{group.label}</option>)}
            </NativeSelect>
          </label>
          <label className="grid gap-1.5 text-sm font-semibold">
            District
            <NativeSelect value={districtId} onChange={(event) => { setDistrictId(event.target.value); setUpazilaId(""); setPage(1); }}>
              <option value="">All districts</option>
              {data.districts.map((district) => <option key={district.code} value={district.code}>{district.name}</option>)}
            </NativeSelect>
          </label>
          <label className="grid gap-1.5 text-sm font-semibold">
            Upazila
            <NativeSelect value={upazilaId} disabled={!districtId} onChange={(event) => { setUpazilaId(event.target.value); setPage(1); }}>
              <option value="">All upazilas</option>
              {data.upazilas.filter((area) => area.districtId === districtId).map((area) => <option key={area.code} value={area.code}>{area.name}</option>)}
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
