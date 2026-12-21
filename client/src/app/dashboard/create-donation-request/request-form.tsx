"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Textarea, NativeSelect } from "@/components/ui/fields";
import { useMasterData, isValidLocation } from "@/lib/master-data";
import { authClient } from "@/lib/auth-client";
import { apiBase } from "@/lib/identity";

export function CreateDonationRequest() {
  const { data, notice } = useMasterData();
  const router = useRouter();
  const [districtId, setDistrictId] = useState("");
  const [upazilaId, setUpazilaId] = useState("");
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
    if (!data.bloodGroups.some((group) => group.label === values.bloodGroup))
      return setError("Choose a blood group.");
    if (!isValidLocation(data, districtId, upazilaId))
      return setError("Select an upazila in the district.");
    if (!values.donationDate || !values.donationTime)
      return setError("Choose a donation date and time.");
    setWorking(true);
    setError("");
    try {
      const session = await authClient.token();
      if (!session.data?.token) throw new Error("SIGN_IN_REQUIRED");
      const response = await fetch(apiBase + "/donation-requests", {
        method: "POST",
        headers: { Authorization: "Bearer " + session.data.token, "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          recipientName: values.recipientName,
          districtId,
          upazilaId,
          hospital: values.hospital,
          address: values.address,
          bloodGroup: values.bloodGroup,
          donationDate: values.donationDate,
          donationTime: values.donationTime,
          message: values.message,
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error ?? "Couldn’t create the request.");
      }
      router.push("/dashboard/my-donation-requests");
      router.refresh();
    } catch (failure) {
      setError(failure instanceof Error && failure.message !== "SIGN_IN_REQUIRED"
        ? failure.message
        : "Please log in again.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <Card className="mt-6">
      {data ? (
        <form onSubmit={submit} aria-busy={working}>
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
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="grid gap-1.5 text-sm font-semibold">
                District
                <NativeSelect name="districtId" required value={districtId} onChange={(event) => { setDistrictId(event.target.value); setUpazilaId(""); }}>
                  <option value="">Select district</option>
                  {data.districts.map((district) => <option key={district.code} value={district.code}>{district.name}</option>)}
                </NativeSelect>
              </label>
              <label className="grid gap-1.5 text-sm font-semibold">
                Upazila
                <NativeSelect name="upazilaId" required disabled={!districtId} value={upazilaId} onChange={(event) => setUpazilaId(event.target.value)}>
                  <option value="">Select upazila</option>
                  {data.upazilas.filter((area) => area.districtId === districtId).map((area) => <option key={area.code} value={area.code}>{area.name}</option>)}
                </NativeSelect>
              </label>
            </div>
            <label className="grid gap-1.5 text-sm font-semibold">
              Hospital
              <Input name="hospital" required maxLength={120} />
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
