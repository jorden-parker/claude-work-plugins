'use client'

import { useSearchParams } from 'next/navigation'
import { useState } from 'react'

import { IndexPage } from '@/components/index-page'
import { NotFoundPage } from '@/components/not-found-page'
import { PageSkeleton } from '@/components/page-skeleton'
import { PageTransition } from '@/components/page-transition'
import { useIndex } from '@/lib/api'
import { usePageTitle } from '@/lib/page-title'
import { cn } from '@/lib/utils'

export const IndexRoute = () => {
  const query = useSearchParams()
  const { data: index, error } = useIndex()
  const [now] = useState(() => new Date())
  const [hadToLoad] = useState(index === undefined)

  usePageTitle(error === undefined ? 'Workdesk' : 'Not found · Workdesk')

  if (index === undefined) {
    return error === undefined ? <PageSkeleton /> : <NotFoundPage />
  }

  return (
    <PageTransition>
      <div className={cn(hadToLoad && 'reveal')}>
        <IndexPage
          index={index}
          selection={{ kind: query?.get('kind') ?? undefined, project: query?.get('project') ?? undefined }}
          now={now}
        />
      </div>
    </PageTransition>
  )
}
