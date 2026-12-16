import { Suspense } from 'react'

import { DocumentRoute } from '@/components/document-route'
import { PageSkeleton } from '@/components/page-skeleton'

export default function Page() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <DocumentRoute />
    </Suspense>
  )
}
