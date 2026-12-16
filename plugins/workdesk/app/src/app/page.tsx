import { Suspense } from 'react'

import { IndexRoute } from '@/components/index-route'
import { PageSkeleton } from '@/components/page-skeleton'

export default function Page() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <IndexRoute />
    </Suspense>
  )
}
