import { useEffect, useState } from 'react'

import { PageFrame } from '@/components/page-frame'
import { Skeleton } from '@/components/ui/skeleton'
import { fetchDocument, fetchIndex, type DocumentData, type IndexData } from '@/lib/api'
import { DocumentPage } from '@/pages/document-page'
import { IndexPage } from '@/pages/index-page'
import { NotFoundPage } from '@/pages/not-found-page'

const DOCUMENT_ADDRESS_PATTERN = /^\/doc\/[^/]+\/[^/]+\/[^/]+$/

type Loaded =
  | { page: 'loading' }
  | { page: 'index'; index: IndexData }
  | { page: 'document'; document: DocumentData }
  | { page: 'not-found' }

const load = async (pathname: string): Promise<Loaded> => {
  if (pathname === '/') {
    return { page: 'index', index: await fetchIndex() }
  }
  if (DOCUMENT_ADDRESS_PATTERN.test(pathname)) {
    return { page: 'document', document: await fetchDocument(pathname) }
  }

  return { page: 'not-found' }
}

const Loading = () => (
  <PageFrame>
    <div className="grid gap-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-32 w-full" />
      <Skeleton className="h-32 w-full" />
    </div>
  </PageFrame>
)

export const App = () => {
  const [loaded, setLoaded] = useState<Loaded>({ page: 'loading' })
  const [now] = useState(() => new Date())

  useEffect(() => {
    load(window.location.pathname)
      .then(setLoaded)
      .catch(() => setLoaded({ page: 'not-found' }))
  }, [])

  useEffect(() => {
    if (loaded.page === 'document') {
      document.title = `${loaded.document.title} · Workdesk`
    } else if (loaded.page === 'index') {
      document.title = 'Workdesk'
    } else if (loaded.page === 'not-found') {
      document.title = 'Not found · Workdesk'
    }
  }, [loaded])

  switch (loaded.page) {
    case 'loading':
      return <Loading />
    case 'index': {
      const query = new URLSearchParams(window.location.search)

      return (
        <IndexPage
          index={loaded.index}
          selection={{ kind: query.get('kind') ?? undefined, project: query.get('project') ?? undefined }}
          now={now}
        />
      )
    }
    case 'document':
      return <DocumentPage initialDocument={loaded.document} />
    case 'not-found':
      return <NotFoundPage />
  }
}
