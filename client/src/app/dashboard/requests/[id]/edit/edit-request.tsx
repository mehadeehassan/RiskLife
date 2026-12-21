"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { RequestAmbientGlow } from "@/components/request-ambient-glow";
import { Input, NativeSelect, Textarea } from "@/components/ui/fields";
import {
  RequestLocationFields,
  type RequestLocationValue,
} from "@/components/request-location-fields";
import { authClient } from "@/lib/auth-client";
import { apiBase } from "@/lib/identity";
import {
  donationRequestStatusLabel,
  formatDonationSchedule,
  type DonationRequest,
} from "@/lib/donation-requests";
import { useMasterData } from "@/lib/master-data";
import { normalizeBangladeshPhone } from "@/lib/bangladesh-phone";
import { bangladeshLocalDateTimeFromIso } from "@/lib/bangladesh-time";
import { toast } from "@/lib/toast-store";

export function EditDonationRequest({ id, backHref }: { id: string; backHref: string }) {
  const { data: choices, notice } = useMasterData();
  const router = useRouter();
  const [item, setItem] = useState<DonationRequest | null>();
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const [location, setLocation] = useState<RequestLocationValue>({
    districtId: "",
    locationType: "upazila",
    upazilaId: "",
    cityCorporationId: "",
  });
  useEffect(() => {
    async function load() {
      const session = await authClient.token();
      if (!session.data?.token) return setItem(null);
      const response = await fetch(apiBase + "/donation-requests/" + id, {
        headers: { Authorization: "Bearer " + session.data.token },
        cache: "no-store",
      });
      if (!response.ok) return setItem(null);
      const request: DonationRequest = await response.json();
      setItem(request);
      setLocation({
        districtId: request.districtId,
        locationType: request.locationType === "cityCorporation" ? "cityCorporation" : "upazila",
        upazilaId: request.upazilaId ?? "",
        cityCorporationId: request.cityCorporationId ?? "",
      });
    }
    void load().catch(() => setItem(null));
  }, [id]);

  async function patch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!item || working) return;
    const form = new FormData(event.currentTarget);
    const rawContactNumber = String(form.get("contactNumber") ?? "");
    const normalizedContactNumber = rawContactNumber
      ? normalizeBangladeshPhone(rawContactNumber)
      : null;
    if (rawContactNumber && !normalizedContactNumber)
      return setError("Enter a valid Bangladesh mobile number like 01XXXXXXXXX.");
    setWorking(true);
    setError("");
    try {
      const session = await authClient.token();
      const token = session.data?.token;
      if (!token) throw new Error("Please log in again.");
      const response = await fetch(apiBase + "/donation-requests/" + id, {
        method: "PATCH",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", "If-Match": String(item.version) },
        cache: "no-store",
        body: JSON.stringify({
          bloodGroup: form.get("bloodGroup"),
          donationDate: form.get("donationDate"),
          donationTime: form.get("donationTime"),
          recipientName: String(form.get("recipientName") ?? ""),
          districtId: location.districtId,
          locationType: location.locationType,
          upazilaId: location.locationType === "upazila" ? location.upazilaId : null,
          cityCorporationId:
            location.locationType === "cityCorporation" ? location.cityCorporationId : null,
          hospital: String(form.get("hospital") ?? ""),
          address: String(form.get("address") ?? ""),
          message: String(form.get("message") ?? ""),
          ...(normalizedContactNumber ? { contactNumber: normalizedContactNumber } : {}),
        }),
      });
      if (!response.ok) {
        if (response.status === 409) throw new Error("The request changed. Refresh and try again.");
        if (response.status === 422) throw new Error("Check the request fields and choose a future date and time.");
        throw new Error("Couldn’t save the request.");
      }
      toast.success("Donation request updated.", { id: `donation-request-${id}-edit` });
      router.push(backHref);
      router.refresh();
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "Couldn’t save the request.";
      toast.error(message, { id: `donation-request-${id}-edit` });
    } finally {
      setWorking(false);
    }
  }

  async function cancelRequest() {
    if (
      !item ||
      working ||
      !window.confirm(
        "Cancel this pending donation request? It will remain in your request history, and this action cannot be undone. It will not be permanently deleted.",
      )
    )
      return;
    setWorking(true);
    setError("");
    try {
      const session = await authClient.token();
      const token = session.data?.token;
      if (!token) throw new Error("Please log in again.");
      const response = await fetch(apiBase + "/donation-requests/" + id + "/status", {
        method: "PATCH",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
          "If-Match": String(item.version),
        },
        cache: "no-store",
        body: JSON.stringify({ status: "canceled" }),
      });
      if (!response.ok)
        throw new Error(
          response.status === 409
            ? "The request changed. Refresh and try again."
            : "Couldn’t cancel the request.",
        );
      toast.success("Donation request canceled.", { id: `donation-request-${id}-cancel` });
      router.push(backHref);
      router.refresh();
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "Couldn’t cancel the request.";
      toast.error(message, { id: `donation-request-${id}-cancel` });
    } finally {
      setWorking(false);
    }
  }

  const schedule = item?.neededAt ? bangladeshLocalDateTimeFromIso(item.neededAt) : null;
  if (item === undefined) return <Card role="status">Loading request…</Card>;
  if (item === null) return <Card role="alert">This request cannot be edited.</Card>;
  if (!choices) return <Card>{notice}</Card>;
  if (item.status !== "pending")
    return (
      <Card role="status">
        <p className="font-semibold">{donationRequestStatusLabel(item.status)}</p>
        <p className="mt-2 text-sm text-muted-foreground">Only pending requests can be edited or canceled here.</p>
      </Card>
    );
  return (
    <Card className="relative isolate mt-6 overflow-hidden border-border/80 bg-gradient-to-br from-card via-card to-blush/20">
      <RequestAmbientGlow />
      <form onSubmit={patch} aria-busy={working}>
        <div className="mb-6 rounded-2xl border border-primary/10 bg-background/70 p-4">
          <p className="eyebrow">Current donation schedule</p>
          <p className="mt-2 font-semibold">{formatDonationSchedule(item.neededAt)}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Schedule is shown in Bangladesh time (Asia/Dhaka).
          </p>
        </div>
        <fieldset disabled={working} className="grid gap-5">
          <label className="grid gap-1.5 text-sm font-semibold">Recipient name<Input name="recipientName" required maxLength={100} defaultValue={item.recipientName} /></label>
          <label className="grid gap-1.5 text-sm font-semibold">Hospital<Input name="hospital" required maxLength={120} defaultValue={item.hospital} /></label>
          <div className="grid min-w-0 gap-4 md:grid-cols-3">
            <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
              Blood group
              <NativeSelect name="bloodGroup" required defaultValue={item.bloodGroup}>
                <option value="">Choose a group</option>
                {choices.bloodGroups.map(({ code, label }) => (
                  <option key={code} value={label}>{label}</option>
                ))}
              </NativeSelect>
            </label>
            <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
              Donation date
              <Input type="date" name="donationDate" required defaultValue={schedule?.date} />
            </label>
            <label className="grid min-w-0 gap-1.5 text-sm font-semibold">
              Donation time
              <Input type="time" name="donationTime" required defaultValue={schedule?.time} />
            </label>
          </div>
          <RequestLocationFields data={choices} value={location} onChange={setLocation} disabled={working} />
          <label className="grid gap-1.5 text-sm font-semibold">
            Contact Number
            <Input
              name="contactNumber"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="01XXXXXXXXX"
              maxLength={20}
              required={Boolean(item.contactNumber)}
              defaultValue={item.contactNumber ?? ""}
            />
          </label>
          <label className="grid gap-1.5 text-sm font-semibold">Full address<Textarea name="address" required maxLength={240} defaultValue={item.address} /></label>
          <label className="grid gap-1.5 text-sm font-semibold">Request message<Textarea name="message" required maxLength={500} defaultValue={item.message} /></label>
        </fieldset>
        {error && <p role="alert" className="mt-4 text-sm font-medium text-destructive">{error}</p>}
        <div className="mt-6 flex flex-wrap gap-2">
          <Button type="submit" disabled={working}>{working ? "Saving…" : "Save changes"}</Button>
          <Button type="button" variant="destructive" disabled={working} onClick={cancelRequest}>
            {working ? "Processing…" : "Cancel request"}
          </Button>
        </div>
      </form>
    </Card>
  );
}
