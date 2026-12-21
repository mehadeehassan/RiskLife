import type { ReactNode } from "react";
import { Building2, CalendarDays, MapPin, UserRound } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { RequestStatusBadge } from "@/components/request-status-badge";
import {
  formatDonationSchedule,
  requestLocationLabel,
  type DonationRequest,
} from "@/lib/donation-requests";
import type { Choices } from "@/lib/master-data";

export function DonationRequestSummary({
  item,
  choices,
  actions,
  history,
}: {
  item: DonationRequest;
  choices?: Choices | null;
  actions?: ReactNode;
  history?: "Created" | "Assigned";
}) {
  return (
    <Card className={history
      ? "grid min-w-0 gap-4 [overflow-wrap:anywhere]"
      : "grid gap-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"}>
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge className="bg-blush text-primary">{item.bloodGroup}</Badge>
          <RequestStatusBadge status={item.status} />
        </div>
        <div>
          <h3 className="text-lg font-semibold break-words">{item.recipientName}</h3>
          {item.requesterName && (
            <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
              <UserRound size={15} aria-hidden="true" />
              Requested by {item.requesterName}
            </p>
          )}
        </div>
        <dl className="grid gap-x-5 gap-y-2 text-sm text-muted-foreground sm:grid-cols-2">
          <div className="flex min-w-0 items-start gap-2">
            <MapPin size={16} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <dt className="sr-only">Location</dt>
              <dd>{choices ? requestLocationLabel(item, choices) : "Location details unavailable"}</dd>
            </div>
          </div>
          <div className="flex min-w-0 items-start gap-2">
            <Building2 size={16} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <dt className="sr-only">Hospital</dt>
              <dd className="break-words">{item.hospital || "Hospital not provided"}</dd>
            </div>
          </div>
          <div className="flex min-w-0 items-start gap-2 sm:col-span-2">
            <CalendarDays size={16} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <dt className="sr-only">Donation date and time</dt>
              <dd>{formatDonationSchedule(item.neededAt)}</dd>
            </div>
          </div>
          {history && (
            <div className="flex flex-wrap gap-x-2 border-t pt-3 sm:col-span-2">
              <dt className="font-semibold">{history}</dt>
              <dd>{formatDonationSchedule(history === "Created" ? item.createdAt : item.assignedAt ?? null)}</dd>
            </div>
          )}
        </dl>
      </div>
      {actions && (
        <div className={history
          ? "flex flex-wrap items-center gap-2"
          : "flex flex-wrap items-center gap-2 border-t pt-4 sm:justify-end sm:border-t-0 sm:border-l sm:pl-5 sm:pt-0"}>
          {actions}
        </div>
      )}
    </Card>
  );
}
