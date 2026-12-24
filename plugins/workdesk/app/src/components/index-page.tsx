'use client'

import { ArchiveIcon, ArchiveRestoreIcon, ChevronDownIcon, CircleAlertIcon, SearchIcon, XIcon } from 'lucide-react'
import Link from 'next/link'
import { useRef, useState, ViewTransition, type ReactNode } from 'react'
import { flushSync } from 'react-dom'

import { Desk, DeskLamp } from '@/components/desk'
import { KindBadge, ToneDot } from '@/components/kind-badge'
import { PaperPal } from '@/components/paper-pal'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { documentAddress, indexAddress, type Selection } from '@/lib/addresses'
import { fetchDocumentAhead, saveAllArchived, type DocumentSummary, type IndexData } from '@/lib/api'
import { describeDay, describeSavedAt } from '@/lib/dates'
import { isAllDone, moodOf, palTransitionName } from '@/lib/paper-pal'
import { projectNameOf } from '@/lib/project-name'
import { NAV_FORWARD } from '@/lib/transitions'
import { cn } from '@/lib/utils'

const PALS_ON_DESK = 9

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
  onTick: (isTicked: boolean) => void
}

const DocumentRow = ({ document, index, isTicked, onTick }: DocumentRowProps) => {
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
        <div className="grid grid-cols-1 gap-0.5">
          <span className="font-medium">{document.title}</span>
          <span className="text-muted-foreground">
            {projectNameOf(document.project)}
            {document.branch === undefined ? null : <span className="font-mono text-xs"> · {document.branch}</span>}
          </span>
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
  const [search, setSearch] = useState('')
  const [hideAllDone, setHideAllDone] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [isSaving, setIsSaving] = useState(false)
  const [failure, setFailure] = useState<{ title: string; reasons: string[] }>()
  const [areFiltersOpen, setAreFiltersOpen] = useState(false)
  const archiveSelectedRef = useRef<HTMLButtonElement>(null)
  const closeFilters = () => setAreFiltersOpen(false)

  const kind = selection.kind !== undefined && Object.hasOwn(index.kinds, selection.kind) ? selection.kind : undefined
  const { project } = selection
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
  const normalizedSearch = search.trim().toLowerCase()
  const visible = shown.filter(document => {
    if (hideAllDone && isAllDone(document.progress)) {
      return false
    }
    if (normalizedSearch === '') {
      return true
    }
    return (
      document.title.toLowerCase().includes(normalizedSearch) ||
      projectsOf(document).some(
        name => name.toLowerCase().includes(normalizedSearch) || projectNameOf(name).toLowerCase().includes(normalizedSearch),
      ) ||
      (document.branch ?? '').toLowerCase().includes(normalizedSearch)
    )
  })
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
  const title = describeSelection({ kind, project }, index)

  return (
    <div className="grid grid-cols-1 gap-6 sm:gap-8">
      <Desk className="flex flex-col gap-x-10 gap-y-10 pt-10 sm:pt-14 md:flex-row md:items-end md:justify-between">
        <h1 className="flex max-w-xl min-w-0 flex-wrap items-baseline gap-x-4 font-display text-[min(2.25rem,11vw)] leading-none text-balance sm:text-5xl md:pb-10">
          <span className="min-w-0">{title}</span>
          <span className="text-muted-foreground">{visible.length}</span>
        </h1>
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
          {shown.length > 0 || search !== '' || archivedCount > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-0 flex-1 basis-56">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="search"
                  value={search}
                  onChange={event => setSearch(event.target.value)}
                  aria-label="Filter documents"
                  placeholder="Filter by title, project or branch…"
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
                    .map(document => (
                      <DocumentRow
                        key={documentAddress(document)}
                        document={document}
                        index={index}
                        isTicked={ticked.has(documentAddress(document))}
                        onTick={isTicked => tick([document], isTicked)}
                      />
                    ))}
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
