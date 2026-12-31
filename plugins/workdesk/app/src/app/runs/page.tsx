import { Suspense } from 'react'

import { PageSkeleton } from '@/components/page-skeleton'
import { RunsPage } from '@/components/runs-page'

export default function Page() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <RunsPage />
    </Suspense>
  )
}
