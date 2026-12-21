import { Badge } from "@/components/ui/badge";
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
  return <Badge variant={variants[status]}>{donationRequestStatusLabel(status)}</Badge>;
}
