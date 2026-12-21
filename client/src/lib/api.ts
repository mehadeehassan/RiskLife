"use client";

import { authClient } from "./auth-client";
import { authFailure, verifyBearer, type Identity } from "./identity";

let pending: Promise<Identity> | undefined;

async function readIdentity(): Promise<Identity> {
  try {
    const { data, error } = await authClient.token();
    if (!data?.token) return authFailure(error?.status ?? 503);
    return await verifyBearer(data.token);
  } catch {
    return { state: "unavailable" };
  }
}

// Share concurrent checks only. No browser storage or decoded identity.
export function getCurrentUser() {
  pending ??= readIdentity().finally(() => {
    pending = undefined;
  });
  return pending;
}
