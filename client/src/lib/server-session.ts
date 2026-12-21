import "server-only";
import { cache } from "react";
import { getSessionCookie } from "better-auth/cookies";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { dashboardPath } from "./dashboard-path";
import { apiBase, authFailure, verifyBearer, type Identity } from "./identity";

// React cache deduplicates the layout and page reads within this request only.
export const getIdentity = cache(async (): Promise<Identity> => {
  const incoming = new Headers(await headers());
  if (!getSessionCookie(incoming)) return { state: "anonymous" };
  try {
    const response = await fetch(apiBase + "/auth/token", {
      headers: { cookie: incoming.get("cookie") ?? "" },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return authFailure(response.status);
    const { token } = await response.json();
    if (!token || typeof token !== "string") return { state: "unavailable" };
    return await verifyBearer(token);
  } catch {
    return { state: "unavailable" };
  }
});

export async function requireDashboardUser() {
  const identity = await getIdentity();
  if (identity.state === "active") return identity.user;
  const next = dashboardPath((await headers()).get("x-dashboard-path"));
  const params = new URLSearchParams({ next });
  if (identity.state !== "anonymous") params.set("reason", identity.state);
  redirect("/login?" + params.toString());
}
