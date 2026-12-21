"use client";

import { useMasterData, isValidLocation } from "@/lib/master-data";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Camera, CheckCircle2, LoaderCircle, UserRound } from "lucide-react";
import { PasswordField } from "@/components/password-field";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DonorFields } from "@/components/donor-fields";
import { useAvatar } from "@/lib/use-avatar";
import { Input } from "@/components/ui/fields";
import { authClient } from "@/lib/auth-client";
import { toast } from "@/lib/toast-store";

const label =
  "grid min-w-0 gap-1.5 text-sm font-semibold [&_input]:font-normal [&_select]:font-normal";

export function RegistrationForm() {
  const { data: choices, notice } = useMasterData();
  const router = useRouter();
  const { photo, preview, fileInput, upload, changePhoto, invalidate } = useAvatar();
  const [error, setError] = useState("");
  const [state, setState] = useState<"idle" | "uploading" | "creating" | "success">("idle");
  const busy = useRef(false);
  const message = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (state !== "success") return;
    toast.success("Your donor account is ready.", { id: "registration-submit" });
    const timer = setTimeout(() => router.replace("/"), 2200);
    return () => clearTimeout(timer);
  }, [state, router]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!choices || busy.current || state !== "idle") return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const value = (key: string) => String(data.get(key) ?? "");
    const name = value("name").trim(),
      email = value("email").trim(),
      password = value("password");
    const districtId = value("districtId"),
      upazilaId = value("upazilaId"),
      bloodGroup = value("bloodGroup");
    const fail = (text: string, field?: string, notify = false) => {
      if (notify) {
        setError("");
        toast.error(text, { id: "registration-submit" });
      } else {
        setError(text);
      }
      const target = field ? form.querySelector<HTMLElement>(`[name="${field}"]`) : message.current;
      if (!notify) requestAnimationFrame(() => target?.focus());
    };
    if (!name) return fail("Enter your full name.", "name");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return fail("Enter a valid email address.", "email");
    if (!choices.bloodGroups.some((g) => g.label === bloodGroup))
      return fail("Choose a blood group.", "bloodGroup");
    if (!isValidLocation(choices, districtId, upazilaId))
      return fail("Select an upazila in your district.", "upazilaId");
    if (!password.trim() || password.length < 8 || password.length > 128)
      return fail("Use 8 to 128 characters.", "password");
    if (password !== value("confirm")) return fail("Passwords do not match.", "confirm");

    setError("");
    busy.current = true;
    try {
      if (photo) {
        setState("uploading");
        toast.loading("Uploading your photo…", { id: "registration-submit" });
      }
      const result = await upload();
      if (result.error) return fail(result.error, undefined, true);
      setState("creating");
      if (photo) toast.loading("Creating your account…", { id: "registration-submit" });
      const { error } = await authClient.signUp.email({
        name,
        email,
        password,
        bloodGroup,
        districtId,
        upazilaId,
        image: result.url,
      });
      if (error) {
        if (error.status === 422)
          return fail("An account already uses this email. Try logging in.", undefined, true);
        if (error.status === 429)
          return fail("Too many attempts. Please wait a minute.", undefined, true);
        if (error.status === 400) {
          invalidate();
          return fail("Check your details and try again.", undefined, true);
        }
        return fail("We couldn't create your account. Please try again.", undefined, true);
      }
      setState("success");
    } catch {
      fail("We couldn't reach RiskLife. Check your connection and try again.", undefined, true);
    } finally {
      setState((current) => (current === "success" ? current : "idle"));
      busy.current = false;
    }
  }

  if (state === "success")
    return (
      <Card role="status" className="text-center sm:py-16">
        <CheckCircle2 className="mx-auto mb-4 size-12 text-success" />
        <h2 className="text-section font-bold">Welcome to RiskLife!</h2>
        <p className="mt-2 text-muted-foreground">Your donor account is ready. Taking you home…</p>
      </Card>
    );

  return (
    <Card className="rounded-3xl sm:p-9">
      <h2 className="display text-3xl sm:text-4xl">Create your donor account</h2>
      <p className="mt-1.5 text-sm text-muted-foreground">
        Enter your details to register as a blood donor.
      </p>
      <form method="post" onSubmit={submit} aria-busy={state !== "idle"}>
        <fieldset disabled={state !== "idle"} className="mt-6 min-w-0 space-y-5">
          <div className="flex items-center gap-4">
            <div className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-full bg-primary/7 text-primary">
              {preview ? (
                <Image
                  unoptimized
                  src={preview}
                  alt="Selected photo"
                  width={64}
                  height={64}
                  className="size-full object-cover"
                />
              ) : (
                <UserRound className="size-8" strokeWidth={1.7} />
              )}
            </div>
            <div>
              <input
                hidden
                ref={fileInput}
                aria-label="Profile photo"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => setError(changePhoto(e.target.files?.[0]))}
              />
              <div className="flex flex-wrap items-center gap-x-3">
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11"
                  onClick={() => fileInput.current?.click()}
                >
                  <Camera />
                  {photo ? "Change photo" : "Upload photo"}
                </Button>
                {photo ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="min-h-11 px-0 text-primary"
                    onClick={() => setError(changePhoto())}
                  >
                    Remove
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">Optional</span>
                )}
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                JPG, PNG or WebP · Up to 2 MB · Public on ImgBB
              </p>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={label}>
              Full name
              <Input
                required
                name="name"
                autoComplete="name"
                maxLength={100}
                placeholder="Your full name"
              />
            </label>
            <label className={label}>
              Email address
              <Input
                required
                name="email"
                type="email"
                autoComplete="email"
                maxLength={254}
                placeholder="you@example.com"
              />
            </label>
          </div>
          {choices ? <DonorFields data={choices} /> : notice}
          <div className="grid gap-4 sm:grid-cols-2">
            <PasswordField />
            <PasswordField confirm />
          </div>
        </fieldset>
        <p
          role="alert"
          tabIndex={-1}
          ref={message}
          className="mt-4 text-sm font-medium break-words text-destructive empty:hidden"
        >
          {error}
        </p>
        <Button
          type="submit"
          size="lg"
          className="mt-6 w-full"
          disabled={!choices || state !== "idle"}
        >
          {state === "idle" ? (
            <>
              Create account <ArrowRight />
            </>
          ) : (
            <>
              <LoaderCircle className="animate-spin" />
              {state === "uploading" ? "Uploading photo…" : "Creating account…"}
            </>
          )}
        </Button>
      </form>
    </Card>
  );
}
