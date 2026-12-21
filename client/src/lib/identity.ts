export type Actor = {
  id: string;
  bloodGroup: string | null;
  districtId: string | null;
  upazilaId: string | null;
  name: string;
  email: string;
  image: string | null;
  phoneNumber?: string | null;
  role: "donor" | "volunteer" | "admin";
  status: "active";
};

export type Identity =
  { state: "active"; user: Actor } | { state: "anonymous" | "expired" | "blocked" | "unavailable" };

export const apiBase = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api";

export function authFailure(status: number): Identity {
  if (status === 401) return { state: "expired" };
  if (status === 403) return { state: "blocked" };
  return { state: "unavailable" };
}

export async function verifyBearer(token: string): Promise<Identity> {
  const response = await fetch(apiBase + "/auth/me", {
    headers: { Authorization: `Bearer ${token}` },
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return authFailure(response.status);
  const user: Actor = await response.json();
  if (user?.status !== "active" || !["admin", "volunteer", "donor"].includes(user.role)) {
    return { state: "blocked" };
  }
  if (!user.id || typeof user.name !== "string" || typeof user.email !== "string") {
    return { state: "unavailable" };
  }
  if (
    user.phoneNumber !== undefined &&
    user.phoneNumber !== null &&
    typeof user.phoneNumber !== "string"
  ) {
    return { state: "unavailable" };
  }
  return { state: "active", user };
}
