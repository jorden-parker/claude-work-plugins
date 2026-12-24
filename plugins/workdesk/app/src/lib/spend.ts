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
