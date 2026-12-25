"use client";

import { useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Printer, RotateCcw, Search } from "lucide-react";
import { Avatar } from "@/components/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownSelect } from "@/components/ui/fields";
import { apiBase } from "@/lib/identity";
import { useMasterData } from "@/lib/master-data";
import { toast } from "@/lib/toast-store";

type Donor = {
  name: string;
  image: string | null;
  bloodGroup: string;
  districtId: string;
  upazilaId: string;
};

type DonorSearchResult = {
  items: Donor[];
  page: number;
  pageSize: number;
  total: number;
};

type SearchState = "idle" | "loading" | "results" | "error";

function isDonorSearchResult(value: unknown): value is DonorSearchResult {
  if (!value || typeof value !== "object") return false;
  const result = value as Record<string, unknown>;
  return (
    Array.isArray(result.items) &&
    result.items.every(
      (item) =>
        item &&
        typeof item === "object" &&
        typeof item.name === "string" &&
        (item.image === null || typeof item.image === "string") &&
        typeof item.bloodGroup === "string" &&
        typeof item.districtId === "string" &&
        typeof item.upazilaId === "string",
    ) &&
    Number.isInteger(result.page) &&
    Number.isInteger(result.pageSize) &&
    Number.isInteger(result.total)
  );
}

export function DonorSearch() {
  const { data, notice } = useMasterData();
  const [filters, setFilters] = useState({ bloodGroup: "", districtId: "", upazilaId: "" });
  const [state, setState] = useState<SearchState>("idle");
  const [result, setResult] = useState<DonorSearchResult | null>(null);
  const [requestedPage, setRequestedPage] = useState(1);
  const [printItems, setPrintItems] = useState<Donor[] | null>(null);
  const [printing, setPrinting] = useState(false);
  const request = useRef<AbortController | null>(null);
  const upazilas = data?.upazilas.filter((area) => area.districtId === filters.districtId) ?? [];

  function clearSearchState() {
    request.current?.abort();
    request.current = null;
    setResult(null);
    setState("idle");
  }

  function updateFilters(next: typeof filters) {
    clearSearchState();
    setFilters(next);
  }

  function reset() {
    clearSearchState();
    setFilters({ bloodGroup: "", districtId: "", upazilaId: "" });
    setRequestedPage(1);
  }

  async function search(page: number) {
    if (!data || !filters.bloodGroup || !filters.districtId || !filters.upazilaId) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setRequestedPage(page);
    setState("loading");
    setResult(null);
    const params = new URLSearchParams({
      bloodGroup: filters.bloodGroup,
      districtId: filters.districtId,
      upazilaId: filters.upazilaId,
      page: String(page),
      pageSize: "10",
    });
    try {
      const response = await fetch(`${apiBase}/donors?${params}`, {
        credentials: "omit",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      });
      if (!response.ok) throw new Error();
      const body: unknown = await response.json();
      if (!isDonorSearchResult(body)) throw new Error();
      if (!controller.signal.aborted) {
        setResult(body);
        setState("results");
      }
    } catch {
      if (!controller.signal.aborted) {
        setState("error");
        toast.error("We couldn’t load donor results. Check your connection and try again.", {
          id: "donor-directory-search",
        });
      }
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  async function printResults() {
    if (!data || !filters.bloodGroup || !filters.districtId || !filters.upazilaId || printing)
      return;
    setPrinting(true);
    try {
      const all: Donor[] = [];
      let page = 1;
      let total = 1;
      while (all.length < total) {
        const params = new URLSearchParams({
          bloodGroup: filters.bloodGroup,
          districtId: filters.districtId,
          upazilaId: filters.upazilaId,
          page: String(page),
          pageSize: "50",
        });
        const response = await fetch(`${apiBase}/donors?${params}`, {
          credentials: "omit",
          cache: "no-store",
          signal: AbortSignal.timeout(8000),
        });
        const body: unknown = await response.json();
        if (!response.ok || !isDonorSearchResult(body))
          throw new Error("Could not prepare all search results.");
        all.push(...body.items);
        total = body.total;
        if (body.items.length === 0) break;
        page += 1;
      }
      setPrintItems(all);
      window.setTimeout(() => window.print(), 100);
    } catch (failure) {
      toast.error(
        failure instanceof Error ? failure.message : "Could not prepare the PDF.",
        { id: "donor-directory-print" },
      );
    } finally {
      setPrinting(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void search(1);
  }

  return (
    <section aria-labelledby="donor-search-title" className="space-y-6">
      <Card className="border-border/80 bg-gradient-to-br from-card via-card to-blush/20 sm:p-8">
        <div className="mb-6">
          <p className="eyebrow">Search filters</p>
          <h2 id="donor-search-title" className="display mt-2 text-3xl sm:text-4xl">
            Narrow by blood group and area
          </h2>
        </div>
        {data ? (
          <form onSubmit={submit} aria-busy={state === "loading"}>
            <div className="grid gap-4 md:grid-cols-3">
              <label className="grid min-w-0 gap-1.5 text-sm font-semibold" htmlFor="blood-group-trigger">
                Blood group
                <DropdownSelect
                  name="bloodGroup"
                  id="blood-group-trigger"
                  aria-label="Blood group"
                  required
                  value={filters.bloodGroup}
                  disabled={state === "loading"}
                  onChange={(event) =>
                    updateFilters({ ...filters, bloodGroup: event.target.value })
                  }
                >
                  <option value="">Select blood group</option>
                  {data.bloodGroups.map(({ code, label }) => (
                    <option key={code} value={label}>
                      {label}
                    </option>
                  ))}
                </DropdownSelect>
              </label>
              <label className="grid min-w-0 gap-1.5 text-sm font-semibold" htmlFor="district-trigger">
                District
                <DropdownSelect
                  name="districtId"
                  id="district-trigger"
                  aria-label="District"
                  required
                  value={filters.districtId}
                  disabled={state === "loading"}
                  onChange={(event) =>
                    updateFilters({
                      ...filters,
                      districtId: event.target.value,
                      upazilaId: "",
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
              <label className="grid min-w-0 gap-1.5 text-sm font-semibold" htmlFor="upazila-trigger">
                Upazila
                <DropdownSelect
                  name="upazilaId"
                  id="upazila-trigger"
                  aria-label="Upazila"
                  required
                  value={filters.upazilaId}
                  disabled={state === "loading" || !filters.districtId || !upazilas.length}
                  onChange={(event) =>
                    updateFilters({ ...filters, upazilaId: event.target.value })
                  }
                >
                  <option value="">Select upazila</option>
                  {upazilas.map((upazila) => (
                    <option key={upazila.code} value={upazila.code}>
                      {upazila.name}
                    </option>
                  ))}
                </DropdownSelect>
              </label>
            </div>
            <div className="mt-6 flex flex-wrap gap-3 border-t border-border/70 pt-5">
              <Button type="submit" disabled={state === "loading"}>
                <Search aria-hidden="true" />
                {state === "loading" ? "Searching…" : "Search donors"}
              </Button>
              <Button type="button" variant="outline" onClick={reset}>
                <RotateCcw aria-hidden="true" />
                Reset
              </Button>
            </div>
          </form>
        ) : (
          notice
        )}
      </Card>

      <div aria-live="polite" aria-busy={state === "loading"}>
        {state === "idle" && (
          <Card role="status" className="border-dashed text-muted-foreground">
            Search has not been submitted yet. Choose all three filters, then search to see active
            donors.
          </Card>
        )}
        {state === "loading" && (
          <Card role="status" className="flex items-center gap-3 text-muted-foreground">
            <Search size={18} className="text-primary" aria-hidden="true" />
            Searching for matching donors…
          </Card>
        )}
        {state === "error" && (
          <Card role="alert" className="flex flex-wrap items-center justify-between gap-4">
            <span>We couldn’t load donor results. Check your connection and try again.</span>
            <Button variant="outline" onClick={() => void search(requestedPage)}>
              Try again
            </Button>
          </Card>
        )}
        {state === "results" && result && (
          <div className="space-y-5">
            {result.total === 0 ? (
              <Card role="status" className="border-dashed bg-card py-9 text-center">
                <h2 className="display text-2xl">No matching donors found</h2>
                <p className="mt-2 text-sm text-muted-foreground">
                  Try another blood group or nearby location.
                </p>
              </Card>
            ) : (
              <>
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className="eyebrow">Directory results</p>
                    <h2 className="display mt-1 text-3xl">
                      {result.total} {result.total === 1 ? "donor" : "donors"} found
                    </h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <p className="text-sm text-muted-foreground">
                      Showing {(result.page - 1) * result.pageSize + 1}–
                      {Math.min(result.page * result.pageSize, result.total)} of {result.total}
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={printing}
                      onClick={() => void printResults()}
                    >
                      <Printer aria-hidden="true" />
                      {printing ? "Preparing PDF…" : "Print / Save PDF"}
                    </Button>
                  </div>
                </div>
                <div className="grid min-w-0 gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {result.items.map((donor, index) => {
                    const district = data?.districts.find(
                      (place) => place.code === donor.districtId,
                    );
                    const upazila = data?.upazilas.find(
                      (place) =>
                        place.districtId === donor.districtId && place.code === donor.upazilaId,
                    );
                    return (
                      <Card
                        key={`${donor.name}-${donor.districtId}-${donor.upazilaId}-${index}`}
                        data-testid="donor-card"
                        className="min-w-0 border-border/80 bg-card/90 p-5"
                      >
                        <div className="flex min-w-0 items-center gap-4">
                          <Avatar user={donor} className="size-14" />
                          <div className="min-w-0">
                            <h3 className="break-words text-lg font-semibold">{donor.name}</h3>
                            <Badge className="mt-2">{donor.bloodGroup}</Badge>
                          </div>
                        </div>
                        <dl className="mt-5 grid gap-3 border-t border-border/70 pt-4 text-sm sm:grid-cols-2">
                          <div className="min-w-0">
                            <dt className="text-muted-foreground">District</dt>
                            <dd className="mt-1 break-words font-medium">
                              {district?.name ?? "Location unavailable"}
                            </dd>
                          </div>
                          <div className="min-w-0">
                            <dt className="text-muted-foreground">Upazila</dt>
                            <dd className="mt-1 break-words font-medium">
                              {upazila?.name ?? "Location unavailable"}
                            </dd>
                          </div>
                        </dl>
                      </Card>
                    );
                  })}
                </div>
                {Math.ceil(result.total / result.pageSize) > 1 && (
                  <nav aria-label="Donor result pages" className="flex items-center justify-center gap-4">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={result.page <= 1}
                      onClick={() => void search(result.page - 1)}
                    >
                      <ArrowLeft aria-hidden="true" />
                      Previous
                    </Button>
                    <span className="text-sm text-muted-foreground">
                      Page {result.page} of {Math.ceil(result.total / result.pageSize)}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={
                        result.page >= Math.ceil(result.total / result.pageSize)
                      }
                      onClick={() => void search(result.page + 1)}
                    >
                      Next
                      <ArrowRight aria-hidden="true" />
                    </Button>
                  </nav>
                )}
              </>
            )}
          </div>
        )}
      </div>
      {printItems && (
        <section id="donor-print-results" className="hidden print:block">
          <h1>RiskLife donor search results</h1>
          <p>
            Filters: {filters.bloodGroup} ·{" "}
            {data?.districts.find((place) => place.code === filters.districtId)?.name ?? "District"} ·{" "}
            {upazilas.find((place) => place.code === filters.upazilaId)?.name ?? "Upazila"}
          </p>
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Blood group</th>
                <th>District</th>
                <th>Upazila</th>
              </tr>
            </thead>
            <tbody>
              {printItems.map((donor, index) => (
                <tr key={`${donor.name}-${index}`}>
                  <td>{donor.name}</td>
                  <td>{donor.bloodGroup}</td>
                  <td>
                    {data?.districts.find((place) => place.code === donor.districtId)?.name ??
                      donor.districtId}
                  </td>
                  <td>
                    {data?.upazilas.find(
                      (place) =>
                        place.districtId === donor.districtId &&
                        place.code === donor.upazilaId,
                    )?.name ?? donor.upazilaId}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </section>
  );
}
