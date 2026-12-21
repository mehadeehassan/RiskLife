import { Card } from "@/components/ui/card";

export default function Loading() {
  return (
    <Card role="status" className="text-muted-foreground">
      Loading your profile…
    </Card>
  );
}
