'use client'

import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { Suspense } from 'react'

import { LookControls } from '@/components/look-controls'
import { PaperPal } from '@/components/paper-pal'
import { TextSizeControls } from '@/components/text-size-controls'
import { indexAddress, readDocumentIdentity } from '@/lib/addresses'
import { fetchIndexAhead, useDocument } from '@/lib/api'
import { projectNameOf } from '@/lib/project-name'
import { NAV_BACK } from '@/lib/transitions'
import { cn } from '@/lib/utils'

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
    { href: indexAddress({ kind, project }), label: projectNameOf(project) },
  ]

  return (
    <div className="order-last flex min-w-0 basis-full flex-wrap items-center gap-x-2 sm:order-none sm:flex-1 sm:basis-0">
      {crumbs.map((crumb, position) => (
        <span key={crumb.href} className="reveal flex min-w-0 items-center gap-2 text-muted-foreground">
          <span aria-hidden className={cn('text-muted-foreground/50', position === 0 && 'max-sm:hidden')}>
            /
          </span>
          <Link
            href={crumb.href}
            transitionTypes={NAV_BACK}
            onPointerEnter={fetchIndexAhead}
            onFocus={fetchIndexAhead}
            className="min-w-0 rounded-sm py-1 transition-colors hover:text-foreground"
          >
            {crumb.label}
          </Link>
        </span>
      ))}
    </div>
  )
}

export const SiteHeader = () => (
  <header className="site-header sticky top-0 z-10 border-b bg-background/80 backdrop-blur">
    <nav aria-label="Breadcrumb" className="mx-auto flex min-h-14 max-w-page flex-wrap items-center gap-x-2 px-4 py-2 text-sm sm:px-6">
      <Link
        href="/"
        transitionTypes={NAV_BACK}
        onPointerEnter={fetchIndexAhead}
        onFocus={fetchIndexAhead}
        className="flex items-center gap-2 rounded-sm font-display text-base"
      >
        <PaperPal seed="workdesk" tone="amber" isWatching className="h-8" />
        Workdesk
      </Link>
      <Suspense>
        <DocumentCrumbs />
      </Suspense>
      <TextSizeControls />
      <LookControls />
    </nav>
  </header>
)
