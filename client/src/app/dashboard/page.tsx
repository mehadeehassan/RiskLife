import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { DashboardAnalytics } from '@/components/dashboard-analytics';
import { requireDashboardUser } from '@/lib/server-session';
import { CircleCheck } from 'lucide-react';
import Image from 'next/image';
import { RecentDonationRequests } from './recent-requests';

export default async function DashboardPage() {
  const user = await requireDashboardUser();
  return (
    <div className="space-y-8">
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
            {user.role === 'donor'
              ? 'Follow requests you created and the donations you accepted.'
              : 'Your RiskLife workspace for request updates and community activity.'}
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
      <DashboardAnalytics role={user.role} />
      {user.role !== 'donor' && <RecentDonationRequests />}
    </div>
  );
}
