import type { RunActivityEvent, RunPauseReason, RunSummary } from '@/lib/api'

export type RunFilterCategory = 'all' | 'active' | 'paused' | 'done'

export type StatusPresentation = {
  label: string
  category: Exclude<RunFilterCategory, 'all'>
  isRunning: boolean
  variant: 'default' | 'secondary' | 'destructive' | 'outline'
  className?: string
}

export type GraphPresentation = {
  label: string
  className: string
}

export type EventBadgePresentation = {
  label: string
  className: string
}

export const formatRunUsd = (usd: number): string => {
  if (!Number.isFinite(usd) || usd <= 0) return '$0.00'
  return usd < 1 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`
}

export const formatBudgetUsd = (usd: number): string => `$${usd.toFixed(2)}`

export const formatTimestamp = (iso: string): string => {
  if (iso.length >= 16 && iso[10] === 'T') {
    return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`
  }
  return iso
}

export const formatTimeOfDay = (iso: string): string => {
  const match = /T(\d{2}:\d{2}:\d{2})/.exec(iso)
  if (match !== null) {
    return match[1]
  }
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return iso
  return new Date(ms).toISOString().slice(11, 19)
}

export const formatDurationMs = (durationMs: number): string => {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return `${hours}h ${minutes}m`
  if (minutes > 0) return `${minutes}m ${seconds}s`
  return `${seconds}s`
}

export const formatElapsedForRun = (
  run: Pick<RunSummary, 'startedAt' | 'updatedAt' | 'status'>,
  nowMs: number,
): string => {
  const startIso = run.startedAt ?? run.updatedAt
  const startMs = Date.parse(startIso)
  if (!Number.isFinite(startMs)) return '—'
  const isRunning = run.status.toLowerCase() === 'running'
  if (!isRunning && (run.startedAt === undefined || run.startedAt === null)) {
    return formatRelativeTime(run.updatedAt, nowMs)
  }
  const endMs = isRunning ? nowMs : Date.parse(run.updatedAt)
  if (!Number.isFinite(endMs)) return '—'
  return formatDurationMs(endMs - startMs)
}

export const formatRelativeTime = (iso: string, nowMs: number): string => {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return formatTimestamp(iso)
  const diffSeconds = Math.max(0, Math.floor((nowMs - ms) / 1000))
  if (diffSeconds < 10) return 'just now'
  if (diffSeconds < 60) return `${diffSeconds}s ago`
  const diffMinutes = Math.floor(diffSeconds / 60)
  if (diffMinutes < 60) return `${diffMinutes}m ago`
  const diffHours = Math.floor(diffMinutes / 60)
  if (diffHours < 24) return `${diffHours}h ago`
  return formatTimestamp(iso)
}

export const statusPresentationOf = (status: string): StatusPresentation => {
  switch (status.toLowerCase()) {
    case 'running':
      return {
        label: 'Running',
        category: 'active',
        isRunning: true,
        variant: 'outline',
        className: 'border-ds-blue-700/30 bg-ds-blue-100 text-ds-blue-900',
      }
    case 'paused':
      return {
        label: 'Paused',
        category: 'paused',
        isRunning: false,
        variant: 'outline',
        className: 'border-ds-amber-700/35 bg-ds-amber-100 text-ds-amber-900',
      }
    case 'completed':
    case 'verified':
    case 'done':
      return {
        label: 'Completed',
        category: 'done',
        isRunning: false,
        variant: 'outline',
        className: 'border-ds-green-700/30 bg-ds-green-100 text-ds-green-900',
      }
    case 'budget_exceeded':
      return { label: 'Budget cap', category: 'done', isRunning: false, variant: 'destructive' }
    case 'aborted':
      return { label: 'Aborted', category: 'done', isRunning: false, variant: 'destructive' }
    case 'failed':
    case 'error':
      return { label: 'Failed', category: 'done', isRunning: false, variant: 'destructive' }
    default:
      return {
        label: status.replace(/[_-]+/g, ' ').replace(/^\w/, ch => ch.toUpperCase()) || 'Unknown',
        category: 'done',
        isRunning: false,
        variant: 'secondary',
      }
  }
}

export const graphPresentationOf = (graphName: string): GraphPresentation => {
  const lower = graphName.toLowerCase()
  if (lower.includes('build')) {
    return {
      label: 'Build',
      className: 'border-ds-purple-700/30 bg-ds-purple-100 text-ds-purple-900',
    }
  }
  if (lower.includes('plan')) {
    return {
      label: 'Plan',
      className: 'border-ds-purple-700/30 bg-ds-purple-100 text-ds-purple-900',
    }
  }
  if (lower.includes('inspect') || lower.includes('browser')) {
    return {
      label: 'Inspect',
      className: 'border-ds-blue-700/30 bg-ds-blue-100 text-ds-blue-900',
    }
  }
  if (lower.includes('prompt')) {
    return {
      label: 'Prompt',
      className: 'border-ds-amber-700/35 bg-ds-amber-100 text-ds-amber-900',
    }
  }
  if (lower.includes('ask')) {
    return {
      label: 'Ask',
      className: 'border-ds-green-700/30 bg-ds-green-100 text-ds-green-900',
    }
  }

  const cleaned = graphName.replace(/-graph$/i, '').replace(/[_-]+/g, ' ').trim()
  const label = cleaned === '' ? 'Run' : cleaned.replace(/^\w/, ch => ch.toUpperCase())
  return {
    label,
    className: 'border-border bg-muted text-foreground',
  }
}

export const normalizePauseReason = (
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

export const eventBadgeOf = (event: RunActivityEvent): EventBadgePresentation => {
  switch (event.kind) {
    case 'error':
      return {
        label: 'Error',
        className: 'border-ds-red-700/30 bg-ds-red-100 text-ds-red-900',
      }
    case 'pause':
      return {
        label: 'Pause',
        className: 'border-ds-amber-700/35 bg-ds-amber-100 text-ds-amber-900',
      }
    case 'check': {
      const tool = (event.tool ?? '').trim()
      return {
        label: tool ? `${tool} output` : 'Check',
        className: 'border-ds-green-700/30 bg-ds-green-100 text-ds-green-900',
      }
    }
    case 'node_start':
      return {
        label: 'Start',
        className: 'border-ds-blue-700/30 bg-ds-blue-100 text-ds-blue-900',
      }
    case 'node_end':
      return {
        label: 'Done',
        className: 'border-ds-green-700/25 bg-ds-green-100/70 text-ds-green-900',
      }
    case 'text':
      return {
        label: 'Note',
        className: 'border-border bg-muted text-muted-foreground',
      }
    case 'tool': {
      const tool = (event.tool ?? '').trim()
      const lower = tool.toLowerCase()
      if (lower === 'read' || lower === 'grep' || lower === 'glob') {
        return {
          label: tool,
          className: 'border-ds-blue-700/30 bg-ds-blue-100 text-ds-blue-900',
        }
      }
      if (lower === 'edit' || lower === 'write' || lower === 'multiedit') {
        return {
          label: tool,
          className: 'border-ds-purple-700/30 bg-ds-purple-100 text-ds-purple-900',
        }
      }
      if (lower === 'bash') {
        return {
          label: tool,
          className: 'border-ds-amber-700/35 bg-ds-amber-100 text-ds-amber-900',
        }
      }
      return {
        label: tool || 'Tool',
        className: 'border-border bg-card text-foreground',
      }
    }
  }
}

export const resumeCommandForRun = (run: Pick<RunSummary, 'runId' | 'graphName' | 'docId' | 'planPath'>): string => {
  const lower = run.graphName.toLowerCase()
  if (lower.includes('plan')) {
    return `workdesk plan --resume ${run.runId}`
  }
  if (run.docId) {
    return `workdesk run plan:${run.docId} --run-id ${run.runId}`
  }
  if (run.planPath) {
    const quotedPath = `'${run.planPath.replaceAll("'", "'\\''")}'`
    return `workdesk run ${quotedPath} --run-id ${run.runId}`
  }
  return `workdesk run --resume ${run.runId}`
}

export const sortRunsNewestFirst = (runs: RunSummary[]): RunSummary[] =>
  runs.toSorted((a, b) => {
    const timeDiff = (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0)
    if (timeDiff !== 0) return timeDiff
    const startDiff = (Date.parse(b.startedAt ?? '') || 0) - (Date.parse(a.startedAt ?? '') || 0)
    if (startDiff !== 0) return startDiff
    return a.runId.localeCompare(b.runId)
  })

const runFreshnessScore = (run: RunSummary): [number, number, number, number] => [
  Date.parse(run.updatedAt) || 0,
  run.events?.length ?? 0,
  run.supersteps,
  run.telemetry?.totalTurns ?? 0,
]

export const pickFresherRun = (
  detail: RunSummary | undefined,
  fallback: RunSummary | undefined,
): RunSummary | undefined => {
  if (detail === undefined) return fallback
  if (fallback === undefined) return detail
  const detailScore = runFreshnessScore(detail)
  const fallbackScore = runFreshnessScore(fallback)
  for (let i = 0; i < detailScore.length; i += 1) {
    if (detailScore[i] !== fallbackScore[i]) {
      return fallbackScore[i] > detailScore[i] ? fallback : detail
    }
  }
  return detail
}

export const eventSummaryPreview = (summary: string): { preview: string; lineCount: number } => {
  const lines = summary.split('\n')
  const firstNonEmpty = lines.find(line => line.trim() !== '')?.trim() ?? ''
  const preview = firstNonEmpty.replace(/^#{1,6}\s+/, '').replace(/\s+/g, ' ').trim()
  return { preview, lineCount: lines.length }
}
