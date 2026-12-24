"use client";

import Link from "next/link";
import { Check, Eye, Pencil, Trash2, XCircle } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { RequestStatusBadge } from "@/components/request-status-badge";
import type { DonationRequest } from "@/lib/donation-requests";
import { formatDonationSchedule, requestLocationLabel } from "@/lib/donation-requests";
import type { Choices } from "@/lib/master-data";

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
    <div className="overflow-x-auto rounded-2xl border border-border/70 bg-card">
      <table className="w-full min-w-[760px] border-collapse text-left text-sm">
        <caption className="sr-only">Blood donation requests</caption>
        <thead className="bg-muted/60 text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-3">Recipient</th>
            <th scope="col" className="px-4 py-3">Location</th>
            <th scope="col" className="px-4 py-3">Date</th>
            <th scope="col" className="px-4 py-3">Time</th>
            <th scope="col" className="px-4 py-3">Blood</th>
            <th scope="col" className="px-4 py-3">Status</th>
            <th scope="col" className="px-4 py-3">Donor info</th>
            <th scope="col" className="px-4 py-3">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/70">
          {items.map((item) => {
            const schedule = item.neededAt
              ? formatDonationSchedule(item.neededAt).replace(" · Bangladesh time", "")
              : "Unavailable";
            const match = schedule.match(/^(.+),\s*(.+)$/);
            const date = match?.[1] ?? schedule;
            const time = match?.[2] ?? "";
            const location = choices ? requestLocationLabel(item, choices) : "Loading location";
            return (
              <tr key={item.id} className="align-top">
                <th scope="row" className="max-w-40 px-4 py-4 font-semibold">
                  <span className="block break-words">{item.recipientName}</span>
                  {item.hospital && <span className="mt-1 block text-xs font-normal text-muted-foreground">{item.hospital}</span>}
                </th>
                <td className="max-w-48 px-4 py-4 break-words">{location}</td>
                <td className="whitespace-nowrap px-4 py-4">{date}</td>
                <td className="whitespace-nowrap px-4 py-4">{time || "Unavailable"}</td>
                <td className="px-4 py-4"><span className="rounded-full bg-blush px-2.5 py-1 font-bold text-primary">{item.bloodGroup}</span></td>
                <td className="px-4 py-4"><RequestStatusBadge status={item.status} /></td>
                <td className="max-w-52 px-4 py-4">
                  {item.status === "inprogress" ? (
                    <div className="space-y-1 break-words">
                      {item.assignedDonorName && <span className="block">{item.assignedDonorName}</span>}
                      {item.assignedDonorEmail && <a className="block text-primary underline" href={`mailto:${item.assignedDonorEmail}`}>{item.assignedDonorEmail}</a>}
                      {item.assignedDonorPhoneNumber ? (
                        <a className="block text-primary underline" href={`tel:${item.assignedDonorPhoneNumber}`}>{item.assignedDonorPhoneNumber}</a>
                      ) : item.assignedDonorName || item.assignedDonorEmail ? <span className="block text-muted-foreground">Not provided</span> : <span className="text-muted-foreground">Unavailable</span>}
                    </div>
                  ) : (
                    <span className="text-muted-foreground">Not assigned</span>
                  )}
                </td>
                <td className="px-4 py-4">
                  <div className="flex min-w-max flex-wrap gap-2">
                    <Link
                      className={buttonVariants({ variant: "outline", size: "sm" })}
                      href={`/donation-requests/${item.id}`}
                      aria-label={`View ${item.recipientName}'s request`}
                    >
                      <Eye aria-hidden="true" /> View
                    </Link>
                    {role === "admin" && item.status === "pending" && (
                      <Link className={buttonVariants({ variant: "secondary", size: "sm" })} href={`/dashboard/requests/${item.id}/edit`}>
                        <Pencil aria-hidden="true" /> Edit
                      </Link>
                    )}
                    {!assignedScope && role === "donor" && item.status === "pending" && (
                      <Link className={buttonVariants({ variant: "secondary", size: "sm" })} href={`/dashboard/requests/${item.id}/edit`}>
                        <Pencil aria-hidden="true" /> Edit
                      </Link>
                    )}
                    {item.status === "inprogress" && onResolve && (
                      <>
                        <Button size="sm" variant="secondary" disabled={working === item.id} onClick={() => onResolve(item, "done")}>
                          <Check aria-hidden="true" /> Done
                        </Button>
                        <Button size="sm" variant="destructive" disabled={working === item.id} onClick={() => onResolve(item, "canceled")}>
                          <XCircle aria-hidden="true" /> Cancel
                        </Button>
                      </>
                    )}
                    {!assignedScope && item.status === "pending" && onResolve && (
                      <Button size="sm" variant="destructive" disabled={working === item.id} onClick={() => onResolve(item, "canceled")}>
                        <XCircle aria-hidden="true" /> Cancel
                      </Button>
                    )}
                    {(role === "admin" || (!assignedScope && role === "donor")) && onDelete && (
                      <Button size="sm" variant="destructive" disabled={working === item.id} onClick={() => onDelete(item)}>
                        <Trash2 aria-hidden="true" /> Delete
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
