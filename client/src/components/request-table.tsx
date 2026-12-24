"use client";

import Link from "next/link";
import { Check, Circle, Eye, Pencil, Trash2, XCircle } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { RequestStatusBadge } from "@/components/request-status-badge";
import type { DonationRequest } from "@/lib/donation-requests";
import { requestLocationLabel } from "@/lib/donation-requests";
import { formatBangladeshDate, formatBangladeshTime } from "@/lib/bangladesh-time";
import type { Choices } from "@/lib/master-data";
import { cn } from "@/lib/utils";

export type RequestTableProps = {
  items: DonationRequest[];
  choices: Choices | null;
  role: "donor" | "admin" | "volunteer";
  assignedScope?: boolean;
  working?: string;
  onResolve?: (item: DonationRequest, status: "done" | "canceled") => void;
  onDelete?: (item: DonationRequest) => void;
};

export function RequestTable({
  items,
  choices,
  role,
  assignedScope = false,
  working,
  onResolve,
  onDelete,
}: RequestTableProps) {
  return (
    <div className="max-w-full overflow-x-auto rounded-2xl border border-border/70 bg-card shadow-[0_8px_24px_rgba(64,20,38,.04)]">
      <table className="w-full min-w-[1120px] table-fixed border-collapse text-left text-sm">
        <caption className="sr-only">Blood donation requests</caption>
        <thead className="border-b border-border/80 bg-muted/70 text-xs font-bold uppercase tracking-[0.08em] text-muted-foreground">
          <tr>
            <th scope="col" className="w-[16%] px-5 py-4">Recipient</th>
            <th scope="col" className="w-[15%] px-4 py-4">Location</th>
            <th scope="col" className="w-[10%] px-4 py-4">Date</th>
            <th scope="col" className="w-[10%] px-4 py-4">Time</th>
            <th scope="col" className="w-[7%] px-4 py-4 text-center">Blood</th>
            <th scope="col" className="w-[9%] px-4 py-4">Status</th>
            <th scope="col" className="w-[15%] px-4 py-4">Donor info</th>
            <th scope="col" className="w-[18%] px-5 py-4 text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/70 bg-card">
          {items.map((item) => {
            const date = item.neededAt ? formatBangladeshDate(item.neededAt) : null;
            const time = item.neededAt ? formatBangladeshTime(item.neededAt) : null;
            const location = choices ? requestLocationLabel(item, choices) : "Loading location";
            const locationParts = location.includes(", ")
              ? location.split(", ")
              : [location];
            const area = locationParts[0] ?? "Location unavailable";
            const district = locationParts.slice(1).join(", ");
            return (
              <tr key={item.id} className="align-top transition-colors hover:bg-blush/20">
                <th scope="row" className="px-5 py-5 align-middle">
                  <div className="rounded-lg border-l-2 border-primary/25 pl-3">
                    <span className="block break-words text-[0.95rem] font-bold text-foreground">{item.recipientName}</span>
                    {item.hospital && (
                      <span className="mt-1.5 block break-words text-xs leading-5 text-muted-foreground">
                        <span className="font-semibold text-foreground/60">Hospital:</span>{" "}
                        {item.hospital}
                      </span>
                    )}
                  </div>
                </th>
                <td className="px-4 py-5 align-middle leading-5">
                  <span className="block break-words text-sm font-semibold text-foreground">{area}</span>
                  {district && (
                    <span className="mt-1 block break-words text-xs text-muted-foreground">{district}</span>
                  )}
                </td>
                <td className="whitespace-nowrap px-4 py-5 font-medium">{date ?? "Unavailable"}</td>
                <td className="px-4 py-5">
                  {time ? (
                    <div>
                      <span className="block whitespace-nowrap font-medium">{time}</span>
                      <span className="mt-1 block text-[11px] font-semibold text-muted-foreground">BD time</span>
                    </div>
                  ) : <span className="text-muted-foreground">Unavailable</span>}
                </td>
                <td className="px-4 py-5 text-center">
                  <span className="inline-flex min-w-10 justify-center rounded-full border border-primary/10 bg-blush/70 px-2.5 py-1.5 font-bold text-primary">{item.bloodGroup}</span>
                </td>
                <td className="px-4 py-5"><RequestStatusBadge status={item.status} /></td>
                <td className="max-w-56 px-4 py-5">
                  {item.status === "inprogress" ? (
                    <div className="min-w-36 rounded-xl border border-border/70 bg-muted/35 px-3 py-2.5 break-words">
                      {item.assignedDonorName && (
                        <span className="block text-xs font-bold text-foreground">{item.assignedDonorName}</span>
                      )}
                      {item.assignedDonorPhoneNumber ? (
                        <a className="mt-1 block text-xs font-semibold text-primary underline decoration-primary/30 underline-offset-2" href={`tel:${item.assignedDonorPhoneNumber}`}>
                          {item.assignedDonorPhoneNumber}
                        </a>
                      ) : (
                        <span className="mt-1 block text-xs text-muted-foreground">Phone: Not provided</span>
                      )}
                      {item.assignedDonorEmail ? (
                        <a
                          className="mt-1 block break-all text-[11px] font-medium leading-4 text-primary underline decoration-primary/30 underline-offset-2"
                          href={`mailto:${item.assignedDonorEmail}`}
                        >
                          {item.assignedDonorEmail}
                        </a>
                      ) : (
                        <span className="mt-1 block text-xs text-muted-foreground">Email: Not provided</span>
                      )}
                    </div>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-muted/70 px-2.5 py-1.5 text-xs font-medium text-muted-foreground">
                      <Circle aria-hidden="true" className="size-2 fill-current" />
                      Not assigned
                    </span>
                  )}
                </td>
                <td className="px-5 py-5">
                  <div className="flex min-w-max flex-nowrap justify-end gap-1.5">
                    <Link
                      className={cn(buttonVariants({ variant: "outline", size: "sm" }), "size-9 min-h-9 min-w-9 rounded-full p-0")}
                      href={`/donation-requests/${item.id}`}
                      aria-label={`View ${item.recipientName}'s request`}
                      title="View request"
                    >
                      <Eye aria-hidden="true" />
                    </Link>
                    {role === "admin" && item.status === "pending" && (
                      <Link
                        className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "size-9 min-h-9 min-w-9 rounded-full p-0")}
                        href={`/dashboard/requests/${item.id}/edit`}
                        aria-label={`Edit ${item.recipientName}'s request`}
                        title="Edit request"
                      >
                        <Pencil aria-hidden="true" />
                      </Link>
                    )}
                    {!assignedScope && role === "donor" && item.status === "pending" && (
                      <Link
                        className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "size-9 min-h-9 min-w-9 rounded-full p-0")}
                        href={`/dashboard/requests/${item.id}/edit`}
                        aria-label={`Edit ${item.recipientName}'s request`}
                        title="Edit request"
                      >
                        <Pencil aria-hidden="true" />
                      </Link>
                    )}
                    {item.status === "inprogress" && onResolve && (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="size-9 min-h-9 min-w-9 rounded-full p-0"
                          disabled={working === item.id}
                          onClick={() => onResolve(item, "done")}
                          aria-label={`Mark ${item.recipientName}'s request done`}
                          title="Mark done"
                        >
                          <Check aria-hidden="true" />
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          className="size-9 min-h-9 min-w-9 rounded-full p-0"
                          disabled={working === item.id}
                          onClick={() => onResolve(item, "canceled")}
                          aria-label={`Cancel ${item.recipientName}'s request`}
                          title="Cancel request"
                        >
                          <XCircle aria-hidden="true" />
                        </Button>
                      </>
                    )}
                    {!assignedScope && item.status === "pending" && onResolve && (
                      <Button
                        size="sm"
                        variant="destructive"
                        className="size-9 min-h-9 min-w-9 rounded-full p-0"
                        disabled={working === item.id}
                        onClick={() => onResolve(item, "canceled")}
                        aria-label={`Cancel ${item.recipientName}'s request`}
                        title="Cancel request"
                      >
                        <XCircle aria-hidden="true" />
                      </Button>
                    )}
                    {(role === "admin" || (!assignedScope && role === "donor")) && onDelete && (
                      <Button
                        size="sm"
                        variant="destructive"
                        className="size-9 min-h-9 min-w-9 rounded-full p-0"
                        disabled={working === item.id}
                        onClick={() => onDelete(item)}
                        aria-label={`Delete ${item.recipientName}'s request`}
                        title="Delete request"
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
