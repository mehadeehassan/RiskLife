import Image from "next/image";
import { CircleCheck, Droplet, ClipboardList, UsersRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { requireDashboardUser } from "@/lib/server-session";

export default async function DashboardPage() {
  const user = await requireDashboardUser();
  const sections = [
    {
      icon: ClipboardList,
      title: "Donation requests",
      copy:
        user.role === "donor"
          ? "Follow the requests you make."
          : "Review requests from the community.",
    },
    { icon: Droplet, title: "Donation activity", copy: "See updates as requests progress." },
    { icon: UsersRound, title: "Community support", copy: "Learn how members support RiskLife." },
  ];
  return (
    <>
      <Card className="flex items-center justify-between gap-6 overflow-hidden rounded-2xl sm:p-8">
        <div className="min-w-0 space-y-4">
          <Badge variant="success" className="capitalize">
            <CircleCheck />
            {user.status}
          </Badge>
          <h2 className="text-page font-bold tracking-tight break-words">Welcome, {user.name}!</h2>
          <p className="max-w-md leading-relaxed text-muted-foreground">
            You’re signed in as <strong className="text-foreground capitalize">{user.role}</strong>.
            This is your space for blood donation updates and community support.
          </p>
        </div>
        <Image
          src="/donor.svg"
          alt=""
          width={260}
          height={206}
          className="hidden w-1/3 shrink-0 md:block"
        />
      </Card>
      <h2 className="mt-10 mb-4 text-xl font-semibold tracking-tight">Coming soon</h2>
      <div className="grid gap-4 md:grid-cols-3">
        {sections.map(({ icon: Icon, title, copy }) => (
          <Card key={title}>
            <span className="mb-5 grid size-11 place-items-center rounded-lg bg-primary/7 text-primary">
              <Icon size={21} />
            </span>
            <h3 className="font-semibold">{title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{copy}</p>
          </Card>
        ))}
      </div>
    </>
  );
}
