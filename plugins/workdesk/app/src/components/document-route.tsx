'use client'

import { useSearchParams } from 'next/navigation'
import { useState } from 'react'

import { DocumentPage } from '@/components/document-page'
import { NotFoundPage } from '@/components/not-found-page'
import { PageSkeleton } from '@/components/page-skeleton'
import { PageTransition } from '@/components/page-transition'
import { readDocumentIdentity } from '@/lib/addresses'
import { useDocRun, useDocument } from '@/lib/api'
import { plainTitleOf } from '@/lib/plain-title'
import { usePageTitle } from '@/lib/page-title'
import { cn } from '@/lib/utils'

export const DocumentRoute = () => {
  const identity = readDocumentIdentity(useSearchParams())
  const { data: document, error } = useDocument(identity)
  const { data: liveRun } = useDocRun(document?.kind === 'plan' ? document.id : undefined)
  const [hadToLoad] = useState(document === undefined)
  const isMissing = identity === undefined || (document === undefined && error !== undefined)

  usePageTitle(isMissing ? 'Not found · Workdesk' : document && `${plainTitleOf(document.title)} · Workdesk`)

  if (isMissing) {
    return <NotFoundPage />
  }
  if (document === undefined) {
    return <PageSkeleton />
  }

  return (
    <PageTransition>
      <div className={cn(hadToLoad && 'reveal')}>
        <DocumentPage initialDocument={document} liveRun={liveRun} />
      </div>
    </PageTransition>
  )
}
