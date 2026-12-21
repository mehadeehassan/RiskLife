"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  LoaderCircle,
  UserRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, NativeSelect } from "@/components/ui/fields";
import { authClient } from "@/lib/auth-client";
import { bloodGroups } from "@/lib/blood-groups";
import { getDistricts, getUpazilasByDistrict, isValidLocation } from "@/lib/locations";

const label =
  "grid min-w-0 gap-1.5 text-sm font-semibold [&_input]:font-normal [&_select]:font-normal";

function PasswordField({ confirm = false }) {
  const [visible, setVisible] = useState(false);
  const name = confirm ? "confirm" : "password";
  const title = confirm ? "Confirm password" : "Password";
  return (
    <div className={label}>
      <label htmlFor={name}>{title}</label>
      <div className="relative">
        <Input
          required
          id={name}
          name={name}
          type={visible ? "text" : "password"}
          minLength={8}
          maxLength={128}
          autoComplete="new-password"
          placeholder={confirm ? "Repeat password" : "At least 8 characters"}
          className="pr-11"
        />
        <Button
          variant="ghost"
          size="sm"
          className="absolute inset-y-0 right-0 text-muted-foreground"
          aria-label={`${visible ? "Hide" : "Show"} ${title.toLowerCase()}`}
          aria-pressed={visible}
          onClick={() => setVisible(!visible)}
        >
          {visible ? <EyeOff /> : <Eye />}
        </Button>
      </div>
    </div>
  );
}

export function RegistrationForm() {
  const router = useRouter();
  const [district, setDistrict] = useState("");
  const [photo, setPhoto] = useState<File>();
  const [error, setError] = useState("");
  const [state, setState] = useState<"idle" | "uploading" | "creating" | "success">("idle");
  const busy = useRef(false);
  const uploaded = useRef<{ url: string; until: number } | null>(null);
  const [preview, setPreview] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const message = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (state !== "success") return;
    const timer = setTimeout(() => router.replace("/"), 2200);
    return () => clearTimeout(timer);
  }, [state, router]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  function changePhoto(file?: File) {
    setError("");
    if (
      file &&
      (!["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
        !file.size ||
        file.size > 2 * 1024 * 1024)
    ) {
      setError("Choose a JPEG, PNG or WebP photo up to 2 MB.");
      file = undefined;
    }
    if (fileInput.current) fileInput.current.value = "";
    uploaded.current = null;
    setPreview(file ? URL.createObjectURL(file) : "");
    setPhoto(file);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current || state !== "idle") return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const value = (key: string) => String(data.get(key) ?? "");
    const name = value("name").trim(),
      email = value("email").trim(),
      password = value("password");
    const districtId = value("districtId"),
      upazilaId = value("upazilaId"),
      bloodGroup = value("bloodGroup");
    const fail = (text: string, field?: string) => {
      setError(text);
      const target = field ? form.querySelector<HTMLElement>(`[name="${field}"]`) : message.current;
      requestAnimationFrame(() => target?.focus());
    };
    if (!name) return fail("Enter your full name.", "name");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      return fail("Enter a valid email address.", "email");
    if (!bloodGroups.some((g) => g === bloodGroup))
      return fail("Choose a blood group.", "bloodGroup");
    if (!isValidLocation(districtId, upazilaId))
      return fail("Select an upazila in your district.", "upazilaId");
    if (!password.trim() || password.length < 8 || password.length > 128)
      return fail("Use 8 to 128 characters.", "password");
    if (password !== value("confirm")) return fail("Passwords do not match.", "confirm");

    setError("");
    busy.current = true;
    try {
      if (photo && (!uploaded.current || uploaded.current.until < Date.now())) {
        setState("uploading");
        const file = new FormData();
        file.set("image", photo);
        const response = await fetch("/api/uploads/avatar", { method: "POST", body: file });
        if (!response.ok)
          return fail(
            response.status === 429
              ? "Too many uploads. Wait a minute before retrying."
              : "Photo upload failed. Check the image or remove it to continue.",
          );
        const { url } = await response.json();
        if (typeof url !== "string") return fail("Could not upload your photo.");
        uploaded.current = { url, until: Date.now() + 9 * 60 * 1000 };
      }
      setState("creating");
      const { error } = await authClient.signUp.email({
        name,
        email,
        password,
        bloodGroup,
        districtId,
        upazilaId,
        image: uploaded.current?.url,
      });
      if (error) {
        if (error.status === 422)
          return fail("An account already uses this email. Try logging in.");
        if (error.status === 429) return fail("Too many attempts. Please wait a minute.");
        if (error.status === 400) {
          uploaded.current = null;
          return fail("Check your details and try again.");
        }
        return fail("We couldn't create your account. Please try again.");
      }
      setState("success");
    } catch {
      fail("We couldn't reach RiskLife. Check your connection and try again.");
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
    <Card className="rounded-2xl sm:p-8">
      <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">Create your donor account</h2>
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
                onChange={(e) => changePhoto(e.target.files?.[0])}
              />
              <div className="flex flex-wrap items-center gap-x-3">
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-9"
                  onClick={() => fileInput.current?.click()}
                >
                  <Camera />
                  {photo ? "Change photo" : "Upload photo"}
                </Button>
                {photo ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="min-h-9 px-0 text-primary"
                    onClick={() => changePhoto()}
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
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Blood group</legend>
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
              {bloodGroups.map((group) => (
                <label
                  key={group}
                  className="relative flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-input text-sm font-semibold has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary"
                >
                  <input
                    className="absolute inset-0 size-full cursor-pointer opacity-0"
                    type="radio"
                    name="bloodGroup"
                    value={group}
                    required
                  />
                  {group}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={label}>
              District
              <NativeSelect
                name="districtId"
                required
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
              >
                <option value="">Select district</option>
                {getDistricts().map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className={label}>
              Upazila
              <NativeSelect
                key={district}
                name="upazilaId"
                required
                disabled={!district}
                defaultValue=""
              >
                <option value="">Select upazila</option>
                {getUpazilasByDistrict(district).map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <PasswordField />
            <PasswordField confirm />
          </div>
        </fieldset>
        <p
          role="alert"
          tabIndex={-1}
          ref={message}
          className="mt-4 text-sm font-medium text-destructive empty:hidden"
        >
          {error}
        </p>
        <Button type="submit" size="lg" className="mt-6 w-full" disabled={state !== "idle"}>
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
