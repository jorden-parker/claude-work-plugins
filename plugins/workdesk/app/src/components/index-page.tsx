'use client'

import { ArchiveIcon, ArchiveRestoreIcon, ChevronDownIcon, CircleAlertIcon, PlusIcon, SearchIcon, XIcon } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef, useState, ViewTransition, type FormEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'

import { CopyButton } from '@/components/copy-button'
import { Desk, DeskLamp } from '@/components/desk'
import { KindBadge, ToneDot } from '@/components/kind-badge'
import { PaperPal } from '@/components/paper-pal'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { documentAddress, indexAddress, resumeCommandFor, type Selection } from '@/lib/addresses'
import {
  fetchDocumentAhead,
  parkThought,
  reasonOf,
  saveAllArchived,
  searchDocuments,
  useSpend,
  type DocumentSummary,
  type IndexData,
} from '@/lib/api'
import { describeDay, describeSavedAt } from '@/lib/dates'
import { isAllDone, moodOf, palTransitionName } from '@/lib/paper-pal'
import { projectNameOf } from '@/lib/project-name'
import { SPEND_ESTIMATE_TOOLTIP, formatWeeklySpend } from '@/lib/spend'
import { formatShortTimeLeft } from '@/lib/time-left'
import { NAV_FORWARD } from '@/lib/transitions'
import { cn } from '@/lib/utils'

const PALS_ON_DESK = 9
const QUICK_WIN_MAX_MINUTES = 20
const STALE_QUIET_DAYS = 14
const UP_NEXT_LIMIT = 5
const SEARCH_DEBOUNCE_MS = 200
const PARK_CONFIRM_MS = 3000

const isEditableTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)

const readInitialFilters = () => {
  if (typeof window === 'undefined') {
    return { search: '', hideAllDone: false, quickWinOnly: false, showArchived: false }
  }
  const params = new URLSearchParams(window.location.search)

  return {
    search: params.get('q') ?? '',
    hideAllDone: params.get('hideDone') === '1' || params.get('hideDone') === 'true',
    quickWinOnly: params.get('quickWin') === '1' || params.get('quickWin') === 'true',
    showArchived: params.get('archived') === '1' || params.get('archived') === 'true',
  }
}

const staleDaysOf = (updatedAt: string | undefined, now: Date) => {
  if (updatedAt === undefined) {
    return undefined
  }
  const parsed = Date.parse(updatedAt)
  if (Number.isNaN(parsed)) {
    return undefined
  }
  const days = Math.floor((now.getTime() - parsed) / 86_400_000)

  return days >= STALE_QUIET_DAYS ? days : undefined
}

type FilterLink = { href: string; label: ReactNode; tone?: string; count: number; isCurrent: boolean }

type FilterGroupProps = { heading: string; links: FilterLink[]; onPick: () => void }

const FilterGroup = ({ heading, links, onPick }: FilterGroupProps) => (
  <section className="grid grid-cols-1 gap-1">
    <h2 className="px-2 pb-1 text-xs font-medium text-muted-foreground">{heading}</h2>
    <ul className="grid grid-cols-1 gap-0.5">
      {links.map(({ href, label, tone, count, isCurrent }) => (
        <li key={href}>
          <Link
            href={href}
            scroll={false}
            onClick={onPick}
            aria-current={isCurrent ? 'true' : undefined}
            className={cn(
              'flex min-h-8 items-baseline justify-between gap-3 rounded-md px-2 py-1.5 text-sm pointer-coarse:py-2.5 transition-colors hover:bg-accent active:bg-accent/60',
              isCurrent && 'bg-accent font-medium',
            )}
          >
            <span className="flex min-w-0 items-baseline gap-2.5">
              {tone === undefined ? null : <ToneDot tone={tone} className="-translate-y-0.5" />}
              <span className="min-w-0">{label}</span>
            </span>
            <span className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">{count}</span>
          </Link>
        </li>
      ))}
    </ul>
  </section>
)

type DocumentRowProps = {
  document: DocumentSummary
  index: IndexData
  isTicked: boolean
  snippet?: string
  onTick: (isTicked: boolean) => void
}

const DocumentRow = ({ document, index, isTicked, snippet, onTick }: DocumentRowProps) => {
  const kindInfo = index.kinds[document.kind]
  const progress = document.progress
  const address = documentAddress(document)
  const showProgress = progress !== undefined && progress.total > 0

  return (
    <li data-tone={kindInfo?.tone} className={cn('pal-perch flex items-start transition-colors', isTicked && 'bg-accent/50')}>
      <Checkbox
        aria-label={`Select ${document.title}`}
        checked={isTicked}
        onCheckedChange={isChecked => onTick(isChecked === true)}
        className="row-checkbox mt-6 ml-4 after:-inset-x-4 after:-inset-y-6"
      />
      <Link
        href={address}
        transitionTypes={NAV_FORWARD}
        onPointerEnter={() => fetchDocumentAhead(document)}
        onFocus={() => fetchDocumentAhead(document)}
        className="grid min-w-0 flex-1 grid-cols-1 items-center gap-x-4 gap-y-2 py-3 pr-4 pl-3 @[14rem]:grid-cols-[2.25rem_minmax(0,1fr)] @lg:grid-cols-[2.25rem_minmax(0,1fr)_auto]"
      >
        <ViewTransition name={palTransitionName(address)} share="pal-move" default="none">
          <span className="justify-self-center">
            <PaperPal seed={address} tone={kindInfo?.tone} mood={moodOf(document)} className="h-11" />
          </span>
        </ViewTransition>
        <div className="grid min-w-0 grid-cols-1 gap-0.5">
          <span className="font-medium">{document.title}</span>
          <span className="text-muted-foreground">
            {projectNameOf(document.project)}
            {document.branch === undefined ? null : <span className="font-mono text-xs"> · {document.branch}</span>}
          </span>
          {snippet === undefined || snippet === '' ? null : (
            <span className="text-xs text-muted-foreground">{snippet}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 @[14rem]:col-start-2 @lg:col-start-3">
          {document.isArchived ? <Badge variant="outline">Archived</Badge> : null}
          {showProgress ? (
            isAllDone(progress) ? (
              <Badge variant="secondary" className="bg-ds-green-100 text-ds-green-900">
                All done
              </Badge>
            ) : (
              <Badge variant="secondary" className="text-muted-foreground tabular-nums">
                {progress.done}/{progress.total}
              </Badge>
            )
          ) : null}
          <KindBadge tone={kindInfo?.tone} label={kindInfo?.label ?? document.kind} />
          <span className="w-10 text-right font-mono text-xs text-muted-foreground tabular-nums">{describeSavedAt(document.id).time}</span>
        </div>
      </Link>
    </li>
  )
}

const UpNextStrip = ({ documents, index, now }: { documents: DocumentSummary[]; index: IndexData; now: Date }) => (
  <section aria-labelledby="up-next-heading">
    <Card className="gap-0 py-0">
      <CardHeader className="border-b py-3">
        <CardTitle>
          <h2 id="up-next-heading" className="text-sm font-medium">
            Up next
          </h2>
        </CardTitle>
      </CardHeader>
      <ul className="divide-y">
        {documents.map(document => {
          const address = documentAddress(document)
          const kindInfo = index.kinds[document.kind]
          const timeLeft =
            document.minutesLeft === undefined
              ? undefined
              : formatShortTimeLeft(document.minutesLeft, document.hasUnestimatedSteps)
          const staleDays = staleDaysOf(document.updatedAt, now)
          const resumeCommand = resumeCommandFor(document)

          return (
            <li
              key={address}
              className="pal-perch flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <div className="flex min-w-[min(100%,14rem)] flex-1 items-start gap-3">
                <PaperPal seed={address} tone={kindInfo?.tone} mood={moodOf(document)} className="h-9 shrink-0" />
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <Link
                    href={address}
                    transitionTypes={NAV_FORWARD}
                    onPointerEnter={() => fetchDocumentAhead(document)}
                    onFocus={() => fetchDocumentAhead(document)}
                    className="font-medium underline-offset-4 hover:underline"
                  >
                    {document.title}
                  </Link>
                  {document.nextStep === undefined ? null : (
                    <p className="text-xs text-muted-foreground">{document.nextStep.text}</p>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {timeLeft === undefined ? null : (
                  <Badge variant="secondary" className="text-muted-foreground tabular-nums">
                    {timeLeft}
                  </Badge>
                )}
                {staleDays === undefined ? null : (
                  <Badge variant="outline" className="text-muted-foreground tabular-nums">
                    {staleDays}d quiet
                  </Badge>
                )}
                <CopyButton
                  text={resumeCommand}
                  label="Resume"
                  spokenLabel={`Copy resume command for ${document.title}`}
                />
              </div>
            </li>
          )
        })}
      </ul>
    </Card>
  </section>
)

const EmptyState = ({ index, selection }: { index: IndexData; selection: Selection }) => {
  const { kind, project } = selection
  const what = kind === undefined ? 'Nothing is' : `No ${index.kinds[kind].pluralLabel.toLowerCase()} are`
  const where = project === undefined ? '' : ` for ${projectNameOf(project)}`
  const kindsWithCommand = Object.entries(index.kinds).filter(
    ([listedKind, kindInfo]) => (kind === undefined || listedKind === kind) && kindInfo.command !== undefined,
  )

  return (
    <Card>
      <CardContent className="grid grid-cols-1 gap-4 py-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-x-6">
        <PaperPal seed="empty" mood="asleep" className="h-20 sm:row-span-2" />
        <p className="self-end text-lg font-semibold tracking-tight">
          {what} saved{where} yet.
        </p>
        {kindsWithCommand.length === 0 ? null : (
          <div className="grid gap-2 text-sm">
            <p className="text-muted-foreground">In Claude Code, inside the project, run one of these:</p>
            <ul className="grid gap-1.5">
              {kindsWithCommand.map(([listedKind, kindInfo]) => (
                <li key={listedKind} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <code className="rounded-sm bg-muted px-1.5 py-0.5 font-mono text-xs">{kindInfo.command}</code>
                  <span className="text-muted-foreground">{kindInfo.commandPurpose}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

const PalsOnDesk = ({ documents, index }: { documents: DocumentSummary[]; index: IndexData }) => (
  <div aria-hidden="true" className="pal-row relative z-1 flex h-16 min-w-0 flex-1 flex-wrap items-end justify-end gap-x-2.5 gap-y-8 sm:gap-x-4">
    {documents.slice(0, PALS_ON_DESK).map((document, position) => (
      <Link
        key={documentAddress(document)}
        href={documentAddress(document)}
        tabIndex={-1}
        transitionTypes={NAV_FORWARD}
        onPointerEnter={() => fetchDocumentAhead(document)}
        data-caption={document.title}
        className="pal-caption pal-climb relative block"
        style={{ animationDelay: `${position * 45}ms` }}
      >
        <PaperPal
          seed={documentAddress(document)}
          tone={index.kinds[document.kind]?.tone}
          mood={moodOf(document)}
          isWatching
          className="h-16"
        />
      </Link>
    ))}
  </div>
)

const projectsOf = ({ project, repositories = [] }: DocumentSummary) => [project, ...repositories]

const describeSelection = ({ kind, project }: Selection, index: IndexData) => {
  const what = kind === undefined ? 'Everything' : index.kinds[kind].pluralLabel

  return project === undefined ? (kind === undefined ? 'Everything saved' : what) : `${what} in ${projectNameOf(project)}`
}

type IndexPageProps = { index: IndexData; selection: Selection; now: Date }

export const IndexPage = ({ index, selection, now }: IndexPageProps) => {
  const [initialFilters] = useState(readInitialFilters)
  const [search, setSearch] = useState(initialFilters.search)
  const [hideAllDone, setHideAllDone] = useState(initialFilters.hideAllDone)
  const [quickWinOnly, setQuickWinOnly] = useState(initialFilters.quickWinOnly)
  const [showArchived, setShowArchived] = useState(initialFilters.showArchived)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [isSaving, setIsSaving] = useState(false)
  const [failure, setFailure] = useState<{ title: string; reasons: string[] }>()
  const [areFiltersOpen, setAreFiltersOpen] = useState(false)
  const [bodyMatches, setBodyMatches] = useState<{ key: string; snippets: Map<string, string> }>({
    key: '',
    snippets: new Map(),
  })
  const [parkText, setParkText] = useState('')
  const [isParking, setIsParking] = useState(false)
  const [parkNotice, setParkNotice] = useState<string>()
  const [parkError, setParkError] = useState<string>()
  const archiveSelectedRef = useRef<HTMLButtonElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const parkInputRef = useRef<HTMLInputElement>(null)
  const parkNoticeTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  const closeFilters = () => setAreFiltersOpen(false)
  const { data: spend } = useSpend(7)

  const kind = selection.kind !== undefined && Object.hasOwn(index.kinds, selection.kind) ? selection.kind : undefined
  const { project } = selection
  const normalizedSearch = search.trim().toLowerCase()
  const searchKey = `${normalizedSearch}\0${showArchived ? '1' : '0'}`
  const activeSnippets = normalizedSearch !== '' && bodyMatches.key === searchKey ? bodyMatches.snippets : new Map<string, string>()

  useEffect(() => () => clearTimeout(parkNoticeTimerRef.current), [])

  useEffect(() => {
    if (typeof window === 'undefined') {
      return
    }
    const params = new URLSearchParams(window.location.search)
    const trimmed = search.trim()

    if (trimmed !== '') {
      params.set('q', trimmed)
    } else {
      params.delete('q')
    }
    if (hideAllDone) {
      params.set('hideDone', '1')
    } else {
      params.delete('hideDone')
    }
    if (quickWinOnly) {
      params.set('quickWin', '1')
    } else {
      params.delete('quickWin')
    }
    if (showArchived) {
      params.set('archived', '1')
    } else {
      params.delete('archived')
    }

    const nextQuery = params.toString()
    const nextSearch = nextQuery === '' ? '' : `?${nextQuery}`
    if (nextSearch !== window.location.search) {
      window.history.replaceState(null, '', `${window.location.pathname}${nextSearch}${window.location.hash}`)
    }
  }, [search, hideAllDone, quickWinOnly, showArchived])

  useEffect(() => {
    if (normalizedSearch === '') {
      return
    }
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await searchDocuments(search.trim(), showArchived, controller.signal)
        if (!controller.signal.aborted && Array.isArray(response?.results)) {
          const snippets = new Map<string, string>()
          for (const result of response.results) {
            snippets.set(documentAddress(result), result.snippet ?? '')
          }
          setBodyMatches({ key: searchKey, snippets })
        }
      } catch {
        // Non-fatal: client-side title/project/branch filter stays active.
      }
    }, SEARCH_DEBOUNCE_MS)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [normalizedSearch, search, searchKey, showArchived])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        searchInputRef.current?.focus()
        return
      }
      if (event.key === 'Escape') {
        if (search !== '') {
          setSearch('')
          return
        }
        if (ticked.size > 0) {
          setTicked(new Set())
          return
        }
        if (document.activeElement === searchInputRef.current || document.activeElement === parkInputRef.current) {
          ;(document.activeElement as HTMLElement).blur()
        }
        return
      }
      if (event.metaKey || event.ctrlKey || event.altKey || isEditableTarget(event.target)) {
        return
      }
      if (event.key === '/') {
        event.preventDefault()
        searchInputRef.current?.focus()
      } else if (event.key === 'n') {
        event.preventDefault()
        parkInputRef.current?.focus()
      }
    }

    window.addEventListener('keydown', onKeyDown)

    return () => window.removeEventListener('keydown', onKeyDown)
  }, [search, ticked.size])

  const isOfKind = (document: DocumentSummary) => kind === undefined || document.kind === kind
  const isOfProject = (document: DocumentSummary) => project === undefined || projectsOf(document).includes(project)
  const documents = index.documents.filter(document => showArchived || !document.isArchived)
  const archivedCount = index.documents.filter(
    document => document.isArchived && isOfKind(document) && isOfProject(document),
  ).length
  const ofProject = documents.filter(isOfProject)
  const ofKind = documents.filter(isOfKind)
  const shown = ofProject.filter(isOfKind)
  const hasAnyAllDone = shown.some(document => isAllDone(document.progress))
  const hasAnyQuickWin = shown.some(
    document => document.minutesLeft !== undefined && document.minutesLeft <= QUICK_WIN_MAX_MINUTES,
  )
  const visible = shown.filter(document => {
    if (hideAllDone && isAllDone(document.progress)) {
      return false
    }
    if (quickWinOnly && (document.minutesLeft === undefined || document.minutesLeft > QUICK_WIN_MAX_MINUTES)) {
      return false
    }
    if (normalizedSearch === '') {
      return true
    }
    const matchesClient =
      document.title.toLowerCase().includes(normalizedSearch) ||
      projectsOf(document).some(
        name => name.toLowerCase().includes(normalizedSearch) || projectNameOf(name).toLowerCase().includes(normalizedSearch),
      ) ||
      (document.branch ?? '').toLowerCase().includes(normalizedSearch)

    return matchesClient || activeSnippets.has(documentAddress(document))
  })
  const upNext =
    normalizedSearch !== ''
      ? []
      : visible
          .filter(document => !document.isArchived && document.progress !== undefined && document.progress.done < document.progress.total)
          .toSorted((a, b) => (b.updatedAt ?? b.id).localeCompare(a.updatedAt ?? a.id))
          .slice(0, UP_NEXT_LIMIT)
  const projects = [...new Set(index.documents.flatMap(projectsOf))].sort()
  const days = [...new Set(visible.map(document => describeSavedAt(document.id).day))]
  const active = visible.filter(document => !document.isArchived)
  const selected = visible.filter(document => ticked.has(documentAddress(document)))
  const selectedToArchive = selected.filter(document => !document.isArchived)
  const selectedToRestore = selected.filter(document => document.isArchived)
  const tick = (documents: DocumentSummary[], isTicked: boolean) =>
    setTicked(was => {
      const addresses = new Set(documents.map(documentAddress))

      return isTicked ? was.union(addresses) : was.difference(addresses)
    })
  const selectAllToArchive = () => {
    flushSync(() => setTicked(new Set(active.map(documentAddress))))
    archiveSelectedRef.current?.focus({ preventScroll: true })
  }
  const archive = async (documents: DocumentSummary[], isArchived: boolean) => {
    setFailure(undefined)
    setIsSaving(true)
    const failures = await saveAllArchived(documents, isArchived)
    const failed = failures.map(({ document }) => document)

    tick(documents.filter(document => !failed.includes(document)), false)
    setIsSaving(false)
    if (failures.length > 0) {
      setFailure({
        title: `${failures.length} of ${documents.length} not ${isArchived ? 'archived' : 'restored'}`,
        reasons: failures.map(({ document, reason }) => `${document.title}: ${reason}`),
      })
    }
  }
  const handlePark = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = parkText.trim()
    if (trimmed === '' || isParking) {
      return
    }
    setParkError(undefined)
    setIsParking(true)
    try {
      await parkThought(trimmed, project)
      setParkText('')
      setParkNotice('Parked to Parking Lot.')
      clearTimeout(parkNoticeTimerRef.current)
      parkNoticeTimerRef.current = setTimeout(() => setParkNotice(undefined), PARK_CONFIRM_MS)
    } catch (thrown) {
      setParkError(reasonOf(thrown))
    } finally {
      setIsParking(false)
    }
  }

  const title = describeSelection({ kind, project }, index)
  const showSpendPill =
    spend !== undefined &&
    typeof spend.totalUsd === 'number' &&
    (spend.totalUsd > 0 || (spend.unpricedTokens ?? 0) > 0)

  return (
    <div className="grid grid-cols-1 gap-6 sm:gap-8">
      <Desk className="flex flex-col gap-x-10 gap-y-10 pt-10 sm:pt-14 md:flex-row md:items-end md:justify-between">
        <div className="grid max-w-xl min-w-0 gap-2.5 md:pb-10">
          <h1 className="flex min-w-0 flex-wrap items-baseline gap-x-4 font-display text-[min(2.25rem,11vw)] leading-none text-balance sm:text-5xl">
            <span className="min-w-0">{title}</span>
            <span className="text-muted-foreground">{visible.length}</span>
          </h1>
          {showSpendPill ? (
            <span
              title={SPEND_ESTIMATE_TOOLTIP}
              className="inline-flex w-fit items-center rounded-full border bg-card/80 px-2.5 py-0.5 font-mono text-xs text-muted-foreground tabular-nums"
            >
              {formatWeeklySpend(spend)}
            </span>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-1 items-end justify-end">
          <PalsOnDesk documents={visible} index={index} />
          <DeskLamp className="ml-3 h-32 max-sm:h-24" />
        </div>
      </Desk>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-[min(16rem,32%)_minmax(0,1fr)] md:gap-8">
        <Button
          type="button"
          variant="outline"
          className="justify-between md:hidden"
          aria-expanded={areFiltersOpen}
          aria-controls="filters"
          onClick={() => setAreFiltersOpen(was => !was)}
        >
          Filters
          <ChevronDownIcon data-icon="inline-end" className={cn('transition-transform', areFiltersOpen && 'rotate-180')} />
        </Button>
        <nav
          id="filters"
          aria-label="Filters"
          className={cn(
            'grid-cols-1 content-start gap-6 md:sticky md:top-22 md:grid md:max-h-[calc(100dvh-7rem)] md:self-start md:overflow-y-auto',
            areFiltersOpen ? 'grid' : 'hidden',
          )}
        >
          <FilterGroup
            heading="Kind"
            onPick={closeFilters}
            links={[
              { href: indexAddress({ project }), label: 'All kinds', count: ofProject.length, isCurrent: kind === undefined },
              ...Object.entries(index.kinds).map(([listedKind, kindInfo]) => ({
                href: indexAddress({ kind: listedKind, project }),
                label: kindInfo.pluralLabel,
                tone: kindInfo.tone ?? 'none',
                count: ofProject.filter(document => document.kind === listedKind).length,
                isCurrent: kind === listedKind,
              })),
            ]}
          />
          <FilterGroup
            heading="Project"
            onPick={closeFilters}
            links={[
              { href: indexAddress({ kind }), label: 'All projects', count: ofKind.length, isCurrent: project === undefined },
              ...projects.map(listedProject => ({
                href: indexAddress({ kind, project: listedProject }),
                label: projectNameOf(listedProject),
                count: ofKind.filter(document => projectsOf(document).includes(listedProject)).length,
                isCurrent: project === listedProject,
              })),
            ]}
          />
        </nav>
        <ViewTransition key={indexAddress({ kind, project })} name="index-list" share="auto" enter="auto" default="none">
          <div className="grid grid-cols-1 content-start gap-6">
            <div className="grid grid-cols-1 gap-2">
              <form onSubmit={handlePark} aria-label="Quick park" className="flex flex-wrap items-center gap-2">
                <input
                  ref={parkInputRef}
                  type="text"
                  value={parkText}
                  onChange={event => setParkText(event.target.value)}
                  aria-label="Park a thought for later"
                  placeholder="Park a thought for later…"
                  className="h-8 min-w-0 flex-1 basis-56 rounded-lg border border-input bg-card px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:h-10 pointer-coarse:text-base"
                />
                <Button type="submit" variant="outline" size="sm" disabled={isParking || parkText.trim() === ''}>
                  <PlusIcon data-icon="inline-start" />
                  Park
                </Button>
              </form>
              {parkNotice === undefined ? null : (
                <p role="status" className="text-xs text-muted-foreground">
                  {parkNotice}
                </p>
              )}
              {parkError === undefined ? null : (
                <Alert variant="destructive" role="alert">
                  <CircleAlertIcon />
                  <AlertTitle>Could not park thought</AlertTitle>
                  <AlertDescription>{parkError}</AlertDescription>
                </Alert>
              )}
            </div>
            {shown.length > 0 || search !== '' || archivedCount > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-0 flex-1 basis-56">
                  <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={search}
                    onChange={event => setSearch(event.target.value)}
                    aria-label="Filter documents"
                    placeholder="Filter by title, project, branch or text…"
                    className="h-8 w-full rounded-lg border border-input bg-background pr-8 pl-8 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:h-10 pointer-coarse:text-base [&::-webkit-search-cancel-button]:hidden"
                  />
                  {search === '' ? null : (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      aria-label="Clear filter"
                      className="absolute top-1/2 right-1.5 flex size-6 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <XIcon className="size-3.5" />
                    </button>
                  )}
                </div>
                {hasAnyAllDone ? (
                  <Button
                    type="button"
                    variant={hideAllDone ? 'secondary' : 'outline'}
                    size="sm"
                    onClick={() => setHideAllDone(was => !was)}
                  >
                    {hideAllDone ? 'Show all done' : 'Hide all done'}
                  </Button>
                ) : null}
                {hasAnyQuickWin || quickWinOnly ? (
                  <Button
                    type="button"
                    variant={quickWinOnly ? 'secondary' : 'outline'}
                    size="sm"
                    aria-pressed={quickWinOnly}
                    onClick={() => setQuickWinOnly(was => !was)}
                  >
                    Quick wins (&lt; 20 min)
                  </Button>
                ) : null}
                {archivedCount > 0 ? (
                  <Button
                    type="button"
                    variant={showArchived ? 'secondary' : 'outline'}
                    size="sm"
                    onClick={() => setShowArchived(was => !was)}
                  >
                    {showArchived ? 'Hide archived' : `Show archived (${archivedCount})`}
                  </Button>
                ) : null}
                {active.length > 0 ? (
                  <Button type="button" variant="outline" size="sm" disabled={isSaving} onClick={selectAllToArchive}>
                    <ArchiveIcon data-icon="inline-start" />
                    Archive all ({active.length})
                  </Button>
                ) : null}
              </div>
            ) : null}
            {upNext.length === 0 ? null : <UpNextStrip documents={upNext} index={index} now={now} />}
            {shown.length === 0 && archivedCount > 0 ? (
              <Card>
                <CardContent>
                  <p className="text-sm text-muted-foreground">Everything here is archived.</p>
                </CardContent>
              </Card>
            ) : shown.length === 0 ? (
              <EmptyState index={index} selection={{ kind, project }} />
            ) : visible.length === 0 ? (
              <Card>
                <CardContent className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm text-muted-foreground">No matching documents.</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setSearch('')
                      setHideAllDone(false)
                      setQuickWinOnly(false)
                    }}
                  >
                    Clear filters
                  </Button>
                </CardContent>
              </Card>
            ) : (
              <div className="day-cards">
                {days.map(day => (
                  <Card key={day ?? 'none'} className="gap-0 py-0">
                    <CardHeader className="border-b py-3">
                      <CardTitle>
                        <h2 className="text-sm font-medium">{describeDay(day, now)}</h2>
                      </CardTitle>
                    </CardHeader>
                    <ul className="row-glide @container divide-y">
                      {visible
                        .filter(document => describeSavedAt(document.id).day === day)
                        .map(document => {
                          const address = documentAddress(document)

                          return (
                            <DocumentRow
                              key={address}
                              document={document}
                              index={index}
                              isTicked={ticked.has(address)}
                              snippet={activeSnippets.get(address)}
                              onTick={isTicked => tick([document], isTicked)}
                            />
                          )
                        })}
                    </ul>
                  </Card>
                ))}
              </div>
            )}
            {failure === undefined ? null : (
              <Alert variant="destructive" role="alert" className="reveal">
                <CircleAlertIcon />
                <AlertTitle>{failure.title}</AlertTitle>
                <AlertDescription>
                  {failure.reasons.map(reason => (
                    <p key={reason}>{reason}</p>
                  ))}
                </AlertDescription>
              </Alert>
            )}
            {selected.length === 0 ? null : (
              <section
                aria-label="Selected documents"
                className="reveal sticky bottom-4 flex flex-wrap items-center gap-2 rounded-lg border bg-background p-3 shadow-lg"
              >
                <span role="status" className="mr-auto text-sm font-medium tabular-nums">
                  {selected.length} selected
                </span>
                <Button type="button" variant="ghost" size="sm" disabled={isSaving} onClick={() => setTicked(new Set())}>
                  Clear
                </Button>
                {selectedToRestore.length === 0 ? null : (
                  <Button type="button" variant="outline" size="sm" disabled={isSaving} onClick={() => archive(selectedToRestore, false)}>
                    <ArchiveRestoreIcon data-icon="inline-start" />
                    Restore {selectedToRestore.length}
                  </Button>
                )}
                {selectedToArchive.length === 0 ? null : (
                  <Button
                    ref={archiveSelectedRef}
                    type="button"
                    size="sm"
                    disabled={isSaving}
                    onClick={() => archive(selectedToArchive, true)}
                  >
                    <ArchiveIcon data-icon="inline-start" />
                    Archive {selectedToArchive.length}
                  </Button>
                )}
              </section>
            )}
          </div>
        </ViewTransition>
      </div>
    </div>
  )
}
