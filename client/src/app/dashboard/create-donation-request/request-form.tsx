"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Clock3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { RequestAmbientGlow } from "@/components/request-ambient-glow";
import { Input, Textarea } from "@/components/ui/fields";
import { RequestLocationFields, type RequestLocationValue } from "@/components/request-location-fields";
import { useMasterData, isValidRequestLocation } from "@/lib/master-data";
import { getAuthToken } from "@/lib/auth-client";
import { apiBase } from "@/lib/identity";
import { normalizeBangladeshPhone } from "@/lib/bangladesh-phone";
import { bangladeshLocalDateTimeToIso } from "@/lib/bangladesh-time";
import { toast } from "@/lib/toast-store";

export function CreateDonationRequest() {
  const { data, notice } = useMasterData();
  const router = useRouter();
  const [location, setLocation] = useState<RequestLocationValue>({
    districtId: "",
    locationType: "upazila",
    upazilaId: "",
    cityCorporationId: "",
  });
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || working) return;
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries(form.entries());
    if (!values.recipientName?.toString().trim()) return setError("Enter the recipient’s name.");
    if (!values.hospital?.toString().trim()) return setError("Enter the hospital name.");
    if (!values.address?.toString().trim()) return setError("Enter the full address.");
    if (!values.message?.toString().trim()) return setError("Add a short request message.");
    const contactNumber = normalizeBangladeshPhone(String(values.contactNumber ?? ""));
    if (!contactNumber)
      return setError("Enter a valid Bangladesh mobile number like 01XXXXXXXXX.");
    if (!data.bloodGroups.some((group) => group.label === values.bloodGroup))
      return setError("Choose a blood group.");
    if (
      !isValidRequestLocation(
        data,
        location.districtId,
        location.locationType,
        location.upazilaId,
        location.cityCorporationId,
      )
    )
      return setError("Select a location in the district.");
    const donationDate = String(values.donationDate ?? "");
    const donationTime = String(values.donationTime ?? "");
    const neededAt = bangladeshLocalDateTimeToIso(donationDate, donationTime);
    if (!neededAt)
      return setError("Choose a donation date and time.");
    if (Date.parse(neededAt) <= Date.now())
      return setError("Choose a future donation time in Bangladesh time.");
    setWorking(true);
    setError("");
    try {
      const session = await getAuthToken();
      if (!session.data?.token) throw new Error("SIGN_IN_REQUIRED");
      const response = await fetch(apiBase + "/donation-requests", {
        method: "POST",
        headers: { Authorization: "Bearer " + session.data.token, "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          recipientName: values.recipientName,
          districtId: location.districtId,
          locationType: location.locationType,
          upazilaId: location.locationType === "upazila" ? location.upazilaId : null,
          cityCorporationId:
            location.locationType === "cityCorporation" ? location.cityCorporationId : null,
          hospital: values.hospital,
          address: values.address,
          bloodGroup: values.bloodGroup,
          donationDate,
          donationTime,
          neededAt,
          message: values.message,
          contactNumber,
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.fields?.contactNumber ?? body?.error ?? "Couldn’t create the request.");
      }
      toast.success("Donation request created.", { id: "create-donation-request" });
      router.push("/dashboard/my-donation-requests");
      router.refresh();
    } catch (failure) {
      const message = failure instanceof Error && failure.message !== "SIGN_IN_REQUIRED"
        ? failure.message
        : "Please log in again.";
      toast.error(message, { id: "create-donation-request" });
    } finally {
      setWorking(false);
    }
  }

  return (
    <Card className="relative isolate mt-6 overflow-hidden border-border/80 bg-gradient-to-br from-card via-card to-blush/20">
      <RequestAmbientGlow />
      {data ? (
        <form onSubmit={submit} aria-busy={working}>
          <div className="mb-6 flex items-start gap-3 rounded-2xl border border-primary/10 bg-background/70 p-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              <Clock3 size={19} aria-hidden="true" />
            </span>
            <p className="text-sm leading-relaxed text-muted-foreground">
              <strong className="block text-foreground">Schedule in Bangladesh time</strong>
              Donation date and time use Asia/Dhaka, regardless of your device time zone.
            </p>
          </div>
          <fieldset disabled={working} className="grid gap-5">
            <label className="grid gap-1.5 text-sm font-semibold">
              Recipient name
              <Input name="recipientName" required maxLength={100} />
            </label>
            <fieldset>
              <legend className="mb-2 text-sm font-semibold">Blood group</legend>
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
                {data.bloodGroups.map((group) => (
                  <label key={group.code} className="flex min-h-11 cursor-pointer items-center justify-center rounded-full border has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground">
                    <input className="sr-only" type="radio" name="bloodGroup" value={group.label} required />
                    {group.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-3">
              <RequestLocationFields data={data} value={location} onChange={setLocation} />
            </div>
            <label className="grid gap-1.5 text-sm font-semibold">
              Hospital
              <Input name="hospital" required maxLength={120} />
            </label>
            <label className="grid gap-1.5 text-sm font-semibold">
              Contact Number
              <Input
                name="contactNumber"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="01XXXXXXXXX"
                maxLength={20}
                required
              />
            </label>
            <label className="grid gap-1.5 text-sm font-semibold">
              Full address
              <Textarea name="address" required maxLength={240} />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="grid gap-1.5 text-sm font-semibold">
                Donation date
                <Input name="donationDate" type="date" required />
              </label>
              <label className="grid gap-1.5 text-sm font-semibold">
                Donation time
                <Input name="donationTime" type="time" required />
                {/* <span className="text-xs font-normal text-muted-foreground">Bangladesh time (Asia/Dhaka)</span> */}
              </label>
            </div>
            <label className="grid gap-1.5 text-sm font-semibold">
              Request message
              <Textarea name="message" required maxLength={500} />
            </label>
          </fieldset>
          {error && <p role="alert" className="mt-4 text-sm font-medium text-destructive">{error}</p>}
          <Button type="submit" className="mt-6" disabled={working}>{working ? "Creating…" : "Create request"}</Button>
        </form>
      ) : notice}
    </Card>
  );
}
