import type { ReactNode } from 'react'

import { TextSizeControls } from '@/components/text-size-controls'

type Crumb = { href: string; label: string }

export const PageFrame = ({ breadcrumb = [], children }: { breadcrumb?: Crumb[]; children: ReactNode }) => (
  <>
    <a
      href="#content"
      className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-10 focus:rounded-md focus:bg-card focus:px-3 focus:py-2"
    >
      Skip to content
    </a>
    <header className="sticky top-0 z-10 border-b bg-background/80 backdrop-blur">
      <nav aria-label="Breadcrumb" className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-6 text-sm">
        <a href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <img src="/assets/icon.svg" alt="" className="size-5" />
          Workdesk
        </a>
        {breadcrumb.map(crumb => (
          <span key={crumb.href} className="flex items-center gap-2 text-muted-foreground">
            <span aria-hidden className="text-muted-foreground/50">/</span>
            <a href={crumb.href} className="hover:text-foreground">
              {crumb.label}
            </a>
          </span>
        ))}
        <TextSizeControls />
      </nav>
    </header>
    <main id="content" className="mx-auto max-w-6xl px-6 py-8">
      {children}
    </main>
  </>
)
