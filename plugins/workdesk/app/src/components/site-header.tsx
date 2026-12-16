'use client'

import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { Suspense } from 'react'

import { TextSizeControls } from '@/components/text-size-controls'
import { indexAddress, readDocumentIdentity } from '@/lib/addresses'
import { fetchIndexAhead, useDocument } from '@/lib/api'
import { NAV_BACK } from '@/lib/transitions'

const DocumentCrumbs = () => {
  const pathname = usePathname()
  const query = useSearchParams()
  const { data: document } = useDocument(pathname === '/doc' ? readDocumentIdentity(query) : undefined)

  if (document === undefined) {
    return null
  }

  const { kind, project, kindInfo } = document
  const crumbs = [
    { href: indexAddress({ kind }), label: kindInfo.pluralLabel },
    { href: indexAddress({ kind, project }), label: project },
  ]

  return crumbs.map(crumb => (
    <span key={crumb.href} className="reveal flex items-center gap-2 text-muted-foreground">
      <span aria-hidden className="text-muted-foreground/50">/</span>
      <Link
        href={crumb.href}
        transitionTypes={NAV_BACK}
        onPointerEnter={fetchIndexAhead}
        onFocus={fetchIndexAhead}
        className="rounded-sm transition-colors hover:text-foreground">
        {crumb.label}
      </Link>
    </span>
  ))
}

export const SiteHeader = () => (
  <header className="site-header sticky top-0 z-10 border-b bg-background/80 backdrop-blur">
    <nav aria-label="Breadcrumb" className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-6 text-sm">
      <Link
        href="/"
        transitionTypes={NAV_BACK}
        onPointerEnter={fetchIndexAhead}
        onFocus={fetchIndexAhead}
        className="flex items-center gap-2 rounded-sm font-semibold tracking-tight transition-opacity hover:opacity-80 active:opacity-60"
      >
        <img src="/assets/icon.svg" alt="" className="size-5" />
        Workdesk
      </Link>
      <Suspense>
        <DocumentCrumbs />
      </Suspense>
      <TextSizeControls />
    </nav>
  </header>
)
