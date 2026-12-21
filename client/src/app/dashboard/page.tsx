import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { DashboardAnalytics } from '@/components/dashboard-analytics';
import { requireDashboardUser } from '@/lib/server-session';
import { CircleCheck } from 'lucide-react';
import Image from 'next/image';
import { DonationIllustration } from '@/components/donation-illustration';
import { RecentDonationRequests } from './recent-requests';

export default async function DashboardPage() {
  const user = await requireDashboardUser();
  const donor = user.role === 'donor';
  return (
    <div className="space-y-8">
      {donor ? (
        <Card className="grid items-center gap-5 sm:grid-cols-[minmax(0,1fr)_13rem] xl:grid-cols-[minmax(0,1fr)_16rem]">
          <div className="min-w-0 space-y-3">
            <Badge variant="success" className="capitalize">
              <CircleCheck /> {user.status} donor account
            </Badge>
            <h2 className="display text-3xl break-words sm:text-4xl">
              Welcome back, <span className="text-primary">{user.name}.</span>
            </h2>
            <p className="max-w-xl leading-relaxed text-muted-foreground">
              Follow requests you created and the donations you accepted.
            </p>
          </div>
          <DonationIllustration
            sizes="(min-width: 1280px) 256px, (min-width: 640px) 208px, 192px"
            className="max-w-48 shadow-none sm:max-w-none"
          />
        </Card>
      ) : (
        <Card className="relative grid gap-6 overflow-hidden border-0 bg-wine text-white sm:grid-cols-[minmax(0,1fr)_13rem] sm:items-center sm:p-8 lg:p-10">
          <div className="min-w-0 space-y-4">
            <Badge className="bg-white/10 text-white capitalize">
              <CircleCheck />
              {user.status}
            </Badge>
            <h2 className="display text-4xl break-words sm:text-5xl">
              Welcome back, <span className="text-blush">{user.name}.</span>
            </h2>
            <p className="max-w-xl leading-relaxed text-white/75">
              Your RiskLife workspace for request updates and community activity.
            </p>
            <p className="text-sm font-semibold capitalize text-blush">{user.role} account</p>
          </div>
          <Image
            src="/community.webp"
            alt=""
            width={1200}
            height={1200}
            sizes="(min-width: 640px) 208px, 112px"
            className="mx-auto size-28 rounded-3xl bg-white/10 object-contain sm:size-52"
          />
        </Card>
      )}
      <DashboardAnalytics role={user.role} />
      {!donor && <RecentDonationRequests />}
    </div>
  );
}
