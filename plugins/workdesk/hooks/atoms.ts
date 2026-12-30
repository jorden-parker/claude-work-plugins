import type { EngineInterface } from 'claude-code'

import type { SavedDocument, SessionActivity } from '../types'
import { LISTED_DOCUMENT_PATTERN } from './constants'

export const INITIAL_SESSION_ACTIVITY: SessionActivity = {
  workCalls: 0,
  callsSinceCheckpoint: 0,
  hasPlanned: false,
  isBuildActive: false,
  hasNudgedCheckpoint: false,
  fromPickup: false,
}

export type ListedDocument = SavedDocument & { kind: string; path: string }

export const parseListedDocuments = (listOutput: string): ListedDocument[] =>
  listOutput.split('\n').flatMap(line => {
    const [, kind, path, id, title, progress] = LISTED_DOCUMENT_PATTERN.exec(line) ?? []

    return kind !== undefined && path !== undefined && id !== undefined && title !== undefined
      ? [{ kind, path, id, title, ...(progress === undefined ? {} : { progress }) }]
      : []
  })

export function nowMs($: EngineInterface): Promise<number> {
  return $.clock.now().catch(() => Date.now())
}

export const parsePositiveNumber = (raw: string | undefined, fallback: number): number => {
  if (raw === undefined) {
    return fallback
  }

  const trimmed = raw.trim()

  if (trimmed === '') {
    return fallback
  }

  const parsed = Number(trimmed)

  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

export type SpendHealth = {
  contextTokens: number
  totalUsd: number
  turns: number
  model: string
  cacheTtl?: '5m' | '1h'
}

export const parseSpendHealth = (stdout: string): SpendHealth | undefined => {
  try {
    const parsed: unknown = JSON.parse(stdout)

    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return undefined
    }

    const record = parsed as Record<string, unknown>

    if (
      typeof record.contextTokens !== 'number' ||
      !Number.isFinite(record.contextTokens) ||
      typeof record.totalUsd !== 'number' ||
      !Number.isFinite(record.totalUsd)
    ) {
      return undefined
    }

    return {
      contextTokens: record.contextTokens,
      totalUsd: record.totalUsd,
      turns: typeof record.turns === 'number' && Number.isFinite(record.turns) ? record.turns : 0,
      model: typeof record.model === 'string' ? record.model : '',
      ...(record.cacheTtl === '5m' || record.cacheTtl === '1h' ? { cacheTtl: record.cacheTtl } : {}),
    }
  } catch {
    return undefined
  }
}

export type LiveUsage = {
  percent: number
  tokens: number
  hasTokens: boolean
  window: number
  totalUsd?: number
  promptCache?: {
    isWarm: boolean
    ttl: '5m' | '1h'
    expiresAt?: number
    recacheTokens?: number
  }
}

export async function readLiveUsage($: EngineInterface): Promise<LiveUsage | undefined> {
  const usage = await $.session.usage().catch(() => undefined)

  if (usage === undefined) {
    return undefined
  }

  const tokens =
    typeof usage.context.tokens === 'number' && Number.isFinite(usage.context.tokens) ? usage.context.tokens : 0
  const hasTokens = tokens > 0
  const window =
    typeof usage.context.window === 'number' && Number.isFinite(usage.context.window) && usage.context.window > 0
      ? usage.context.window
      : 0
  const rawPercent =
    typeof usage.context.percent === 'number' && Number.isFinite(usage.context.percent)
      ? usage.context.percent
      : hasTokens && window > 0
        ? (tokens / window) * 100
        : undefined

  if (rawPercent === undefined) {
    return undefined
  }

  const totalUsd =
    typeof usage.cost?.usd === 'number' && Number.isFinite(usage.cost.usd) ? usage.cost.usd : undefined
  const rawCache = usage.promptCache
  const promptCache: LiveUsage['promptCache'] =
    rawCache !== undefined &&
    typeof rawCache.isWarm === 'boolean' &&
    (rawCache.ttl === '5m' || rawCache.ttl === '1h')
      ? {
          isWarm: rawCache.isWarm,
          ttl: rawCache.ttl,
          ...(typeof rawCache.expiresAt === 'number' && Number.isFinite(rawCache.expiresAt)
            ? { expiresAt: rawCache.expiresAt }
            : {}),
          ...(typeof rawCache.recacheTokens === 'number' &&
          Number.isFinite(rawCache.recacheTokens) &&
          rawCache.recacheTokens >= 0
            ? { recacheTokens: rawCache.recacheTokens }
            : {}),
        }
      : undefined

  return {
    percent: rawPercent,
    tokens,
    hasTokens,
    window,
    ...(totalUsd !== undefined ? { totalUsd } : {}),
    ...(promptCache !== undefined ? { promptCache } : {}),
  }
}
