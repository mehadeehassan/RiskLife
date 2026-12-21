"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/fields";
import { authClient } from "@/lib/auth-client";
import { apiBase } from "@/lib/identity";
import { donationRequestStatusLabel, type DonationRequest } from "@/lib/donation-requests";

export function EditDonationRequest({ id }: { id: string }) {
  const router = useRouter();
  const [item, setItem] = useState<DonationRequest | null>();
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  useEffect(() => {
    async function load() {
      const session = await authClient.token();
      if (!session.data?.token) return setItem(null);
      const response = await fetch(apiBase + "/donation-requests/" + id, {
        headers: { Authorization: "Bearer " + session.data.token },
        cache: "no-store",
      });
      if (!response.ok) return setItem(null);
      setItem(await response.json());
    }
    void load();
  }, [id]);

  async function patch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!item || working) return;
    const form = new FormData(event.currentTarget);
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
          recipientName: String(form.get("recipientName") ?? ""),
          hospital: String(form.get("hospital") ?? ""),
          address: String(form.get("address") ?? ""),
          message: String(form.get("message") ?? ""),
        }),
      });
      if (!response.ok) throw new Error(response.status === 409 ? "The request changed. Refresh and try again." : "Couldn’t save the request.");
      router.push("/dashboard/my-donation-requests");
      router.refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t save the request.");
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
      router.push("/dashboard/my-donation-requests");
      router.refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t cancel the request.");
    } finally {
      setWorking(false);
    }
  }

  if (item === undefined) return <Card role="status">Loading request…</Card>;
  if (item === null) return <Card role="alert">This request cannot be edited.</Card>;
  if (item.status !== "pending")
    return (
      <Card role="status">
        <p className="font-semibold">{donationRequestStatusLabel(item.status)}</p>
        <p className="mt-2 text-sm text-muted-foreground">Only pending requests can be edited or canceled here.</p>
      </Card>
    );
  return (
    <Card className="mt-6">
      <form onSubmit={patch} aria-busy={working}>
        <fieldset disabled={working} className="grid gap-5">
          <label className="grid gap-1.5 text-sm font-semibold">Recipient name<Input name="recipientName" required maxLength={100} defaultValue={item.recipientName} /></label>
          <label className="grid gap-1.5 text-sm font-semibold">Hospital<Input name="hospital" required maxLength={120} defaultValue={item.hospital} /></label>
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
