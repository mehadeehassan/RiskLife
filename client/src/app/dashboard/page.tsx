import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { requireDashboardUser } from '@/lib/server-session';
import { CircleCheck, ClipboardList, Droplet, UsersRound } from 'lucide-react';
import Image from 'next/image';
import { RecentDonationRequests } from './recent-requests';

export default async function DashboardPage() {
  const user = await requireDashboardUser();
  const sections = [
    {
      icon: ClipboardList,
      title: 'Donation requests',
      copy:
        user.role === 'donor'
          ? 'Follow the requests you make.'
          : 'Review requests from the community.',
    },
    { icon: Droplet, title: 'Donation activity', copy: 'See updates as requests progress.' },
    { icon: UsersRound, title: 'Community support', copy: 'Learn how members support RiskLife.' },
  ];
  return (
    <>
      <Card className="flex items-center justify-between gap-6 overflow-hidden rounded-3xl sm:p-10">
        <div className="min-w-0 space-y-4">
          <Badge variant="success" className="capitalize">
            <CircleCheck />
            {user.status}
          </Badge>
          <h2 className="display text-4xl break-words lg:text-5xl">
            Welcome, <span className="text-primary">{user.name}!</span>
          </h2>
          <p className="max-w-md leading-relaxed text-muted-foreground">
            You’re signed in as <strong className="capitalize text-primary text-xl">{user.role}</strong>
            . This is your space for blood donation updates and community support.
          </p>
        </div>
        <Image
          src="/community.webp"
          alt=""
          width={1200}
          height={1200}
          sizes="300px"
          className="hidden w-1/3 shrink-0 rounded-[48%_48%_1rem_1rem] md:block"
        />
      </Card>
      {user.role === 'donor' && <RecentDonationRequests />}
      <h2 className="display mt-10 mb-5 text-3xl">Workspace</h2>
      <div className="grid gap-4 md:grid-cols-3">
        {sections.map(({ icon: Icon, title, copy }) => (
          <Card key={title}>
            <span className="mb-5 grid size-11 place-items-center rounded-full bg-blush/60 text-primary">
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
