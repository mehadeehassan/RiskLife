import { DashboardAnalytics } from '@/components/dashboard-analytics';
import { RiskLifeIllustration } from '@/components/risklife-illustration';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { requireDashboardUser } from '@/lib/server-session';
import { CircleCheck } from 'lucide-react';
import { DonorIllustrationCard } from './donor-illustration-card';
import { RecentDonationRequests } from './recent-requests';
import { MyDonationRequests } from './my-donation-requests/my-requests';

export default async function DashboardPage() {
  const user = await requireDashboardUser();
  const donor = user.role === 'donor';
  return (
    <div className="space-y-8">
      {donor ? (
        <Card className="grid items-center gap-5 sm:grid-cols-[minmax(0,1fr)_13rem] xl:grid-cols-[minmax(0,1fr)_16rem]">
          <div className="min-w-0 space-y-3">
            <Badge
              variant="success"
              className="capitalize bg-rose-100 text-shadow-green-600 border border-rose-200 font-semibold"
            >
              <CircleCheck /> {user.status} donor account
            </Badge>
            <h2 className="display text-3xl break-words sm:text-4xl">
              Welcome back, <span className="text-primary">{user.name}.</span>
            </h2>
            <p className="max-w-xl leading-relaxed text-muted-foreground">
              Follow requests you created and the donations you accepted.
            </p>
          </div>
          <DonorIllustrationCard />
        </Card>
      ) : (
        <Card
          role="region"
          aria-label="Staff welcome"
          className="relative grid gap-6 overflow-hidden border-0 bg-wine text-white sm:grid-cols-[minmax(0,1fr)_13rem] sm:items-center sm:p-8 lg:p-10"
        >
          <div className="min-w-0 space-y-4">
            <Badge
              variant="success"
              className="capitalize bg-rose-100 text-shadow-green-600 border border-rose-200 font-semibold"
            >
              <CircleCheck />
              {user.status}
            </Badge>
            <h2 className="display text-4xl break-words sm:text-5xl">
              Welcome back, <span className="text-blush">{user.name}.</span>
            </h2>
            <p className="max-w-xl leading-relaxed text-white/75">
              {user.role === 'admin'
                ? 'A clear view of donor activity and the requests your community shares.'
                : 'Stay close to the requests that need a helping hand in your community.'}
            </p>
            <p className="text-sm font-semibold capitalize text-blush">{user.role} account</p>
          </div>
          <RiskLifeIllustration
            variant={user.role === 'admin' ? 'admin' : 'volunteer'}
            className="mx-auto w-28 max-w-full rounded-3xl bg-white/10 sm:w-52"
          />
        </Card>
      )}
      <DashboardAnalytics role={user.role} />
      {donor && <MyDonationRequests recent />}
      {!donor && <RecentDonationRequests role={user.role as "admin" | "volunteer"} />}
    </div>
  );
}
