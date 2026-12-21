"use client";

import { useMasterData, isValidLocation, type Choices } from "@/lib/master-data";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { Camera, CircleCheck, Droplet, MapPin, MapPinned, Pencil, Phone } from "lucide-react";
import { Avatar } from "@/components/avatar";
import { DonorFields } from "@/components/donor-fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/fields";
import { authClient } from "@/lib/auth-client";
import { toast } from "@/lib/toast-store";
import { normalizeBangladeshPhone } from "@/lib/bangladesh-phone";
import type { Actor } from "@/lib/identity";
import { useAvatar } from "@/lib/use-avatar";

function Details({ user, data }: { user: Actor; data: Choices }) {
  const district = data.districts.find((area) => area.code === user.districtId);
  const upazila = data.upazilas.find(
    (area) => area.districtId === district?.code && area.code === user.upazilaId,
  );
  const details = [
    {
      icon: Droplet,
      label: "Blood group",
      value: data.bloodGroups.find((g) => g.label === user.bloodGroup)?.label,
    },
    { icon: MapPinned, label: "District", value: district?.name },
    { icon: MapPin, label: "Upazila", value: upazila?.name },
    { icon: Phone, label: "Mobile Number", value: user.phoneNumber || undefined },
  ];
  return (
    <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {details.map(({ icon: Icon, label, value }) => (
        <div key={label} className="min-w-0 rounded-2xl border bg-background p-4">
          <dt className="flex items-center gap-2 text-sm text-muted-foreground">
            <Icon size={18} className="text-primary" />
            {label}
          </dt>
          <dd
            className={`mt-3 whitespace-nowrap font-display ${
              (value?.length ?? 0) > 10 ? "text-xl" : "text-2xl"
            }`}
          >
            {value || "Not provided"}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function Profile({ user }: { user: Actor }) {
  const { data: choices, notice } = useMasterData();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [working, setWorking] = useState("");
  const [refreshing, startTransition] = useTransition();
  const { photo, preview, fileInput, changePhoto, upload, invalidate } = useAvatar();

  function closeEditor() {
    changePhoto();
    setError("");
    setEditing(false);
  }

  function fail(status?: number, message?: string) {
    if (status === 401 || status === 403) {
      window.location.replace("/login?next=%2Fdashboard%2Fprofile&reason=expired");
      return;
    }
    const text = message || "Could not save your profile. Please try again.";
    toast.error(text, { id: "profile-save" });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!choices || working || refreshing) return;
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") ?? "");
    const bloodGroup = data.get("bloodGroup");
    const districtId = String(data.get("districtId") ?? "");
    const upazilaId = String(data.get("upazilaId") ?? "");
    const rawPhoneNumber = String(data.get("phoneNumber") ?? "");
    const phoneNumber = rawPhoneNumber.trim()
      ? normalizeBangladeshPhone(rawPhoneNumber)
      : null;
    if (!name.trim() || name.length > 100 || /\p{Cc}/u.test(name))
      return setError("Enter a valid full name of up to 100 characters.");
    if (!choices.bloodGroups.some((group) => group.label === bloodGroup))
      return setError("Choose a blood group.");
    if (!isValidLocation(choices, districtId, upazilaId))
      return setError("Select an upazila in your district.");
    if ((rawPhoneNumber.trim() || user.phoneNumber) && !phoneNumber)
      return setError("Enter a valid Bangladesh mobile number like 01XXXXXXXXX.");

    setError("");
    setWorking("Saving…");
    try {
      const session = await authClient.token();
      const token = session.data?.token;
      if (!token) return fail(session.error?.status);
      if (photo) {
        setWorking("Uploading photo…");
        toast.loading("Uploading your profile photo…", { id: "profile-save" });
      }
      const result = await upload(token);
      if (result.error) return fail(result.status, result.error);
      if (photo) toast.loading("Saving your profile…", { id: "profile-save" });
      setWorking("Saving…");
      const response = await fetch("/api/users/me", {
        method: "PATCH",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          bloodGroup,
          districtId,
          upazilaId,
          ...(phoneNumber ? { phoneNumber } : {}),
          image: result.url,
        }),
      });
      if (response.status === 400) {
        invalidate();
        return fail(
          400,
          photo
            ? "Check your details and retry the photo upload."
            : "Check your profile details and try again.",
        );
      }
      if (!response.ok) return fail(response.status);
      startTransition(() => {
        closeEditor();
        toast.success("Profile saved.", { id: "profile-save" });
        router.refresh();
      });
    } catch {
      const message = "Could not reach RiskLife. Check your connection and try again.";
      toast.error(message, { id: "profile-save" });
    } finally {
      setWorking("");
    }
  }

  return (
    <Card className="mx-auto max-w-4xl overflow-hidden rounded-3xl p-0 sm:p-0">
      <div aria-hidden="true" className="flex h-24 justify-end overflow-hidden bg-wine sm:h-36">
        <svg viewBox="0 0 460 128" className="h-full shrink-0 text-blush/70" fill="none">
          <circle cx="316" cy="65" r="105" fill="currentColor" opacity=".18" />
          <circle cx="316" cy="65" r="80" fill="currentColor" opacity=".25" />
          <path
            d="M0 70h240l14-17 18 32 24-61 28 86 21-58 13 18h102"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      <div className="px-5 pb-6 sm:px-9 sm:pb-9">
        <div className="-mt-12 flex items-end justify-between gap-2">
          <Avatar
            user={user}
            preview={preview}
            className="size-24 bg-secondary text-2xl ring-4 ring-card sm:size-28"
          />
          {!editing && (
            <Button
              size="sm"
              variant="outline"
              disabled={!choices}
              onClick={() => {
                setEditing(true);
              }}
            >
              <Pencil />
              Edit profile
            </Button>
          )}
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-b pb-6">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <h2 className="display text-4xl sm:text-5xl">{user.name}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{user.email}</p>
          </div>
          <div className="flex flex-wrap gap-2 capitalize">
            <Badge>{user.role}</Badge>
            <Badge variant="success">
              <CircleCheck />
              {user.status}
            </Badge>
          </div>
        </div>
        <h3 className="display mt-7 mb-5 text-3xl">
          {editing ? "Edit profile" : "Blood group and location"}
        </h3>
        {!editing ? (
          choices ? (
            <Details user={user} data={choices} />
          ) : (
            notice
          )
        ) : (
          <form method="post" onSubmit={save} aria-busy={!!working || refreshing}>
            <fieldset className="min-w-0 space-y-5" disabled={!!working || refreshing}>
              <div>
                <input
                  hidden
                  type="file"
                  aria-label="Choose profile photo"
                  ref={fileInput}
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(event) => setError(changePhoto(event.target.files?.[0]))}
                />
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
                    <Camera />
                    Change photo
                  </Button>
                  {photo && (
                    <Button variant="ghost" size="sm" onClick={() => setError(changePhoto())}>
                      Cancel photo
                    </Button>
                  )}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  JPEG, PNG or WebP · Up to 2 MiB · Public on ImgBB after upload
                </p>
              </div>
              <label className="grid gap-1.5 text-sm font-semibold">
                Full name
                <Input
                  name="name"
                  autoComplete="name"
                  defaultValue={user.name}
                  required
                  maxLength={100}
                  className="font-normal"
                />
              </label>
              {choices && <DonorFields user={user} data={choices} />}
              <label className="grid gap-1.5 text-sm font-semibold">
                Mobile Number
                <Input
                  name="phoneNumber"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="01XXXXXXXXX"
                  defaultValue={user.phoneNumber ?? ""}
                  required={!!user.phoneNumber}
                  className="font-normal"
                />
                <span className="text-xs font-normal text-muted-foreground">
                  Bangladesh mobile number; +880 formats are normalized when saved.
                </span>
              </label>
              {error && (
                <p role="alert" className="text-sm font-medium break-words text-destructive">
                  {error}
                </p>
              )}
              <div className="flex flex-wrap justify-end gap-2 border-t pt-5">
                <Button size="sm" variant="ghost" onClick={closeEditor}>
                  Cancel
                </Button>
                <Button size="sm" type="submit">
                  {working || (refreshing ? "Refreshing…" : "Save changes")}
                </Button>
              </div>
            </fieldset>
          </form>
        )}
      </div>
    </Card>
  );
}
