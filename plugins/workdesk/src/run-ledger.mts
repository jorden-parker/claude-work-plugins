// Read-only run ledger reader for Agent Graph checkpoints.
// Reads atomic JSON checkpoints from ~/.local/share/workdesk/runs/*.json
// (or WORKDESK_RUNS_DIR / XDG_DATA_HOME) and whitelist-sanitizes ONLY
// display-safe fields so env, secrets, prompts, and raw state never leak.

import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'

export const RUN_ID_PATTERN = /^[A-Za-z0-9._-]{1,120}$/

const MAX_STRING_LEN = 240
const MAX_AGENTS = 32
const MAX_LOOP_ENTRIES = 64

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

export interface RunSummary {
  runId: string
  graphName: string
  docId: string | null
  planPath: string | null
  status: string
  currentNode: string | null
  supersteps: number
  totalUsd: number
  maxRunUsd: number | null
  updatedAt: string
  pauseReason: PauseReasonSummary | null
  telemetry: RunTelemetrySummary
  loopCounts: Record<string, number>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const sanitizeText = (value: unknown, maxLen = MAX_STRING_LEN): string | null => {
  if (typeof value !== 'string') return null
  const cleaned = value.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim()
  if (cleaned === '') return null
  return cleaned.length <= maxLen ? cleaned : `${cleaned.slice(0, maxLen - 3).trimEnd()}...`
}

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
    return sanitizeText(raw, 300)
  }
  if (!isRecord(raw)) return null

  const message =
    sanitizeText(raw.message, 300) ??
    sanitizeText(raw.reason, 300) ??
    sanitizeText(raw.summary, 300) ??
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

const sanitizeRunCheckpoint = (
  raw: unknown,
  fallbackRunId: string,
  fallbackUpdatedAt: string,
): RunSummary | undefined => {
  if (!isRecord(raw)) return undefined

  const rawRunId = sanitizeText(raw.runId, 120)
  const runId = rawRunId !== null && isValidRunId(rawRunId) ? rawRunId : fallbackRunId
  if (!isValidRunId(runId)) return undefined

  const graphName = sanitizeText(raw.graphName, 80) ?? 'agent-graph'
  const docId = extractDocId(raw)
  const planPath = sanitizeText(raw.planPath, 512)
  const status = sanitizeText(raw.status, 48) ?? 'unknown'
  const currentNode = sanitizeText(raw.currentNode, 80)
  const supersteps = nonNegativeInt(raw.supersteps, 0)
  const totalUsd = nonNegativeNumber(raw.totalUsd, 0)
  const maxRunUsd = nonNegativeNumberOrNull(raw.maxRunUsd)
  const updatedAt = sanitizeUpdatedAt(raw.updatedAt, fallbackUpdatedAt)
  const pauseReason = sanitizePauseReason(raw.pauseReason)
  const telemetry = sanitizeTelemetry(raw.telemetry)
  const loopCounts = sanitizeNumericMap(raw.loopCounts)

  return {
    runId,
    graphName,
    docId,
    planPath,
    status,
    currentNode,
    supersteps,
    totalUsd,
    maxRunUsd,
    updatedAt,
    pauseReason,
    telemetry,
    loopCounts,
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

  return sanitizeRunCheckpoint(parsed, runIdFromName, stat.mtime.toISOString())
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
