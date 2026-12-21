import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export function RequestRowsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div role="status" aria-label="Loading requests" className="grid gap-4">
      {Array.from({ length: count }, (_, index) => (
        <Card key={index} className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_auto]">
          <div className="space-y-4">
            <div className="flex gap-2">
              <Skeleton className="h-7 w-14 rounded-full" />
              <Skeleton className="h-7 w-24 rounded-full" />
            </div>
            <Skeleton className="h-6 w-1/2" />
            <div className="grid gap-3 sm:grid-cols-2">
              <Skeleton className="h-4 w-4/5" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-2/3 sm:col-span-2" />
            </div>
          </div>
          <div className="flex gap-2 border-t pt-4 sm:border-l sm:border-t-0 sm:pl-5 sm:pt-0">
            <Skeleton className="h-11 w-20 rounded-full" />
            <Skeleton className="h-11 w-20 rounded-full" />
          </div>
        </Card>
      ))}
    </div>
  );
}

export function DashboardSkeleton() {
  return (
    <div role="status" aria-label="Loading dashboard" className="space-y-8">
      <Card className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_12rem] sm:items-center">
        <div className="space-y-4">
          <Skeleton className="h-7 w-24 rounded-full" />
          <Skeleton className="h-12 w-2/3" />
          <Skeleton className="h-4 w-full max-w-md" />
        </div>
        <Skeleton className="hidden aspect-square w-full rounded-[2rem] sm:block" />
      </Card>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, index) => (
          <Card key={index} className="space-y-4">
            <Skeleton className="size-11 rounded-2xl" />
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-9 w-1/3" />
          </Card>
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        {Array.from({ length: 3 }, (_, index) => (
          <Card key={index} className="space-y-5">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-56 w-full rounded-2xl" />
          </Card>
        ))}
      </div>
      <RequestRowsSkeleton />
    </div>
  );
}

export function DonationRequestListSkeleton() {
  return (
    <div role="status" aria-label="Loading donation requests" className="space-y-6">
      <Card className="space-y-4">
        <Skeleton className="h-6 w-40" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-12 w-full" />
          ))}
        </div>
      </Card>
      <RequestRowsSkeleton />
    </div>
  );
}

export function DonationRequestDetailSkeleton({ header }: { header?: ReactNode }) {
  return (
    <div role="status" aria-label="Loading donation request details" className="space-y-5">
      <Card>
        {header}
        <div className="space-y-5">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-10 w-2/3" />
          <Skeleton className="h-7 w-24 rounded-full" />
        </div>
      </Card>
      <Card className="space-y-4">
        <Skeleton className="h-7 w-56" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      </Card>
    </div>
  );
}
