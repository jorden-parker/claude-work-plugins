'use client'

import { ArchiveIcon, ArchiveRestoreIcon, ChevronDownIcon, CircleAlertIcon, PlusIcon, SearchIcon, XIcon } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef, useState, ViewTransition, type FormEvent } from 'react'
import { flushSync } from 'react-dom'

import { Desk, DeskLamp } from '@/components/desk'
import { DocumentRow, EmptyState, FilterGroup, PalsOnDesk, UnsortedFiles } from '@/components/index-document-row'
import { UpNextStrip } from '@/components/index-up-next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { documentAddress, indexAddress, type Selection } from '@/lib/addresses'
import {
  parkThought,
  reasonOf,
  saveAllArchived,
  searchDocuments,
  useBuildLessons,
  useSpend,
  type BuildLessonSummary,
  type DocumentSummary,
  type IndexData,
} from '@/lib/api'
import { describeDay, describeSavedAt } from '@/lib/dates'
import { InlineTitle } from '@/lib/inline-title'
import { isAllDone } from '@/lib/paper-pal'
import { plainTitleOf } from '@/lib/plain-title'
import { isProjectFolder, matchesProjectQuery, projectNameOf } from '@/lib/project-name'
import { formatWeeklySpend, weeklySpendTooltip } from '@/lib/spend'
import { NAV_FORWARD } from '@/lib/transitions'
import { buildUpNextEntries, isUpNextCandidate, readPinnedAddress, writePinnedAddress } from '@/lib/up-next'
import { cn } from '@/lib/utils'

const QUICK_WIN_MAX_MINUTES = 20
const SEARCH_DEBOUNCE_MS = 200
const PARK_CONFIRM_MS = 3000
const UNDO_TOAST_MS = 5000
const INITIAL_BUILD_LESSONS_SHOWN = 5
const PARKING_LOT_ADDRESS = documentAddress({ kind: 'parking-lot', project: 'Workdesk', id: 'parking-lot' })

const BuildLessonsPanel = ({ entries, project }: { entries: BuildLessonSummary[]; project?: string }) => {
  const [showAll, setShowAll] = useState(false)
  const visibleEntries = showAll ? entries : entries.slice(0, INITIAL_BUILD_LESSONS_SHOWN)
  const scopeLabel = project === undefined ? 'All projects' : projectNameOf(project)

  return (
    <section aria-label="Build lessons">
      <Card className="gap-0 py-0">
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-medium select-none transition-colors hover:bg-muted/40 [&::-webkit-details-marker]:hidden">
            <span className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
              <span className="font-mono text-xs font-medium uppercase tracking-[0.06em] text-foreground">
                Build lessons ({entries.length})
              </span>
              <span className="font-mono text-xs font-normal text-muted-foreground">{scopeLabel}</span>
            </span>
            <ChevronDownIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
            />
          </summary>
          <div className="border-t border-border">
            <ul className="divide-y divide-border">
              {visibleEntries.map((entry, position) => {
                const contextLabel = entry.context === 'review' ? 'Whole-plan review' : `Step ${entry.context}`

                return (
                  <li
                    key={`${entry.project}-${entry.plan}-${entry.context}-${entry.recordedAt}-${position}`}
                    className="grid grid-cols-1 gap-1.5 px-4 py-3"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs">
                      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        {entry.planTitle === undefined ? (
                          <span className="font-mono text-foreground">{entry.plan}</span>
                        ) : (
                          <Link
                            href={documentAddress({ kind: 'plan', project: entry.project, id: entry.plan })}
                            transitionTypes={NAV_FORWARD}
                            className="font-medium text-foreground underline-offset-4 hover:underline"
                          >
                            <InlineTitle text={entry.planTitle} />
                          </Link>
                        )}
                        {project === undefined ? (
                          <span className="font-mono text-muted-foreground">{projectNameOf(entry.project)}</span>
                        ) : null}
                        <span className="text-muted-foreground">{contextLabel}</span>
                        <span className="font-mono text-muted-foreground">
                          {entry.from} → {entry.to}
                        </span>
                      </div>
                      <span className="font-mono text-muted-foreground tabular-nums">
                        {entry.recordedAt.slice(0, 10)}
                      </span>
                    </div>
                    <p className="min-w-0 text-xs leading-relaxed text-muted-foreground wrap-anywhere">
                      <span className="font-medium text-foreground">Why:</span> {entry.why}
                    </p>
                    <p className="min-w-0 text-xs leading-relaxed text-foreground wrap-anywhere">
                      <span className="font-medium">Lesson:</span> {entry.lesson}
                    </p>
                  </li>
                )
              })}
            </ul>
            {entries.length <= INITIAL_BUILD_LESSONS_SHOWN ? null : (
              <div className="border-t border-border px-4 py-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setShowAll(was => !was)}>
                  {showAll ? 'Show fewer' : `Show all ${entries.length}`}
                </Button>
              </div>
            )}
          </div>
        </details>
      </Card>
    </section>
  )
}

type FilterState = { search: string; hideAllDone: boolean; quickWinOnly: boolean; showArchived: boolean }

const filterHref = (selection: Selection, { search, hideAllDone, quickWinOnly, showArchived }: FilterState) => {
  const base = indexAddress(selection)
  const params = new URLSearchParams(base.includes('?') ? base.slice(base.indexOf('?') + 1) : '')
  const trimmed = search.trim()

  if (trimmed !== '') {
    params.set('q', trimmed)
  }
  if (hideAllDone) {
    params.set('hideDone', '1')
  }
  if (quickWinOnly) {
    params.set('quickWin', '1')
  }
  if (showArchived) {
    params.set('archived', '1')
  }

  const query = params.toString()

  return query === '' ? '/' : `/?${query}`
}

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

const projectsOf = ({ project, repositories = [] }: DocumentSummary) => [project, ...repositories]

const describeSelection = ({ kind, project }: Selection, index: IndexData) => {
  const what = kind === undefined ? 'Everything' : index.kinds[kind].pluralLabel

  return project === undefined
    ? kind === undefined
      ? 'Everything saved'
      : what
    : `${what} in ${isProjectFolder(project) ? `\`${projectNameOf(project)}\`` : projectNameOf(project)}`
}

type IndexPageProps = { index: IndexData; selection: Selection; now: Date }

export const IndexPage = ({ index, selection, now }: IndexPageProps) => {
  const [initialFilters] = useState(readInitialFilters)
  const [search, setSearch] = useState(initialFilters.search)
  const [hideAllDone, setHideAllDone] = useState(initialFilters.hideAllDone)
  const [quickWinOnly, setQuickWinOnly] = useState(initialFilters.quickWinOnly)
  const [showArchived, setShowArchived] = useState(initialFilters.showArchived)
  const [pinnedAddress, setPinnedAddress] = useState<string | undefined>(readPinnedAddress)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [isSaving, setIsSaving] = useState(false)
  const [failure, setFailure] = useState<{ title: string; reasons: string[] }>()
  const [undoAction, setUndoAction] = useState<{ docs: DocumentSummary[]; isArchived: boolean; message: string }>()
  const [areFiltersOpen, setAreFiltersOpen] = useState(false)
  const [bodyMatches, setBodyMatches] = useState<{ key: string; snippets: Map<string, string> }>({
    key: '',
    snippets: new Map(),
  })
  const [searchError, setSearchError] = useState<{ key: string; message: string }>()
  const [parkText, setParkText] = useState('')
  const [isParking, setIsParking] = useState(false)
  const [parkNotice, setParkNotice] = useState<string>()
  const [parkError, setParkError] = useState<string>()
  const archiveSelectedRef = useRef<HTMLButtonElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const parkInputRef = useRef<HTMLInputElement>(null)
  const parkNoticeTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  const undoTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  const closeFilters = () => setAreFiltersOpen(false)
  const kind = selection.kind !== undefined && Object.hasOwn(index.kinds, selection.kind) ? selection.kind : undefined
  const { project } = selection
  const { data: spend } = useSpend(7, project)
  const { data: buildLessonsData } = useBuildLessons(project)
  const buildLessons = kind === undefined || kind === 'plan' ? (buildLessonsData?.lessons ?? []) : []
  const [recentSpendProjects, setRecentSpendProjects] = useState<string[]>([])
  if (
    spend?.projects !== undefined &&
    (spend.projects.length !== recentSpendProjects.length ||
      spend.projects.some((name, position) => name !== recentSpendProjects[position]))
  ) {
    setRecentSpendProjects(spend.projects)
  }
  const normalizedSearch = search.trim().toLowerCase()
  const searchKey = `${normalizedSearch}\0${showArchived ? '1' : '0'}`
  const activeSnippets = normalizedSearch !== '' && bodyMatches.key === searchKey ? bodyMatches.snippets : new Map<string, string>()
  const activeSearchWarning = normalizedSearch !== '' && searchError?.key === searchKey ? searchError.message : undefined

  useEffect(
    () => () => {
      clearTimeout(parkNoticeTimerRef.current)
      clearTimeout(undoTimerRef.current)
    },
    [],
  )

  const pinnedDoc =
    pinnedAddress === undefined
      ? undefined
      : index.documents.find(document => documentAddress(document) === pinnedAddress)
  const isPinnedDocActive =
    pinnedDoc !== undefined && !pinnedDoc.isArchived && !isAllDone(pinnedDoc.progress)
  const activePinnedAddress = isPinnedDocActive ? pinnedAddress : undefined

  if (pinnedAddress !== undefined && !isPinnedDocActive) {
    setPinnedAddress(undefined)
  }

  useEffect(() => {
    writePinnedAddress(activePinnedAddress)
  }, [activePinnedAddress])

  useEffect(() => {
    const onPopState = () => {
      const next = readInitialFilters()
      setSearch(next.search)
      setHideAllDone(next.hideAllDone)
      setQuickWinOnly(next.quickWinOnly)
      setShowArchived(next.showArchived)
    }

    window.addEventListener('popstate', onPopState)

    return () => window.removeEventListener('popstate', onPopState)
  }, [])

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
  }, [search, hideAllDone, quickWinOnly, showArchived, kind, project])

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
          setSearchError(undefined)
        }
      } catch {
        if (!controller.signal.aborted) {
          setSearchError({
            key: searchKey,
            message: 'Full-text search unavailable; showing title, project, and branch matches.',
          })
        }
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
      plainTitleOf(document.title).toLowerCase().includes(normalizedSearch) ||
      projectsOf(document).some(name => matchesProjectQuery(name, normalizedSearch)) ||
      (document.branch ?? '').toLowerCase().includes(normalizedSearch)

    return matchesClient || activeSnippets.has(documentAddress(document))
  })
  const upNextEntries = normalizedSearch !== '' ? [] : buildUpNextEntries(visible, activePinnedAddress)
  const upNextAddresses = new Set(
    upNextEntries.flatMap(({ document, pairedDocument }) =>
      pairedDocument === undefined ? [documentAddress(document)] : [documentAddress(document), documentAddress(pairedDocument)],
    ),
  )
  const togglePin = (address: string) => {
    const next = activePinnedAddress === address ? undefined : address
    setPinnedAddress(next)
    writePinnedAddress(next)
  }
  const projects = [
    ...new Set([
      ...index.documents.flatMap(projectsOf),
      ...(spend?.projects ?? recentSpendProjects),
      ...(project === undefined ? [] : [project]),
    ]),
  ].sort()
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
    clearTimeout(undoTimerRef.current)
    setUndoAction(undefined)
    setIsSaving(true)
    const failures = await saveAllArchived(documents, isArchived)
    const failed = failures.map(({ document }) => document)
    const succeeded = documents.filter(document => !failed.includes(document))

    tick(succeeded, false)
    setIsSaving(false)
    if (succeeded.length > 0) {
      const noun = succeeded.length === 1 ? 'document' : 'documents'
      const message = `${isArchived ? 'Archived' : 'Restored'} ${succeeded.length} ${noun}.`

      setUndoAction({ docs: succeeded, isArchived, message })
      undoTimerRef.current = setTimeout(() => setUndoAction(undefined), UNDO_TOAST_MS)
    }
    if (failures.length > 0) {
      setFailure({
        title: `${failures.length} of ${documents.length} not ${isArchived ? 'archived' : 'restored'}`,
        reasons: failures.map(({ document, reason }) => `${plainTitleOf(document.title)}: ${reason}`),
      })
    }
  }
  const undoArchive = async (action: { docs: DocumentSummary[]; isArchived: boolean }) => {
    clearTimeout(undoTimerRef.current)
    setUndoAction(undefined)
    setFailure(undefined)
    setIsSaving(true)
    const failures = await saveAllArchived(action.docs, !action.isArchived)
    setIsSaving(false)
    if (failures.length > 0) {
      setFailure({
        title: `${failures.length} of ${action.docs.length} not ${!action.isArchived ? 'archived' : 'restored'}`,
        reasons: failures.map(({ document, reason }) => `${plainTitleOf(document.title)}: ${reason}`),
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

  const filterState: FilterState = { search, hideAllDone, quickWinOnly, showArchived }
  const title = describeSelection({ kind, project }, index)
  const { unsorted = [] } = index
  // A file that does not say what it is has no kind or project to filter by.
  const isUnfiltered = kind === undefined && project === undefined && search.trim() === '' && !quickWinOnly
  const spendScope = project === undefined ? 'All projects' : projectNameOf(project)
  const showSpendPill =
    spend !== undefined &&
    typeof spend.totalUsd === 'number' &&
    (project !== undefined || spend.totalUsd > 0 || (spend.unpricedTokens ?? 0) > 0)

  return (
    <div className="grid grid-cols-1 gap-6 sm:gap-8">
      <Desk className="flex flex-col gap-x-10 gap-y-6 pt-8 @min-[37rem]/desk:pt-12 @min-[84rem]/desk:flex-row @min-[84rem]/desk:items-end @min-[84rem]/desk:justify-between">
        <div className="grid min-w-0 gap-3 @min-[37rem]/desk:pr-32 @min-[84rem]/desk:max-w-xl @min-[84rem]/desk:pr-0 @min-[84rem]/desk:pb-10">
          <h1 className="min-w-0 font-display text-[min(2.25rem,11vw)] leading-[1.08] font-semibold tracking-(--title-tracking) text-balance @min-[37rem]/desk:text-5xl @min-[37rem]/desk:leading-[1.05] [&_code]:box-decoration-clone">
            <InlineTitle text={title} />{' '}
            <span className="font-mono text-[0.65em] font-medium tracking-normal text-muted-foreground tabular-nums">
              {visible.length}
            </span>
          </h1>
          {showSpendPill ? (
            <details className="group min-w-0">
              <summary
                title={weeklySpendTooltip(spend)}
                className="inline-flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 font-mono text-xs text-muted-foreground shadow-(--surface-shadow) tabular-nums transition-colors hover:border-input hover:text-foreground [&::-webkit-details-marker]:hidden"
              >
                {spendScope} · {formatWeeklySpend(spend)}
                <ChevronDownIcon aria-hidden="true" className="size-3 shrink-0 transition-transform group-open:rotate-180" />
              </summary>
              <p className="mt-2 whitespace-pre-line rounded-lg border border-border bg-card p-3 font-mono text-xs leading-relaxed text-muted-foreground shadow-(--surface-shadow)">
                {weeklySpendTooltip(spend)}
              </p>
            </details>
          ) : null}
        </div>
        <div className="flex min-w-0 flex-1 items-end justify-end">
          <PalsOnDesk documents={visible} index={index} />
          <DeskLamp className="ml-3 h-24 @min-[37rem]/desk:-mt-16 @min-[37rem]/desk:h-32 @min-[84rem]/desk:mt-0" />
        </div>
      </Desk>
      <div className="@container/page">
        <div className="grid grid-cols-1 gap-6 @min-[45rem]/page:grid-cols-[min(15.5rem,30%)_minmax(0,1fr)] @min-[45rem]/page:gap-8">
          <Button
            type="button"
            variant="outline"
            className="justify-between @min-[45rem]/page:hidden"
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
              'grid-cols-1 content-start gap-6 @min-[45rem]/page:sticky @min-[45rem]/page:top-20 @min-[45rem]/page:grid @min-[45rem]/page:max-h-[calc(100dvh-6.5rem)] @min-[45rem]/page:self-start @min-[45rem]/page:overflow-y-auto @min-[45rem]/page:border-r @min-[45rem]/page:border-border @min-[45rem]/page:pr-6',
              areFiltersOpen ? 'grid' : 'hidden',
            )}
          >
            <FilterGroup
              heading="Kind"
              onPick={closeFilters}
              links={[
                { href: filterHref({ project }, filterState), label: 'All kinds', count: ofProject.length, isCurrent: kind === undefined },
                ...Object.entries(index.kinds).map(([listedKind, kindInfo]) => ({
                  href: filterHref({ kind: listedKind, project }, filterState),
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
                { href: filterHref({ kind }, filterState), label: 'All projects', count: ofKind.length, isCurrent: project === undefined },
                ...projects.map(listedProject => ({
                  href: filterHref({ kind, project: listedProject }, filterState),
                  label: isProjectFolder(listedProject) ? (
                    <span className="font-mono text-xs">{projectNameOf(listedProject)}</span>
                  ) : (
                    projectNameOf(listedProject)
                  ),
                  count: ofKind.filter(document => projectsOf(document).includes(listedProject)).length,
                  isCurrent: project === listedProject,
                })),
              ]}
            />
          </nav>
          <ViewTransition key={indexAddress({ kind, project })} name="index-list" share="auto" enter="auto" default="none">
            <div className="grid grid-cols-1 content-start gap-5">
              {/* Primary search & filter toolbar */}
              {shown.length > 0 || search !== '' || archivedCount > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative min-w-0 flex-1 basis-72">
                    <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                    <input
                      ref={searchInputRef}
                      type="search"
                      value={search}
                      onChange={event => setSearch(event.target.value)}
                      aria-label="Filter documents"
                      placeholder="Filter by title, project, branch or text…"
                      className="h-8 w-full rounded-md border border-border bg-card pr-8 pl-8 text-sm text-ellipsis shadow-(--surface-shadow) outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:h-10 pointer-coarse:text-base [&::-webkit-search-cancel-button]:hidden"
                    />
                    {search === '' ? (
                      <kbd
                        aria-hidden="true"
                        className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 rounded-sm border border-border bg-muted px-1.5 py-px font-mono text-[10px] text-muted-foreground sm:inline"
                      >
                        /
                      </kbd>
                    ) : (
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
              {activeSearchWarning === undefined ? null : (
                <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <CircleAlertIcon className="size-3.5 shrink-0" />
                  <span>{activeSearchWarning}</span>
                </p>
              )}

              {/* Quiet inline Quick Park bar cleanly separated from search */}
              <div className="grid grid-cols-1 gap-2 rounded-lg border border-dashed border-border bg-muted/25 px-3 py-2">
                <form onSubmit={handlePark} aria-label="Quick park" className="flex flex-wrap items-center gap-2">
                  <input
                    id="quick-park"
                    ref={parkInputRef}
                    type="text"
                    value={parkText}
                    onChange={event => setParkText(event.target.value)}
                    aria-label="Park a thought for later"
                    placeholder="Park a thought for later… (n)"
                    className="h-7 min-w-0 flex-1 basis-52 rounded-md border border-transparent bg-transparent px-1.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:bg-card focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:h-10 pointer-coarse:text-base"
                  />
                  <Button type="submit" variant="outline" size="sm" title="Park thought (n)" disabled={isParking || parkText.trim() === ''}>
                    <PlusIcon data-icon="inline-start" />
                    Park
                    <kbd aria-hidden="true" className="ml-0.5 hidden rounded-sm border border-border bg-muted px-1 font-mono text-[10px] text-muted-foreground sm:inline">
                      n
                    </kbd>
                  </Button>
                </form>
                {parkNotice === undefined ? null : (
                  <p role="status" className="flex flex-wrap items-center gap-2 px-1.5 text-xs text-muted-foreground">
                    <span>{parkNotice}</span>
                    <Link
                      href={PARKING_LOT_ADDRESS}
                      transitionTypes={NAV_FORWARD}
                      className="font-medium text-foreground underline underline-offset-4 hover:text-ds-blue-900"
                    >
                      Open Parking Lot
                    </Link>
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

              {upNextEntries.length === 0 ? null : (
                <UpNextStrip
                  entries={upNextEntries}
                  index={index}
                  now={now}
                  pinnedAddress={activePinnedAddress}
                  onTogglePin={togglePin}
                />
              )}
              {buildLessons.length === 0 ? null : <BuildLessonsPanel key={project ?? ''} entries={buildLessons} project={project} />}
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
                      <CardHeader className="border-b border-border bg-muted/30 py-2.5">
                        <CardTitle>
                          <h2 className="font-mono text-xs font-medium uppercase tracking-[0.06em] text-muted-foreground">
                            {describeDay(day, now)}
                          </h2>
                        </CardTitle>
                      </CardHeader>
                      <ul className="row-glide @container divide-y divide-border">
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
                                canPin={isUpNextCandidate(document) && !upNextAddresses.has(address)}
                                onTick={isTicked => tick([document], isTicked)}
                                onPin={togglePin}
                              />
                            )
                          })}
                      </ul>
                    </Card>
                  ))}
                </div>
              )}
              {isUnfiltered && unsorted.length > 0 ? <UnsortedFiles files={unsorted} /> : null}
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
              {undoAction === undefined ? null : (
                <div
                  role="status"
                  aria-live="polite"
                  className="reveal sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-3 shadow-(--float-shadow)"
                >
                  <span className="text-sm">{undoAction.message}</span>
                  <div className="flex items-center gap-2">
                    <Button type="button" variant="outline" size="sm" disabled={isSaving} onClick={() => undoArchive(undoAction)}>
                      Undo
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Dismiss"
                      onClick={() => {
                        clearTimeout(undoTimerRef.current)
                        setUndoAction(undefined)
                      }}
                    >
                      <XIcon />
                    </Button>
                  </div>
                </div>
              )}
              {selected.length === 0 ? null : (
                <section
                  aria-label="Selected documents"
                  className="reveal sticky bottom-4 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3 shadow-(--float-shadow)"
                >
                  <span role="status" className="mr-auto font-mono text-xs font-medium text-foreground tabular-nums">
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
    </div>
  )
}
