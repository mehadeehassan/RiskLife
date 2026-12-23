"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Eye } from "lucide-react";
import { DonationRequestSummary } from "@/components/donation-request-summary";
import { RequestRowsSkeleton } from "@/components/loading-skeletons";
import { Card } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownSelect, NativeSelect } from "@/components/ui/fields";
import { useMasterData, type RequestLocationType } from "@/lib/master-data";
import { apiBase } from "@/lib/identity";
import type { DonationRequest } from "@/lib/donation-requests";

export function DonationRequestList() {
  const { data, notice } = useMasterData();
  const [items, setItems] = useState<DonationRequest[] | null>();
  const [total, setTotal] = useState(0);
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
        if (!Array.isArray(body.items) || !Number.isSafeInteger(body.total)) throw new Error();
        if (!controller.signal.aborted) {
          setItems(body.items);
          setTotal(body.total);
        }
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
  const pageCount = Math.max(1, Math.ceil(total / 10));

  return (
    <div className="mt-8">
      {data ? (
        <section
          aria-label="Filter donation requests"
          className="rounded-3xl border border-border/80 bg-gradient-to-br from-card via-card to-blush/20 p-4 shadow-card sm:p-6"
        >
          <div className="mb-4">
            <h2 className="font-semibold">Find a request</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Filter pending requests by blood group and location.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="grid gap-1.5 text-sm font-semibold" htmlFor="blood-group-trigger">
              Blood group
              <DropdownSelect
                name="bloodGroup"
                id="blood-group-trigger"
                aria-label="Blood group"
                value={bloodGroup}
                onChange={(event) => {
                  setBloodGroup(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">All groups</option>
                {data.bloodGroups.map((group) => (
                  <option key={group.code} value={group.label}>
                    {group.label}
                  </option>
                ))}
              </DropdownSelect>
            </label>
            <label className="grid gap-1.5 text-sm font-semibold" htmlFor="district-trigger">
              District
              <DropdownSelect
                name="districtId"
                id="district-trigger"
                aria-label="District"
                value={districtId}
                onChange={(event) => {
                  setDistrictId(event.target.value);
                  setLocationType("");
                  setUpazilaId("");
                  setCityCorporationId("");
                  setPage(1);
                }}
              >
                <option value="">All districts</option>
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
              <DropdownSelect
                name={locationType === "cityCorporation" ? "cityCorporationId" : "upazilaId"}
                id="area-trigger"
                aria-label={locationType === "cityCorporation" ? "City corporation" : "Upazila"}
                value={selectedAreaId}
                disabled={!districtId || !locationType || locations.length === 0}
                onChange={(event) => {
                  if (locationType === "cityCorporation")
                    setCityCorporationId(event.target.value);
                  else setUpazilaId(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">
                  {locationType
                    ? `All ${locationType === "cityCorporation" ? "city corporations" : "upazilas"}`
                    : "Choose location type"}
                </option>
                {locations.map((area) => (
                  <option key={area.code} value={area.code}>
                    {area.name}
                  </option>
                ))}
              </DropdownSelect>
            </label>
          </div>
        </section>
      ) : notice}
      <div className="mt-6 grid gap-4">
        {items === undefined && <RequestRowsSkeleton count={4} />}
        {items === null && (
          <Card role="alert" className="flex items-center justify-between gap-4">
            Couldn’t load donation requests.
            <Button variant="outline" onClick={() => setAttempt((current) => current + 1)}>
              Retry
            </Button>
          </Card>
        )}
        {items && items.length === 0 && (
          <Card role="status">
            <h2 className="text-lg font-semibold">No pending requests</h2>
            <p className="mt-2 text-muted-foreground">
              No public requests match these filters right now.
            </p>
            {(bloodGroup || districtId || locationType || upazilaId || cityCorporationId) && (
              <Button className="mt-4" variant="outline" onClick={clearFilters}>
                Clear filters
              </Button>
            )}
          </Card>
        )}
        {items?.map((item) => (
          <DonationRequestSummary
            key={item.id}
            item={item}
            choices={data}
            actions={
              <Link
                className={buttonVariants({ variant: "outline", size: "sm" })}
                href={`/donation-requests/${item.id}`}
              >
                <Eye aria-hidden="true" />
                View details
              </Link>
            }
          />
        ))}
      </div>
      {items && pageCount > 1 && (
        <nav
          aria-label="Public request pagination"
          className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t pt-4"
        >
          <p role="status" className="text-sm text-muted-foreground">
            Page {page} of {pageCount} · {total} requests
          </p>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page === 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              <ArrowLeft aria-hidden="true" />
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= pageCount}
              onClick={() => setPage((current) => Math.min(pageCount, current + 1))}
            >
              Next
              <ArrowRight aria-hidden="true" />
            </Button>
          </div>
        </nav>
      )}
    </div>
  );
}
