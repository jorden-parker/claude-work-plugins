import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

const SESSION_FILE_PATTERN = /\.jsonl$/
const SUBAGENT_PATH_PATTERN = /(?:^|[/\\])([^/\\]+)[/\\]subagents[/\\][^/\\]+\.jsonl$/
const MS_PER_DAY = 24 * 60 * 60 * 1000
const IDLE_GAP_MS = 5 * 60 * 1000
const IDLE_REWRITE_MIN_USD = 0.02
const LONG_CONTEXT_THRESHOLD_TOKENS = 200_000
const DEFAULT_CURRENT_MAX_AGE_MS = 30 * 60 * 1000
const TOKENS_PER_MILLION = 1_000_000
const MAX_CACHED_SESSIONS = 200

const DOC_ID_SOURCE = '\\d{4}-\\d{2}-\\d{2}-\\d{6}-[a-z0-9-]+'
const USER_TAG_DOC_PATTERN = new RegExp(`#[a-z][a-z0-9-]*:(${DOC_ID_SOURCE})`, 'g')
const USER_CMD_DOC_PATTERN = new RegExp(`/workdesk:(?:build|pickup|plan)\\b[^\\n]*?(${DOC_ID_SOURCE})`, 'g')
const FILE_TOOL_NAMES = new Set(['Read', 'Edit', 'Write'])
const FILE_TOOL_DOC_PATTERN = new RegExp(`(?:^|[/\\\\])(${DOC_ID_SOURCE})\\.md$`)
const BASH_DOC_PATTERN = new RegExp(`\\bworkdesk(?:\\.mjs)?\\s+(?:show|save|check)\\b[^\\n;|&]*?(${DOC_ID_SOURCE})`)
const TOOL_RESULT_DOC_PATTERN = new RegExp(`^(?:File|Saved [a-z-]+): .*[/\\\\](${DOC_ID_SOURCE})\\.md$`)

const PRICING_PER_MTOK = {
  opusLatest: { family: 'opus', input: 5, output: 25, cacheWrite5m: 6.25, cacheWrite1h: 10, cacheRead: 0.5 },
  opusLegacy: { family: 'opus', input: 15, output: 75, cacheWrite5m: 18.75, cacheWrite1h: 30, cacheRead: 1.5 },
  sonnet: { family: 'sonnet', input: 3, output: 15, cacheWrite5m: 3.75, cacheWrite1h: 6, cacheRead: 0.3 },
  haiku4: { family: 'haiku', input: 1, output: 5, cacheWrite5m: 1.25, cacheWrite1h: 2, cacheRead: 0.1 },
  haikuLegacy: { family: 'haiku', input: 0.8, output: 4, cacheWrite5m: 1.0, cacheWrite1h: 1.6, cacheRead: 0.08 },
}

const sessionSummaryCache = new Map()

const sessionRootDirs = () => [
  ...new Set(
    [
      process.env.CLAUDE_CONFIG_DIR,
      join(homedir(), '.claude'),
      join(process.env.LOCO_HOME || join(homedir(), '.loco'), 'claude-code'),
      join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'loco', 'claude-code'),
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

const normalizeModelId = modelName => {
  if (typeof modelName !== 'string') {
    return ''
  }

  let normalized = modelName.trim().toLowerCase()

  if (normalized.includes('/')) {
    normalized = normalized.slice(normalized.lastIndexOf('/') + 1)
  }

  normalized = normalized.replace(/^(?:(?:[a-z]{2,3}|global)\.)?anthropic\./, '')
  normalized = normalized.replace(/(?:-v\d+)?:\d+$/, '')

  return normalized
}

const extractModelVersion = (normalized, family) => {
  const afterMatch = new RegExp(`${family}[-_.]?(\\d{1,2})(?![0-9])(?:[-_.](\\d{1,2})(?![0-9]))?`).exec(normalized)

  if (afterMatch !== null) {
    return { major: Number(afterMatch[1]), minor: afterMatch[2] === undefined ? 0 : Number(afterMatch[2]) }
  }

  const beforeMatch = new RegExp(`(?:^|[-_.])(\\d{1,2})(?:[-_.](\\d{1,2}))?(?![0-9])[-_.]?${family}`).exec(
    normalized,
  )

  if (beforeMatch !== null) {
    return { major: Number(beforeMatch[1]), minor: beforeMatch[2] === undefined ? 0 : Number(beforeMatch[2]) }
  }

  return null
}

const resolveModelPricing = modelName => {
  const normalized = normalizeModelId(modelName)

  if (normalized === '') {
    return null
  }
  if (normalized.includes('opus')) {
    const version = extractModelVersion(normalized, 'opus')
    const isModern = version !== null && (version.major >= 5 || (version.major === 4 && version.minor >= 5))

    return isModern ? PRICING_PER_MTOK.opusLatest : PRICING_PER_MTOK.opusLegacy
  }
  if (normalized.includes('sonnet')) {
    return PRICING_PER_MTOK.sonnet
  }
  if (normalized.includes('haiku')) {
    const version = extractModelVersion(normalized, 'haiku')
    const isModern = version !== null && version.major >= 4

    return isModern ? PRICING_PER_MTOK.haiku4 : PRICING_PER_MTOK.haikuLegacy
  }

  return null
}

const safeNumber = value => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)

const parseEntryTimestampMs = (entry, fallbackMs) => {
  const raw = entry?.timestamp ?? entry?.message?.timestamp

  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return { timestampMs: raw, hasValidTimestamp: true }
  }
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Date.parse(raw)

    if (Number.isFinite(parsed)) {
      return { timestampMs: parsed, hasValidTimestamp: true }
    }
  }

  return { timestampMs: fallbackMs, hasValidTimestamp: false }
}

const lastRegexMatch = (text, pattern) => {
  pattern.lastIndex = 0
  let match
  let found = null

  while ((match = pattern.exec(text)) !== null) {
    found = match[1]
  }

  return found
}

const extractUserTextDocId = text => {
  const tagMatch = lastRegexMatch(text, USER_TAG_DOC_PATTERN)

  if (tagMatch !== null) {
    return tagMatch
  }

  return lastRegexMatch(text, USER_CMD_DOC_PATTERN)
}

const extractToolUseDocId = block => {
  if (FILE_TOOL_NAMES.has(block.name)) {
    const filePath = block.input?.file_path

    if (typeof filePath === 'string') {
      return FILE_TOOL_DOC_PATTERN.exec(filePath)?.[1] ?? null
    }
  }
  if (block.name === 'Bash') {
    const command = block.input?.command

    if (typeof command === 'string') {
      return BASH_DOC_PATTERN.exec(command)?.[1] ?? null
    }
  }

  return null
}

const extractToolResultDocId = content => {
  const textParts =
    typeof content === 'string'
      ? [content]
      : Array.isArray(content)
        ? content.filter(part => part?.type === 'text' && typeof part.text === 'string').map(part => part.text)
        : []

  let found = null

  for (const text of textParts) {
    for (const line of text.split(/\r?\n/)) {
      const match = TOOL_RESULT_DOC_PATTERN.exec(line)

      if (match !== null) {
        found = match[1]
      }
    }
  }

  return found
}

const extractCacheWriteTokens = usage => {
  const creation = usage.cache_creation
  const hasSplit =
    creation !== null &&
    typeof creation === 'object' &&
    (typeof creation.ephemeral_1h_input_tokens === 'number' || typeof creation.ephemeral_5m_input_tokens === 'number')

  if (!hasSplit) {
    return {
      cacheWrite5m: safeNumber(usage.cache_creation_input_tokens),
      cacheWrite1h: 0,
    }
  }

  const cacheWrite1h = safeNumber(creation.ephemeral_1h_input_tokens)
  let cacheWrite5m = safeNumber(creation.ephemeral_5m_input_tokens)
  const topLevel = safeNumber(usage.cache_creation_input_tokens)

  if (topLevel > cacheWrite1h + cacheWrite5m) {
    cacheWrite5m += topLevel - (cacheWrite1h + cacheWrite5m)
  }

  return { cacheWrite5m, cacheWrite1h }
}

const parseSessionText = (text, filePath, fallbackMs) => {
  const byMessageId = new Map()
  const unkeyed = []
  const docTimeline = []
  let activeDocId = null
  let sessionId = null

  const recordDocSwitch = (docId, timestampInfo) => {
    if (docId === null) {
      return
    }
    activeDocId = docId
    docTimeline.push({
      docId,
      timestampMs: timestampInfo.timestampMs,
      hasValidTimestamp: timestampInfo.hasValidTimestamp,
    })
  }

  for (const line of text.split('\n')) {
    if (line.trim() === '') {
      continue
    }

    let entry

    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }

    if (sessionId === null && typeof entry?.sessionId === 'string' && entry.sessionId !== '') {
      sessionId = entry.sessionId
    }

    const timestampInfo = parseEntryTimestampMs(entry, fallbackMs)
    const role = entry?.message?.role ?? entry?.type
    const content = entry?.message?.content ?? entry?.content

    if (role === 'user') {
      if (typeof content === 'string') {
        recordDocSwitch(extractUserTextDocId(content), timestampInfo)
      } else if (Array.isArray(content)) {
        for (const block of content) {
          if (block?.type === 'tool_result') {
            recordDocSwitch(extractToolResultDocId(block.content), timestampInfo)
          } else if (block?.type === 'text' && typeof block.text === 'string') {
            recordDocSwitch(extractUserTextDocId(block.text), timestampInfo)
          }
        }
      }
      continue
    }

    if (role === 'assistant' && Array.isArray(content)) {
      for (const block of content) {
        if (block?.type === 'tool_use') {
          recordDocSwitch(extractToolUseDocId(block), timestampInfo)
        }
      }
    }

    const message = entry?.message
    const usage = message?.usage

    if (usage === undefined || usage === null || typeof usage !== 'object') {
      continue
    }

    const rawModel = message?.model ?? entry?.model
    const model = typeof rawModel === 'string' && rawModel.trim() !== '' ? rawModel : null
    const pricing = resolveModelPricing(model)
    const { cacheWrite5m, cacheWrite1h } = extractCacheWriteTokens(usage)

    const event = {
      timestampMs: timestampInfo.timestampMs,
      hasValidTimestamp: timestampInfo.hasValidTimestamp,
      docId: activeDocId,
      model,
      pricing,
      input: safeNumber(usage.input_tokens),
      output: safeNumber(usage.output_tokens),
      cacheRead: safeNumber(usage.cache_read_input_tokens),
      cacheWrite5m,
      cacheWrite1h,
    }

    if (typeof message?.id === 'string' && message.id !== '') {
      byMessageId.set(message.id, event)
    } else {
      unkeyed.push(event)
    }
  }

  const subagentMatch = SUBAGENT_PATH_PATTERN.exec(filePath)
  const fileStem = basename(filePath, '.jsonl')
  const isSubagentPath = subagentMatch !== null
  const project = isSubagentPath ? basename(dirname(dirname(dirname(filePath)))) : basename(dirname(filePath))
  const parentSessionId = isSubagentPath
    ? subagentMatch[1]
    : sessionId !== null && sessionId !== fileStem
      ? sessionId
      : null
  const parentCandidatePath = isSubagentPath
    ? join(dirname(dirname(filePath)), `${subagentMatch[1]}.jsonl`)
    : parentSessionId !== null
      ? join(dirname(filePath), `${parentSessionId}.jsonl`)
      : null

  return {
    events: [...byMessageId.values(), ...unkeyed],
    sessionId: sessionId ?? (isSubagentPath ? null : fileStem),
    fileStem,
    isSubagent: isSubagentPath,
    project,
    parentSessionId,
    parentCandidatePath,
    docTimeline,
    lastActiveDocId: activeDocId,
  }
}

const readParsedSession = ({ path, mtimeNs, size }) => {
  const cached = sessionSummaryCache.get(path)

  if (cached !== undefined && cached.mtimeNs === mtimeNs && cached.size === size) {
    sessionSummaryCache.delete(path)
    sessionSummaryCache.set(path, cached)
    return cached.parsed
  }

  const text = readFileSync(path, 'utf8')
  const fallbackMs = Number(mtimeNs / 1_000_000n)
  const parsed = parseSessionText(text, path, fallbackMs)

  if (sessionSummaryCache.has(path)) {
    sessionSummaryCache.delete(path)
  } else if (sessionSummaryCache.size >= MAX_CACHED_SESSIONS) {
    const oldestKey = sessionSummaryCache.keys().next().value

    if (oldestKey !== undefined) {
      sessionSummaryCache.delete(oldestKey)
    }
  }

  sessionSummaryCache.set(path, { mtimeNs, size, parsed })

  return parsed
}

const resolveParentDocId = (parent, timestampMs) => {
  if (parent.docTimeline.length === 0) {
    return null
  }

  let resolved = null
  let foundTimestamped = false

  for (const entry of parent.docTimeline) {
    if (entry.hasValidTimestamp && entry.timestampMs <= timestampMs) {
      resolved = entry.docId
      foundTimestamped = true
    }
  }

  if (foundTimestamped) {
    return resolved
  }

  const hasAnyTimestamp = parent.docTimeline.some(entry => entry.hasValidTimestamp)

  return hasAnyTimestamp ? null : parent.lastActiveDocId
}

const round4 = value => Math.round(value * 10000) / 10000

const emptySummary = days => ({
  days,
  isEstimate: true,
  totalUsd: 0,
  cacheHitRate: 0,
  sessions: 0,
  byModel: {},
  unpricedTokens: 0,
  unpricedModels: [],
  unattributedUsd: 0,
})

const emptyAudit = days => ({
  days,
  isEstimate: true,
  totalUsd: 0,
  sessions: 0,
  cacheHitRate: 0,
  byModel: {},
  byBucket: { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 },
  over200kTurns: 0,
  over200kUsd: 0,
  subagentSessions: 0,
  subagentUsd: 0,
  idleRewriteCount: 0,
  idleRewriteUsd: 0,
  unpricedTokens: 0,
  unpricedModels: [],
  topSessions: [],
})

const computeEventCost = (event, { applyLongContext = false } = {}) => {
  const promptTokens = event.input + event.cacheRead + event.cacheWrite5m + event.cacheWrite1h

  if (event.pricing === null) {
    return {
      promptTokens,
      isLongContext: false,
      usd: 0,
      inputUsd: 0,
      cacheWrite5mUsd: 0,
      cacheWrite1hUsd: 0,
      cacheReadUsd: 0,
      outputUsd: 0,
    }
  }

  const { pricing } = event
  const isLongContext =
    applyLongContext &&
    (pricing.family === 'opus' || pricing.family === 'sonnet') &&
    promptTokens > LONG_CONTEXT_THRESHOLD_TOKENS
  const inputMultiplier = isLongContext ? 2 : 1
  const outputMultiplier = isLongContext ? 1.5 : 1

  const inputUsd = (event.input * pricing.input * inputMultiplier) / TOKENS_PER_MILLION
  const cacheWrite5mUsd = (event.cacheWrite5m * pricing.cacheWrite5m * inputMultiplier) / TOKENS_PER_MILLION
  const cacheWrite1hUsd = (event.cacheWrite1h * pricing.cacheWrite1h * inputMultiplier) / TOKENS_PER_MILLION
  const cacheReadUsd = (event.cacheRead * pricing.cacheRead * inputMultiplier) / TOKENS_PER_MILLION
  const outputUsd = (event.output * pricing.output * outputMultiplier) / TOKENS_PER_MILLION

  return {
    promptTokens,
    isLongContext,
    usd: inputUsd + cacheWrite5mUsd + cacheWrite1hUsd + cacheReadUsd + outputUsd,
    inputUsd,
    cacheWrite5mUsd,
    cacheWrite1hUsd,
    cacheReadUsd,
    outputUsd,
  }
}

const loadParsedSessions = (sinceMs, { resolveParents = false } = {}) => {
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

  const parsedSessions = []
  const parentsBySessionId = new Map()

  for (const file of files) {
    try {
      const parsed = readParsedSession(file)
      parsedSessions.push(parsed)

      if (resolveParents && !parsed.isSubagent) {
        if (parsed.fileStem && !parentsBySessionId.has(parsed.fileStem)) {
          parentsBySessionId.set(parsed.fileStem, parsed)
        }
        if (parsed.sessionId && !parentsBySessionId.has(parsed.sessionId)) {
          parentsBySessionId.set(parsed.sessionId, parsed)
        }
      }
    } catch {
      continue
    }
  }

  if (resolveParents) {
    for (const parsed of parsedSessions) {
      if (
        parsed.parentSessionId !== null &&
        !parentsBySessionId.has(parsed.parentSessionId) &&
        parsed.parentCandidatePath !== null
      ) {
        try {
          const stats = statSync(parsed.parentCandidatePath, { throwIfNoEntry: false, bigint: true })

          if (stats !== undefined) {
            const parentParsed = readParsedSession({
              path: parsed.parentCandidatePath,
              mtimeNs: stats.mtimeNs,
              size: stats.size,
            })
            parentsBySessionId.set(parsed.parentSessionId, parentParsed)
          }
        } catch {
          // ignore unreadable parent
        }
      }
    }
  }

  return { parsedSessions, parentsBySessionId }
}

const formatByModel = byModelRaw =>
  Object.fromEntries(
    Object.entries(byModelRaw)
      .filter(([, bucket]) => bucket.usd > 0)
      .map(([family, bucket]) => [
        family,
        {
          usd: round4(bucket.usd),
          inputTokens: bucket.inputTokens,
          outputTokens: bucket.outputTokens,
          cacheReadTokens: bucket.cacheReadTokens,
          cacheWriteTokens: bucket.cacheWriteTokens,
        },
      ]),
  )

export const summarizeSpend = ({ days, documentId } = {}) => {
  const safeDays = typeof days === 'number' && Number.isFinite(days) && days > 0 ? days : 7
  const applyDaysFilter = documentId === undefined || (days !== undefined && days !== null)

  try {
    const sinceMs = applyDaysFilter ? Date.now() - safeDays * MS_PER_DAY : undefined
    const { parsedSessions, parentsBySessionId } = loadParsedSessions(sinceMs, { resolveParents: true })

    let totalUsd = 0
    let unattributedUsd = 0
    let pricedInputTokens = 0
    let pricedCacheReadTokens = 0
    let pricedCacheWriteTokens = 0
    let unpricedTokens = 0
    const unpricedModelsSet = new Set()
    let sessions = 0
    const byModelRaw = {}

    for (const parsed of parsedSessions) {
      let contributed = false
      const parent = parsed.parentSessionId !== null ? parentsBySessionId.get(parsed.parentSessionId) : undefined

      for (const event of parsed.events) {
        if (sinceMs !== undefined && event.timestampMs < sinceMs) {
          continue
        }

        const docId =
          event.docId !== null ? event.docId : parent !== undefined ? resolveParentDocId(parent, event.timestampMs) : null

        if (documentId !== undefined && docId !== documentId) {
          continue
        }

        contributed = true

        if (event.pricing !== null) {
          const cacheWriteTokens = event.cacheWrite5m + event.cacheWrite1h
          const { usd } = computeEventCost(event, { applyLongContext: false })

          totalUsd += usd
          if (docId === null) {
            unattributedUsd += usd
          }

          pricedInputTokens += event.input
          pricedCacheReadTokens += event.cacheRead
          pricedCacheWriteTokens += cacheWriteTokens

          const family = event.pricing.family
          const bucket = byModelRaw[family] ?? {
            usd: 0,
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          }

          bucket.usd += usd
          bucket.inputTokens += event.input
          bucket.outputTokens += event.output
          bucket.cacheReadTokens += event.cacheRead
          bucket.cacheWriteTokens += cacheWriteTokens
          byModelRaw[family] = bucket
        } else {
          unpricedTokens += event.input + event.output + event.cacheRead + event.cacheWrite5m + event.cacheWrite1h
          if (event.model !== null) {
            unpricedModelsSet.add(event.model)
          }
        }
      }

      if (contributed) {
        sessions += 1
      }
    }

    const totalPricedInput = pricedInputTokens + pricedCacheReadTokens + pricedCacheWriteTokens
    const cacheHitRate = totalPricedInput === 0 ? 0 : round4(pricedCacheReadTokens / totalPricedInput)

    return {
      days: safeDays,
      isEstimate: true,
      totalUsd: round4(totalUsd),
      cacheHitRate,
      sessions,
      byModel: formatByModel(byModelRaw),
      unpricedTokens,
      unpricedModels: [...unpricedModelsSet].sort(),
      unattributedUsd: documentId !== undefined ? 0 : round4(unattributedUsd),
    }
  } catch {
    return emptySummary(safeDays)
  }
}

export const auditSpend = ({ days = 7, limit = 10 } = {}) => {
  const safeDays = typeof days === 'number' && Number.isFinite(days) && days > 0 ? days : 7
  const safeLimit = typeof limit === 'number' && Number.isFinite(limit) && limit >= 0 ? Math.floor(limit) : 10

  try {
    const sinceMs = Date.now() - safeDays * MS_PER_DAY
    const { parsedSessions } = loadParsedSessions(sinceMs)

    let totalUsd = 0
    let pricedInputTokens = 0
    let pricedCacheReadTokens = 0
    let pricedCacheWriteTokens = 0
    let over200kTurns = 0
    let over200kUsd = 0
    let subagentSessions = 0
    let subagentUsd = 0
    let idleRewriteCount = 0
    let idleRewriteUsd = 0
    let unpricedTokens = 0
    const unpricedModelsSet = new Set()
    let sessions = 0
    const byModelRaw = {}
    const byBucketRaw = { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 }
    const sessionSummaries = []

    for (const parsed of parsedSessions) {
      const orderedEvents = [...parsed.events].sort((a, b) => a.timestampMs - b.timestampMs)
      let prevTimestampMs = null
      let contributed = false
      let sessionUsd = 0
      let sessionTurns = 0
      let maxContextTokens = 0
      let sessionOver200kTurns = 0
      const sessionModels = new Set()

      for (const event of orderedEvents) {
        const hadPrevTimestamp = prevTimestampMs
        const gapMs = event.hasValidTimestamp && hadPrevTimestamp !== null ? event.timestampMs - hadPrevTimestamp : 0

        if (event.hasValidTimestamp) {
          prevTimestampMs = event.timestampMs
        }

        if (event.timestampMs < sinceMs) {
          continue
        }

        contributed = true
        sessionTurns += 1

        const cost = computeEventCost(event, { applyLongContext: true })

        if (cost.promptTokens > maxContextTokens) {
          maxContextTokens = cost.promptTokens
        }

        if (event.pricing !== null) {
          const cacheWriteTokens = event.cacheWrite5m + event.cacheWrite1h
          const cacheWriteUsd = cost.cacheWrite5mUsd + cost.cacheWrite1hUsd

          totalUsd += cost.usd
          sessionUsd += cost.usd

          byBucketRaw.input += cost.inputUsd
          byBucketRaw.cacheWrite5m += cost.cacheWrite5mUsd
          byBucketRaw.cacheWrite1h += cost.cacheWrite1hUsd
          byBucketRaw.cacheRead += cost.cacheReadUsd
          byBucketRaw.output += cost.outputUsd

          if (cost.isLongContext) {
            over200kTurns += 1
            over200kUsd += cost.usd
            sessionOver200kTurns += 1
          }

          if (event.hasValidTimestamp && hadPrevTimestamp !== null && gapMs > IDLE_GAP_MS && cacheWriteUsd > IDLE_REWRITE_MIN_USD) {
            idleRewriteCount += 1
            idleRewriteUsd += cacheWriteUsd
          }

          pricedInputTokens += event.input
          pricedCacheReadTokens += event.cacheRead
          pricedCacheWriteTokens += cacheWriteTokens

          const family = event.pricing.family
          sessionModels.add(family)
          const bucket = byModelRaw[family] ?? {
            usd: 0,
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          }

          bucket.usd += cost.usd
          bucket.inputTokens += event.input
          bucket.outputTokens += event.output
          bucket.cacheReadTokens += event.cacheRead
          bucket.cacheWriteTokens += cacheWriteTokens
          byModelRaw[family] = bucket
        } else {
          unpricedTokens += cost.promptTokens + event.output
          if (event.model !== null) {
            unpricedModelsSet.add(event.model)
            sessionModels.add(event.model)
          }
        }
      }

      if (contributed) {
        sessions += 1
        if (parsed.isSubagent) {
          subagentSessions += 1
          subagentUsd += sessionUsd
        }
        sessionSummaries.push({
          project: parsed.project,
          isSubagent: parsed.isSubagent,
          usd: round4(sessionUsd),
          turns: sessionTurns,
          maxContextTokens,
          over200kTurns: sessionOver200kTurns,
          models: [...sessionModels].sort(),
        })
      }
    }

    const totalPricedInput = pricedInputTokens + pricedCacheReadTokens + pricedCacheWriteTokens
    const cacheHitRate = totalPricedInput === 0 ? 0 : round4(pricedCacheReadTokens / totalPricedInput)
    const topSessions = sessionSummaries.sort((a, b) => b.usd - a.usd).slice(0, safeLimit)

    return {
      days: safeDays,
      isEstimate: true,
      totalUsd: round4(totalUsd),
      sessions,
      cacheHitRate,
      byModel: formatByModel(byModelRaw),
      byBucket: {
        input: round4(byBucketRaw.input),
        cacheWrite5m: round4(byBucketRaw.cacheWrite5m),
        cacheWrite1h: round4(byBucketRaw.cacheWrite1h),
        cacheRead: round4(byBucketRaw.cacheRead),
        output: round4(byBucketRaw.output),
      },
      over200kTurns,
      over200kUsd: round4(over200kUsd),
      subagentSessions,
      subagentUsd: round4(subagentUsd),
      idleRewriteCount,
      idleRewriteUsd: round4(idleRewriteUsd),
      unpricedTokens,
      unpricedModels: [...unpricedModelsSet].sort(),
      topSessions,
    }
  } catch {
    return emptyAudit(safeDays)
  }
}

const encodeProjectFolder = dirPath => dirPath.replace(/[^a-zA-Z0-9]/g, '-')

export const readCurrentSessionHealth = ({ cwd = process.cwd(), maxAgeMs = DEFAULT_CURRENT_MAX_AGE_MS } = {}) => {
  try {
    if (typeof cwd !== 'string' || cwd.trim() === '') {
      return undefined
    }

    const safeMaxAgeMs =
      typeof maxAgeMs === 'number' && Number.isFinite(maxAgeMs) && maxAgeMs >= 0
        ? maxAgeMs
        : DEFAULT_CURRENT_MAX_AGE_MS
    const sinceMs = Date.now() - safeMaxAgeMs

    const candidateFolders = new Set()
    const resolvedCwd = resolve(cwd)
    candidateFolders.add(encodeProjectFolder(cwd))
    candidateFolders.add(encodeProjectFolder(resolvedCwd))
    try {
      candidateFolders.add(encodeProjectFolder(realpathSync(resolvedCwd)))
    } catch {
      // cwd may not exist on disk in synthetic tests
    }

    const seenPaths = new Set()
    const candidates = []

    for (const rootDir of sessionRootDirs()) {
      for (const folderName of candidateFolders) {
        const projectDir = join(rootDir, folderName)
        let entries

        try {
          entries = readdirSync(projectDir, { withFileTypes: true })
        } catch {
          continue
        }

        for (const entry of entries) {
          if (!entry.isFile() || !SESSION_FILE_PATTERN.test(entry.name)) {
            continue
          }

          const filePath = join(projectDir, entry.name)

          if (seenPaths.has(filePath) || SUBAGENT_PATH_PATTERN.test(filePath)) {
            continue
          }
          seenPaths.add(filePath)

          const stats = statSync(filePath, { throwIfNoEntry: false, bigint: true })

          if (stats === undefined) {
            continue
          }

          const mtimeMs = Number(stats.mtimeNs / 1_000_000n)

          if (mtimeMs < sinceMs) {
            continue
          }

          candidates.push({ path: filePath, mtimeNs: stats.mtimeNs, size: stats.size })
        }
      }
    }

    candidates.sort((a, b) => (b.mtimeNs > a.mtimeNs ? 1 : b.mtimeNs < a.mtimeNs ? -1 : 0))

    for (const file of candidates) {
      let parsed

      try {
        parsed = readParsedSession(file)
      } catch {
        continue
      }

      if (parsed.isSubagent) {
        continue
      }

      const orderedEvents = [...parsed.events].sort((a, b) => a.timestampMs - b.timestampMs)
      const latestEvent = orderedEvents.length > 0 ? orderedEvents[orderedEvents.length - 1] : null
      const contextTokens =
        latestEvent === null
          ? 0
          : latestEvent.input + latestEvent.cacheRead + latestEvent.cacheWrite5m + latestEvent.cacheWrite1h

      let totalUsd = 0

      for (const event of orderedEvents) {
        totalUsd += computeEventCost(event, { applyLongContext: true }).usd
      }

      let modelEvent = null

      for (let index = orderedEvents.length - 1; index >= 0; index -= 1) {
        if (orderedEvents[index].pricing !== null) {
          modelEvent = orderedEvents[index]
          break
        }
      }

      if (modelEvent === null) {
        for (let index = orderedEvents.length - 1; index >= 0; index -= 1) {
          const candidateModel = orderedEvents[index].model

          if (candidateModel !== null && candidateModel !== '<synthetic>') {
            modelEvent = orderedEvents[index]
            break
          }
        }
      }

      return {
        sessionId: parsed.sessionId ?? parsed.fileStem,
        contextTokens,
        totalUsd: round4(totalUsd),
        turns: parsed.events.length,
        model: modelEvent?.model ?? null,
        family: modelEvent?.pricing?.family ?? null,
        isEstimate: true,
      }
    }

    return undefined
  } catch {
    return undefined
  }
}
