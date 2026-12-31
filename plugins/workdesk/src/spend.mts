import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path'

import { projectNameOf, resolveProjectDir, worktreeDirsOf } from './projects.mjs'

const SESSION_FILE_PATTERN = /\.jsonl$/
const SUBAGENT_PATH_PATTERN = /(?:^|[/\\])([^/\\]+)[/\\]subagents[/\\][^/\\]+\.jsonl$/
const MS_PER_DAY = 24 * 60 * 60 * 1000
const IDLE_GAP_5M_MS = 5 * 60 * 1000
const IDLE_GAP_1H_MS = 60 * 60 * 1000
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

export type ModelFamily = 'opus' | 'sonnet' | 'haiku'

export interface ModelSpendBucket {
  usd: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

export interface SummarizeSpendOptions {
  days?: number | null
  documentId?: string
  project?: string | null
  includeCalendarWeek?: boolean
}

export interface SpendSummary {
  days: number
  isEstimate: true
  totalUsd: number
  cacheHitRate: number
  sessions: number
  byModel: Record<string, ModelSpendBucket>
  unpricedTokens: number
  unpricedModels: string[]
  unattributedUsd: number
  projects?: string[]
  unknownProjectUsd?: number
  from?: string
  to?: string
  calendarWeekUsd?: number
  calendarWeekFrom?: string
}

export interface AuditSpendOptions {
  days?: number
  limit?: number
  project?: string | null
}

export interface SpendBucketBreakdown {
  input: number
  cacheWrite5m: number
  cacheWrite1h: number
  cacheRead: number
  output: number
  webSearch?: number
}

export interface SessionSpendSummary {
  project: string
  isSubagent: boolean
  usd: number
  turns: number
  maxContextTokens: number
  over200kTurns: number
  models: string[]
}

export interface SpendAudit {
  days: number
  from?: string
  to?: string
  isEstimate: true
  totalUsd: number
  sessions: number
  cacheHitRate: number
  byModel: Record<string, ModelSpendBucket>
  byBucket: SpendBucketBreakdown
  over200kTurns: number
  over200kUsd: number
  subagentSessions: number
  subagentUsd: number
  idleRewriteCount: number
  idleRewriteUsd: number
  idleRewrite1hCount: number
  idleRewrite1hUsd: number
  detectedCacheTtl: '5m' | '1h' | 'mixed' | null
  unpricedTokens: number
  unpricedModels: string[]
  topSessions: SessionSpendSummary[]
}

export interface CurrentSessionHealthOptions {
  cwd?: string
  maxAgeMs?: number
}

export interface CurrentSessionHealth {
  sessionId: string
  contextTokens: number
  totalUsd: number
  turns: number
  model: string | null
  family: ModelFamily | null
  cacheTtl?: '5m' | '1h'
  isEstimate: true
}

interface ModelPricing {
  family: ModelFamily
  input: number
  output: number
  cacheWrite5m: number
  cacheWrite1h: number
  cacheRead: number
  fastMultiplier?: number
  premiumContextUntil?: number
  highPromptTokens?: number
  highPromptMultiplier?: number
  supportsRegionalPremium?: boolean
}

interface SessionFileRef {
  path: string
  mtimeNs: bigint
  size: bigint
}

interface SessionFileInfo extends SessionFileRef {
  identity: string
}

interface TimestampInfo {
  timestampMs: number
  hasValidTimestamp: boolean
}

interface UsageMetrics {
  model: string | null
  pricing: ModelPricing | null
  input: number
  output: number
  cacheRead: number
  cacheWrite5m: number
  cacheWrite1h: number
  speed: string | undefined
  inferenceGeo: string | undefined
  webSearchRequests: number
}

interface TranscriptEvent extends UsageMetrics {
  timestampMs: number
  hasValidTimestamp: boolean
  docId: string | null
  cwd: string | null
  messageId: string | null
  requestId: string | null
  transcriptEventId: string | null
  recordId: string | null
  recordedSessionId: string | null
  additionalUsage: UsageMetrics[]
  isAdditionalIteration?: boolean
}

interface DocTimelineEntry extends TimestampInfo {
  docId: string
}

interface CwdTimelineEntry extends TimestampInfo {
  value: string
}

interface ParsedSession {
  events: TranscriptEvent[]
  sessionId: string | null
  transcriptId: string | null
  fileStem: string
  isSubagent: boolean
  project: string
  parentSessionId: string | null
  parentCandidatePath: string | null
  docTimeline: DocTimelineEntry[]
  cwdTimeline: CwdTimelineEntry[]
  lastActiveDocId: string | null
}

interface CachedSession {
  mtimeNs: bigint
  size: bigint
  parsed: ParsedSession
}

interface EventCost {
  promptTokens: number
  isLongContext: boolean
  usd: number
  inputUsd: number
  cacheWrite5mUsd: number
  cacheWrite1hUsd: number
  cacheReadUsd: number
  outputUsd: number
  webSearchUsd: number
}

interface ProjectInfo {
  dir?: string
  name: string
}

type ProjectScope = { dir: string; name?: undefined } | { dir?: undefined; name: string }

interface RawBucketTotals {
  input: number
  cacheWrite5m: number
  cacheWrite1h: number
  cacheRead: number
  output: number
  webSearch?: number
}

// Standard Claude API list rates, in USD per million tokens, checked 2026-12-24.
// https://platform.claude.com/docs/en/about-claude/pricing
// The 4.6 long-context beta premium ended on 2026-03-13:
// https://platform.claude.com/docs/en/release-notes/overview#march-13-2026
const LONG_CONTEXT_4_6_STANDARD_FROM = Date.parse('2026-03-13T00:00:00Z')
const PRICING_PER_MTOK: Record<string, ModelPricing> = {
  opus5_5: { family: 'opus', input: 4, output: 20, cacheWrite5m: 5, cacheWrite1h: 8, cacheRead: 0.2, fastMultiplier: 2, supportsRegionalPremium: true },
  opus4_5: { family: 'opus', input: 5, output: 25, cacheWrite5m: 6.25, cacheWrite1h: 10, cacheRead: 0.5, supportsRegionalPremium: true },
  opus5: { family: 'opus', input: 5, output: 25, cacheWrite5m: 6.25, cacheWrite1h: 10, cacheRead: 0.5, fastMultiplier: 2, supportsRegionalPremium: true },
  opus4_6: {
    family: 'opus',
    input: 5,
    output: 25,
    cacheWrite5m: 6.25,
    cacheWrite1h: 10,
    cacheRead: 0.5,
    premiumContextUntil: LONG_CONTEXT_4_6_STANDARD_FROM,
    supportsRegionalPremium: true,
  },
  opusLegacy: { family: 'opus', input: 15, output: 75, cacheWrite5m: 18.75, cacheWrite1h: 30, cacheRead: 1.5 },
  sonnet5_5: { family: 'sonnet', input: 2, output: 10, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.1, supportsRegionalPremium: true },
  sonnet5: { family: 'sonnet', input: 2, output: 10, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.2, supportsRegionalPremium: true },
  sonnetLegacy: { family: 'sonnet', input: 3, output: 15, cacheWrite5m: 3.75, cacheWrite1h: 6, cacheRead: 0.3 },
  sonnet4_6: {
    family: 'sonnet',
    input: 3,
    output: 15,
    cacheWrite5m: 3.75,
    cacheWrite1h: 6,
    cacheRead: 0.3,
    premiumContextUntil: LONG_CONTEXT_4_6_STANDARD_FROM,
    supportsRegionalPremium: true,
  },
  sonnet4_5: {
    family: 'sonnet',
    input: 3,
    output: 15,
    cacheWrite5m: 3.75,
    cacheWrite1h: 6,
    cacheRead: 0.3,
    // A successful >200k request recorded for the legacy model used its premium context tier.
    premiumContextUntil: Infinity,
    supportsRegionalPremium: true,
  },
  haiku5_5: {
    family: 'haiku',
    input: 0.1,
    output: 0.5,
    cacheWrite5m: 0.125,
    cacheWrite1h: 0.2,
    cacheRead: 0.01,
    highPromptTokens: 100_000,
    highPromptMultiplier: 5,
    supportsRegionalPremium: true,
  },
  haiku4_5: { family: 'haiku', input: 1, output: 5, cacheWrite5m: 1.25, cacheWrite1h: 2, cacheRead: 0.1, supportsRegionalPremium: true },
  haiku3_5: { family: 'haiku', input: 0.8, output: 4, cacheWrite5m: 1, cacheWrite1h: 1.6, cacheRead: 0.08 },
  haiku3: { family: 'haiku', input: 0.25, output: 1.25, cacheWrite5m: 0.3125, cacheWrite1h: 0.5, cacheRead: 0.025 },
}

const sessionSummaryCache = new Map<string, CachedSession>()

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const sessionRootDirs = (): string[] => [
  ...new Set(
    [
      ...(process.env.CLAUDE_CONFIG_DIRS ?? '').split(delimiter).map(dir => dir.trim()),
      process.env.CLAUDE_CONFIG_DIR,
      join(homedir(), '.claude'),
      join(process.env.LOCO_HOME || join(homedir(), '.loco'), 'claude-code'),
      join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'loco', 'claude-code'),
    ]
      .filter((dir): dir is string => Boolean(dir))
      .map(configDir => join(configDir, 'projects')),
  ),
]

const listSessionFiles = (dir: string, seenDirs: Set<string>, isProjectRoot = true): SessionFileInfo[] => {
  try {
    const directory = statSync(dir, { throwIfNoEntry: false, bigint: true })
    if (!directory?.isDirectory()) return []
    const directoryIdentity = `${directory.dev}:${directory.ino}`
    if (seenDirs.has(directoryIdentity)) return []
    seenDirs.add(directoryIdentity)

    return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
      try {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) return listSessionFiles(path, seenDirs, false)
        if (entry.isSymbolicLink() && isProjectRoot && statSync(path, { throwIfNoEntry: false })?.isDirectory()) {
          // Claude's projects directory may contain links to transcript folders.
          // General nested directory symlinks are unnecessary for this layout.
          return listSessionFiles(path, seenDirs, false)
        }
        if (!SESSION_FILE_PATTERN.test(entry.name)) return []

        const stats = statSync(path, { throwIfNoEntry: false, bigint: true })
        if (!stats?.isFile()) return []

        return [{ path, mtimeNs: stats.mtimeNs, size: stats.size, identity: `${stats.dev}:${stats.ino}` }]
      } catch {
        return []
      }
    })
  } catch {
    return []
  }
}

export const normalizeModelId = (modelName: unknown): string => {
  if (typeof modelName !== 'string') {
    return ''
  }

  let normalized = modelName.trim().toLowerCase()

  normalized = normalized.replace(/\[1m\]$/i, '')

  if (normalized.includes('/')) {
    normalized = normalized.slice(normalized.lastIndexOf('/') + 1)
  }

  normalized = normalized.replace(/^(?:[a-z]{2,6}(?:-[a-z]+)?\.)?anthropic\./, '')
  normalized = normalized.replace(/(?:-v\d+(?::\d+)?(?::\d+k)?|:\d+)$/, '')
  normalized = normalized.replace(/[-@]\d{8}$/, '').replace(/(\d)[_.](?=\d)/g, '$1-')

  return normalized
}

const resolveModelFamilyFromEnv = (modelName: string | null | undefined): ModelFamily | null => {
  if (typeof modelName !== 'string' || modelName.trim() === '') {
    return null
  }
  const needle = modelName.trim().toLowerCase()
  const pairs: Array<[string | undefined, ModelFamily]> = [
    [process.env.ANTHROPIC_DEFAULT_OPUS_MODEL, 'opus'],
    [process.env.ANTHROPIC_DEFAULT_SONNET_MODEL, 'sonnet'],
    [process.env.ANTHROPIC_DEFAULT_HAIKU_MODEL, 'haiku'],
  ]
  for (const [envValue, family] of pairs) {
    if (typeof envValue === 'string' && envValue.trim().toLowerCase() === needle) {
      return family
    }
  }
  return null
}

const resolveModelPricing = (modelName: unknown): ModelPricing | null => {
  switch (normalizeModelId(modelName)) {
    case 'claude-opus-5-5':
    case 'claude-opus-5-6':
      return PRICING_PER_MTOK.opus5_5
    case 'claude-opus-5':
    case 'claude-opus-4-8':
      return PRICING_PER_MTOK.opus5
    case 'claude-opus-4-7':
    case 'claude-opus-4-5':
      return PRICING_PER_MTOK.opus4_5
    case 'claude-opus-4-6':
      return PRICING_PER_MTOK.opus4_6
    case 'claude-opus-4':
    case 'claude-opus-4-1':
    case 'claude-3-opus':
      return PRICING_PER_MTOK.opusLegacy
    case 'claude-sonnet-5-5':
    case 'claude-sonnet-5-6':
      return PRICING_PER_MTOK.sonnet5_5
    case 'claude-sonnet-5':
      return PRICING_PER_MTOK.sonnet5
    case 'claude-sonnet-4-6':
      return PRICING_PER_MTOK.sonnet4_6
    case 'claude-sonnet-4-5':
    case 'claude-sonnet-4':
      return PRICING_PER_MTOK.sonnet4_5
    case 'claude-3-sonnet':
    case 'claude-3-5-sonnet':
    case 'claude-3-7-sonnet':
      return PRICING_PER_MTOK.sonnetLegacy
    case 'claude-haiku-5-5':
      return PRICING_PER_MTOK.haiku5_5
    case 'claude-haiku-4-5':
      return PRICING_PER_MTOK.haiku4_5
    case 'claude-3-5-haiku':
      return PRICING_PER_MTOK.haiku3_5
    case 'claude-3-haiku':
      return PRICING_PER_MTOK.haiku3
    default:
      return null
  }
}

const safeNumber = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)

const parseEntryTimestampMs = (entry: Record<string, unknown>, fallbackMs: number): TimestampInfo => {
  const message = isRecord(entry.message) ? entry.message : undefined
  const raw = entry.timestamp ?? message?.timestamp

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

const lastRegexMatch = (text: string, pattern: RegExp): string | null => {
  pattern.lastIndex = 0
  let match: RegExpExecArray | null
  let found: string | null = null

  while ((match = pattern.exec(text)) !== null) {
    found = match[1]
  }

  return found
}

const extractUserTextDocId = (text: string): string | null => {
  const tagMatch = lastRegexMatch(text, USER_TAG_DOC_PATTERN)

  if (tagMatch !== null) {
    return tagMatch
  }

  return lastRegexMatch(text, USER_CMD_DOC_PATTERN)
}

const extractToolUseDocId = (block: Record<string, unknown>): string | null => {
  const input = isRecord(block.input) ? block.input : undefined

  if (typeof block.name === 'string' && FILE_TOOL_NAMES.has(block.name)) {
    const filePath = input?.file_path

    if (typeof filePath === 'string') {
      return FILE_TOOL_DOC_PATTERN.exec(filePath)?.[1] ?? null
    }
  }
  if (block.name === 'Bash') {
    const command = input?.command

    if (typeof command === 'string') {
      return BASH_DOC_PATTERN.exec(command)?.[1] ?? null
    }
  }

  return null
}

const extractToolResultDocId = (content: unknown): string | null => {
  const textParts =
    typeof content === 'string'
      ? [content]
      : Array.isArray(content)
        ? content
            .filter(
              (part): part is { type: 'text'; text: string } =>
                isRecord(part) && part.type === 'text' && typeof part.text === 'string',
            )
            .map(part => part.text)
        : []

  let found: string | null = null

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

const extractCacheWriteTokens = (usage: Record<string, unknown>): { cacheWrite5m: number; cacheWrite1h: number } => {
  const creation = usage.cache_creation
  const hasSplit =
    isRecord(creation) &&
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

const extractUsage = (usage: Record<string, unknown>, rawModel: unknown): UsageMetrics => {
  const model = typeof rawModel === 'string' && rawModel.trim() !== '' ? rawModel : null
  const serverToolUse = isRecord(usage.server_tool_use) ? usage.server_tool_use : undefined

  return {
    model,
    pricing: resolveModelPricing(model),
    input: safeNumber(usage.input_tokens),
    output: safeNumber(usage.output_tokens),
    cacheRead: safeNumber(usage.cache_read_input_tokens),
    ...extractCacheWriteTokens(usage),
    speed: typeof usage.speed === 'string' ? usage.speed : undefined,
    inferenceGeo: typeof usage.inference_geo === 'string' ? usage.inference_geo : undefined,
    webSearchRequests: safeNumber(serverToolUse?.web_search_requests),
  }
}

// Executor usage already includes regular message iterations. Advisor and
// server-side compaction iterations are billed separately and excluded from it.
// https://platform.claude.com/docs/en/agents-and-tools/tool-use/advisor-tool#usage-and-billing
// https://platform.claude.com/docs/en/api/http/beta/messages
const extractAdditionalUsage = (usage: Record<string, unknown>, model: unknown): UsageMetrics[] => {
  if (!Array.isArray(usage.iterations)) {
    return []
  }

  return usage.iterations
    .filter(
      (iteration): iteration is Record<string, unknown> =>
        isRecord(iteration) && (iteration.type === 'advisor_message' || iteration.type === 'compaction'),
    )
    .map(iteration => ({
      ...extractUsage(iteration, iteration.type === 'advisor_message' ? iteration.model : iteration.model ?? model),
      speed:
        typeof iteration.speed === 'string'
          ? iteration.speed
          : iteration.type === 'compaction' && typeof usage.speed === 'string'
            ? usage.speed
            : undefined,
      inferenceGeo:
        typeof iteration.inference_geo === 'string'
          ? iteration.inference_geo
          : typeof usage.inference_geo === 'string'
            ? usage.inference_geo
            : undefined,
    }))
}

// Expand separately billed iterations only after selecting one streamed reply
// and deduplicating it across transcript copies.
const billedEventsOf = (event: TranscriptEvent): TranscriptEvent[] => [
  event,
  ...event.additionalUsage.map(usage => ({ ...event, ...usage, isAdditionalIteration: true })),
]

const sessionProjectFolderOf = (filePath: string): string =>
  SUBAGENT_PATH_PATTERN.test(filePath) ? basename(dirname(dirname(dirname(filePath)))) : basename(dirname(filePath))

// Claude stores a streamed response as several rows. A request identifies
// the response even when its message ID is missing or reused by a proxy.
const coalesceTranscriptEvents = (events: TranscriptEvent[]): TranscriptEvent[] => {
  const requestsByMessage = new Map<string, Set<string>>()
  const messagesByRequest = new Map<string, Set<string>>()
  for (const { messageId, requestId } of events) {
    if (messageId !== null && requestId !== null) {
      const requests = requestsByMessage.get(messageId) ?? new Set<string>()
      requests.add(requestId)
      requestsByMessage.set(messageId, requests)
      const messages = messagesByRequest.get(requestId) ?? new Set<string>()
      messages.add(messageId)
      messagesByRequest.set(requestId, messages)
    }
  }

  const keyed = new Map<string, TranscriptEvent>()
  const unkeyed: TranscriptEvent[] = []
  for (const event of events) {
    const requests = event.messageId !== null ? requestsByMessage.get(event.messageId) : undefined
    const requestId = event.requestId ?? (requests?.size === 1 ? (requests.values().next().value ?? null) : null)
    const messages = requestId !== null ? messagesByRequest.get(requestId) : undefined
    const messageId = event.messageId ?? (messages?.size === 1 ? (messages.values().next().value ?? null) : null)
    const key =
      requestId !== null
        ? `request:${JSON.stringify([requestId, messageId])}`
        : event.transcriptEventId !== null
          ? `message:${event.transcriptEventId}`
          : null
    if (key === null) {
      unkeyed.push(event)
      continue
    }
    const previous = keyed.get(key)
    const preferred = previous === undefined || event.output >= previous.output ? event : previous
    const earliest =
      previous?.hasValidTimestamp && (!event.hasValidTimestamp || previous.timestampMs <= event.timestampMs)
        ? previous
        : event
    keyed.set(key, {
      ...preferred,
      requestId,
      messageId,
      recordId: requestId !== null ? key : preferred.recordId,
      cwd: preferred.cwd ?? previous?.cwd ?? event.cwd,
      timestampMs: earliest.timestampMs,
      hasValidTimestamp: earliest.hasValidTimestamp,
      // Some streamed snapshots may omit iterations even when they include
      // the final executor output count. Preserve the most complete list.
      additionalUsage:
        previous !== undefined && previous.additionalUsage.length > event.additionalUsage.length
          ? previous.additionalUsage
          : event.additionalUsage,
    })
  }

  return [...keyed.values(), ...unkeyed]
}

const parseSessionText = (text: string, filePath: string, fallbackMs: number): ParsedSession => {
  const events: TranscriptEvent[] = []
  const docTimeline: DocTimelineEntry[] = []
  const cwdTimeline: CwdTimelineEntry[] = []
  let activeDocId: string | null = null
  let activeCwd: string | null = null
  let sessionId: string | null = null

  const recordDocSwitch = (docId: string | null, timestampInfo: TimestampInfo): void => {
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

    let entry: unknown

    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }

    if (!isRecord(entry)) {
      continue
    }

    if (sessionId === null && typeof entry.sessionId === 'string' && entry.sessionId !== '') {
      sessionId = entry.sessionId
    }

    const timestampInfo = parseEntryTimestampMs(entry, fallbackMs)

    if (typeof entry.cwd === 'string' && isAbsolute(entry.cwd) && activeCwd !== entry.cwd) {
      activeCwd = entry.cwd
      cwdTimeline.push({ value: activeCwd, ...timestampInfo })
    }

    const message = isRecord(entry.message) ? entry.message : undefined
    const role = message?.role ?? entry.type
    const content = message?.content ?? entry.content

    if (role === 'user') {
      if (typeof content === 'string') {
        recordDocSwitch(extractUserTextDocId(content), timestampInfo)
      } else if (Array.isArray(content)) {
        for (const block of content) {
          if (isRecord(block) && block.type === 'tool_result') {
            recordDocSwitch(extractToolResultDocId(block.content), timestampInfo)
          } else if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') {
            recordDocSwitch(extractUserTextDocId(block.text), timestampInfo)
          }
        }
      }
      continue
    }

    if (role === 'assistant' && Array.isArray(content)) {
      for (const block of content) {
        if (isRecord(block) && block.type === 'tool_use') {
          recordDocSwitch(extractToolUseDocId(block), timestampInfo)
        }
      }
    }

    const usage = message?.usage

    if (!isRecord(usage)) {
      continue
    }

    const rawModel = message?.model ?? entry.model
    const messageId = typeof message?.id === 'string' && message.id !== '' ? message.id : null
    const entryId = typeof entry.uuid === 'string' && entry.uuid !== '' ? entry.uuid : null
    const requestId = typeof entry.requestId === 'string' && entry.requestId !== '' ? entry.requestId : null

    const event: TranscriptEvent = {
      timestampMs: timestampInfo.timestampMs,
      hasValidTimestamp: timestampInfo.hasValidTimestamp,
      docId: activeDocId,
      cwd: activeCwd,
      messageId,
      requestId,
      transcriptEventId: messageId ?? entryId,
      recordId: entryId === null ? null : `entry:${entryId}`,
      recordedSessionId: typeof entry.sessionId === 'string' ? entry.sessionId : null,
      ...extractUsage(usage, rawModel),
      additionalUsage: extractAdditionalUsage(usage, rawModel),
    }

    events.push(event)
  }

  const subagentMatch = SUBAGENT_PATH_PATTERN.exec(filePath)
  const fileStem = basename(filePath, '.jsonl')
  const isSubagentPath = subagentMatch !== null
  const project = sessionProjectFolderOf(filePath)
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
    events: coalesceTranscriptEvents(events),
    sessionId: sessionId ?? (isSubagentPath ? null : fileStem),
    transcriptId: sessionId === null ? null : `${sessionId}/${isSubagentPath ? 'subagents/' : ''}${fileStem}`,
    fileStem,
    isSubagent: isSubagentPath,
    project,
    parentSessionId,
    parentCandidatePath,
    docTimeline,
    cwdTimeline,
    lastActiveDocId: activeDocId,
  }
}

const readParsedSession = ({ path, mtimeNs, size }: SessionFileRef): ParsedSession => {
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

const resolveParentDocId = (parent: ParsedSession, timestampMs: number): string | null => {
  if (parent.docTimeline.length === 0) {
    return null
  }

  let resolved: string | null = null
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

const round4 = (value: number): number => Math.round(value * 10000) / 10000

const emptySummary = (days: number): SpendSummary => ({
  days,
  isEstimate: true,
  totalUsd: 0,
  cacheHitRate: 0,
  sessions: 0,
  byModel: {},
  unpricedTokens: 0,
  unpricedModels: [],
  unattributedUsd: 0,
  projects: [],
})

const emptyAudit = (days: number): SpendAudit => ({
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
  idleRewrite1hCount: 0,
  idleRewrite1hUsd: 0,
  detectedCacheTtl: null,
  unpricedTokens: 0,
  unpricedModels: [],
  topSessions: [],
})

const computeEventCost = (event: TranscriptEvent): EventCost => {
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
      webSearchUsd: 0,
    }
  }

  const { pricing } = event
  const isLongContext = promptTokens > LONG_CONTEXT_THRESHOLD_TOKENS
  const usesLegacyPremium = isLongContext && event.timestampMs < (pricing.premiumContextUntil ?? 0)
  const highPromptMultiplier =
    pricing.highPromptTokens !== undefined &&
    pricing.highPromptMultiplier !== undefined &&
    promptTokens > pricing.highPromptTokens
      ? pricing.highPromptMultiplier
      : 1
  const fastMultiplier = event.speed === 'fast' ? (pricing.fastMultiplier ?? 1) : 1
  const isGlobalBedrockModel = event.model !== null && /(?:^|\/)global\.anthropic\./i.test(event.model)
  const applyBedrockRegional =
    process.env.WORKDESK_BEDROCK_REGIONAL === '1' && pricing.supportsRegionalPremium === true && !isGlobalBedrockModel
  const geoMultiplier = event.inferenceGeo === 'us' || applyBedrockRegional ? 1.1 : 1
  const inputMultiplier = (usesLegacyPremium ? 2 : highPromptMultiplier) * fastMultiplier * geoMultiplier
  const outputMultiplier = (usesLegacyPremium ? 1.5 : highPromptMultiplier) * fastMultiplier * geoMultiplier

  const inputUsd = (event.input * pricing.input * inputMultiplier) / TOKENS_PER_MILLION
  const cacheWrite5mUsd = (event.cacheWrite5m * pricing.cacheWrite5m * inputMultiplier) / TOKENS_PER_MILLION
  const cacheWrite1hUsd = (event.cacheWrite1h * pricing.cacheWrite1h * inputMultiplier) / TOKENS_PER_MILLION
  const cacheReadUsd = (event.cacheRead * pricing.cacheRead * inputMultiplier) / TOKENS_PER_MILLION
  const outputUsd = (event.output * pricing.output * outputMultiplier) / TOKENS_PER_MILLION
  const webSearchUsd = event.webSearchRequests * 0.01

  return {
    promptTokens,
    isLongContext,
    usd: inputUsd + cacheWrite5mUsd + cacheWrite1hUsd + cacheReadUsd + outputUsd + webSearchUsd,
    inputUsd,
    cacheWrite5mUsd,
    cacheWrite1hUsd,
    cacheReadUsd,
    outputUsd,
    webSearchUsd,
  }
}

export interface PriceUsageInput {
  model?: string | null
  fallbackFamily?: ModelFamily
  input: number
  cacheWrite5m: number
  cacheWrite1h?: number
  cacheRead: number
  output: number
  webSearchRequests?: number
  speed?: 'fast' | 'standard' | null
  inferenceGeo?: string | null
  timestampMs?: number
}

export interface PriceUsageResult extends EventCost {
  pricedBy: 'exact' | 'family_fallback' | 'unpriced'
  family: ModelFamily | null
}

const FAMILY_5_5_PRICING: Record<ModelFamily, ModelPricing> = {
  opus: PRICING_PER_MTOK.opus5_5,
  sonnet: PRICING_PER_MTOK.sonnet5_5,
  haiku: PRICING_PER_MTOK.haiku5_5,
}

export const priceUsage = (usage: PriceUsageInput): PriceUsageResult => {
  const exact = resolveModelPricing(usage.model)
  const inferredFamily = exact?.family ?? resolveModelFamilyFromEnv(usage.model) ?? usage.fallbackFamily ?? null
  const pricing = exact ?? (inferredFamily !== null ? FAMILY_5_5_PRICING[inferredFamily] : null)
  const pricedBy: PriceUsageResult['pricedBy'] =
    exact !== null ? 'exact' : pricing !== null ? 'family_fallback' : 'unpriced'

  const cost = computeEventCost({
    timestampMs: usage.timestampMs ?? Date.now(),
    hasValidTimestamp: true,
    model: typeof usage.model === 'string' && usage.model.trim() !== '' ? usage.model.trim() : null,
    pricing,
    input: safeNumber(usage.input),
    cacheWrite5m: safeNumber(usage.cacheWrite5m),
    cacheWrite1h: safeNumber(usage.cacheWrite1h),
    cacheRead: safeNumber(usage.cacheRead),
    output: safeNumber(usage.output),
    webSearchRequests: safeNumber(usage.webSearchRequests),
    speed: usage.speed ?? undefined,
    inferenceGeo: usage.inferenceGeo ?? undefined,
    docId: null,
    cwd: null,
    messageId: null,
    requestId: null,
    transcriptEventId: null,
    recordId: null,
    recordedSessionId: null,
    additionalUsage: [],
  })

  return {
    ...cost,
    pricedBy,
    family: inferredFamily,
  }
}

const mergeTranscriptCopies = (first: ParsedSession, copy: ParsedSession): ParsedSession => {
  const sortByTimestamp = (a: TimestampInfo, b: TimestampInfo): number => a.timestampMs - b.timestampMs

  return {
    ...first,
    events: coalesceTranscriptEvents([...copy.events, ...first.events]),
    docTimeline: [...first.docTimeline, ...copy.docTimeline].sort(sortByTimestamp),
    cwdTimeline: [...first.cwdTimeline, ...copy.cwdTimeline].sort(sortByTimestamp),
  }
}

// A forked or copied log can carry an earlier session's recorded turns. An
// explicit request/message pair or record UUID proves that history is shared.
const withoutCopiedRecords = (parsedSessions: ParsedSession[]): ParsedSession[] => {
  const owners = new Map<string, { event: TranscriptEvent; isOriginal: boolean }>()

  for (const session of parsedSessions) {
    for (const event of session.events) {
      if (event.recordId === null) {
        continue
      }

      const owner = owners.get(event.recordId)
      const isOriginal = event.recordedSessionId === session.fileStem

      if (owner === undefined || (isOriginal && !owner.isOriginal)) {
        owners.set(event.recordId, { event, isOriginal })
      }
    }
  }

  return parsedSessions.map(session => ({
    ...session,
    events: session.events.filter(event => event.recordId === null || owners.get(event.recordId)?.event === event),
  }))
}

const loadParsedSessions = (
  sinceMs: number | undefined,
  { resolveParents = false }: { resolveParents?: boolean } = {},
): {
  parsedSessions: ParsedSession[]
  parentsBySessionId: Map<string, ParsedSession>
  historicalFiles: SessionFileInfo[]
} => {
  const seenFiles = new Set<string>()
  const seenDirs = new Set<string>()
  const transcriptIndexes = new Map<string, number>()
  const files = sessionRootDirs()
    .flatMap(dir => listSessionFiles(dir, seenDirs))
    .filter(({ identity }) => {
      if (seenFiles.has(identity)) {
        return false
      }
      seenFiles.add(identity)
      return true
    })
  const historicalFiles = sinceMs === undefined ? [] : files.filter(file => Number(file.mtimeNs / 1_000_000n) < sinceMs)
  const recentFiles = files
    .filter(file => sinceMs === undefined || Number(file.mtimeNs / 1_000_000n) >= sinceMs)
    // Keep the fullest copy when a session appears in more than one configuration folder.
    .sort((a, b) => (a.size === b.size ? 0 : a.size > b.size ? -1 : 1))

  const copiesMerged: ParsedSession[] = []
  const parentsBySessionId = new Map<string, ParsedSession>()

  for (const file of recentFiles) {
    try {
      const parsed = readParsedSession(file)

      if (parsed.transcriptId !== null) {
        const index = transcriptIndexes.get(parsed.transcriptId)

        if (index !== undefined) {
          copiesMerged[index] = mergeTranscriptCopies(copiesMerged[index], parsed)
          continue
        }
        transcriptIndexes.set(parsed.transcriptId, copiesMerged.length)
      }

      copiesMerged.push(parsed)
    } catch {
      continue
    }
  }

  const parsedSessions = withoutCopiedRecords(copiesMerged)

  if (resolveParents) {
    for (const parsed of parsedSessions.filter(session => !session.isSubagent)) {
      if (parsed.fileStem && !parentsBySessionId.has(parsed.fileStem)) {
        parentsBySessionId.set(parsed.fileStem, parsed)
      }
    }

    for (const parsed of parsedSessions.filter(session => !session.isSubagent)) {
      if (parsed.sessionId && !parentsBySessionId.has(parsed.sessionId)) {
        parentsBySessionId.set(parsed.sessionId, parsed)
      }
    }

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

  return { parsedSessions, parentsBySessionId, historicalFiles }
}

const cwdAt = (parsed: ParsedSession, timestampMs: number): string | undefined => {
  const known = new Set(parsed.cwdTimeline.map(entry => entry.value))

  if (known.size === 1) {
    return known.values().next().value
  }

  for (let index = parsed.cwdTimeline.length - 1; index >= 0; index -= 1) {
    const entry = parsed.cwdTimeline[index]

    if (entry.hasValidTimestamp && entry.timestampMs <= timestampMs) {
      return entry.value
    }
  }

  return undefined
}

const projectScopeOf = (project: string | null | undefined): ProjectScope | undefined => {
  if (project === undefined || project === null || project === '') {
    return undefined
  }

  const path = project.replace(/^~(?=\/)/, homedir())

  return path.includes('/') || path === '.' || path === '..'
    ? { dir: resolveProjectDir(path) }
    : { name: projectNameOf(project) }
}

const encodeProjectFolder = (dirPath: string): string => dirPath.replace(/[^a-zA-Z0-9]/g, '-')

const projectLookupFor = (
  parsedSessions: ParsedSession[],
  parentsBySessionId: Map<string, ParsedSession>,
  scope: ProjectScope | undefined,
  historicalFiles: SessionFileInfo[],
): ((parsed: ParsedSession, event: TranscriptEvent) => ProjectInfo | undefined) => {
  const byCwd = new Map<string, ProjectInfo | undefined>()
  const byLogFolder = new Map<string, Map<string, ProjectInfo>>()
  const knownProjects = new Map<string, ProjectInfo>()

  const recordAlias = (folder: string, info: ProjectInfo & { dir: string }): void => {
    const known = byLogFolder.get(folder) ?? new Map<string, ProjectInfo>()
    known.set(info.dir, info)
    byLogFolder.set(folder, known)
    knownProjects.set(info.dir, info)
  }

  const fromCwd = (cwd: string): (ProjectInfo & { dir: string }) | undefined => {
    if (!byCwd.has(cwd)) {
      try {
        const dir = resolveProjectDir(cwd)
        byCwd.set(cwd, { dir, name: projectNameOf(basename(dir)) })
      } catch {
        byCwd.set(cwd, undefined)
      }
    }

    const cached = byCwd.get(cwd)
    return cached?.dir !== undefined ? { dir: cached.dir, name: cached.name } : undefined
  }

  for (const parsed of parsedSessions) {
    for (const { value } of parsed.cwdTimeline) {
      const info = fromCwd(value)

      if (info !== undefined) {
        recordAlias(parsed.project, info)
      }
    }
  }

  // Learn the folder of a recent legacy transcript from old transcripts in
  // that same folder, even when their usage is outside the spend window.
  const unresolvedFolders = new Set(
    parsedSessions
      .filter(parsed => parsed.cwdTimeline.length === 0 && parsed.events.length > 0 && !byLogFolder.has(parsed.project))
      .map(parsed => parsed.project),
  )
  for (const file of historicalFiles) {
    const folder = sessionProjectFolderOf(file.path)
    if (!unresolvedFolders.has(folder)) continue
    try {
      const parsed = readParsedSession(file)
      for (const { value } of parsed.cwdTimeline) {
        const info = fromCwd(value)
        if (info !== undefined) recordAlias(folder, info)
      }
    } catch {
      // The older log may have been removed or may be unreadable.
    }
  }

  // An explicit path supplies evidence even when every older log lacks cwd.
  if (scope?.dir !== undefined && !knownProjects.has(scope.dir)) {
    knownProjects.set(scope.dir, { dir: scope.dir, name: projectNameOf(basename(scope.dir)) })
  }

  if (parsedSessions.some(parsed => parsed.events.some(event => event.cwd === null))) {
    for (const info of knownProjects.values()) {
      if (info.dir === undefined) continue
      const dirInfo = { dir: info.dir, name: info.name }
      for (const path of [info.dir, ...worktreeDirsOf(info.dir)]) {
        recordAlias(encodeProjectFolder(path), dirInfo)

        try {
          recordAlias(encodeProjectFolder(realpathSync(path)), dirInfo)
        } catch {
          // A registered worktree may no longer exist on disk.
        }
      }
    }
  }

  return (parsed, event) => {
    const cwd = event.cwd ?? cwdAt(parsed, event.timestampMs)

    if (cwd !== undefined && cwd !== null) {
      return fromCwd(cwd)
    }

    if (parsed.cwdTimeline.length === 0 && parsed.parentSessionId !== null) {
      const parent = parentsBySessionId.get(parsed.parentSessionId)
      const parentCwd = parent === undefined ? undefined : cwdAt(parent, event.timestampMs)

      if (parentCwd !== undefined) {
        return fromCwd(parentCwd)
      }
    }

    // Old logs sometimes omit cwd. An unambiguous log-folder mapping can be
    // learned from other recorded cwd values; the encoded name is otherwise
    // kept only as a label because its path separators cannot be recovered.
    const known = byLogFolder.get(parsed.project)

    return known?.size === 1 ? known.values().next().value : { name: parsed.project }
  }
}

const matchesProject = (info: ProjectInfo | undefined, scope: ProjectScope | undefined): boolean =>
  scope === undefined || (scope.dir !== undefined ? info?.dir === scope.dir : info?.name === scope.name)

const formatByModel = (byModelRaw: Record<string, ModelSpendBucket>): Record<string, ModelSpendBucket> =>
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

export const summarizeSpend = ({
  days,
  documentId,
  project,
  includeCalendarWeek = false,
}: SummarizeSpendOptions = {}): SpendSummary => {
  const safeDays = typeof days === 'number' && Number.isFinite(days) && days > 0 ? days : 7
  const applyDaysFilter = documentId === undefined || (days !== undefined && days !== null)

  try {
    const nowMs = Date.now()
    const sinceMs = applyDaysFilter ? nowMs - safeDays * MS_PER_DAY : undefined
    const now = new Date(nowMs)
    // CodeBurn's named weekly period starts at local midnight seven dates
    // back. Keep our rolling period as the primary estimate.
    const calendarWeekSinceMs =
      includeCalendarWeek && documentId === undefined && safeDays === 7
        ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7).getTime()
        : undefined
    const scanSinceMs =
      calendarWeekSinceMs !== undefined && sinceMs !== undefined
        ? Math.min(sinceMs, calendarWeekSinceMs)
        : sinceMs
    const { parsedSessions, parentsBySessionId, historicalFiles } = loadParsedSessions(scanSinceMs, {
      resolveParents: true,
    })
    const scope = projectScopeOf(project)
    const projectOf =
      documentId === undefined || scope !== undefined
        ? projectLookupFor(parsedSessions, parentsBySessionId, scope, historicalFiles)
        : undefined

    let totalUsd = 0
    let calendarWeekUsd = 0
    let unattributedUsd = 0
    let unknownProjectUsd = 0
    let pricedInputTokens = 0
    let pricedCacheReadTokens = 0
    let pricedCacheWriteTokens = 0
    let unpricedTokens = 0
    const unpricedModelsSet = new Set<string>()
    let sessions = 0
    const byModelRaw: Record<string, ModelSpendBucket> = {}
    const projects = new Set<string>()

    for (const parsed of parsedSessions) {
      let contributed = false
      const parent = parsed.parentSessionId !== null ? parentsBySessionId.get(parsed.parentSessionId) : undefined

      for (const event of parsed.events.flatMap(billedEventsOf)) {
        const inRollingWindow = sinceMs === undefined || (event.timestampMs >= sinceMs && event.timestampMs <= nowMs)
        const inCalendarWeek =
          calendarWeekSinceMs !== undefined && event.timestampMs >= calendarWeekSinceMs && event.timestampMs <= nowMs
        if (!inRollingWindow && !inCalendarWeek) {
          continue
        }

        const projectInfo = projectOf?.(parsed, event)
        if (inRollingWindow && projectInfo?.dir !== undefined) projects.add(projectInfo.name)
        if (!matchesProject(projectInfo, scope)) {
          continue
        }

        const docId =
          event.docId !== null ? event.docId : parent !== undefined ? resolveParentDocId(parent, event.timestampMs) : null

        if (documentId !== undefined && docId !== documentId) {
          continue
        }

        const usd = event.pricing === null ? 0 : computeEventCost(event).usd
        if (inCalendarWeek) {
          calendarWeekUsd += usd
        }
        if (!inRollingWindow) {
          continue
        }

        contributed = true
        if (event.pricing !== null) {
          const cacheWriteTokens = event.cacheWrite5m + event.cacheWrite1h

          totalUsd += usd
          if (documentId === undefined && projectInfo?.dir === undefined) unknownProjectUsd += usd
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
      ...(documentId === undefined
        ? {
            projects: [...projects].sort(),
            unknownProjectUsd: round4(unknownProjectUsd),
            from: new Date(sinceMs ?? nowMs - safeDays * MS_PER_DAY).toISOString(),
            to: new Date(nowMs).toISOString(),
          }
        : {}),
      ...(calendarWeekSinceMs === undefined
        ? {}
        : {
            calendarWeekUsd: round4(calendarWeekUsd),
            calendarWeekFrom: new Date(calendarWeekSinceMs).toISOString(),
          }),
    }
  } catch {
    return emptySummary(safeDays)
  }
}

export const auditSpend = ({ days = 7, limit = 10, project }: AuditSpendOptions = {}): SpendAudit => {
  const safeDays = typeof days === 'number' && Number.isFinite(days) && days > 0 ? days : 7
  const safeLimit = typeof limit === 'number' && Number.isFinite(limit) && limit >= 0 ? Math.floor(limit) : 10

  try {
    const nowMs = Date.now()
    const sinceMs = nowMs - safeDays * MS_PER_DAY
    const { parsedSessions, parentsBySessionId, historicalFiles } = loadParsedSessions(sinceMs, { resolveParents: true })
    const scope = projectScopeOf(project)
    const projectOf = projectLookupFor(parsedSessions, parentsBySessionId, scope, historicalFiles)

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
    let idleRewrite1hCount = 0
    let idleRewrite1hUsd = 0
    let unpricedTokens = 0
    const unpricedModelsSet = new Set<string>()
    let sessions = 0
    const byModelRaw: Record<string, ModelSpendBucket> = {}
    const byBucketRaw: RawBucketTotals = { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0 }
    const sessionSummaries: SessionSpendSummary[] = []

    for (const parsed of parsedSessions) {
      const orderedEvents = parsed.events.flatMap(billedEventsOf).sort((a, b) => a.timestampMs - b.timestampMs)
      let prevTimestampMs: number | null = null
      let contributed = false
      let sessionUsd = 0
      let sessionTurns = 0
      let maxContextTokens = 0
      let sessionOver200kTurns = 0
      const sessionModels = new Set<string>()
      const sessionProjects = new Set<string>()

      for (const event of orderedEvents) {
        const hadPrevTimestamp = prevTimestampMs
        const gapMs = event.hasValidTimestamp && hadPrevTimestamp !== null ? event.timestampMs - hadPrevTimestamp : 0

        if (event.hasValidTimestamp && !event.isAdditionalIteration) {
          prevTimestampMs = event.timestampMs
        }

        if (event.timestampMs < sinceMs || event.timestampMs > nowMs) {
          continue
        }

        const projectInfo = projectOf(parsed, event)

        if (!matchesProject(projectInfo, scope)) {
          continue
        }

        contributed = true
        if (!event.isAdditionalIteration) {
          sessionTurns += 1
        }
        sessionProjects.add(projectInfo?.name ?? parsed.project)

        const cost = computeEventCost(event)

        if (!event.isAdditionalIteration && cost.promptTokens > maxContextTokens) {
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
          if (cost.webSearchUsd > 0) byBucketRaw.webSearch = (byBucketRaw.webSearch ?? 0) + cost.webSearchUsd

          if (!event.isAdditionalIteration && cost.isLongContext) {
            over200kTurns += 1
            over200kUsd += cost.usd
            sessionOver200kTurns += 1
          }

          if (
            !event.isAdditionalIteration &&
            event.hasValidTimestamp &&
            hadPrevTimestamp !== null &&
            cacheWriteUsd > IDLE_REWRITE_MIN_USD
          ) {
            if (event.cacheWrite1h > 0 && event.cacheWrite5m === 0) {
              if (gapMs > IDLE_GAP_1H_MS) {
                idleRewrite1hCount += 1
                idleRewrite1hUsd += cacheWriteUsd
              }
            } else if (gapMs > IDLE_GAP_5M_MS) {
              idleRewriteCount += 1
              idleRewriteUsd += cacheWriteUsd
            }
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
          project: [...sessionProjects].sort().join(', '),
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
    const totalCacheWriteUsd = byBucketRaw.cacheWrite5m + byBucketRaw.cacheWrite1h
    const detectedCacheTtl: SpendAudit['detectedCacheTtl'] =
      totalCacheWriteUsd === 0
        ? null
        : byBucketRaw.cacheWrite1h === 0 || byBucketRaw.cacheWrite5m / totalCacheWriteUsd >= 0.9
          ? '5m'
          : byBucketRaw.cacheWrite5m === 0 || byBucketRaw.cacheWrite1h / totalCacheWriteUsd >= 0.9
            ? '1h'
            : 'mixed'

    return {
      days: safeDays,
      from: new Date(sinceMs).toISOString(),
      to: new Date(nowMs).toISOString(),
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
        ...(byBucketRaw.webSearch === undefined ? {} : { webSearch: round4(byBucketRaw.webSearch) }),
      },
      over200kTurns,
      over200kUsd: round4(over200kUsd),
      subagentSessions,
      subagentUsd: round4(subagentUsd),
      idleRewriteCount,
      idleRewriteUsd: round4(idleRewriteUsd),
      idleRewrite1hCount,
      idleRewrite1hUsd: round4(idleRewrite1hUsd),
      detectedCacheTtl,
      unpricedTokens,
      unpricedModels: [...unpricedModelsSet].sort(),
      topSessions,
    }
  } catch {
    return emptyAudit(safeDays)
  }
}

export const readCurrentSessionHealth = ({
  cwd = process.cwd(),
  maxAgeMs = DEFAULT_CURRENT_MAX_AGE_MS,
}: CurrentSessionHealthOptions = {}): CurrentSessionHealth | undefined => {
  try {
    if (typeof cwd !== 'string' || cwd.trim() === '') {
      return undefined
    }

    const safeMaxAgeMs =
      typeof maxAgeMs === 'number' && Number.isFinite(maxAgeMs) && maxAgeMs >= 0
        ? maxAgeMs
        : DEFAULT_CURRENT_MAX_AGE_MS
    const sinceMs = Date.now() - safeMaxAgeMs

    const candidateFolders = new Set<string>()
    const resolvedCwd = resolve(cwd)
    candidateFolders.add(encodeProjectFolder(cwd))
    candidateFolders.add(encodeProjectFolder(resolvedCwd))
    try {
      candidateFolders.add(encodeProjectFolder(realpathSync(resolvedCwd)))
    } catch {
      // cwd may not exist on disk in synthetic tests
    }

    const seenPaths = new Set<string>()
    const candidates: SessionFileRef[] = []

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
      let parsed: ParsedSession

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

      for (const event of orderedEvents.flatMap(billedEventsOf)) {
        totalUsd += computeEventCost(event).usd
      }

      let modelEvent: TranscriptEvent | null = null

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

      let cacheTtl: '5m' | '1h' | undefined

      for (let index = orderedEvents.length - 1; index >= 0; index -= 1) {
        const candidateEvent = orderedEvents[index]

        if (candidateEvent.cacheWrite1h > 0 || candidateEvent.cacheWrite5m > 0) {
          cacheTtl = candidateEvent.cacheWrite1h > 0 && candidateEvent.cacheWrite5m === 0 ? '1h' : '5m'
          break
        }
      }

      return {
        sessionId: parsed.sessionId ?? parsed.fileStem,
        contextTokens,
        totalUsd: round4(totalUsd),
        turns: parsed.events.length,
        model: modelEvent?.model ?? null,
        family: modelEvent?.pricing?.family ?? resolveModelFamilyFromEnv(modelEvent?.model),
        ...(cacheTtl === undefined ? {} : { cacheTtl }),
        isEstimate: true,
      }
    }

    return undefined
  } catch {
    return undefined
  }
}
