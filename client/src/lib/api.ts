"use client";

import { authClient } from "./auth-client";

let pending: Promise<string | undefined> | undefined;

// Share simultaneous requests only. No persistent bearer or decoded identity.
async function getToken() {
  pending ??= authClient
    .token()
    .then(({ data }) => data?.token)
    .finally(() => {
      pending = undefined;
    });
  return pending;
}

export async function getCurrentUser() {
  const token = await getToken();
  if (!token) throw new Error("Unable to authenticate the current session.");
  const base = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api";
  return fetch(base + "/auth/me", {
    headers: { Authorization: `Bearer ${token}` },
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
  });
}
