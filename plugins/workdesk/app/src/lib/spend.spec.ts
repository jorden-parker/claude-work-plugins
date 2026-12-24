import { formatDocumentSpend, formatWeeklySpend, weeklySpendTooltip } from '@/lib/spend'

test('formatWeeklySpend formats real server response as a 7d estimate', () => {
  expect(
    formatWeeklySpend({
      days: 7,
      isEstimate: true,
      totalUsd: 1.42,
      cacheHitRate: 0.84,
      sessions: 5,
      byModel: {
        opus: { usd: 1.1, inputTokens: 1200, outputTokens: 800, cacheReadTokens: 20000, cacheWriteTokens: 500 },
        sonnet: { usd: 0.32, inputTokens: 900, outputTokens: 400 },
      },
    }),
  ).toBe('7d est: $1.42 · 84% cache')
})

test('formatWeeklySpend includes unpriced local usage when present', () => {
  expect(
    formatWeeklySpend({
      days: 7,
      isEstimate: true,
      totalUsd: 0,
      cacheHitRate: 0,
      sessions: 2,
      byModel: {},
      unpricedTokens: 5000,
      unpricedModels: ['qwen3-coder'],
    }),
  ).toBe('7d est: $0.00 · 0% cache · + 5k unpriced (qwen3-coder)')
})

test('weekly spend details handle servers without a valid calendar comparison', () => {
  const spend = { days: 7, totalUsd: 0.42, cacheHitRate: 0, sessions: 1, byModel: {} }
  expect(weeklySpendTooltip(spend)).not.toContain('CodeBurn week start')
  expect(weeklySpendTooltip({ ...spend, calendarWeekFrom: 'invalid', calendarWeekUsd: 1 })).not.toContain('CodeBurn week start')
  expect(weeklySpendTooltip({ ...spend, calendarWeekFrom: '2026-12-17T00:00:00Z', calendarWeekUsd: Number.NaN })).not.toContain('CodeBurn week start')
})

test('formatDocumentSpend renders real server byModel objects sorted by usd descending', () => {
  expect(
    formatDocumentSpend({
      isEstimate: true,
      totalUsd: 0.42,
      cacheHitRate: 0.81,
      sessions: 2,
      byModel: {
        sonnet: { usd: 0.14, inputTokens: 1000, outputTokens: 200 },
        opus: { usd: 0.28, inputTokens: 500, outputTokens: 300, cacheReadTokens: 4000 },
      },
    }),
  ).toBe('est. $0.42 (81% cache) · opus $0.28, sonnet $0.14')
})

test('formatDocumentSpend supports legacy numeric byModel values', () => {
  expect(
    formatDocumentSpend({
      totalUsd: 0.42,
      cacheHitRate: 81,
      byModel: {
        opus: 0.28,
        sonnet: 0.14,
      },
    }),
  ).toBe('est. $0.42 (81% cache) · opus $0.28, sonnet $0.14')
})

test('formatDocumentSpend appends unpriced local models note when unpricedTokens > 0', () => {
  expect(
    formatDocumentSpend({
      isEstimate: true,
      totalUsd: 0.28,
      cacheHitRate: 0.75,
      sessions: 1,
      byModel: {
        opus: { usd: 0.28 },
      },
      unpricedTokens: 5000,
      unpricedModels: ['qwen3-coder'],
    }),
  ).toBe('est. $0.28 (75% cache) · opus $0.28 · + 5k unpriced (qwen3-coder)')
})
