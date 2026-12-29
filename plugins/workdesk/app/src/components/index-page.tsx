'use client'

import { ArchiveIcon, ArchiveRestoreIcon, ChevronDownIcon, CircleAlertIcon, PinIcon, PlusIcon, SearchIcon, XIcon } from 'lucide-react'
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
  type UnsortedFile,
} from '@/lib/api'
import { describeDay, describeSavedAt } from '@/lib/dates'
import { InlineTitle, plainTitleOf } from '@/lib/inline-title'
import { isAllDone, moodOf, palTransitionName } from '@/lib/paper-pal'
import { isProjectFolder, matchesProjectQuery, projectNameOf } from '@/lib/project-name'
import { formatWeeklySpend, weeklySpendTooltip } from '@/lib/spend'
import { formatShortTimeLeft } from '@/lib/time-left'
import { NAV_FORWARD } from '@/lib/transitions'
import { cn } from '@/lib/utils'

const PALS_ON_DESK = 9
const QUICK_WIN_MAX_MINUTES = 20
const STALE_QUIET_DAYS = 14
const UP_NEXT_LIMIT = 5
const SEARCH_DEBOUNCE_MS = 200
const PARK_CONFIRM_MS = 3000
const UNDO_TOAST_MS = 5000
const UNSORTED_LIMIT = 10
const PINNED_STORAGE_KEY = 'workdesk-pinned-doc'
const PARKING_LOT_ADDRESS = documentAddress({ kind: 'parking-lot', project: 'Workdesk', id: 'parking-lot' })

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

const readPinnedAddress = () => {
  if (typeof window === 'undefined') {
    return undefined
  }
  try {
    return window.localStorage.getItem(PINNED_STORAGE_KEY) ?? undefined
  } catch {
    return undefined
  }
}

const writePinnedAddress = (address: string | undefined) => {
  if (typeof window === 'undefined') {
    return
  }
  try {
    if (address === undefined) {
      window.localStorage.removeItem(PINNED_STORAGE_KEY)
    } else {
      window.localStorage.setItem(PINNED_STORAGE_KEY, address)
    }
  } catch {
    // Storage unavailable (private mode or quota exceeded).
  }
}

type UpNextEntry = {
  document: DocumentSummary
  pairedDocument?: DocumentSummary
  sortKey: string
}

const summaryKey = ({ kind, project, id }: Pick<DocumentSummary, 'kind' | 'project' | 'id'>) => `${kind}/${project}/${id}`

const isUpNextCandidate = (document: DocumentSummary) =>
  !document.isArchived &&
  document.kind !== 'parking-lot' &&
  document.progress !== undefined &&
  document.progress.done < document.progress.total

const buildUpNextEntries = (visible: DocumentSummary[], pinnedAddress: string | undefined): UpNextEntry[] => {
  const candidates = visible.filter(isUpNextCandidate)
  const bySummaryKey = new Map(candidates.map(doc => [summaryKey(doc), doc]))
  const pairedHandoffsByPlan = new Map<string, DocumentSummary[]>()
  const absorbedHandoffs = new Set<string>()

  for (const doc of candidates) {
    if (doc.kind === 'handoff' && doc.linkedPlanAddress !== undefined && bySummaryKey.has(doc.linkedPlanAddress)) {
      const existing = pairedHandoffsByPlan.get(doc.linkedPlanAddress) ?? []
      existing.push(doc)
      pairedHandoffsByPlan.set(doc.linkedPlanAddress, existing)
      absorbedHandoffs.add(summaryKey(doc))
    }
  }

  const sortValueOf = (doc: DocumentSummary) => doc.updatedAt ?? doc.id
  const entries: UpNextEntry[] = []

  for (const doc of candidates) {
    const key = summaryKey(doc)

    if (absorbedHandoffs.has(key)) {
      const plan = doc.linkedPlanAddress === undefined ? undefined : bySummaryKey.get(doc.linkedPlanAddress)

      if (
        pinnedAddress !== undefined &&
        documentAddress(doc) === pinnedAddress &&
        plan !== undefined &&
        documentAddress(plan) !== pinnedAddress
      ) {
        const sortKey = sortValueOf(doc) >= sortValueOf(plan) ? sortValueOf(doc) : sortValueOf(plan)
        entries.push({ document: doc, pairedDocument: plan, sortKey })
      }
      continue
    }

    const linkedHandoffs = pairedHandoffsByPlan.get(key)
    if (linkedHandoffs !== undefined && linkedHandoffs.length > 0) {
      const pinnedHandoff = linkedHandoffs.find(
        handoff => pinnedAddress !== undefined && documentAddress(handoff) === pinnedAddress,
      )
      if (pinnedHandoff !== undefined && documentAddress(doc) !== pinnedAddress) {
        continue
      }
      const primaryHandoff = [...linkedHandoffs].sort((a, b) => sortValueOf(b).localeCompare(sortValueOf(a)))[0]
      const sortKey =
        sortValueOf(doc) >= sortValueOf(primaryHandoff) ? sortValueOf(doc) : sortValueOf(primaryHandoff)
      entries.push({ document: doc, pairedDocument: primaryHandoff, sortKey })
    } else {
      entries.push({ document: doc, sortKey: sortValueOf(doc) })
    }
  }

  entries.sort((a, b) => b.sortKey.localeCompare(a.sortKey))

  if (pinnedAddress !== undefined) {
    const pinnedIndex = entries.findIndex(entry => documentAddress(entry.document) === pinnedAddress)
    if (pinnedIndex > 0) {
      const [pinnedEntry] = entries.splice(pinnedIndex, 1)
      entries.unshift(pinnedEntry)
    }
  }

  return entries.slice(0, UP_NEXT_LIMIT)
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
  canPin?: boolean
  onTick: (isTicked: boolean) => void
  onPin?: (address: string) => void
}

const DocumentRow = ({ document, index, isTicked, snippet, canPin = false, onTick, onPin }: DocumentRowProps) => {
  const kindInfo = index.kinds[document.kind]
  const progress = document.progress
  const address = documentAddress(document)
  const showProgress = progress !== undefined && progress.total > 0

  return (
    <li data-tone={kindInfo?.tone} className={cn('pal-perch flex items-start transition-colors', isTicked && 'bg-accent/50')}>
      <Checkbox
        aria-label={`Select ${plainTitleOf(document.title)}`}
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
          <span className="font-medium"><InlineTitle text={document.title} /></span>
          <span className="text-muted-foreground">
            <span className={cn(isProjectFolder(document.project) && 'font-mono text-xs')}>
              {projectNameOf(document.project)}
            </span>
            {document.branch === undefined ? null : <span className="font-mono text-xs"> · {document.branch}</span>}
          </span>
          {snippet === undefined || snippet === '' ? null : (
            <span className="text-xs text-muted-foreground">{snippet}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 @[14rem]:col-start-2 @lg:col-start-3">
          {document.isArchived ? <Badge variant="outline">Archived</Badge> : null}
          {document.isMisplaced ? <Badge variant="outline">Wrong folder</Badge> : null}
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
      {canPin && onPin !== undefined ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-pressed={false}
          aria-label={`Pin ${plainTitleOf(document.title)}`}
          title="Pin to top of Up next"
          onClick={() => onPin(address)}
          className="mt-4.5 mr-3 shrink-0 text-muted-foreground"
        >
          <PinIcon />
        </Button>
      ) : null}
    </li>
  )
}

type UpNextStripProps = {
  entries: UpNextEntry[]
  index: IndexData
  now: Date
  pinnedAddress?: string
  onTogglePin: (address: string) => void
}

const UpNextStrip = ({ entries, index, now, pinnedAddress, onTogglePin }: UpNextStripProps) => (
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
        {entries.map(({ document, pairedDocument }) => {
          const address = documentAddress(document)
          const kindInfo = index.kinds[document.kind]
          const isPinned = pinnedAddress === address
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
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={address}
                      transitionTypes={NAV_FORWARD}
                      onPointerEnter={() => fetchDocumentAhead(document)}
                      onFocus={() => fetchDocumentAhead(document)}
                      className="font-medium underline-offset-4 hover:underline"
                    >
                      <InlineTitle text={document.title} />
                    </Link>
                    {pairedDocument === undefined ? null : (
                      <Badge variant="outline" asChild className="bg-card">
                        <Link
                          href={documentAddress(pairedDocument)}
                          transitionTypes={NAV_FORWARD}
                          onPointerEnter={() => fetchDocumentAhead(pairedDocument)}
                          onFocus={() => fetchDocumentAhead(pairedDocument)}
                        >
                          <ToneDot tone={index.kinds[pairedDocument.kind]?.tone} />
                          <span>
                            Paired {index.kinds[pairedDocument.kind]?.label.toLowerCase() ?? pairedDocument.kind}: <InlineTitle text={pairedDocument.title} />
                          </span>
                        </Link>
                      </Badge>
                    )}
                  </div>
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
                <Button
                  type="button"
                  variant={isPinned ? 'secondary' : 'ghost'}
                  size="sm"
                  aria-pressed={isPinned}
                  aria-label={`${isPinned ? 'Pinned' : 'Pin'} ${plainTitleOf(document.title)}`}
                  title={isPinned ? 'Unpin from Up next' : 'Pin to top of Up next'}
                  onClick={() => onTogglePin(address)}
                >
                  <PinIcon data-icon="inline-start" />
                  {isPinned ? 'Pinned' : 'Pin'}
                </Button>
                <CopyButton
                  text={resumeCommand}
                  label="Resume"
                  spokenLabel={`Copy resume command for ${plainTitleOf(document.title)}`}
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
  const where = project === undefined ? '' : ` for ${isProjectFolder(project) ? `\`${projectNameOf(project)}\`` : projectNameOf(project)}`
  const kindsWithCommand = Object.entries(index.kinds).filter(
    ([listedKind, kindInfo]) => (kind === undefined || listedKind === kind) && kindInfo.command !== undefined,
  )

  return (
    <Card>
      <CardContent className="grid grid-cols-1 gap-4 py-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-x-6">
        <PaperPal seed="empty" mood="asleep" className="h-20 sm:row-span-2" />
        <p className="self-end text-lg font-semibold tracking-tight">
          <InlineTitle text={`${what} saved${where} yet.`} />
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

const UnsortedFiles = ({ files }: { files: UnsortedFile[] }) => (
  <section aria-labelledby="unsorted-heading">
    <Card className="gap-0 py-0">
      <CardHeader className="border-b py-3">
        <CardTitle>
          <h2 id="unsorted-heading" className="text-sm font-medium">
            Unsorted
          </h2>
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          These files do not say what they are. Type <code>/workdesk:organise</code> in Claude Code to sort them.
        </p>
      </CardHeader>
      <ul className="divide-y text-sm">
        {files.slice(0, UNSORTED_LIMIT).map(({ name, folder, path }) => (
          <li key={path} className="grid grid-cols-1 gap-0.5 px-4 py-3 wrap-anywhere">
            <span className="font-medium">{name}</span>
            <span className="text-muted-foreground">{folder === '' ? 'In the Workdesk folder itself' : folder}</span>
          </li>
        ))}
        {files.length > UNSORTED_LIMIT ? (
          <li className="px-4 py-3 text-muted-foreground">and {files.length - UNSORTED_LIMIT} more</li>
        ) : null}
      </ul>
    </Card>
  </section>
)

const PalsOnDesk = ({ documents, index }: { documents: DocumentSummary[]; index: IndexData }) => (
  <div aria-hidden="true" className="pal-row relative z-1 flex h-16 min-w-0 flex-1 flex-wrap items-end justify-end gap-x-2.5 gap-y-8 @min-[37rem]/desk:gap-x-4">
    {documents.slice(0, PALS_ON_DESK).map((document, position) => (
      <Link
        key={documentAddress(document)}
        href={documentAddress(document)}
        tabIndex={-1}
        transitionTypes={NAV_FORWARD}
        onPointerEnter={() => fetchDocumentAhead(document)}
        data-caption={plainTitleOf(document.title)}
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
  const [recentSpendProjects, setRecentSpendProjects] = useState<string[]>([])
  if (spend?.projects !== undefined && (spend.projects.length !== recentSpendProjects.length ||
    spend.projects.some((name, position) => name !== recentSpendProjects[position]))) {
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
  const projects = [...new Set([
    ...index.documents.flatMap(projectsOf),
    ...(spend?.projects ?? recentSpendProjects),
    ...(project === undefined ? [] : [project]),
  ])].sort()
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
        <div className="grid min-w-0 gap-2.5 @min-[37rem]/desk:pr-32 @min-[84rem]/desk:max-w-xl @min-[84rem]/desk:pr-0 @min-[84rem]/desk:pb-10">
          <h1 className="min-w-0 font-display text-[min(2.25rem,11vw)] leading-[1.15] text-balance @min-[37rem]/desk:text-5xl @min-[37rem]/desk:leading-[1.15] [&_code]:box-decoration-clone">
            <InlineTitle text={title} />{' '}
            <span className="text-muted-foreground">{visible.length}</span>
          </h1>
          {showSpendPill ? (
            <details className="group min-w-0">
              <summary
                title={weeklySpendTooltip(spend)}
                className="inline-flex w-fit cursor-pointer items-center gap-1 rounded-[0.75rem] border bg-card/80 px-2.5 py-0.5 font-mono text-xs text-muted-foreground tabular-nums"
              >
                {spendScope} · {formatWeeklySpend(spend)}
                <ChevronDownIcon aria-hidden="true" className="size-3 shrink-0 group-open:rotate-180" />
              </summary>
              <p className="mt-2 whitespace-pre-line rounded-md border bg-card/80 p-2.5 text-xs text-muted-foreground">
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
        <div className="grid grid-cols-1 gap-6 @min-[45rem]/page:grid-cols-[min(16rem,32%)_minmax(0,1fr)] @min-[45rem]/page:gap-8">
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
              'grid-cols-1 content-start gap-6 @min-[45rem]/page:sticky @min-[45rem]/page:top-22 @min-[45rem]/page:grid @min-[45rem]/page:max-h-[calc(100dvh-7rem)] @min-[45rem]/page:self-start @min-[45rem]/page:overflow-y-auto',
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
            <div className="grid grid-cols-1 content-start gap-6">
              <div className="grid grid-cols-1 gap-2">
                <form onSubmit={handlePark} aria-label="Quick park" className="flex flex-wrap items-center gap-2">
                  <input
                    ref={parkInputRef}
                    type="text"
                    value={parkText}
                    onChange={event => setParkText(event.target.value)}
                    aria-label="Park a thought for later"
                    placeholder="Park a thought for later… (n)"
                    className="h-8 min-w-0 flex-1 basis-56 rounded-lg border border-input bg-card px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:h-10 pointer-coarse:text-base"
                  />
                  <Button type="submit" variant="outline" size="sm" title="Park thought (n)" disabled={isParking || parkText.trim() === ''}>
                    <PlusIcon data-icon="inline-start" />
                    Park
                    <kbd aria-hidden="true" className="ml-1 hidden rounded border px-1 font-mono text-[10px] text-muted-foreground sm:inline">
                      n
                    </kbd>
                  </Button>
                </form>
                {parkNotice === undefined ? null : (
                  <p role="status" className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>{parkNotice}</span>
                    <Link
                      href={PARKING_LOT_ADDRESS}
                      transitionTypes={NAV_FORWARD}
                      className="font-medium text-foreground underline underline-offset-4 hover:text-primary"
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
              {shown.length > 0 || search !== '' || archivedCount > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative min-w-0 flex-1 basis-80">
                    <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                    <input
                      ref={searchInputRef}
                      type="search"
                      value={search}
                      onChange={event => setSearch(event.target.value)}
                      aria-label="Filter documents"
                      placeholder="Filter by title, project, branch or text…"
                      className="h-8 w-full rounded-lg border border-input bg-background pr-8 pl-8 text-sm text-ellipsis outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:h-10 pointer-coarse:text-base [&::-webkit-search-cancel-button]:hidden"
                    />
                    {search === '' ? (
                      <kbd
                        aria-hidden="true"
                        className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 rounded border px-1 font-mono text-[10px] text-muted-foreground sm:inline"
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
              {upNextEntries.length === 0 ? null : (
                <UpNextStrip
                  entries={upNextEntries}
                  index={index}
                  now={now}
                  pinnedAddress={activePinnedAddress}
                  onTogglePin={togglePin}
                />
              )}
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
                  className="reveal sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-background p-3 shadow-lg"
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
    </div>
  )
}
