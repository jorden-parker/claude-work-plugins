import type { SpendSummary, WeeklySpend } from '@/lib/api'

export const formatUsd = (amount: number) => `$${amount.toFixed(2)}`

export const formatCacheRate = (rate: number) => `${Math.round(rate <= 1 ? rate * 100 : rate)}%`

export const formatWeeklySpend = (spend: WeeklySpend) =>
  `${spend.days}d spend: ${formatUsd(spend.totalUsd)} · ${formatCacheRate(spend.cacheHitRate)} cache`

export const formatDocumentSpend = (spend: SpendSummary) => {
  const models = Object.entries(spend.byModel ?? {})
    .filter(([, entry]) => entry.usd > 0)
    .toSorted(([, a], [, b]) => b.usd - a.usd)
    .map(([model, entry]) => `${model} ${formatUsd(entry.usd)}`)
    .join(', ')

  const base = `${formatUsd(spend.totalUsd)} (${formatCacheRate(spend.cacheHitRate)} cache)`

  return models === '' ? base : `${base} · ${models}`
}
