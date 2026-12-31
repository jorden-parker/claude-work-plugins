'use client'

import { PlusIcon, XIcon } from 'lucide-react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { Suspense, useEffect, useRef, useState, type FormEvent } from 'react'

import { LookControls } from '@/components/look-controls'
import { PaperPal } from '@/components/paper-pal'
import { TextSizeControls } from '@/components/text-size-controls'
import { Button } from '@/components/ui/button'
import { indexAddress, readDocumentIdentity } from '@/lib/addresses'
import { fetchIndexAhead, parkThought, reasonOf, useDocument, useRuns } from '@/lib/api'
import { isProjectFolder, projectNameOf } from '@/lib/project-name'
import { NAV_BACK } from '@/lib/transitions'
import { cn } from '@/lib/utils'

const PARK_CONFIRM_MS = 3000
const PARKING_LOT_HREF = '/doc?kind=parking-lot&project=Workdesk&id=parking-lot'

const isEditableTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)

const DocumentCrumbs = () => {
  const pathname = usePathname()
  const query = useSearchParams()
  const { data: document } = useDocument(pathname === '/doc' ? readDocumentIdentity(query) : undefined)

  if (document === undefined) {
    return null
  }

  const { kind, project, kindInfo } = document
  const crumbs = [
    { href: indexAddress({ kind }), label: kindInfo.pluralLabel, isCode: false },
    { href: indexAddress({ kind, project }), label: projectNameOf(project), isCode: isProjectFolder(project) },
  ]

  return (
    <div className="order-last flex min-w-0 basis-full flex-wrap items-center gap-x-2 @min-[54rem]/header:order-none @min-[54rem]/header:flex-1 @min-[54rem]/header:basis-0">
      {crumbs.map((crumb, position) => (
        <span key={crumb.href} className="reveal flex min-w-0 items-center gap-2 text-muted-foreground">
          <span
            aria-hidden
            className={cn('font-mono text-xs text-muted-foreground select-none', position === 0 && '@max-[54rem]/header:hidden')}
          >
            /
          </span>
          <Link
            href={crumb.href}
            transitionTypes={NAV_BACK}
            onPointerEnter={fetchIndexAhead}
            onFocus={fetchIndexAhead}
            className={cn(
              'min-w-0 rounded-md px-1.5 py-1 transition-colors hover:bg-muted hover:text-foreground',
              crumb.isCode && 'font-mono text-xs',
            )}
          >
            {crumb.label}
          </Link>
        </span>
      ))}
    </div>
  )
}

const HeaderRunsLink = () => {
  const pathname = usePathname()
  const { data: runs } = useRuns()
  const activeCount = (runs ?? []).filter(run => run.status.toLowerCase() === 'running').length
  const isCurrent = pathname === '/runs'

  return (
    <Link
      href="/runs"
      aria-current={isCurrent ? 'page' : undefined}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm transition-colors hover:bg-muted hover:text-foreground',
        isCurrent
          ? 'bg-card font-medium text-foreground shadow-(--surface-shadow) ring-1 ring-border'
          : 'text-muted-foreground',
      )}
    >
      {activeCount > 0 ? (
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-ds-blue-700 animate-pulse" />
      ) : null}
      <span>Runs</span>
      {activeCount > 0 ? (
        <span className="rounded-full bg-ds-blue-100 px-1.5 py-0.5 font-mono text-[0.6875rem] leading-none font-medium text-ds-blue-900 tabular-nums">
          · {activeCount}
        </span>
      ) : null}
    </Link>
  )
}

const HeaderQuickPark = () => {
  const pathname = usePathname()
  const query = useSearchParams()
  const [isOpen, setIsOpen] = useState(false)
  const [text, setText] = useState('')
  const [isParking, setIsParking] = useState(false)
  const [isParked, setIsParked] = useState(false)
  const [error, setError] = useState<string>()
  const inputRef = useRef<HTMLInputElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  const rawProject = pathname === '/doc' ? query?.get('project') : undefined
  const currentProject = rawProject && rawProject !== 'Workdesk' ? rawProject : undefined

  useEffect(() => () => clearTimeout(timerRef.current), [])

  useEffect(() => {
    if (isOpen) {
      inputRef.current?.focus()
    }
  }, [isOpen])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isOpen) {
        event.preventDefault()
        setIsOpen(false)
        return
      }
      if (
        event.key === 'n' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !isEditableTarget(event.target) &&
        document.getElementById('quick-park') === null
      ) {
        event.preventDefault()
        setIsOpen(true)
      }
    }

    window.addEventListener('keydown', onKeyDown)

    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen])

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = text.trim()
    if (trimmed === '' || isParking) {
      return
    }
    setError(undefined)
    setIsParking(true)
    try {
      await parkThought(trimmed, currentProject)
      setText('')
      setIsParked(true)
      clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => setIsParked(false), PARK_CONFIRM_MS)
    } catch (thrown) {
      setError(reasonOf(thrown))
    } finally {
      setIsParking(false)
    }
  }

  return (
    <>
      <Button
        type="button"
        variant={isOpen ? 'secondary' : 'outline'}
        size="sm"
        title="Park a thought (n)"
        className="@max-[16rem]/header:ml-auto"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(was => !was)}
      >
        <PlusIcon data-icon="inline-start" />
        <span className="@max-[30rem]/header:sr-only">Park</span>
      </Button>
      {isOpen || isParked ? (
        <div
          className="order-last mt-2 flex basis-full flex-wrap items-center gap-2 border-t border-border pt-2.5"
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              setIsOpen(false)
            }
          }}
        >
          {isOpen ? (
            <form onSubmit={handleSubmit} aria-label="Quick park" className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <input
                ref={inputRef}
                type="text"
                value={text}
                onChange={event => setText(event.target.value)}
                aria-label="Park a thought for later"
                placeholder="Park a thought for later…"
                className="h-8 min-w-0 flex-1 basis-52 rounded-md border border-border bg-card px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:h-10 pointer-coarse:text-base"
              />
              <Button type="submit" variant="default" size="sm" disabled={isParking || text.trim() === ''}>
                Save
              </Button>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="Close quick park" onClick={() => setIsOpen(false)}>
                <XIcon />
              </Button>
            </form>
          ) : null}
          {isParked ? (
            <span role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span>Parked</span>
              <Link href={PARKING_LOT_HREF} className="font-medium text-foreground underline underline-offset-4 hover:text-ds-blue-900">
                Parking Lot
              </Link>
            </span>
          ) : null}
          {error === undefined ? null : (
            <span role="alert" className="text-xs text-destructive">
              {error}
            </span>
          )}
        </div>
      ) : null}
    </>
  )
}

export const SiteHeader = () => (
  <header className="site-header @container/header sticky top-0 z-10 border-b border-border bg-background/85 backdrop-blur-md">
    <nav aria-label="Breadcrumb" className="mx-auto flex min-h-14 max-w-page flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2 text-sm sm:px-6">
      <Link
        href="/"
        transitionTypes={NAV_BACK}
        onPointerEnter={fetchIndexAhead}
        onFocus={fetchIndexAhead}
        className="flex items-center gap-2 rounded-md py-0.5 pr-1 font-display text-[0.9375rem] font-semibold tracking-(--heading-tracking) text-foreground transition-opacity hover:opacity-85"
      >
        <PaperPal seed="workdesk" tone="amber" isWatching className="h-8" />
        <span className="@max-[23.25rem]/header:sr-only">Workdesk</span>
      </Link>
      <Suspense>
        <DocumentCrumbs />
      </Suspense>
      <Suspense>
        <HeaderRunsLink />
      </Suspense>
      <TextSizeControls />
      <span aria-hidden className="hidden h-4 w-px bg-border sm:block" />
      <Suspense>
        <HeaderQuickPark />
      </Suspense>
      <LookControls />
    </nav>
  </header>
)
