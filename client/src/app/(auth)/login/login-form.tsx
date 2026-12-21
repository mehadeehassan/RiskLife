"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, LoaderCircle } from "lucide-react";
import { PasswordField } from "@/components/password-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/fields";
import { authClient } from "@/lib/auth-client";
import { getCurrentUser } from "@/lib/api";
import { toast } from "@/lib/toast-store";

const unavailable = "We couldn’t verify your session. Check your connection and try again.";
const blocked = "Access denied. This account is blocked. Contact an administrator for help.";
const notices = {
  expired: "Your session ended. Please log in again.",
  logout: "You’ve logged out successfully.",
  unavailable,
};

export function LoginForm({
  destination,
  notice,
}: {
  destination: string;
  notice?: keyof typeof notices;
}) {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (notice === "logout")
      toast.success(notices.logout, { id: "logout-success" });
    else if (notice === "expired")
      toast.info(notices.expired, { id: "session-expired" });
  }, [notice]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    const fields = new FormData(event.currentTarget);
    const email = String(fields.get("email") ?? "").trim();
    const password = String(fields.get("password") ?? "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setError("Enter a valid email address.");
    if (!password.trim()) return setError("Enter your password.");
    busy.current = true;
    setPending(true);
    setError("");
    let navigating = false;
    try {
      const { error: failure } = await authClient.signIn.email({
        email,
        password,
        rememberMe: fields.has("rememberMe"),
      });
      if (failure) {
        if (failure.status === 403) {
          setError(blocked);
          toast.error(blocked, { id: "login-attempt" });
          return;
        }
        if (failure.status === 429)
          return notifyFailure("Too many attempts. Please wait before trying again.");
        if (failure.status === 401 || failure.status === 400)
          return notifyFailure("Incorrect email or password.");
        return notifyFailure(unavailable);
      }
      const identity = await getCurrentUser();
      if (identity.state !== "active") {
        return notifyFailure(identity.state === "blocked" ? blocked : unavailable);
      }
      if (!toast.onNextPage("success", "Signed in successfully.", { id: "login-success" }))
        toast.success("Signed in successfully.", { id: "login-success" });
      window.location.replace(destination);
      navigating = true;
    } catch {
      notifyFailure(unavailable);
    } finally {
      if (!navigating) {
        busy.current = false;
        setPending(false);
      }
    }
  }

  function notifyFailure(message: string) {
    toast.error(message, { id: "login-attempt" });
  }

  return (
    <>
      <h2 className="display text-4xl sm:text-5xl">Welcome back</h2>
      <p className="mt-2 text-muted-foreground">Log in to your RiskLife dashboard.</p>
      {notice && !["logout", "expired"].includes(notice) && !pending && !error && (
        <p role="status" className="mt-5 rounded-md bg-muted p-3 text-sm">
          {notices[notice]}
          {notice === "unavailable" && (
            <Link
              href={destination}
              prefetch={false}
              className="ml-1 font-semibold text-primary underline"
            >
              Retry
            </Link>
          )}
        </p>
      )}
      <form method="post" onSubmit={submit} aria-busy={pending} className="mt-7">
        <fieldset disabled={pending} className="space-y-5">
          <label className="grid gap-1.5 text-sm font-semibold">
            Email address
            <Input
              required
              type="email"
              name="email"
              placeholder="you@example.com"
              autoComplete="email"
              maxLength={254}
              className="font-normal"
            />
          </label>
          <PasswordField login />
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <label className="flex cursor-pointer items-center gap-2">
              <input name="rememberMe" type="checkbox" className="size-4 accent-primary" />
              Remember me
            </label>
            <span
              role="link"
              aria-disabled="true"
              title="Password reset is not yet available"
              className="cursor-not-allowed text-muted-foreground"
            >
              Forgot password?
            </span>
          </div>
        </fieldset>
        {error && (
          <p role="alert" className="mt-4 text-sm font-medium text-destructive">
            {error}
          </p>
        )}
        <Button size="lg" type="submit" disabled={pending} className="mt-6 w-full">
          {pending ? (
            <>
              <LoaderCircle className="animate-spin" />
              Logging in…
            </>
          ) : (
            <>
              Log in
              <ArrowRight />
            </>
          )}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        New to RiskLife?{" "}
        <Link
          href="/register"
          prefetch={false}
          className="font-semibold text-primary hover:underline"
        >
          Create an account
        </Link>
      </p>
    </>
  );
}
