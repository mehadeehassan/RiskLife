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
    <Card className="relative isolate grid min-w-0 gap-5 overflow-hidden border-border/80 bg-gradient-to-br from-card via-card to-blush/20 shadow-card motion-safe:transition-[transform,box-shadow,border-color] motion-safe:hover:-translate-y-0.5 motion-safe:hover:border-primary/20 motion-safe:hover:shadow-floating sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center [overflow-wrap:anywhere]">
      <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-primary/70" />
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge className="bg-blush px-3 py-1.5 font-display text-base text-primary">{item.bloodGroup}</Badge>
          <RequestStatusBadge status={item.status} />
        </div>
        <div>
          <h3 className="display text-2xl break-words">{item.recipientName}</h3>
          {item.requesterName && (
            <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
              <UserRound size={15} aria-hidden="true" />
              Requested by {item.requesterName}
            </p>
          )}
        </div>
        <dl className="grid gap-x-6 gap-y-3 text-sm text-muted-foreground sm:grid-cols-2">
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
          <div className="flex min-w-0 items-start gap-2 rounded-xl border border-primary/10 bg-white/60 px-3 py-2 sm:col-span-2">
            <CalendarDays size={16} className="mt-0.5 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <dt className="sr-only">Donation date and time</dt>
              <dd>{formatDonationSchedule(item.neededAt)}</dd>
            </div>
          </div>
          {history && (
            <div className="flex flex-wrap gap-x-2 border-t border-border/70 pt-3 sm:col-span-2">
              <dt className="font-semibold">{history}</dt>
              <dd>{formatDonationSchedule(history === "Created" ? item.createdAt : item.assignedAt ?? null)}</dd>
            </div>
          )}
        </dl>
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-4 sm:justify-end sm:border-t-0 sm:border-l sm:pl-5 sm:pt-0">
          {actions}
        </div>
      )}
    </Card>
  );
}
