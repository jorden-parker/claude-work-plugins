import { Skeleton } from '@/components/ui/skeleton'

export const PageSkeleton = () => (
  <div className="reveal-late grid gap-4" aria-busy="true" aria-label="Loading">
    <Skeleton className="h-8 w-64" />
    <Skeleton className="h-32 w-full" />
    <Skeleton className="h-32 w-full" />
  </div>
)
