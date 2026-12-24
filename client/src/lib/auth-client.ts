"use client";

import { createAuthClient } from "better-auth/react";
import { inferAdditionalFields, jwtClient } from "better-auth/client/plugins";

export const authClient = createAuthClient({
  basePath: "/api/auth",
  plugins: [
    jwtClient(),
    inferAdditionalFields({
      user: {
        bloodGroup: { type: "string" as const, required: true as const },
        districtId: { type: "string" as const, required: true as const },
        upazilaId: { type: "string" as const, required: true as const },
        phoneNumber: {
          type: "string" as const,
          required: false as const,
          input: false as const,
        },
        role: {
          type: ["donor", "volunteer", "admin"] as ("donor" | "volunteer" | "admin")[],
          input: false,
          required: true,
        },
        status: {
          type: ["active", "blocked"] as ("active" | "blocked")[],
          input: false,
          required: true,
        },
      },
    }),
  ],
});

export type Session = typeof authClient.$Infer.Session;

export function useAuth() {
  const { data, error, isPending, refetch } = authClient.useSession();
  if (isPending) return { state: "loading" } as const;
  if (error) return { state: "error", refetch } as const;
  if (!data) return { state: "anonymous" } as const;
  if (data.user.status !== "active") return { state: "restricted" } as const;
  return { state: "authenticated", user: data.user } as const;
}


// Share concurrent Better Auth token requests across dashboard widgets.
let pendingToken: ReturnType<typeof authClient.token> | undefined;

export function getAuthToken() {
  pendingToken ??= authClient.token().finally(() => {
    pendingToken = undefined;
  });
  return pendingToken;
}
