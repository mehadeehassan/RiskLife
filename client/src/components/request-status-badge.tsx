import { Badge } from "@/components/ui/badge";
import { Check, Circle, Clock3, X } from "lucide-react";
import {
  donationRequestStatusLabel,
  type DonationRequest,
} from "@/lib/donation-requests";

const variants = {
  pending: "warning",
  inprogress: "info",
  done: "success",
  canceled: "destructive",
} as const;

export function RequestStatusBadge({
  status,
}: {
  status: DonationRequest["status"];
}) {
  const icon =
    status === "pending" ? (
      <Clock3 aria-hidden="true" />
    ) : status === "inprogress" ? (
      <Circle aria-hidden="true" />
    ) : status === "done" ? (
      <Check aria-hidden="true" />
    ) : (
      <X aria-hidden="true" />
    );
  return (
    <Badge
      variant={variants[status]}
      className="min-w-[6.25rem] justify-center rounded-full px-2.5 py-1.5 shadow-sm"
    >
      {icon}
      {donationRequestStatusLabel(status)}
    </Badge>
  );
}
