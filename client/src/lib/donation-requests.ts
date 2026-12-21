"use client";

import { authClient } from "./auth-client";
import { apiBase } from "./identity";
import type { Choices } from "./master-data";

export type DonationRequest = {
  id: string;
  recipientName: string;
  bloodGroup: string;
  districtId: string;
  locationType?: "upazila" | "cityCorporation";
  upazilaId: string | null;
  cityCorporationId?: string | null;
  neededAt: string | null;
  hospital: string;
  address?: string;
  message?: string;
  contactNumber?: string;
  status: "pending" | "inprogress" | "done" | "canceled";
  version: number;
  createdAt: string | null;
  assignedAt?: string | null;
  canClaim?: boolean;
  assignedDonorId?: string | null;
  assignedDonorName?: string | null;
  assignedDonorEmail?: string | null;
  requesterName?: string;
  requesterEmail?: string;
};

export function donationRequestStatusLabel(status: DonationRequest["status"]) {
  return status === "inprogress"
    ? "In progress"
    : status.charAt(0).toUpperCase() + status.slice(1);
}

export function requestLocationLabel(
  item: Pick<DonationRequest, "districtId" | "locationType" | "upazilaId" | "cityCorporationId">,
  choices: Choices,
) {
  const district = choices.districts.find((entry) => entry.code === item.districtId);
  const area =
    item.locationType === "cityCorporation"
      ? choices.cityCorporations.find(
          (entry) =>
            entry.districtId === item.districtId && entry.code === item.cityCorporationId,
        )
      : choices.upazilas.find(
          (entry) => entry.districtId === item.districtId && entry.code === item.upazilaId,
        );
  return [area?.name, district?.name].filter(Boolean).join(", ") || "Location unavailable";
}

const donationSchedule = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Dhaka",
});

export function formatDonationSchedule(value: string | null) {
  if (!value) return "Date and time unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date and time unavailable"
    : `${donationSchedule.format(date)} Bangladesh time`;
}

export async function bearer() {
  const session = await authClient.token();
  if (!session.data?.token) throw new Error("SIGN_IN_REQUIRED");
  return session.data.token;
}

export async function requestApi(path: string, options: RequestInit = {}) {
  const response = await fetch(apiBase + path, {
    ...options,
    cache: "no-store",
    redirect: "error",
    signal: options.signal ?? AbortSignal.timeout(8000),
  });
  const body = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(body?.error ?? "Could not complete the request.");
    Object.assign(error, { status: response.status, code: body?.code, fields: body?.fields });
    throw error;
  }
  return body;
}
