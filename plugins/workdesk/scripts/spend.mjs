import { readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const SESSION_FILE_PATTERN = /\.jsonl$/
const MS_PER_DAY = 24 * 60 * 60 * 1000
const TOKENS_PER_MILLION = 1_000_000

const PRICING_PER_MTOK = {
  opus: { input: 15, output: 75, cacheWrite: 18.75, cacheRead: 1.5 },
  sonnet: { input: 3, output: 15, cacheWrite: 3.75, cacheRead: 0.3 },
  haiku: { input: 0.8, output: 4, cacheWrite: 1.0, cacheRead: 0.08 },
  other: { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 },
}

const sessionSummaryCache = new Map()

const sessionRootDirs = () => [
  ...new Set(
    [
      process.env.CLAUDE_CONFIG_DIR,
      join(homedir(), '.claude'),
      join(process.env.LOCO_HOME || join(homedir(), '.loco'), 'claude-code'),
      join(homedir(), '.config', 'loco', 'claude-code'),
    ]
      .filter(Boolean)
      .map(configDir => join(configDir, 'projects')),
  ),
]

const listSessionFiles = (dir, sinceMs) => {
  try {
    return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
      const path = join(dir, entry.name)

      if (entry.isDirectory()) {
        return listSessionFiles(path, sinceMs)
      }
      if (!entry.isFile() || !SESSION_FILE_PATTERN.test(entry.name)) {
        return []
      }

      const stats = statSync(path, { throwIfNoEntry: false, bigint: true })

      if (stats === undefined) {
        return []
      }

      const mtimeMs = Number(stats.mtimeNs / 1_000_000n)

      if (sinceMs !== undefined && mtimeMs < sinceMs) {
        return []
      }

      return [{ path, mtimeNs: stats.mtimeNs, size: stats.size }]
    })
  } catch {
    return []
  }
}

const modelFamilyOf = modelName => {
  if (typeof modelName !== 'string') {
    return 'other'
  }
  if (/opus/i.test(modelName)) {
    return 'opus'
  }
  if (/sonnet/i.test(modelName)) {
    return 'sonnet'
  }
  if (/haiku/i.test(modelName)) {
    return 'haiku'
  }

  return 'other'
}

const safeNumber = value => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)

const parseSessionText = text => {
  const byMessageId = new Map()
  const unkeyed = []

  for (const line of text.split('\n')) {
    if (!line.includes('"usage"')) {
      continue
    }

    let entry

    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }

    const message = entry?.message
    const usage = message?.usage

    if (usage === undefined || usage === null || typeof usage !== 'object') {
      continue
    }

    const model = message?.model ?? entry?.model
    const record = {
      family: modelFamilyOf(model),
      input: safeNumber(usage.input_tokens),
      cacheRead: safeNumber(usage.cache_read_input_tokens),
      cacheWrite: safeNumber(usage.cache_creation_input_tokens),
      output: safeNumber(usage.output_tokens),
    }

    if (typeof message?.id === 'string' && message.id !== '') {
      byMessageId.set(message.id, record)
    } else {
      unkeyed.push(record)
    }
  }

  const records = [...byMessageId.values(), ...unkeyed]
  let totalUsd = 0
  let inputTokens = 0
  let cacheReadTokens = 0
  let cacheWriteTokens = 0
  let outputTokens = 0
  const byModel = {}

  for (const { family, input, cacheRead, cacheWrite, output } of records) {
    const prices = PRICING_PER_MTOK[family] ?? PRICING_PER_MTOK.other
    const usd =
      (input * prices.input +
        output * prices.output +
        cacheWrite * prices.cacheWrite +
        cacheRead * prices.cacheRead) /
      TOKENS_PER_MILLION

    totalUsd += usd
    inputTokens += input
    cacheReadTokens += cacheRead
    cacheWriteTokens += cacheWrite
    outputTokens += output
    byModel[family] = (byModel[family] ?? 0) + usd
  }

  return {
    hasUsage: records.length > 0,
    totalUsd,
    inputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    outputTokens,
    byModel,
  }
}

const readSessionSummary = ({ path, mtimeNs, size }, documentId) => {
  const cached = sessionSummaryCache.get(path)

  if (cached !== undefined && cached.mtimeNs === mtimeNs && cached.size === size) {
    if (documentId === undefined) {
      return { matched: true, summary: cached.summary }
    }
    if (cached.matchedIds.has(documentId)) {
      return { matched: cached.matchedIds.get(documentId), summary: cached.summary }
    }

    const text = readFileSync(path, 'utf8')
    const matched = text.includes(documentId)
    cached.matchedIds.set(documentId, matched)

    return { matched, summary: cached.summary }
  }

  const text = readFileSync(path, 'utf8')
  const summary = parseSessionText(text)
  const matchedIds = new Map()
  const matched = documentId === undefined ? true : text.includes(documentId)

  if (documentId !== undefined) {
    matchedIds.set(documentId, matched)
  }

  sessionSummaryCache.set(path, { mtimeNs, size, summary, matchedIds })

  return { matched, summary }
}

const round4 = value => Math.round(value * 10000) / 10000

export const summarizeSpend = ({ days = 7, documentId } = {}) => {
  const safeDays = typeof days === 'number' && Number.isFinite(days) && days > 0 ? days : 7

  try {
    const sinceMs = documentId === undefined ? Date.now() - safeDays * MS_PER_DAY : undefined
    const seenPaths = new Set()
    const files = sessionRootDirs()
      .flatMap(dir => listSessionFiles(dir, sinceMs))
      .filter(({ path }) => {
        if (seenPaths.has(path)) {
          return false
        }
        seenPaths.add(path)
        return true
      })

    let totalUsd = 0
    let inputTokens = 0
    let cacheReadTokens = 0
    let cacheWriteTokens = 0
    let sessions = 0
    const byModelRaw = {}

    for (const file of files) {
      try {
        const { matched, summary } = readSessionSummary(file, documentId)

        if (!matched || !summary.hasUsage) {
          continue
        }

        sessions += 1
        totalUsd += summary.totalUsd
        inputTokens += summary.inputTokens
        cacheReadTokens += summary.cacheReadTokens
        cacheWriteTokens += summary.cacheWriteTokens

        for (const [family, usd] of Object.entries(summary.byModel)) {
          byModelRaw[family] = (byModelRaw[family] ?? 0) + usd
        }
      } catch {
        continue
      }
    }

    const totalInput = inputTokens + cacheReadTokens + cacheWriteTokens
    const cacheHitRate = totalInput === 0 ? 0 : round4(cacheReadTokens / totalInput)
    const byModel = Object.fromEntries(
      Object.entries(byModelRaw)
        .filter(([, usd]) => usd > 0)
        .map(([family, usd]) => [family, round4(usd)]),
    )

    return {
      days: safeDays,
      totalUsd: round4(totalUsd),
      cacheHitRate,
      sessions,
      byModel,
    }
  } catch {
    return {
      days: safeDays,
      totalUsd: 0,
      cacheHitRate: 0,
      sessions: 0,
      byModel: {},
    }
  }
}
