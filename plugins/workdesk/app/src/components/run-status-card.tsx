'use client'

import { PauseCircleIcon } from 'lucide-react'
import Link from 'next/link'

import { ActivityMarkdown } from '@/components/activity-markdown'
import { Badge } from '@/components/ui/badge'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { RunSummary } from '@/lib/api'
import {
  eventBadgeOf,
  formatBudgetUsd,
  formatRunUsd,
  formatTimeOfDay,
  formatTimestamp,
  normalizePauseReason,
  statusPresentationOf,
} from '@/lib/runs'
import { formatCacheRate } from '@/lib/spend'
import { NAV_FORWARD } from '@/lib/transitions'
import { cn } from '@/lib/utils'

const RECENT_EVENTS_LIMIT = 5

export const RunStatusCard = ({ run }: { run: RunSummary }) => {
  const statusInfo = statusPresentationOf(run.status)
  const pauseInfo = normalizePauseReason(run.pauseReason)
  const agentEntries = Object.entries(run.telemetry?.byAgent ?? {}).toSorted(
    ([nameA, a], [nameB, b]) => b.usd - a.usd || nameA.localeCompare(nameB),
  )
  const cacheHitRate = run.telemetry?.cacheHitRate
  const recentEvents = run.events && run.events.length > 0 ? run.events.slice(-RECENT_EVENTS_LIMIT).toReversed() : []

  return (
    <Card size="sm" className="gap-3">
      <CardHeader>
        <CardTitle>
          <h2
            id="agent-graph-run"
            className="font-mono text-[0.6875rem] font-medium uppercase tracking-[0.06em] text-muted-foreground"
          >
            Agent Graph Run
          </h2>
        </CardTitle>
        <CardAction>
          <Badge variant={statusInfo.variant} className={cn('font-mono text-[0.6875rem]', statusInfo.className)}>
            {statusInfo.isRunning ? (
              <span aria-hidden="true" className="size-1.5 rounded-full bg-ds-blue-700 animate-pulse" />
            ) : null}
            {statusInfo.label}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-3 text-xs">
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
          {run.currentNode === null ? null : (
            <div className="col-span-2 grid gap-0.5">
              <dt className="font-mono text-[0.6875rem] uppercase tracking-[0.05em] text-muted-foreground">
                Current node
              </dt>
              <dd className="font-mono text-xs font-medium text-foreground wrap-anywhere">{run.currentNode}</dd>
            </div>
          )}
          <div className="grid gap-0.5">
            <dt className="font-mono text-[0.6875rem] uppercase tracking-[0.05em] text-muted-foreground">
              Supersteps
            </dt>
            <dd className="font-mono text-xs text-foreground tabular-nums">{run.supersteps}</dd>
          </div>
          <div className="grid gap-0.5">
            <dt className="font-mono text-[0.6875rem] uppercase tracking-[0.05em] text-muted-foreground">
              Combined cost
            </dt>
            <dd className="font-mono text-xs text-foreground tabular-nums">
              {formatRunUsd(run.totalUsd)}
              {run.maxRunUsd === null ? null : (
                <span className="text-muted-foreground"> / {formatBudgetUsd(run.maxRunUsd)}</span>
              )}
            </dd>
          </div>
          {cacheHitRate === null || cacheHitRate === undefined ? null : (
            <div className="grid gap-0.5">
              <dt className="font-mono text-[0.6875rem] uppercase tracking-[0.05em] text-muted-foreground">
                Cache hit
              </dt>
              <dd className="font-mono text-xs text-foreground tabular-nums">{formatCacheRate(cacheHitRate)}</dd>
            </div>
          )}
          {run.telemetry.totalTurns > 0 ? (
            <div className="grid gap-0.5">
              <dt className="font-mono text-[0.6875rem] uppercase tracking-[0.05em] text-muted-foreground">
                Turns
              </dt>
              <dd className="font-mono text-xs text-foreground tabular-nums">{run.telemetry.totalTurns}</dd>
            </div>
          ) : null}
        </dl>

        {pauseInfo === undefined ? null : (
          <div
            role="status"
            aria-label="Run pause reason"
            className="grid gap-2 rounded-lg border border-ds-amber-700/30 bg-ds-amber-100/60 p-2.5"
          >
            <div className="flex items-start gap-1.5 text-ds-amber-900">
              <PauseCircleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <p className="min-w-0 text-xs leading-relaxed font-medium wrap-anywhere">{pauseInfo.message}</p>
            </div>
            {pauseInfo.choices.length === 0 ? null : (
              <ul aria-label="Pause choices" className="flex flex-wrap gap-1.5">
                {pauseInfo.choices.map(choice => (
                  <li
                    key={`${choice.key}-${choice.label}`}
                    className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-1.5 py-0.5 text-[0.6875rem] text-foreground"
                  >
                    <kbd className="font-mono text-[0.625rem] font-semibold text-muted-foreground">
                      [{choice.key}]
                    </kbd>
                    <span>{choice.label}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {agentEntries.length === 0 ? null : (
          <div className="grid grid-cols-1 gap-1.5 border-t border-border pt-2.5">
            <h3 className="font-mono text-[0.6875rem] font-medium uppercase tracking-[0.05em] text-muted-foreground">
              Cost ledger
            </h3>
            <ul aria-label="Agent cost breakdown" className="grid grid-cols-1 divide-y divide-border/70">
              {agentEntries.map(([agentName, metrics]) => (
                <li key={agentName} className="flex items-baseline justify-between gap-2 py-1 first:pt-0 last:pb-0">
                  <span className="min-w-0 font-mono text-[0.6875rem] text-foreground wrap-anywhere">
                    {agentName}
                  </span>
                  <span className="shrink-0 font-mono text-[0.6875rem] text-muted-foreground tabular-nums">
                    {metrics.turns > 0 ? `${metrics.turns}t · ` : ''}
                    {metrics.cacheHitRate !== undefined ? `${formatCacheRate(metrics.cacheHitRate)} · ` : ''}
                    <span className="text-foreground">{formatRunUsd(metrics.usd)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {recentEvents.length === 0 ? null : (
          <div className="grid grid-cols-1 gap-1.5 border-t border-border pt-2.5">
            <h3 className="font-mono text-[0.6875rem] font-medium uppercase tracking-[0.05em] text-muted-foreground">
              Recent activity
            </h3>
            <ul aria-label="Recent run events" className="grid grid-cols-1 gap-1.5">
              {recentEvents.map(event => {
                const badge = eventBadgeOf(event)
                return (
                  <li key={`${event.seq}-${event.ts}`} className="grid grid-cols-1 gap-1 text-[0.6875rem]">
                    <div className="flex items-center justify-between gap-2">
                      <Badge
                        variant="outline"
                        className={cn('h-4 shrink-0 px-1.5 font-mono text-[0.625rem]', badge.className)}
                      >
                        {badge.label}
                      </Badge>
                      <span className="shrink-0 font-mono text-[0.625rem] text-muted-foreground tabular-nums">
                        {formatTimeOfDay(event.ts)}
                      </span>
                    </div>
                    <ActivityMarkdown text={event.summary} className="text-[0.6875rem]" />
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 font-mono text-[0.6875rem] text-muted-foreground">
          <span className="wrap-anywhere">{run.graphName}</span>
          <span className="tabular-nums">{formatTimestamp(run.updatedAt)}</span>
        </div>

        <div className="flex items-center justify-end border-t border-border pt-2">
          <Link
            href={`/runs?id=${encodeURIComponent(run.runId)}`}
            transitionTypes={NAV_FORWARD}
            className="inline-flex items-center gap-1 font-mono text-xs font-medium text-ds-blue-900 underline-offset-4 hover:underline"
          >
            Watch live →
          </Link>
        </div>
      </CardContent>
    </Card>
  )
}
