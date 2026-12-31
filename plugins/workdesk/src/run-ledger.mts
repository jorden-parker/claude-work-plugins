// Read-only run ledger reader for Agent Graph checkpoints.
// Reads atomic JSON checkpoints from ~/.local/share/workdesk/runs/*.json
// (or WORKDESK_RUNS_DIR / XDG_DATA_HOME) and whitelist-sanitizes ONLY
// display-safe fields so env, secrets, prompts, and raw state never leak.

import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'

import type { LiveAgentEvent } from './claude-driver.mjs'

export const RUN_ID_PATTERN = /^[A-Za-z0-9._-]{1,120}$/

const MAX_STRING_LEN = 240
const MAX_TITLE_LEN = 320
const MAX_EVENT_SUMMARY_LEN = 16000
const MAX_EVENTS = 300
const MAX_AGENTS = 32
const MAX_LOOP_ENTRIES = 64
const DEFAULT_FLUSH_THROTTLE_MS = 150

const VALID_EVENT_KINDS = new Set([
  'node_start',
  'tool',
  'text',
  'check',
  'pause',
  'node_end',
  'error',
] as const)

const SECRET_TEXT_PATTERN =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|xox[baprs]-[A-Za-z0-9-]{8,}|(?:AKIA|ASIA)[A-Z0-9]{12,}|eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,})\b/gi
const SECRET_ASSIGNMENT_PATTERN =
  /\b((?:[A-Za-z0-9_-]+[_-])?(?:token|api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|password|passwd|secret)(?:[_-][A-Za-z0-9_-]+)*)(\s*[:=]\s*)(['"]?)([^\s'"&;,]+)\3/gi
const BEARER_PATTERN = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{4,}/gi

export interface PauseChoiceSummary {
  key: string
  label: string
}

export interface PauseReasonObject {
  code?: string
  message: string
  choices?: PauseChoiceSummary[]
}

export type PauseReasonSummary = string | PauseReasonObject

export interface AgentCostSummary {
  usd: number
  turns: number
  cacheHitRate?: number
  model?: string
}

export interface RunTelemetrySummary {
  cacheHitRate: number | null
  totalTurns: number
  byAgent: Record<string, AgentCostSummary>
  errorSignatures?: Record<string, number>
  loopCapHits?: Record<string, number>
}

export type RunActivityEventKind =
  | 'node_start'
  | 'tool'
  | 'text'
  | 'check'
  | 'pause'
  | 'node_end'
  | 'error'

export interface RunActivityEvent {
  seq: number
  ts: string
  node: string
  kind: RunActivityEventKind
  tool?: string
  summary: string
  turn?: number
  usd?: number
  model?: string
}

export interface RunSummary {
  runId: string
  graphName: string
  title: string | null
  docId: string | null
  planPath: string | null
  status: string
  pid?: number | null
  currentNode: string | null
  supersteps: number
  totalUsd: number
  maxRunUsd: number | null
  startedAt: string | null
  updatedAt: string
  pauseReason: PauseReasonSummary | null
  telemetry: RunTelemetrySummary
  loopCounts: Record<string, number>
  events: RunActivityEvent[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const applySecretRedactions = (value: string): string =>
  value
    .replace(SECRET_TEXT_PATTERN, '[REDACTED]')
    .replace(SECRET_ASSIGNMENT_PATTERN, '$1$2$3[REDACTED]$3')
    .replace(BEARER_PATTERN, '$1[REDACTED]')

export const redactRunText = (value: string): string =>
  applySecretRedactions(value.replace(/[\p{Cc}\p{Cf}]+/gu, ' '))
    .replace(/\s+/g, ' ')
    .trim()

const redactRunSummaryText = (value: string): string =>
  applySecretRedactions(
    value
      .replace(/\r\n?/g, '\n')
      .replace(/(?:(?![\n\t])[\p{Cc}\p{Cf}])+/gu, ' '),
  )
    .replace(/\n{3,}/g, '\n\n')
    .trim()

const balanceTruncatedMarkdown = (text: string): string => {
  let balanced = text
  const fenceMatches = balanced.match(/```/g)
  if (fenceMatches !== null && fenceMatches.length % 2 === 1) {
    return `${balanced}\n\`\`\``
  }
  const lines = balanced.split('\n')
  const lastLine = lines[lines.length - 1] ?? ''
  // Strip inline code pairs on the last line before counting unmatched bold markers.
  const withoutCode = lastLine.replace(/`[^`]*`/g, '')
  const boldMatches = withoutCode.match(/\*\*/g)
  if (boldMatches !== null && boldMatches.length % 2 === 1) {
    const lastBoldIdx = lastLine.lastIndexOf('**')
    if (lastBoldIdx !== -1) {
      lines[lines.length - 1] = `${lastLine.slice(0, lastBoldIdx)}${lastLine.slice(lastBoldIdx + 2)}`
      balanced = lines.join('\n')
    }
  }
  return balanced
}

const sanitizeText = (value: unknown, maxLen = MAX_STRING_LEN, preserveNewlines = false): string | null => {
  if (typeof value !== 'string') return null
  const cleaned = preserveNewlines ? redactRunSummaryText(value) : redactRunText(value)
  if (cleaned === '') return null
  if (cleaned.length <= maxLen) return cleaned
  const sliced = `${cleaned.slice(0, maxLen - 3).trimEnd()}...`
  return preserveNewlines ? balanceTruncatedMarkdown(sliced) : sliced
}

export const sanitizeActivityTitle = (value: unknown): string | null => sanitizeText(value, MAX_TITLE_LEN)

const nonNegativeNumber = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback

const nonNegativeNumberOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null

const nonNegativeInt = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback

export const isValidRunId = (runId: unknown): runId is string =>
  typeof runId === 'string' &&
  runId !== '.' &&
  runId !== '..' &&
  RUN_ID_PATTERN.test(runId)

export const runsDirOf = (env: NodeJS.ProcessEnv = process.env): string => {
  const override = (env.WORKDESK_RUNS_DIR ?? '').trim()
  if (override !== '') {
    return resolve(override)
  }
  const xdgDataHome = (env.XDG_DATA_HOME ?? '').trim()
  const baseDataDir = xdgDataHome !== '' ? resolve(xdgDataHome) : join(homedir(), '.local', 'share')
  return join(baseDataDir, 'workdesk', 'runs')
}

const sanitizeNumericMap = (raw: unknown, maxEntries = MAX_LOOP_ENTRIES): Record<string, number> => {
  const out: Record<string, number> = Object.create(null) as Record<string, number>
  if (!isRecord(raw)) return {}
  let count = 0
  for (const [k, v] of Object.entries(raw)) {
    if (count >= maxEntries) break
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue
    const key = sanitizeText(k, 80)
    if (key === null) continue
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      out[key] = v
      count += 1
    }
  }
  return { ...out }
}

const sanitizePauseReason = (raw: unknown): PauseReasonSummary | null => {
  if (raw === null || raw === undefined) return null
  if (typeof raw === 'string') {
    return sanitizeText(raw, 4000, true)
  }
  if (!isRecord(raw)) return null

  const message =
    sanitizeText(raw.message, 4000, true) ??
    sanitizeText(raw.reason, 4000, true) ??
    sanitizeText(raw.summary, 4000, true) ??
    sanitizeText(raw.code, 120)
  if (message === null) return null

  const code = sanitizeText(raw.code, 80) ?? undefined
  let choices: PauseChoiceSummary[] | undefined
  if (Array.isArray(raw.choices)) {
    const parsedChoices: PauseChoiceSummary[] = []
    for (const entry of raw.choices.slice(0, 8)) {
      if (typeof entry === 'string') {
        const label = sanitizeText(entry, 120)
        if (label !== null) {
          parsedChoices.push({ key: String(parsedChoices.length + 1), label })
        }
      } else if (isRecord(entry)) {
        const key = sanitizeText(entry.key, 24)
        const label = sanitizeText(entry.label ?? entry.description, 120)
        if (key !== null && label !== null) {
          parsedChoices.push({ key, label })
        }
      }
    }
    if (parsedChoices.length > 0) {
      choices = parsedChoices
    }
  }

  return {
    ...(code !== undefined ? { code } : {}),
    message,
    ...(choices !== undefined ? { choices } : {}),
  }
}

const sanitizeAgentRecord = (raw: unknown): AgentCostSummary | null => {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return { usd: raw, turns: 0 }
  }
  if (!isRecord(raw)) return null
  const usd = nonNegativeNumber(raw.usd ?? raw.totalUsd ?? raw.costUsd, 0)
  const turns = nonNegativeInt(raw.turns ?? raw.turnCount, 0)
  const cacheHitRate = nonNegativeNumberOrNull(raw.cacheHitRate)
  const model = sanitizeText(raw.model, 80)

  return {
    usd,
    turns,
    ...(cacheHitRate !== null ? { cacheHitRate } : {}),
    ...(model !== null ? { model } : {}),
  }
}

const sanitizeTelemetry = (raw: unknown): RunTelemetrySummary => {
  if (!isRecord(raw)) {
    return { cacheHitRate: null, totalTurns: 0, byAgent: {} }
  }

  const rawAgents = isRecord(raw.byAgent)
    ? raw.byAgent
    : isRecord(raw.agents)
      ? raw.agents
      : isRecord(raw.nodes)
        ? raw.nodes
        : null

  const byAgent: Record<string, AgentCostSummary> = {}
  let derivedTurns = 0
  if (rawAgents !== null) {
    let count = 0
    for (const [agentKey, agentValue] of Object.entries(rawAgents)) {
      if (count >= MAX_AGENTS) break
      if (agentKey === '__proto__' || agentKey === 'constructor' || agentKey === 'prototype') continue
      const safeKey = sanitizeText(agentKey, 64)
      if (safeKey === null) continue
      const entry = sanitizeAgentRecord(agentValue)
      if (entry === null) continue
      byAgent[safeKey] = entry
      derivedTurns += entry.turns
      count += 1
    }
  }

  let cacheHitRate = nonNegativeNumberOrNull(raw.cacheHitRate)
  if (cacheHitRate === null) {
    const cacheRead = nonNegativeNumber(raw.cacheReadTokens ?? raw.cacheRead, 0)
    const promptTokens = nonNegativeNumber(raw.promptTokens, 0)
    const input = nonNegativeNumber(raw.inputTokens ?? raw.input, 0)
    const cacheWrite = nonNegativeNumber(raw.cacheWriteTokens ?? raw.cacheWrite5m, 0)
    const denom = promptTokens > 0 ? promptTokens : cacheRead + input + cacheWrite
    if (denom > 0) {
      cacheHitRate = cacheRead / denom
    }
  }

  const totalTurns = nonNegativeInt(raw.totalTurns ?? raw.turns, derivedTurns)
  const errorSignatures = isRecord(raw.errorSignatures) ? sanitizeNumericMap(raw.errorSignatures) : undefined
  const loopCapHits = isRecord(raw.loopCapHits) ? sanitizeNumericMap(raw.loopCapHits) : undefined

  return {
    cacheHitRate,
    totalTurns,
    byAgent,
    ...(errorSignatures !== undefined && Object.keys(errorSignatures).length > 0 ? { errorSignatures } : {}),
    ...(loopCapHits !== undefined && Object.keys(loopCapHits).length > 0 ? { loopCapHits } : {}),
  }
}

const sanitizeUpdatedAt = (raw: unknown, fallbackIso: string): string => {
  if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Date.parse(raw))) {
    return raw.trim()
  }
  return fallbackIso
}

const sanitizeOptionalIso = (raw: unknown): string | null => {
  if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Date.parse(raw))) {
    return raw.trim()
  }
  return null
}

const isValidEventKind = (value: unknown): value is RunActivityEventKind =>
  typeof value === 'string' && (VALID_EVENT_KINDS as ReadonlySet<string>).has(value)

export const sanitizeActivityEvent = (
  raw: unknown,
  fallbackSeq: number,
  fallbackIso: string,
): RunActivityEvent | undefined => {
  if (!isRecord(raw)) return undefined
  if (!isValidEventKind(raw.kind)) return undefined

  const summary = sanitizeText(raw.summary, MAX_EVENT_SUMMARY_LEN, true)
  if (summary === null) return undefined

  const seq =
    typeof raw.seq === 'number' && Number.isFinite(raw.seq) && raw.seq >= 0
      ? Math.floor(raw.seq)
      : fallbackSeq
  const ts = sanitizeOptionalIso(raw.ts) ?? fallbackIso
  const node = sanitizeText(raw.node, 80) ?? 'unknown'
  const tool = sanitizeText(raw.tool, 64) ?? undefined
  const turn =
    typeof raw.turn === 'number' && Number.isFinite(raw.turn) && raw.turn >= 0
      ? Math.floor(raw.turn)
      : undefined
  const usd =
    typeof raw.usd === 'number' && Number.isFinite(raw.usd) && raw.usd >= 0
      ? raw.usd
      : undefined
  const model = sanitizeText(raw.model, 80) ?? undefined

  return {
    seq,
    ts,
    node,
    kind: raw.kind,
    ...(tool !== undefined ? { tool } : {}),
    summary,
    ...(turn !== undefined ? { turn } : {}),
    ...(usd !== undefined ? { usd } : {}),
    ...(model !== undefined ? { model } : {}),
  }
}

export const sanitizeActivityEvents = (
  raw: unknown,
  fallbackIso: string = new Date(0).toISOString(),
): RunActivityEvent[] => {
  if (!Array.isArray(raw)) return []
  const cleaned: RunActivityEvent[] = []
  for (let i = 0; i < raw.length; i += 1) {
    const evt = sanitizeActivityEvent(raw[i], i + 1, fallbackIso)
    if (evt !== undefined) {
      cleaned.push(evt)
    }
  }
  return cleaned.length <= MAX_EVENTS ? cleaned : cleaned.slice(-MAX_EVENTS)
}

export const appendActivityEvent = (
  events: RunActivityEvent[],
  input: Omit<RunActivityEvent, 'seq' | 'ts'> & { ts?: string },
): RunActivityEvent[] => {
  const nextSeq = (events.at(-1)?.seq ?? 0) + 1
  const ts = sanitizeOptionalIso(input.ts) ?? new Date().toISOString()
  const sanitized = sanitizeActivityEvent({ ...input, seq: nextSeq, ts }, nextSeq, ts)
  if (sanitized === undefined) return events
  const next = [...events, sanitized]
  return next.length <= MAX_EVENTS ? next : next.slice(-MAX_EVENTS)
}

const extractDocId = (raw: Record<string, unknown>): string | null => {
  const direct = sanitizeText(raw.docId, 120)
  if (direct !== null && isValidRunId(direct)) {
    return direct
  }
  // Fallback only to raw.state.docId if top-level docId was omitted, without touching any other raw.state fields.
  if (isRecord(raw.state)) {
    const nested = sanitizeText(raw.state.docId, 120)
    if (nested !== null && isValidRunId(nested)) {
      return nested
    }
  }
  return null
}

const STALE_LEGACY_RUNNING_MS = 10 * 60_000

const isProcessAlive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code
    return code === 'EPERM'
  }
}

const sanitizeRunCheckpoint = (
  raw: unknown,
  fallbackRunId: string,
  fallbackUpdatedAt: string,
  fileMtimeMs?: number,
): RunSummary | undefined => {
  if (!isRecord(raw)) return undefined

  const rawRunId = sanitizeText(raw.runId, 120)
  const runId = rawRunId !== null && isValidRunId(rawRunId) ? rawRunId : fallbackRunId
  if (!isValidRunId(runId)) return undefined

  const graphName = sanitizeText(raw.graphName, 80) ?? 'agent-graph'
  const title = sanitizeActivityTitle(raw.title)
  const docId = extractDocId(raw)
  const planPath = sanitizeText(raw.planPath, 512)
  let status = sanitizeText(raw.status, 48) ?? 'unknown'
  const pid =
    typeof raw.pid === 'number' && Number.isInteger(raw.pid) && raw.pid > 0 ? raw.pid : null
  const currentNode = sanitizeText(raw.currentNode, 80)
  const supersteps = nonNegativeInt(raw.supersteps, 0)
  const totalUsd = nonNegativeNumber(raw.totalUsd, 0)
  const maxRunUsd = nonNegativeNumberOrNull(raw.maxRunUsd)
  const startedAt = sanitizeOptionalIso(raw.startedAt)
  const updatedAt = sanitizeUpdatedAt(raw.updatedAt, fallbackUpdatedAt)
  let pauseReason = sanitizePauseReason(raw.pauseReason)
  const telemetry = sanitizeTelemetry(raw.telemetry)
  const loopCounts = sanitizeNumericMap(raw.loopCounts)
  const events = sanitizeActivityEvents(raw.events, updatedAt)

  if (status.toLowerCase() === 'running') {
    const deadByPid = pid !== null && !isProcessAlive(pid)
    const staleLegacy =
      pid === null &&
      typeof fileMtimeMs === 'number' &&
      Number.isFinite(fileMtimeMs) &&
      Date.now() - fileMtimeMs > STALE_LEGACY_RUNNING_MS
    if (deadByPid || staleLegacy) {
      status = 'aborted'
      if (pauseReason === null) {
        pauseReason = {
          message: 'Process exited before completing (interrupted or stopped).',
          choices: [],
        }
      }
    }
  }

  return {
    runId,
    graphName,
    title,
    docId,
    planPath,
    status,
    ...(pid !== null ? { pid } : {}),
    currentNode,
    supersteps,
    totalUsd,
    maxRunUsd,
    startedAt,
    updatedAt,
    pauseReason,
    telemetry,
    loopCounts,
    events,
  }
}

const readCheckpointFile = (runsDir: string, runsDirReal: string, fileName: string): RunSummary | undefined => {
  if (!fileName.endsWith('.json')) return undefined
  const runIdFromName = fileName.slice(0, -'.json'.length)
  if (!isValidRunId(runIdFromName)) return undefined

  const filePath = join(runsDir, fileName)
  let stat
  try {
    stat = lstatSync(filePath)
  } catch {
    return undefined
  }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    return undefined
  }

  let realFile: string
  try {
    realFile = realpathSync(filePath)
  } catch {
    return undefined
  }
  if (!realFile.startsWith(`${runsDirReal}${sep}`)) {
    return undefined
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return undefined
  }

  return sanitizeRunCheckpoint(parsed, runIdFromName, stat.mtime.toISOString(), stat.mtimeMs)
}

const compareRunsNewestFirst = (a: RunSummary, b: RunSummary): number => {
  const timeA = Date.parse(a.updatedAt)
  const timeB = Date.parse(b.updatedAt)
  if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) {
    return timeB - timeA
  }
  const strCmp = b.updatedAt.localeCompare(a.updatedAt)
  if (strCmp !== 0) return strCmp
  return b.runId.localeCompare(a.runId)
}

export const listRunSummaries = (env: NodeJS.ProcessEnv = process.env): RunSummary[] => {
  const runsDir = runsDirOf(env)
  let runsDirReal: string
  try {
    const dirStat = lstatSync(runsDir)
    if (!dirStat.isDirectory()) return []
    runsDirReal = realpathSync(runsDir)
  } catch {
    return []
  }

  let entries: string[]
  try {
    entries = readdirSync(runsDir)
  } catch {
    return []
  }

  const runs: RunSummary[] = []
  for (const entry of entries) {
    const summary = readCheckpointFile(runsDir, runsDirReal, entry)
    if (summary !== undefined) {
      runs.push(summary)
    }
  }

  return runs.sort(compareRunsNewestFirst)
}

export const readRunSummary = (
  runId: string,
  env: NodeJS.ProcessEnv = process.env,
): RunSummary | undefined => {
  if (!isValidRunId(runId)) return undefined
  const runsDir = runsDirOf(env)
  let runsDirReal: string
  try {
    const dirStat = lstatSync(runsDir)
    if (!dirStat.isDirectory()) return undefined
    runsDirReal = realpathSync(runsDir)
  } catch {
    return undefined
  }
  return readCheckpointFile(runsDir, runsDirReal, `${runId}.json`)
}

const isWorkdeskRunnerProcess = (pid: number): boolean => {
  if (!isProcessAlive(pid)) return false
  try {
    const res = spawnSync('ps', ['-p', String(pid), '-o', 'command='], {
      encoding: 'utf8',
      timeout: 2000,
    })
    const cmd = (res.stdout ?? '').trim()
    if (/\bserve\b/.test(cmd)) return false
    return cmd.includes('workdesk.mjs') || /\bworkdesk\b/.test(cmd)
  } catch {
    return false
  }
}

export const abortRunById = (
  runId: string,
  env: NodeJS.ProcessEnv = process.env,
  reason = 'Stopped from Workdesk web app.',
): { found: boolean; signaled: boolean; run?: RunSummary } => {
  if (!isValidRunId(runId)) return { found: false, signaled: false }
  const runsDir = runsDirOf(env)
  let runsDirReal: string
  try {
    const dirStat = lstatSync(runsDir)
    if (!dirStat.isDirectory()) return { found: false, signaled: false }
    runsDirReal = realpathSync(runsDir)
  } catch {
    return { found: false, signaled: false }
  }

  const filePath = join(runsDir, `${runId}.json`)
  let stat
  try {
    stat = lstatSync(filePath)
  } catch {
    return { found: false, signaled: false }
  }
  if (!stat.isFile() || stat.isSymbolicLink()) return { found: false, signaled: false }

  let realFile: string
  try {
    realFile = realpathSync(filePath)
  } catch {
    return { found: false, signaled: false }
  }
  if (!realFile.startsWith(`${runsDirReal}${sep}`)) return { found: false, signaled: false }

  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return { found: false, signaled: false }
  }
  if (!isRecord(parsed)) return { found: false, signaled: false }

  if (parsed.status !== 'running') {
    const existing = readCheckpointFile(runsDir, runsDirReal, `${runId}.json`)
    return { found: true, signaled: false, run: existing }
  }

  let signaled = false
  const rawPid = typeof parsed.pid === 'number' && Number.isInteger(parsed.pid) && parsed.pid > 0 ? parsed.pid : null
  if (rawPid !== null && rawPid !== process.pid && isWorkdeskRunnerProcess(rawPid)) {
    try {
      process.kill(rawPid, 'SIGTERM')
      signaled = true
    } catch {
      signaled = false
    }
  }

  const updated = {
    ...parsed,
    status: 'aborted',
    updatedAt: new Date().toISOString(),
    pauseReason: { message: reason, choices: [] },
  }
  const temp = join(runsDir, `.${runId}.${process.pid}.${randomUUID()}.tmp`)
  try {
    writeFileSync(temp, `${JSON.stringify(updated, null, 2)}\n`, { flag: 'wx', mode: 0o600 })
    renameSync(temp, filePath)
    chmodSync(filePath, 0o600)
  } finally {
    try {
      rmSync(temp, { force: true })
    } catch {
      // Ignore temp cleanup failure.
    }
  }

  const refreshed = readCheckpointFile(runsDir, runsDirReal, `${runId}.json`)
  return { found: true, signaled, run: refreshed }
}

const matchesDocId = (run: RunSummary, docId: string): boolean => {
  if (run.docId !== null) {
    return run.docId === docId
  }
  if (run.planPath !== null) {
    return basename(run.planPath, '.md') === docId
  }
  return false
}

export const findLatestRunForDoc = (
  docId: string,
  env: NodeJS.ProcessEnv = process.env,
): RunSummary | undefined => {
  if (!isValidRunId(docId)) return undefined
  return listRunSummaries(env).find(run => matchesDocId(run, docId))
}

export const formatLiveTickerLine = (node: string, evt: LiveAgentEvent): string | null => {
  const safeNode = sanitizeText(node, 48) ?? 'AGENT'
  if (evt.type === 'tool_use') {
    const summary = sanitizeText(evt.summary || evt.toolName, 180) ?? evt.toolName
    return `  ▸ [${safeNode} · t${evt.turnIndex}] ${summary}`
  }
  if (evt.type === 'tool_result') {
    const compact = evt.summary
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean)
      .slice(0, 3)
      .join(' · ')
    const summary = sanitizeText(compact || (evt.isError ? 'error' : 'ok'), 160) ?? (evt.isError ? 'error' : 'ok')
    const mark = evt.isError ? '✗' : '✓'
    return `    ${mark} [${safeNode} · t${evt.turnIndex}] ${summary}`
  }
  if (evt.type === 'text') {
    const trimmed = evt.preview.trim()
    if (trimmed === '' || trimmed.startsWith('```workdesk-result') || trimmed.startsWith('{')) {
      return null
    }
    const firstLine = trimmed.split(/\r?\n/).map(l => l.trim()).find(Boolean) ?? ''
    if (firstLine === '' || firstLine.startsWith('```')) return null
    const summary = sanitizeText(firstLine, 160)
    return summary ? `  · [${safeNode} · t${evt.turnIndex}] ${summary}` : null
  }
  if (evt.type === 'init') {
    const model = sanitizeText(evt.model, 48) ?? 'claude'
    const toolWord = evt.tools.length === 1 ? 'tool' : 'tools'
    return `  ▸ [${safeNode}] ${model} · ${evt.tools.length} ${toolWord} · ${evt.mcpCount} MCP`
  }
  return null
}

export interface CreateLiveRunTrackerOptions {
  runId: string
  graphName: string
  title?: string | null
  docId?: string | null
  planPath?: string | null
  maxRunUsd?: number | null
  env?: NodeJS.ProcessEnv
  enabled?: boolean
  throttleMs?: number
  startedAt?: string
}

export interface LiveRunCustomEventInput {
  node: string
  kind: RunActivityEventKind
  tool?: string
  summary: string
  turn?: number
  usd?: number
  model?: string
}

export interface LiveRunTracker {
  readonly runId: string
  startNode: (node: string, model?: string | null) => void
  recordLiveEvent: (node: string, evt: LiveAgentEvent) => void
  recordCustomEvent: (evt: LiveRunCustomEventInput) => void
  finish: (status: string, pauseReason?: PauseReasonSummary | null) => void
  flush: () => void
}

export const createLiveRunTracker = (options: CreateLiveRunTrackerOptions): LiveRunTracker => {
  const env = options.env ?? process.env
  const validId = isValidRunId(options.runId)
  const enabled =
    options.enabled !== false &&
    env.WORKDESK_DISABLE_RUN_LEDGER !== '1' &&
    validId
  const throttleMs =
    typeof options.throttleMs === 'number' && Number.isFinite(options.throttleMs) && options.throttleMs >= 0
      ? options.throttleMs
      : DEFAULT_FLUSH_THROTTLE_MS

  const startedAt = sanitizeOptionalIso(options.startedAt) ?? new Date().toISOString()
  const state: RunSummary = {
    runId: validId ? options.runId : 'invalid-run',
    graphName: sanitizeText(options.graphName, 80) ?? 'agent-graph',
    title: sanitizeActivityTitle(options.title),
    docId: options.docId && isValidRunId(options.docId) ? options.docId : null,
    planPath: sanitizeText(options.planPath, 512),
    status: 'running',
    pid: process.pid,
    currentNode: null,
    supersteps: 0,
    totalUsd: 0,
    maxRunUsd: nonNegativeNumberOrNull(options.maxRunUsd),
    startedAt,
    updatedAt: startedAt,
    pauseReason: null,
    telemetry: {
      cacheHitRate: null,
      totalTurns: 0,
      byAgent: {},
    },
    loopCounts: {},
    events: [],
  }

  let nodeInvocationSeq = 0
  const seenTurnUsage = new Map<string, { usd: number }>()
  let lastWriteAt = 0
  let dirty = false
  let pendingTimer: ReturnType<typeof setTimeout> | undefined

  const writeSnapshotNow = (): void => {
    if (!enabled) return
    const runsDir = runsDirOf(env)
    const target = join(runsDir, `${state.runId}.json`)
    const temp = join(runsDir, `.${state.runId}.${process.pid}.${randomUUID()}.tmp`)
    try {
      mkdirSync(runsDir, { recursive: true, mode: 0o700 })
      state.updatedAt = new Date().toISOString()
      const payload = `${JSON.stringify(state, null, 2)}\n`
      writeFileSync(temp, payload, { flag: 'wx', mode: 0o600 })
      renameSync(temp, target)
      chmodSync(target, 0o600)
    } catch {
      // Never throw on filesystem errors during live telemetry tracking.
    } finally {
      try {
        rmSync(temp, { force: true })
      } catch {
        // Ignore cleanup failure.
      }
    }
  }

  const scheduleFlush = (immediate: boolean): void => {
    dirty = true
    if (!enabled) return
    if (immediate) {
      if (pendingTimer !== undefined) {
        clearTimeout(pendingTimer)
        pendingTimer = undefined
      }
      dirty = false
      lastWriteAt = Date.now()
      writeSnapshotNow()
      return
    }
    const elapsed = Date.now() - lastWriteAt
    if (elapsed >= throttleMs) {
      if (pendingTimer !== undefined) {
        clearTimeout(pendingTimer)
        pendingTimer = undefined
      }
      dirty = false
      lastWriteAt = Date.now()
      writeSnapshotNow()
      return
    }
    if (pendingTimer === undefined) {
      pendingTimer = setTimeout(() => {
        pendingTimer = undefined
        if (dirty) {
          dirty = false
          lastWriteAt = Date.now()
          writeSnapshotNow()
        }
      }, Math.max(1, throttleMs - elapsed))
      pendingTimer.unref?.()
    }
  }

  const ensureAgent = (node: string, model?: string | null): AgentCostSummary => {
    const safeNode = sanitizeText(node, 64) ?? 'AGENT'
    let agent = state.telemetry.byAgent[safeNode]
    if (!agent) {
      agent = { usd: 0, turns: 0 }
      state.telemetry.byAgent[safeNode] = agent
    }
    const cleanModel = sanitizeText(model, 80)
    if (cleanModel !== null) {
      agent.model = cleanModel
    }
    return agent
  }

  const pushEvent = (input: LiveRunCustomEventInput, immediate: boolean): void => {
    const prevLen = state.events.length
    state.events = appendActivityEvent(state.events, input)
    if (state.events.length !== prevLen || immediate) {
      scheduleFlush(immediate)
    }
  }

  const startNode = (node: string, model?: string | null): void => {
    const safeNode = sanitizeText(node, 80) ?? 'AGENT'
    nodeInvocationSeq += 1
    state.currentNode = safeNode
    state.supersteps += 1
    const cleanModel = sanitizeText(model, 80) ?? undefined
    ensureAgent(safeNode, cleanModel)
    pushEvent(
      {
        node: safeNode,
        kind: 'node_start',
        summary: cleanModel ? `Started ${safeNode} (${cleanModel})` : `Started ${safeNode}`,
        ...(cleanModel !== undefined ? { model: cleanModel } : {}),
      },
      true,
    )
  }

  const recordLiveEvent = (node: string, evt: LiveAgentEvent): void => {
    const safeNode = sanitizeText(node, 80) ?? 'AGENT'
    if (evt.type === 'init') {
      const cleanModel = sanitizeText(evt.model, 80) ?? undefined
      ensureAgent(safeNode, cleanModel)
      pushEvent(
        {
          node: safeNode,
          kind: 'node_start',
          summary: `Init ${cleanModel ?? 'claude'} (${evt.tools.length} tools, ${evt.mcpCount} MCP)`,
          ...(cleanModel !== undefined ? { model: cleanModel } : {}),
        },
        false,
      )
      return
    }
    if (evt.type === 'tool_use') {
      pushEvent(
        {
          node: safeNode,
          kind: 'tool',
          tool: evt.toolName,
          summary: evt.summary || evt.toolName,
          turn: evt.turnIndex,
        },
        false,
      )
      return
    }
    if (evt.type === 'tool_result') {
      pushEvent(
        {
          node: safeNode,
          kind: evt.isError ? 'error' : 'check',
          ...(evt.toolName ? { tool: evt.toolName } : {}),
          summary: evt.summary,
          turn: evt.turnIndex,
        },
        false,
      )
      return
    }
    if (evt.type === 'text') {
      pushEvent(
        {
          node: safeNode,
          kind: 'text',
          summary: evt.preview,
          turn: evt.turnIndex,
        },
        false,
      )
      return
    }
    if (evt.type === 'turn_usage') {
      const agent = ensureAgent(safeNode, evt.model)
      const turnKey = `${nodeInvocationSeq}:${safeNode}:${evt.turnIndex}`
      const prev = seenTurnUsage.get(turnKey)
      if (prev === undefined) {
        agent.turns += 1
        state.telemetry.totalTurns += 1
      }
      const nextTurnUsd = nonNegativeNumber(evt.turnUsd, 0)
      const deltaUsd = Math.max(0, nextTurnUsd - (prev?.usd ?? 0))
      seenTurnUsage.set(turnKey, { usd: Math.max(prev?.usd ?? 0, nextTurnUsd) })
      agent.usd += deltaUsd
      state.totalUsd += deltaUsd
      const rate = nonNegativeNumberOrNull(evt.cacheHitRate)
      if (rate !== null) {
        agent.cacheHitRate = rate
        state.telemetry.cacheHitRate = rate
      }
      scheduleFlush(false)
    }
  }

  const recordCustomEvent = (evt: LiveRunCustomEventInput): void => {
    const immediate = evt.kind === 'pause' || evt.kind === 'error'
    pushEvent(evt, immediate)
  }

  const finish = (status: string, pauseReason?: PauseReasonSummary | null): void => {
    state.status = sanitizeText(status, 48) ?? 'completed'
    state.pauseReason = sanitizePauseReason(pauseReason)
    const activeNode = state.currentNode ?? state.graphName
    if (state.status === 'paused' || state.pauseReason !== null) {
      const msg =
        typeof state.pauseReason === 'string'
          ? state.pauseReason
          : state.pauseReason?.message ?? `Finished with status ${state.status}`
      state.events = appendActivityEvent(state.events, {
        node: activeNode,
        kind: state.status === 'failed' ? 'error' : 'pause',
        summary: msg,
      })
    } else {
      state.events = appendActivityEvent(state.events, {
        node: activeNode,
        kind: state.status === 'failed' ? 'error' : 'node_end',
        summary: `Finished (${state.status})`,
      })
    }
    scheduleFlush(true)
  }

  const flush = (): void => {
    scheduleFlush(true)
  }

  return {
    runId: state.runId,
    startNode,
    recordLiveEvent,
    recordCustomEvent,
    finish,
    flush,
  }
}
