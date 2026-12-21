"use client";

import { useEffect, useState } from "react";
import { CalendarDays, MapPin } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { apiBase } from "@/lib/identity";
import { authClient } from "@/lib/auth-client";
import { useMasterData } from "@/lib/master-data";
import type { DonationRequest } from "@/lib/donation-requests";

export function DonationRequestDetail({ id }: { id: string }) {
  const { data: choices } = useMasterData();
  const [item, setItem] = useState<DonationRequest | null>();
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [attempt, setAttempt] = useState(0);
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

  if (item === undefined) return <Card role="status">Loading request…</Card>;
  if (item === null) return <Card role="alert">{error}</Card>;
  return (
    <>
      <Card className="space-y-5">
        <p className="eyebrow">Pending donation request</p>
        <h1 className="display text-5xl">{item.recipientName}</h1>
        <p className="font-display text-4xl text-primary">{item.bloodGroup}</p>
        {choices && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <MapPin size={18} />
            {choices.districts.find((district) => district.code === item.districtId)?.name}
            {" · "}
            {item.locationType === "cityCorporation"
              ? choices.cityCorporations.find(
                  (area) =>
                    area.districtId === item.districtId &&
                    area.code === item.cityCorporationId,
                )?.name
              : choices.upazilas.find(
                  (area) =>
                    area.districtId === item.districtId && area.code === item.upazilaId,
                )?.name}
          </p>
        )}
        <p className="flex items-center gap-2"><MapPin size={18} />{item.hospital}</p>
        {item.neededAt && <p className="flex items-center gap-2"><CalendarDays size={18} />{new Intl.DateTimeFormat("en-GB", { dateStyle: "full", timeStyle: "short", timeZone: "Asia/Dhaka" }).format(new Date(item.neededAt))}</p>}
        {item.address && <p className="break-words">{item.address}</p>}
        {item.contactNumber && (
          <p>
            <span className="font-semibold">Contact Number: </span>
            <a className="text-primary underline underline-offset-4" href={`tel:${item.contactNumber}`}>
              {item.contactNumber}
            </a>
          </p>
        )}
        {item.message && <p className="leading-relaxed text-muted-foreground">{item.message}</p>}
        {item.status === "pending" && <Button onClick={() => setConfirming(true)}>I can donate</Button>}
      </Card>
      {error && <p role="alert" className="mt-4 text-sm font-medium text-destructive">{error}</p>}
      {confirming && (
        <dialog open aria-label="Confirm donation" className="fixed inset-0 z-50 m-auto max-w-md rounded-3xl border bg-card p-6 text-foreground shadow-floating backdrop:bg-foreground/40">
          <h2 className="text-section font-bold">Confirm your donation</h2>
          <p className="mt-3 text-sm text-muted-foreground">Confirm only if you can help with this blood donation request.</p>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="ghost" disabled={working} onClick={() => setConfirming(false)}>Cancel</Button>
            <Button disabled={working} onClick={claim}>{working ? "Confirming…" : "Confirm donation"}</Button>
          </div>
        </dialog>
      )}
    </>
  );
}
