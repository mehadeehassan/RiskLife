"use client";

import { useEffect, useRef, useState } from "react";
import { Building2, CalendarDays, HeartPulse, MapPin, Navigation2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DonationRequestDetailSkeleton } from "@/components/loading-skeletons";
import { RequestStatusBadge } from "@/components/request-status-badge";
import { RequestAmbientGlow } from "@/components/request-ambient-glow";
import { BackToHome } from "@/components/back-to-home";
import Link from "next/link";
import { Input } from "@/components/ui/fields";
import { apiBase, verifyBearer } from "@/lib/identity";
import { authClient } from "@/lib/auth-client";
import { normalizeBangladeshPhone } from "@/lib/bangladesh-phone";
import { requestLocationLabel, formatDonationSchedule, type DonationRequest } from "@/lib/donation-requests";
import { useMasterData } from "@/lib/master-data";
import { cn } from "@/lib/utils";
import { toast } from "@/lib/toast-store";

export function DonationRequestDetail({ id }: { id: string }) {
  const { data: choices } = useMasterData();
  const [item, setItem] = useState<DonationRequest | null>();
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const [confirming, setConfirming] = useState<{
    name: string;
    email: string;
    phoneNumber: string | null;
    token: string;
  } | null>(null);
  const [phoneRequired, setPhoneRequired] = useState(false);
  const [guest, setGuest] = useState(false);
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
        if (response.status === 403) throw new Error("This request is no longer available to you.");
        if (!response.ok) throw new Error(response.status === 404 ? "Request not found." : "Couldn’t load this request.");
        if (!controller.signal.aborted) setGuest(!headers);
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

  async function openConfirmation() {
    if (working) return;
    setWorking(true);
    setError("");
    setPhoneRequired(false);
    try {
      const { data, error: tokenError } = await authClient.token();
      if (!data?.token) {
        return setError(
          tokenError?.status === 429
            ? "Session verification is temporarily rate-limited. Wait a moment and try again."
            : tokenError?.status === 401
              ? "Please log in again."
              : "Couldn’t verify your account. Please try again.",
        );
      }
      const identity = await verifyBearer(data.token);
      if (identity.state !== "active") return setError("Couldn’t verify your account. Please log in again.");
      const { name, email } = identity.user;
      const phoneNumber = normalizeBangladeshPhone(identity.user.phoneNumber ?? "");
      if (identity.user.role === "donor" && !phoneNumber) {
        setPhoneRequired(true);
        return;
      }
      setConfirming({ name, email, phoneNumber, token: data.token });
    } catch {
      setError("Couldn’t verify your account. Please try again.");
    } finally {
      setWorking(false);
    }
  }

  async function claim() {
    if (working || !confirming || !item) return;
    setWorking(true);
    setError("");
    try {
      // Submit with the same verified session shown in this dialog.
      const response = await fetch(apiBase + "/donation-requests/" + id + "/confirm", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + confirming.token,
          "Content-Type": "application/json",
          "If-Match": String(item.version),
        },
        body: "{}",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      if (response.status === 401) {
        const message = "Session expired. Reopen the dialog or log in again.";
        toast.error(message, { id: `donation-request-${id}-claim` });
        return;
      }
      if (response.status === 403) {
        const message = "You cannot claim this request.";
        toast.error(message, { id: `donation-request-${id}-claim` });
        return;
      }
      if (response.status === 422) {
        setPhoneRequired(true);
        toast.error("Add a valid mobile number to your profile before confirming.", {
          id: `donation-request-${id}-claim`,
        });
        return;
      }
      if (response.status === 409) {
        toast.warning("This request changed or was already claimed.", {
          id: `donation-request-${id}-claim`,
        });
      } else {
        if (!response.ok) throw new Error();
        toast.success("Donation confirmed.", { id: `donation-request-${id}-claim` });
      }
      setItem(undefined);
      setAttempt((current) => current + 1);
    } catch {
      const message = "Couldn’t verify confirmation. Refresh the request before trying again.";
      toast.error(message, { id: `donation-request-${id}-claim` });
    } finally {
      setConfirming(null);
      setWorking(false);
    }
  }

  if (item === undefined)
    return <DonationRequestDetailSkeleton header={<BackToHome contained />} />;
  if (item === null) return <Card role="alert">{error}</Card>;
  const location = choices ? requestLocationLabel(item, choices) : "";
  const destination = [item.hospital, item.address, location].filter(Boolean).join(", ");
  const directionsUrl = destination
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`
    : null;
  return (
    <div className="space-y-5">
      <Card className="relative isolate overflow-hidden border-border/80 bg-gradient-to-br from-card via-card to-blush/30 shadow-card">
        <RequestAmbientGlow />
        <div className="relative">
          <BackToHome contained />
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="eyebrow">Blood donation request</p>
              <p className="mt-3 text-sm font-semibold text-muted-foreground">Recipient</p>
              <h1 className="display mt-1 text-4xl break-words sm:text-5xl">{item.recipientName}</h1>
            </div>
            <RequestStatusBadge status={item.status} />
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-4 border-t border-border/70 pt-5">
            <Badge className="bg-blush px-5 py-3 font-display text-3xl text-primary">
              {item.bloodGroup}
            </Badge>
            {item.neededAt && (
              <div className="flex min-w-0 items-center gap-3 rounded-2xl border border-primary/10 bg-white/75 px-4 py-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                  <CalendarDays size={19} aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Donation schedule · Bangladesh time
                  </span>
                  <time dateTime={item.neededAt} className="mt-1 block font-semibold text-foreground">
                    {formatDonationSchedule(item.neededAt)}
                  </time>
                </span>
              </div>
            )}
          </div>
        </div>
      </Card>
      <Card>
        <h2 className="display text-2xl sm:text-3xl">Hospital and location</h2>
        <dl className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border border-border/70 bg-gradient-to-br from-background to-blush/15 p-4">
            <dt className="flex items-center gap-2 text-sm text-muted-foreground">
              <Building2 size={17} className="text-primary" aria-hidden="true" />
              Hospital
            </dt>
            <dd className="mt-2 font-semibold break-words">{item.hospital}</dd>
          </div>
          <div className="rounded-2xl border border-border/70 bg-gradient-to-br from-background to-blush/15 p-4">
            <dt className="flex items-center gap-2 text-sm text-muted-foreground">
              <MapPin size={17} className="text-primary" aria-hidden="true" />
              Location
            </dt>
            <dd className="mt-2 font-semibold break-words">
              {location || "Loading location details…"}
            </dd>
          </div>
          {item.address && (
            <div className="rounded-2xl border border-border/70 bg-gradient-to-br from-background to-blush/15 p-4 sm:col-span-2">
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
        {item.status === "pending" && (guest || item.canClaim) && (
          <div
            data-request-donate-action=""
            className="mt-6 border-t border-border/70 pt-5"
          >
            {phoneRequired && (
              <p role="alert" className="mb-4 text-sm leading-relaxed text-muted-foreground">
                Add a mobile number to your profile so the requester can coordinate with you.{" "}
                <Link className="font-semibold text-primary underline" href="/dashboard/profile">
                  Update your profile
                </Link>{" "}
                and return here to confirm.
              </p>
            )}
            <div className="flex justify-end">
            {guest ? (
              <Link
                className={cn(buttonVariants({ size: "lg" }), "w-full sm:w-auto")}
                href={`/login?next=/donation-requests/${id}`}
              >
                <HeartPulse aria-hidden="true" />
                Log in to donate
              </Link>
            ) : (
              <Button
                size="lg"
                className="w-full sm:w-auto"
                disabled={working}
                onClick={openConfirmation}
              >
                <HeartPulse aria-hidden="true" />
                {working ? "Verifying…" : "I can donate"}
              </Button>
            )}
            </div>
          </div>
        )}
      </Card>
      {item.message && (
        <Card className="border-border/80 bg-gradient-to-br from-card to-blush/15">
          <h2 className="display text-2xl sm:text-3xl">Request information</h2>
          <p className="mt-4 leading-relaxed text-muted-foreground break-words">{item.message}</p>
        </Card>
      )}
      {item.assignedDonorName !== undefined && (
        <Contact
          title="Assigned donor"
          name={item.assignedDonorName}
          email={item.assignedDonorEmail}
          phone={item.assignedDonorPhoneNumber}
        />
      )}
      {item.requesterEmail && (
        <Contact title="Requester contact" name={item.requesterName}
          email={item.requesterEmail} phone={item.contactNumber} />
      )}
      {error && <p role="alert" className="mt-4 text-sm font-medium text-destructive">{error}</p>}
      <dialog
        ref={dialog}
        aria-labelledby="confirm-donation-title"
        aria-describedby="confirm-donation-description"
        onCancel={(event) => {
          event.preventDefault();
          if (!working) setConfirming(null);
        }}
        className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-lg rounded-3xl border bg-card p-6 text-foreground shadow-floating backdrop:bg-foreground/40 sm:p-8"
      >
        <h2 id="confirm-donation-title" className="display text-3xl">
          Confirm your donation
        </h2>
        <p id="confirm-donation-description" className="mt-3 leading-relaxed text-muted-foreground">
          Confirm only if you can help with this blood donation request.
        </p>
        {confirming && (
          <div className="mt-5 space-y-4 text-sm font-semibold">
            <label className="block">Donor name<Input readOnly value={confirming.name} /></label>
            <label className="block">Donor email<Input readOnly value={confirming.email} /></label>
            <label className="block">
              Donor mobile number
              <Input readOnly value={confirming.phoneNumber ?? "Not provided"} />
            </label>
            <p className="font-normal">
              The requester will see these contact details after you confirm.
            </p>
          </div>
        )}
        <div className="mt-7 flex flex-wrap justify-end gap-2">
          <Button
            variant="ghost"
            disabled={working}
            onClick={() => setConfirming(null)}
          >
            Cancel
          </Button>
          <Button disabled={working} onClick={claim}>
            {working ? "Confirming…" : "Confirm Donation"}
          </Button>
        </div>
      </dialog>
    </div>
  );
}

function Contact({ title, name, email, phone }: {
  title: string;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
}) {
  return (
    <Card className="[overflow-wrap:anywhere]">
      <h2 className="display text-2xl sm:text-3xl">{title}</h2>
      <dl className="mt-4 grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><dt className="eyebrow">Name</dt><dd>{name || "Unavailable"}</dd></div>
        <div>
          <dt className="eyebrow">Email</dt>
          <dd>{email ? <a className="text-primary underline" href={`mailto:${email}`}>{email}</a> : "Unavailable"}</dd>
        </div>
        <div>
          <dt className="eyebrow">Phone</dt>
          <dd>{phone ? <a className="text-primary underline" href={`tel:${phone}`}>{phone}</a> : "Unavailable"}</dd>
        </div>
      </dl>
    </Card>
  );
}
