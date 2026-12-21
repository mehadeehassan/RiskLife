"use client";

import { useEffect, useRef, useState } from "react";
import { Building2, CalendarDays, MapPin, Navigation2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DonationRequestDetailSkeleton } from "@/components/loading-skeletons";
import { RequestStatusBadge } from "@/components/request-status-badge";
import { apiBase } from "@/lib/identity";
import { authClient } from "@/lib/auth-client";
import { requestLocationLabel, formatDonationSchedule, type DonationRequest } from "@/lib/donation-requests";
import { useMasterData } from "@/lib/master-data";

export function DonationRequestDetail({ id }: { id: string }) {
  const { data: choices } = useMasterData();
  const [item, setItem] = useState<DonationRequest | null>();
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (confirming && !element.open) element.showModal();
    else if (!confirming && element.open) element.close();
  }, [confirming]);

  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const session = await authClient.token();
        const headers = session.data?.token
          ? { Authorization: "Bearer " + session.data.token }
          : undefined;
        const response = await fetch(apiBase + "/donation-requests/" + id, {
          ...(headers ? { headers } : {}),
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        if (!response.ok) throw new Error(response.status === 404 ? "Request not found." : "Couldn’t load this request.");
        if (!controller.signal.aborted) setItem(await response.json());
      } catch (failure) {
        if (!controller.signal.aborted) {
          setError(failure instanceof Error ? failure.message : "Couldn’t load this request.");
          setItem(null);
        }
      }
    }
    void read();
    return () => controller.abort();
  }, [id, attempt]);

  async function claim() {
    setWorking(true);
    setError("");
    try {
      const session = await authClient.token();
      if (!session.data?.token) throw new Error("Please log in again.");
      const response = await fetch(apiBase + "/donation-requests/" + id + "/confirm", {
        method: "POST",
        headers: { Authorization: "Bearer " + session.data.token, "Content-Type": "application/json", "If-Match": String(item?.version ?? 0) },
        body: "{}",
        cache: "no-store",
      });
      if (response.status === 409) throw new Error("This request was already claimed.");
      if (response.status === 401) throw new Error("Please log in again.");
      if (response.status === 403) throw new Error("You cannot claim this request.");
      if (!response.ok) throw new Error("Couldn’t confirm the donation. Please try again.");
      setConfirming(false);
      setAttempt((current) => current + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t confirm the donation.");
    } finally {
      setWorking(false);
    }
  }

  if (item === undefined) return <DonationRequestDetailSkeleton />;
  if (item === null) return <Card role="alert">{error}</Card>;
  const location = choices ? requestLocationLabel(item, choices) : "";
  const destination = [item.hospital, item.address, location].filter(Boolean).join(", ");
  const directionsUrl = destination
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`
    : null;
  return (
    <div className="space-y-5">
      <Card className="overflow-hidden border-t-4 border-t-primary">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="eyebrow">Blood donation request</p>
            <p className="mt-3 text-sm font-semibold text-muted-foreground">Recipient</p>
            <h1 className="display mt-1 text-4xl break-words sm:text-5xl">{item.recipientName}</h1>
          </div>
          <RequestStatusBadge status={item.status} />
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-3 border-t pt-5">
          <Badge className="bg-blush px-4 py-2 font-display text-2xl text-primary">
            {item.bloodGroup}
          </Badge>
          {item.neededAt && (
            <p className="flex items-center gap-2 text-sm font-medium">
              <CalendarDays size={18} className="text-primary" aria-hidden="true" />
              {formatDonationSchedule(item.neededAt)}
            </p>
          )}
        </div>
      </Card>
      <Card>
        <h2 className="display text-2xl sm:text-3xl">Hospital and location</h2>
        <dl className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border bg-background p-4">
            <dt className="flex items-center gap-2 text-sm text-muted-foreground">
              <Building2 size={17} className="text-primary" aria-hidden="true" />
              Hospital
            </dt>
            <dd className="mt-2 font-semibold break-words">{item.hospital}</dd>
          </div>
          <div className="rounded-2xl border bg-background p-4">
            <dt className="flex items-center gap-2 text-sm text-muted-foreground">
              <MapPin size={17} className="text-primary" aria-hidden="true" />
              Location
            </dt>
            <dd className="mt-2 font-semibold break-words">
              {location || "Loading location details…"}
            </dd>
          </div>
          {item.address && (
            <div className="rounded-2xl border bg-background p-4 sm:col-span-2">
              <dt className="text-sm text-muted-foreground">Full address</dt>
              <dd className="mt-2 font-semibold break-words">{item.address}</dd>
            </div>
          )}
        </dl>
        {directionsUrl && (
          <a
            href={directionsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-full border border-input px-5 text-sm font-semibold text-primary transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Navigation2 size={17} aria-hidden="true" />
            Get directions
          </a>
        )}
      </Card>
      {item.message && (
        <Card>
          <h2 className="display text-2xl sm:text-3xl">Request information</h2>
          <p className="mt-4 leading-relaxed text-muted-foreground break-words">{item.message}</p>
        </Card>
      )}
      {item.contactNumber && (
        <Card>
          <h2 className="display text-2xl sm:text-3xl">Contact</h2>
          <p className="mt-3">
            <span className="font-semibold">Contact number: </span>
            <a className="text-primary underline underline-offset-4" href={`tel:${item.contactNumber}`}>
              {item.contactNumber}
            </a>
          </p>
        </Card>
      )}
      {item.status === "pending" && (
        <div className="flex justify-end">
          <Button size="lg" onClick={() => setConfirming(true)}>
            I can donate
          </Button>
        </div>
      )}
      {error && <p role="alert" className="mt-4 text-sm font-medium text-destructive">{error}</p>}
      <dialog
        ref={dialog}
        aria-labelledby="confirm-donation-title"
        aria-describedby="confirm-donation-description"
        onCancel={(event) => {
          event.preventDefault();
          if (!working) setConfirming(false);
        }}
        className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-lg rounded-3xl border bg-card p-6 text-foreground shadow-floating backdrop:bg-foreground/40 sm:p-8"
      >
        <h2 id="confirm-donation-title" className="display text-3xl">
          Confirm your donation
        </h2>
        <p id="confirm-donation-description" className="mt-3 leading-relaxed text-muted-foreground">
          Confirm only if you can help with this blood donation request.
        </p>
        <div className="mt-7 flex flex-wrap justify-end gap-2">
          <Button
            variant="ghost"
            disabled={working}
            onClick={() => setConfirming(false)}
          >
            Cancel
          </Button>
          <Button disabled={working} onClick={claim}>
            {working ? "Confirming…" : "Confirm donation"}
          </Button>
        </div>
      </dialog>
    </div>
  );
}
