'use client'

import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  PauseCircleIcon,
  SquareIcon,
  TerminalIcon,
} from 'lucide-react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'

import { ActivityMarkdown } from '@/components/activity-markdown'
import { CopyButton } from '@/components/copy-button'
import { Desk, DeskLamp } from '@/components/desk'
import { PageSkeleton } from '@/components/page-skeleton'
import { PaperPal } from '@/components/paper-pal'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { documentAddress } from '@/lib/addresses'
import { useIndex, useRun, useRuns, type IndexData, type RunSummary } from '@/lib/api'
import { usePageTitle } from '@/lib/page-title'
import { InlineTitle } from '@/lib/inline-title'
import {
  eventBadgeOf,
  eventSummaryPreview,
  formatBudgetUsd,
  formatElapsedForRun,
  formatRelativeTime,
  formatRunUsd,
  formatTimeOfDay,
  formatTimestamp,
  graphPresentationOf,
  normalizePauseReason,
  pickFresherRun,
  resumeCommandForRun,
  sortRunsNewestFirst,
  statusPresentationOf,
  type RunFilterCategory,
} from '@/lib/runs'
import { formatCacheRate } from '@/lib/spend'
import { NAV_FORWARD } from '@/lib/transitions'
import { cn } from '@/lib/utils'

const STARTER_COMMANDS = [
  {
    label: 'Enhance a prompt',
    command: 'workdesk ai prompt "Refactor auth middleware"',
  },
  {
    label: 'Inspect a local page',
    command: 'workdesk ai inspect http://localhost:3000 "Check layout and console errors"',
  },
  {
    label: 'Plan a feature',
    command: 'workdesk ai plan "Add rate limiting to the API"',
  },
]

const FILTER_TABS: Array<{ key: RunFilterCategory; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'paused', label: 'Paused' },
  { key: 'done', label: 'Done' },
]

const pickDefaultRunId = (sortedRuns: RunSummary[], urlRunId?: string): string | undefined => {
  if (urlRunId && sortedRuns.some(run => run.runId === urlRunId)) {
    return urlRunId
  }
  const activeRun = sortedRuns.find(run => statusPresentationOf(run.status).isRunning)
  return activeRun?.runId ?? sortedRuns[0]?.runId
}

const EmptyRunsState = () => (
  <Card className="mx-auto max-w-2xl">
    <CardHeader className="flex flex-row items-center justify-between gap-4">
      <div className="grid gap-1">
        <CardTitle>
          <h2 className="font-display text-lg">No agent runs yet</h2>
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Start an Agent Graph command in your terminal and watch its steps, tool calls, and cost update here in real time.
        </p>
      </div>
      <PaperPal seed="runs-empty" tone="blue" mood="lost" className="h-14 shrink-0" />
    </CardHeader>
    <CardContent className="grid grid-cols-1 gap-2.5">
      {STARTER_COMMANDS.map(starter => (
        <div
          key={starter.command}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5"
        >
          <div className="grid min-w-0 gap-0.5">
            <span className="text-xs font-medium text-muted-foreground">{starter.label}</span>
            <code className="flex items-center gap-1.5 font-mono text-xs text-foreground wrap-anywhere">
              <TerminalIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
              <span>{starter.command}</span>
            </code>
          </div>
          <CopyButton
            text={starter.command}
            label="Copy"
            spokenLabel={`Copy ${starter.label} command`}
            variant="outline"
          />
        </div>
      ))}
    </CardContent>
  </Card>
)

type RunsWorkspaceProps = {
  runs: RunSummary[]
  selectedRunDetail?: RunSummary
  index?: IndexData
  selectedId?: string
  onSelectRun: (runId: string) => void
  onStopRun?: (runId: string) => Promise<void>
  nowMs: number
}

const RunsWorkspace = ({
  runs,
  selectedRunDetail,
  index,
  selectedId,
  onSelectRun,
  onStopRun,
  nowMs,
}: RunsWorkspaceProps) => {
  const [filter, setFilter] = useState<RunFilterCategory>('all')
  const [newestFirst, setNewestFirst] = useState(true)

  const sortedRuns = useMemo(() => sortRunsNewestFirst(runs), [runs])

  const counts = useMemo(() => {
    const out = { all: sortedRuns.length, active: 0, paused: 0, done: 0 }
    for (const run of sortedRuns) {
      out[statusPresentationOf(run.status).category] += 1
    }
    return out
  }, [sortedRuns])

  const filteredRuns = useMemo(
    () =>
      filter === 'all'
        ? sortedRuns
        : sortedRuns.filter(run => statusPresentationOf(run.status).category === filter),
    [filter, sortedRuns],
  )

  const effectiveSelectedId =
    selectedId !== undefined && filteredRuns.some(run => run.runId === selectedId)
      ? selectedId
      : filteredRuns[0]?.runId

  const listCandidate = filteredRuns.find(run => run.runId === effectiveSelectedId)
  const detailCandidate =
    selectedRunDetail !== undefined && selectedRunDetail.runId === effectiveSelectedId
      ? selectedRunDetail
      : undefined
  const selectedRun = pickFresherRun(detailCandidate, listCandidate)

  const hasActiveRun = counts.active > 0

  const selectedDocId = selectedRun?.docId
  const indexDocuments = index?.documents
  const linkedDoc = useMemo(() => {
    if (!selectedDocId || !indexDocuments) return undefined
    return indexDocuments.find(doc => doc.id === selectedDocId)
  }, [indexDocuments, selectedDocId])

  return (
    <div className="grid grid-cols-1 gap-8">
      <Desk className="flex flex-wrap items-end justify-between gap-6 pt-8 pb-6">
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-display text-3xl font-semibold tracking-(--title-tracking) text-foreground sm:text-4xl">
              Agent Runs
            </h1>
            <span
              role="status"
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-xs',
                hasActiveRun
                  ? 'border-ds-blue-700/30 bg-ds-blue-100 text-ds-blue-900'
                  : 'border-border bg-card text-muted-foreground',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'size-2 rounded-full',
                  hasActiveRun ? 'bg-ds-blue-700 animate-pulse' : 'bg-muted-foreground/50',
                )}
              />
              {hasActiveRun ? 'Live · updating every 1s' : 'Idle'}
            </span>
          </div>

          {sortedRuns.length === 0 ? null : (
            <div role="group" aria-label="Filter runs by status" className="flex flex-wrap items-center gap-1.5">
              {FILTER_TABS.map(tab => {
                const isActive = filter === tab.key
                return (
                  <button
                    key={tab.key}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setFilter(tab.key)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                      isActive
                        ? 'border-foreground bg-foreground text-background'
                        : 'border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground',
                    )}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={cn(
                        'font-mono text-[0.6875rem] tabular-nums',
                        isActive ? 'text-background/80' : 'text-muted-foreground',
                      )}
                    >
                      {counts[tab.key]}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <div className="flex items-end gap-3">
          <PaperPal
            seed="agent-monitor"
            tone={hasActiveRun ? 'blue' : 'amber'}
            mood={hasActiveRun ? 'busy' : 'asleep'}
            isWatching={hasActiveRun}
            className="h-14"
          />
          <DeskLamp className="hidden h-20 sm:block" />
        </div>
      </Desk>

      {sortedRuns.length === 0 ? (
        <EmptyRunsState />
      ) : filteredRuns.length === 0 ? (
        <Card className="mx-auto max-w-xl text-center">
          <CardContent className="grid gap-3 py-6">
            <p className="text-sm text-muted-foreground">
              No {filter} runs right now.
            </p>
            <div className="flex justify-center">
              <Button type="button" variant="outline" size="sm" onClick={() => setFilter('all')}>
                Show all runs
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[20rem_minmax(0,1fr)] lg:items-start">
          <aside aria-label="Agent runs list" className="grid grid-cols-1 gap-2">
            {filteredRuns.map(run => {
              const statusInfo = statusPresentationOf(run.status)
              const graphInfo = graphPresentationOf(run.graphName)
              const isSelected = run.runId === selectedRun?.runId
              const displayTitle = run.title && run.title.trim() !== '' ? run.title : run.runId

              return (
                <button
                  key={run.runId}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelectRun(run.runId)}
                  className={cn(
                    'grid w-full grid-cols-1 gap-2 rounded-xl border p-3.5 text-left transition-colors',
                    isSelected
                      ? 'border-foreground bg-card shadow-(--surface-shadow) ring-1 ring-foreground/15'
                      : 'border-border bg-card/70 hover:bg-card',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {statusInfo.isRunning ? (
                        <span
                          aria-label="Running"
                          className="size-2 shrink-0 rounded-full bg-ds-blue-700 animate-pulse"
                        />
                      ) : null}
                      <Badge
                        variant="outline"
                        className={cn('h-5 px-1.5 font-mono text-[0.625rem]', graphInfo.className)}
                      >
                        {graphInfo.label}
                      </Badge>
                    </div>
                    <Badge
                      variant={statusInfo.variant}
                      className={cn('h-5 shrink-0 px-1.5 font-mono text-[0.625rem]', statusInfo.className)}
                    >
                      {statusInfo.label}
                    </Badge>
                  </div>

                  <p className="min-w-0 text-sm leading-snug font-medium text-foreground wrap-anywhere">
                    {displayTitle}
                  </p>

                  {run.currentNode === null ? null : (
                    <p className="min-w-0 font-mono text-[0.6875rem] text-muted-foreground wrap-anywhere">
                      {run.currentNode}
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-2 font-mono text-[0.6875rem] text-muted-foreground tabular-nums">
                    <span>{formatRelativeTime(run.updatedAt, nowMs)}</span>
                    <span className="font-medium text-foreground">{formatRunUsd(run.totalUsd)}</span>
                  </div>
                </button>
              )
            })}
          </aside>

          {selectedRun === undefined ? null : (
            <SelectedRunPanel
              run={selectedRun}
              linkedDoc={linkedDoc}
              nowMs={nowMs}
              newestFirst={newestFirst}
              onToggleOrder={setNewestFirst}
              onStopRun={onStopRun}
            />
          )}
        </div>
      )}
    </div>
  )
}

type TimelineCollapseState = {
  runId: string
  defaultCollapsed: boolean
  toggledKeys: ReadonlySet<string>
}

const SelectedRunPanel = ({
  run,
  linkedDoc,
  nowMs,
  newestFirst,
  onToggleOrder,
  onStopRun,
}: {
  run: RunSummary
  linkedDoc?: IndexData['documents'][number]
  nowMs: number
  newestFirst: boolean
  onToggleOrder: (newest: boolean) => void
  onStopRun?: (runId: string) => Promise<void>
}) => {
  const [stoppingRunId, setStoppingRunId] = useState<string | null>(null)
  const [collapseState, setCollapseState] = useState<TimelineCollapseState>(() => ({
    runId: run.runId,
    defaultCollapsed: false,
    toggledKeys: new Set<string>(),
  }))
  const isStopping = stoppingRunId === run.runId
  const statusInfo = statusPresentationOf(run.status)
  const graphInfo = graphPresentationOf(run.graphName)
  const pauseInfo = normalizePauseReason(run.pauseReason)
  const agentEntries = Object.entries(run.telemetry?.byAgent ?? {}).toSorted(
    ([nameA, a], [nameB, b]) => b.usd - a.usd || nameA.localeCompare(nameB),
  )
  const eventCount = run.events?.length ?? 0
  const orderedEvents = useMemo(() => {
    const raw = run.events ?? []
    return newestFirst ? [...raw].toReversed() : raw
  }, [run.events, newestFirst])
  const activeCollapse =
    collapseState.runId === run.runId
      ? collapseState
      : { runId: run.runId, defaultCollapsed: false, toggledKeys: new Set<string>() }
  const isEventCollapsed = (eventKey: string): boolean =>
    activeCollapse.toggledKeys.has(eventKey)
      ? !activeCollapse.defaultCollapsed
      : activeCollapse.defaultCollapsed
  const toggleEvent = (eventKey: string) => {
    setCollapseState(prev => {
      const base =
        prev.runId === run.runId
          ? prev
          : { runId: run.runId, defaultCollapsed: false, toggledKeys: new Set<string>() }
      const nextKeys = new Set(base.toggledKeys)
      if (nextKeys.has(eventKey)) {
        nextKeys.delete(eventKey)
      } else {
        nextKeys.add(eventKey)
      }
      return { ...base, toggledKeys: nextKeys }
    })
  }
  const setAllCollapsed = (collapsed: boolean) => {
    setCollapseState({
      runId: run.runId,
      defaultCollapsed: collapsed,
      toggledKeys: new Set<string>(),
    })
  }
  const collapsedCount = orderedEvents.reduce(
    (count, event) => count + (isEventCollapsed(`${event.seq}-${event.ts}`) ? 1 : 0),
    0,
  )
  const allCollapsed = eventCount > 0 && collapsedCount === eventCount
  const allExpanded = eventCount > 0 && collapsedCount === 0
  const displayTitle = run.title && run.title.trim() !== '' ? run.title : run.runId
  const budgetPct =
    run.maxRunUsd !== null && run.maxRunUsd > 0
      ? Math.min(100, Math.round((run.totalUsd / run.maxRunUsd) * 100))
      : null
  const resumeCommand = resumeCommandForRun(run)

  return (
    <section aria-label="Selected run monitor" className="grid min-w-0 grid-cols-1 gap-4">
      <Card>
        <CardHeader className="gap-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="grid min-w-0 gap-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className={cn('font-mono text-[0.6875rem]', graphInfo.className)}>
                  {graphInfo.label}
                </Badge>
                <Badge variant={statusInfo.variant} className={cn('font-mono text-[0.6875rem]', statusInfo.className)}>
                  {statusInfo.isRunning ? (
                    <span aria-hidden="true" className="size-1.5 rounded-full bg-ds-blue-700 animate-pulse" />
                  ) : null}
                  {statusInfo.label}
                </Badge>
                <span className="font-mono text-xs text-muted-foreground tabular-nums">
                  {formatTimestamp(run.updatedAt)}
                </span>
                {statusInfo.isRunning && onStopRun !== undefined ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={isStopping}
                    onClick={() => {
                      setStoppingRunId(run.runId)
                      void onStopRun(run.runId).finally(() => setStoppingRunId(null))
                    }}
                    className="h-6 gap-1 px-2 font-mono text-[0.6875rem]"
                  >
                    <SquareIcon aria-hidden="true" className="size-2.5 fill-current" />
                    {isStopping ? 'Stopping…' : 'Stop run'}
                  </Button>
                ) : null}
              </div>
              <CardTitle>
                <h2 className="font-display text-xl leading-tight wrap-anywhere">{displayTitle}</h2>
              </CardTitle>
              {run.title ? (
                <p className="font-mono text-xs text-muted-foreground wrap-anywhere">{run.runId}</p>
              ) : null}
            </div>

            {linkedDoc === undefined ? null : (
              <Link
                href={documentAddress(linkedDoc)}
                transitionTypes={NAV_FORWARD}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-muted/50 px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                <InlineTitle text={linkedDoc.title} />
                <ArrowUpRightIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
              </Link>
            )}
          </div>
        </CardHeader>

        <CardContent className="grid grid-cols-1 gap-4">
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            <div className="grid gap-0.5">
              <dt className="font-mono text-[0.6875rem] uppercase tracking-[0.05em] text-muted-foreground">
                Elapsed
              </dt>
              <dd className="font-mono text-sm font-medium text-foreground tabular-nums">
                {formatElapsedForRun(run, nowMs)}
              </dd>
            </div>
            <div className="grid gap-0.5">
              <dt className="font-mono text-[0.6875rem] uppercase tracking-[0.05em] text-muted-foreground">
                Current node
              </dt>
              <dd className="font-mono text-sm font-medium text-foreground wrap-anywhere">
                {run.currentNode ?? '—'}
              </dd>
            </div>
            <div className="grid gap-0.5">
              <dt className="font-mono text-[0.6875rem] uppercase tracking-[0.05em] text-muted-foreground">
                Cost
              </dt>
              <dd className="font-mono text-sm font-medium text-foreground tabular-nums">
                {formatRunUsd(run.totalUsd)}
                {run.maxRunUsd === null ? null : (
                  <span className="font-normal text-muted-foreground"> / {formatBudgetUsd(run.maxRunUsd)}</span>
                )}
              </dd>
            </div>
            <div className="grid gap-0.5">
              <dt className="font-mono text-[0.6875rem] uppercase tracking-[0.05em] text-muted-foreground">
                Cache hit
              </dt>
              <dd className="font-mono text-sm font-medium text-foreground tabular-nums">
                {run.telemetry?.cacheHitRate === null || run.telemetry?.cacheHitRate === undefined
                  ? '—'
                  : formatCacheRate(run.telemetry.cacheHitRate)}
              </dd>
            </div>
            <div className="grid gap-0.5">
              <dt className="font-mono text-[0.6875rem] uppercase tracking-[0.05em] text-muted-foreground">
                Turns
              </dt>
              <dd className="font-mono text-sm font-medium text-foreground tabular-nums">
                {run.telemetry?.totalTurns ?? 0}
                <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                  ({run.supersteps} {run.supersteps === 1 ? 'step' : 'steps'})
                </span>
              </dd>
            </div>
          </dl>

          {budgetPct === null || run.maxRunUsd === null ? null : (
            <div className="grid gap-1.5">
              <div className="flex items-center justify-between font-mono text-[0.6875rem] text-muted-foreground tabular-nums">
                <span>Budget usage</span>
                <span>
                  {budgetPct}% of {formatBudgetUsd(run.maxRunUsd)}
                </span>
              </div>
              <Progress value={budgetPct} aria-label="Run budget usage" className="h-1.5" />
            </div>
          )}
        </CardContent>
      </Card>

      {pauseInfo === undefined ? null : statusInfo.category === 'paused' ? (
        <div
          role="status"
          aria-label="Run pause reason"
          className="grid gap-3 rounded-xl border border-ds-amber-700/35 bg-ds-amber-100/60 p-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2 text-ds-amber-900">
              <PauseCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <div className="grid gap-1">
                <span className="font-mono text-[0.6875rem] font-semibold uppercase tracking-[0.06em]">
                  Paused for input
                </span>
                <ActivityMarkdown text={pauseInfo.message} className="text-sm font-medium text-ds-amber-900" />
              </div>
            </div>
            <CopyButton
              text={resumeCommand}
              label="Copy resume"
              spokenLabel={`Copy resume command ${resumeCommand}`}
              variant="outline"
              className="bg-card"
            />
          </div>

          {pauseInfo.choices.length === 0 ? null : (
            <ul aria-label="Pause choices" className="flex flex-wrap gap-1.5">
              {pauseInfo.choices.map(choice => (
                <li
                  key={`${choice.key}-${choice.label}`}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-xs text-foreground"
                >
                  <kbd className="font-mono text-[0.6875rem] font-semibold text-muted-foreground">
                    [{choice.key}]
                  </kbd>
                  <span>{choice.label}</span>
                </li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap items-center gap-2 border-t border-ds-amber-700/20 pt-2.5 text-xs text-ds-amber-900">
            <span className="font-mono text-[0.6875rem] uppercase tracking-[0.05em]">Resume:</span>
            <code className="rounded bg-card px-2 py-0.5 font-mono text-xs text-foreground wrap-anywhere">
              {resumeCommand}
            </code>
          </div>
        </div>
      ) : (
        <div
          role="status"
          aria-label="Run outcome summary"
          className={cn(
            'grid gap-1.5 rounded-xl border p-4',
            run.status.toLowerCase().includes('fail')
              ? 'border-ds-red-700/35 bg-ds-red-100/50 text-ds-red-900'
              : 'border-border bg-muted/40 text-foreground',
          )}
        >
          <span className="font-mono text-[0.6875rem] font-semibold uppercase tracking-[0.06em]">
            {run.status.toLowerCase().includes('fail') ? 'Run blocked / failed' : 'Run stopped'}
          </span>
          <ActivityMarkdown text={pauseInfo.message} className="text-sm" />
        </div>
      )}

      {agentEntries.length === 0 ? null : (
        <section aria-label="Per-agent cost breakdown" className="grid grid-cols-1 gap-2">
          <h2 className="font-mono text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-muted-foreground">
            Agents
          </h2>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
            {agentEntries.map(([agentName, metrics]) => (
              <Card key={agentName} size="sm" className="gap-2 py-3">
                <CardContent className="grid gap-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 font-mono text-xs font-medium text-foreground wrap-anywhere">
                      {agentName}
                    </span>
                    <span className="shrink-0 font-mono text-xs font-semibold text-foreground tabular-nums">
                      {formatRunUsd(metrics.usd)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[0.6875rem] text-muted-foreground tabular-nums">
                    {metrics.model ? (
                      <Badge variant="secondary" className="h-4 px-1.5 font-mono text-[0.625rem]">
                        {metrics.model}
                      </Badge>
                    ) : null}
                    <span>
                      {metrics.turns} {metrics.turns === 1 ? 'turn' : 'turns'}
                    </span>
                    {metrics.cacheHitRate !== undefined ? (
                      <span>· {formatCacheRate(metrics.cacheHitRate)} cache</span>
                    ) : null}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      )}

      <Card className="gap-0 py-0">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <CardTitle>
              <h2 className="font-mono text-xs font-medium uppercase tracking-[0.06em] text-foreground">
                Activity Timeline
              </h2>
            </CardTitle>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">({eventCount})</span>
          </div>
          {eventCount === 0 ? null : (
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Timeline log visibility"
                className="inline-flex rounded-md border border-border bg-muted p-0.5"
              >
                <button
                  type="button"
                  disabled={allExpanded}
                  onClick={() => setAllCollapsed(false)}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-sm px-2 py-0.5 font-mono text-[0.6875rem] transition-colors',
                    allExpanded
                      ? 'cursor-default text-muted-foreground/50'
                      : 'text-muted-foreground hover:bg-card hover:text-foreground',
                  )}
                >
                  <ChevronsUpDownIcon aria-hidden="true" className="size-3" />
                  Expand all
                </button>
                <button
                  type="button"
                  disabled={allCollapsed}
                  onClick={() => setAllCollapsed(true)}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-sm px-2 py-0.5 font-mono text-[0.6875rem] transition-colors',
                    allCollapsed
                      ? 'cursor-default text-muted-foreground/50'
                      : 'text-muted-foreground hover:bg-card hover:text-foreground',
                  )}
                >
                  <ChevronsDownUpIcon aria-hidden="true" className="size-3" />
                  Collapse all
                </button>
              </div>
              <div role="group" aria-label="Timeline order" className="inline-flex rounded-md border border-border bg-muted p-0.5">
                <button
                  type="button"
                  aria-pressed={newestFirst}
                  onClick={() => onToggleOrder(true)}
                  className={cn(
                    'rounded-sm px-2 py-0.5 font-mono text-[0.6875rem] transition-colors',
                    newestFirst
                      ? 'bg-card font-medium text-foreground shadow-(--surface-shadow)'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  Newest first
                </button>
                <button
                  type="button"
                  aria-pressed={!newestFirst}
                  onClick={() => onToggleOrder(false)}
                  className={cn(
                    'rounded-sm px-2 py-0.5 font-mono text-[0.6875rem] transition-colors',
                    !newestFirst
                      ? 'bg-card font-medium text-foreground shadow-(--surface-shadow)'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  Chronological
                </button>
              </div>
            </div>
          )}
        </CardHeader>

        <CardContent className="p-0">
          {orderedEvents.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              Step-level telemetry recorded; live tool events appear for newer runs.
            </p>
          ) : (
            <ul
              aria-label="Live tool and activity timeline"
              className="divide-y divide-border"
            >
              {orderedEvents.map(event => {
                const badge = eventBadgeOf(event)
                const eventKey = `${event.seq}-${event.ts}`
                const isCollapsed = isEventCollapsed(eventKey)
                const bodyId = `timeline-event-${event.seq}`
                const { preview, lineCount } = eventSummaryPreview(event.summary)
                return (
                  <li key={eventKey} className="min-w-0 text-sm">
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      aria-controls={isCollapsed ? undefined : bodyId}
                      onClick={() => toggleEvent(eventKey)}
                      className={cn(
                        'group flex w-full min-w-0 items-center justify-between gap-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50',
                        isCollapsed
                          ? 'px-4 py-2 hover:bg-muted/40'
                          : 'px-4 pt-3 pb-1.5 hover:bg-muted/30',
                      )}
                    >
                      <span className="flex min-w-0 flex-1 items-center gap-2">
                        {isCollapsed ? (
                          <ChevronRightIcon
                            aria-hidden="true"
                            className="size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground"
                          />
                        ) : (
                          <ChevronDownIcon
                            aria-hidden="true"
                            className="size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground"
                          />
                        )}
                        <span className="shrink-0 font-mono text-[0.6875rem] text-muted-foreground tabular-nums">
                          {formatTimeOfDay(event.ts)}
                        </span>
                        <Badge
                          variant="outline"
                          className={cn('h-5 w-fit shrink-0 px-1.5 font-mono text-[0.625rem]', badge.className)}
                        >
                          {badge.label}
                        </Badge>
                        <span className="shrink-0 font-mono text-[0.6875rem] text-muted-foreground">
                          {event.node}
                        </span>
                        {isCollapsed && preview !== '' ? (
                          <span
                            className={cn(
                              'min-w-0 flex-1 truncate text-xs text-muted-foreground',
                              event.kind === 'check' && 'font-mono',
                            )}
                          >
                            {preview}
                          </span>
                        ) : null}
                      </span>
                      <span className="flex shrink-0 items-center gap-2 font-mono text-[0.6875rem] text-muted-foreground tabular-nums">
                        {isCollapsed && lineCount > 1 ? <span>{lineCount} lines</span> : null}
                        {event.turn !== undefined ? <span>t{event.turn}</span> : null}
                        {event.usd !== undefined ? (
                          <span className="text-foreground">{formatRunUsd(event.usd)}</span>
                        ) : null}
                      </span>
                    </button>
                    {isCollapsed ? null : (
                      <div id={bodyId} className="min-w-0 px-4 pb-3.5 sm:pl-9">
                        {event.kind === 'check' ? (
                          <pre className="max-w-full overflow-x-auto whitespace-pre-wrap break-words rounded-md border border-border bg-muted/40 px-3 py-2 font-mono text-xs leading-relaxed text-foreground">
                            {event.summary}
                          </pre>
                        ) : (
                          <ActivityMarkdown text={event.summary} className="text-sm" />
                        )}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </section>
  )
}

const LiveRunsPage = ({ initialRunId }: { initialRunId?: string }) => {
  const searchParams = useSearchParams()
  const urlRunId = initialRunId ?? searchParams?.get('id') ?? undefined
  const { data: fetchedRuns, isLoading, mutate: mutateRuns } = useRuns(true)
  const { data: index, mutate: mutateIndex } = useIndex()
  const [selection, setSelection] = useState<{ urlId?: string; runId?: string }>({})
  const [nowMs, setNowMs] = useState(() => Date.now())
  const refreshedDocIdRef = useRef<string | undefined>(undefined)

  usePageTitle('Agent Runs · Workdesk')

  const runs = fetchedRuns ?? []
  const sortedRuns = useMemo(() => sortRunsNewestFirst(fetchedRuns ?? []), [fetchedRuns])
  const manualRunId = selection.urlId === urlRunId ? selection.runId : undefined
  const effectiveSelectedId = useMemo(
    () => pickDefaultRunId(sortedRuns, manualRunId ?? urlRunId),
    [sortedRuns, manualRunId, urlRunId],
  )
  const { data: selectedRunDetail, mutate: mutateSelectedRun } = useRun(effectiveSelectedId)

  const selectedRunDocId =
    selectedRunDetail !== undefined && selectedRunDetail.runId === effectiveSelectedId
      ? selectedRunDetail.docId
      : sortedRuns.find(run => run.runId === effectiveSelectedId)?.docId
  const hasLinkedDocInIndex =
    selectedRunDocId !== null &&
    selectedRunDocId !== undefined &&
    (index?.documents.some(doc => doc.id === selectedRunDocId) ?? false)

  useEffect(() => {
    if (!selectedRunDocId || index === undefined || hasLinkedDocInIndex) return
    if (refreshedDocIdRef.current === selectedRunDocId) return
    refreshedDocIdRef.current = selectedRunDocId
    void mutateIndex()
  }, [selectedRunDocId, index, hasLinkedDocInIndex, mutateIndex])

  const handleStopRun = async (runId: string): Promise<void> => {
    try {
      await fetch(`/api/runs/${encodeURIComponent(runId)}/stop`, { method: 'POST' })
    } finally {
      await Promise.all([mutateRuns(), mutateSelectedRun()])
    }
  }

  const hasActiveRun = runs.some(run => statusPresentationOf(run.status).isRunning)
  useEffect(() => {
    const intervalMs = hasActiveRun ? 1_000 : 15_000
    const interval = setInterval(() => setNowMs(Date.now()), intervalMs)
    return () => clearInterval(interval)
  }, [hasActiveRun])

  const handleSelectRun = (runId: string) => {
    setSelection({ urlId: urlRunId, runId })
    if (typeof window !== 'undefined' && window.location.pathname === '/runs') {
      const next = new URLSearchParams(window.location.search)
      next.set('id', runId)
      window.history.replaceState(null, '', `${window.location.pathname}?${next.toString()}`)
    }
  }

  if (isLoading && fetchedRuns === undefined) {
    return <PageSkeleton />
  }

  return (
    <RunsWorkspace
      runs={runs}
      selectedRunDetail={selectedRunDetail}
      index={index}
      selectedId={effectiveSelectedId}
      onSelectRun={handleSelectRun}
      onStopRun={handleStopRun}
      nowMs={nowMs}
    />
  )
}

export type RunsPageProps = {
  initialRuns?: RunSummary[]
  initialIndex?: IndexData
  initialRunId?: string
  now?: Date
}

export const RunsPage = ({ initialRuns, initialIndex, initialRunId, now }: RunsPageProps) => {
  const [selectedId, setSelectedId] = useState<string | undefined>(() =>
    initialRuns === undefined ? initialRunId : pickDefaultRunId(sortRunsNewestFirst(initialRuns), initialRunId),
  )
  const [mountNowMs] = useState(() => Date.now())

  if (initialRuns === undefined) {
    return <LiveRunsPage initialRunId={initialRunId} />
  }

  return (
    <RunsWorkspace
      runs={initialRuns}
      index={initialIndex}
      selectedId={selectedId}
      onSelectRun={setSelectedId}
      nowMs={now?.getTime() ?? mountNowMs}
    />
  )
}
