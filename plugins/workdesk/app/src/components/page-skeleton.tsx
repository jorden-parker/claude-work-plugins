import { Desk } from '@/components/desk'
import { PaperPal } from '@/components/paper-pal'
import { Skeleton } from '@/components/ui/skeleton'

export const PageSkeleton = () => (
  <div className="reveal-late grid grid-cols-1 gap-8" aria-busy="true" aria-label="Loading">
    <Desk className="flex items-end justify-between gap-6 pt-16">
      <Skeleton className="mb-8 h-10 w-72 max-w-full rounded-md" />
      <PaperPal seed="loading" mood="lost" className="h-16" />
    </Desk>
    <Skeleton className="h-32 w-full rounded-xl" />
    <Skeleton className="h-32 w-full rounded-xl" />
  </div>
)
