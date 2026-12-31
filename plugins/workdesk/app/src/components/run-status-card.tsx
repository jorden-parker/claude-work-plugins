'use client'

import { PauseCircleIcon } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { RunPauseReason, RunSummary } from '@/lib/api'
import { formatCacheRate } from '@/lib/spend'
import { cn } from '@/lib/utils'

const formatRunUsd = (usd: number): string => {
  if (!Number.isFinite(usd) || usd <= 0) return '$0.00'
  return usd < 1 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`
}

const formatBudgetUsd = (usd: number): string => `$${usd.toFixed(2)}`

const formatTimestamp = (iso: string): string => {
  if (iso.length >= 16 && iso[10] === 'T') {
    return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`
  }
  return iso
}

interface StatusPresentation {
  label: string
  variant: 'default' | 'secondary' | 'destructive' | 'outline'
  className?: string
}

const statusPresentationOf = (status: string): StatusPresentation => {
  switch (status.toLowerCase()) {
    case 'running':
      return {
        label: 'Running',
        variant: 'outline',
        className: 'border-ds-blue-700/30 bg-ds-blue-100 text-ds-blue-900',
      }
    case 'paused':
      return {
        label: 'Paused',
        variant: 'outline',
        className: 'border-ds-amber-700/35 bg-ds-amber-100 text-ds-amber-900',
      }
    case 'completed':
    case 'verified':
    case 'done':
      return {
        label: 'Completed',
        variant: 'outline',
        className: 'border-ds-green-700/30 bg-ds-green-100 text-ds-green-900',
      }
    case 'budget_exceeded':
      return { label: 'Budget cap', variant: 'destructive' }
    case 'aborted':
      return { label: 'Aborted', variant: 'destructive' }
    case 'failed':
    case 'error':
      return { label: 'Failed', variant: 'destructive' }
    default:
      return {
        label: status.replace(/[_-]+/g, ' ').replace(/^\w/, ch => ch.toUpperCase()) || 'Unknown',
        variant: 'secondary',
      }
  }
}

const normalizePauseReason = (
  pauseReason: RunPauseReason | null,
): { message: string; choices: Array<{ key: string; label: string }> } | undefined => {
  if (pauseReason === null) return undefined
  if (typeof pauseReason === 'string') {
    const trimmed = pauseReason.trim()
    return trimmed === '' ? undefined : { message: trimmed, choices: [] }
  }
  const message = pauseReason.message.trim()
  if (message === '') return undefined
  return {
    message,
    choices: pauseReason.choices ?? [],
  }
}

export const RunStatusCard = ({ run }: { run: RunSummary }) => {
  const statusInfo = statusPresentationOf(run.status)
  const pauseInfo = normalizePauseReason(run.pauseReason)
  const agentEntries = Object.entries(run.telemetry?.byAgent ?? {}).toSorted(
    ([nameA, a], [nameB, b]) => b.usd - a.usd || nameA.localeCompare(nameB),
  )
  const cacheHitRate = run.telemetry?.cacheHitRate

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

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 font-mono text-[0.6875rem] text-muted-foreground">
          <span className="wrap-anywhere">{run.graphName}</span>
          <span className="tabular-nums">{formatTimestamp(run.updatedAt)}</span>
        </div>
      </CardContent>
    </Card>
  )
}
