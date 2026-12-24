import type { ModelSpendEntry, SpendSummary, WeeklySpend } from '@/lib/api'

export const SPEND_ESTIMATE_TOOLTIP =
  'Estimated cost calculated from local Claude Code session logs using published token pricing.'

const usdOf = (entry: ModelSpendEntry | number | undefined) =>
  typeof entry === 'number' ? entry : typeof entry?.usd === 'number' ? entry.usd : 0

const formatTokenCount = (tokens: number) => {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}k`
  }
  return `${tokens}`
}

const formatUnpriced = (spend: SpendSummary) => {
  const tokens = spend.unpricedTokens ?? 0
  if (tokens <= 0) {
    return ''
  }
  const models = (spend.unpricedModels ?? []).filter(Boolean)
  const modelList = models.length > 0 ? ` (${models.join(', ')})` : ''
  return `+ ${formatTokenCount(tokens)} unpriced${modelList}`
}

export const formatUsd = (amount: number) => `$${amount.toFixed(2)}`

export const formatCacheRate = (rate: number) => `${Math.round(rate <= 1 ? rate * 100 : rate)}%`

export const formatWeeklySpend = (spend: WeeklySpend) => {
  const label = spend.isEstimate === false ? 'spend' : 'est'
  const base = `${spend.days}d ${label}: ${formatUsd(spend.totalUsd)} · ${formatCacheRate(spend.cacheHitRate)} cache`
  const unpriced = formatUnpriced(spend)

  return unpriced === '' ? base : `${base} · ${unpriced}`
}

export const weeklySpendTooltip = (spend: WeeklySpend) => {
  const formatDate = (value: string | undefined) => value === undefined || !Number.isFinite(Date.parse(value)) ? '' : new Date(value).toLocaleString()
  const from = formatDate(spend.from)
  const to = formatDate(spend.to)
  const window = from !== '' && to !== '' ? `Window: ${from} – ${to}.` : ''
  const calendarFrom = formatDate(spend.calendarWeekFrom)
  const calendarUsd = spend.calendarWeekUsd
  const comparison = calendarFrom !== '' && typeof calendarUsd === 'number' && Number.isFinite(calendarUsd)
    ? `CodeBurn week start: ${calendarFrom}. Workdesk estimate since then: ${formatUsd(calendarUsd)}.`
    : ''
  const earlierUsd = comparison !== '' && calendarUsd !== undefined ? calendarUsd - spend.totalUsd : 0
  const earlierHours = earlierUsd >= 0.005 && from !== '' && spend.calendarWeekFrom !== undefined && spend.from !== undefined &&
    Date.parse(spend.calendarWeekFrom) < Date.parse(spend.from)
    ? `Earlier hours account for ${formatUsd(earlierUsd)} of the calendar comparison.` : ''
  const models = Object.entries(spend.byModel ?? {})
    .map(([model, entry]) => `${model} ${formatUsd(usdOf(entry))}`)
    .join(', ')

  return [
    SPEND_ESTIMATE_TOOLTIP,
    window,
    comparison,
    earlierHours,
    `${spend.sessions} session${spend.sessions === 1 ? '' : 's'}.`,
    models === '' ? '' : `By model: ${models}.`,
    (spend.unknownProjectUsd ?? 0) > 0 ? `${formatUsd(spend.unknownProjectUsd ?? 0)} belongs to projects whose names could not be determined.` : '',
    (spend.unpricedTokens ?? 0) > 0 ? 'Unpriced token costs are excluded from the USD estimate.' : '',
  ].filter(Boolean).join('\n')
}

export const formatDocumentSpend = (spend: SpendSummary) => {
  const models = Object.entries(spend.byModel ?? {})
    .map(([model, entry]) => [model, usdOf(entry)] as const)
    .filter(([, usd]) => usd > 0)
    .toSorted(([, a], [, b]) => b - a)
    .map(([model, usd]) => `${model} ${formatUsd(usd)}`)
    .join(', ')

  const prefix = spend.isEstimate === false ? '' : 'est. '
  const base = `${prefix}${formatUsd(spend.totalUsd)} (${formatCacheRate(spend.cacheHitRate)} cache)`
  const unpriced = formatUnpriced(spend)

  return [base, models, unpriced].filter(Boolean).join(' · ')
}
