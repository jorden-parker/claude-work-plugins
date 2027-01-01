import type { EngineInterface, SessionPromptCache, ToolCallInput } from 'claude-code'

import type { SessionActivity } from '../types'
import { parseListedDocuments, parsePositiveNumber, type LiveUsage } from './atoms'
import {
  ARCHIVED_DOC_LINE_PATTERN,
  ARCHIVED_FRONT_MATTER_PATTERN,
  ARCHIVING_COMMAND_PATTERN,
  AUTO_HANDOFF_DENY_MESSAGE,
  AUTO_HANDOFF_GRACE_WORK_CALLS,
  AUTO_HANDOFF_HARD_HEADROOM_PCT,
  AUTO_HANDOFF_MAX_PCT,
  AUTO_HANDOFF_SNOOZE_PCT,
  AUTO_HANDOFF_SNOOZE_TOKENS,
  BASH_HANDOFF_PATH_PATTERN,
  BEDROCK_ARN_PATTERN,
  BUILD_RESET_DEFAULT_TOKENS,
  BUILD_RESET_GRACE_WORK_CALLS,
  BUILD_RESET_HAIKU_5_5_TOKENS,
  BUILD_RESET_HARD_HEADROOM_PCT,
  BUILD_RESET_SAFE_BASH_SEGMENT_PATTERN,
  BUILD_RESET_SNOOZE_PCT,
  BUILD_RESET_SNOOZE_TOKENS,
  BUILD_RESET_TICK_DEFAULT_TOKENS,
  BUILD_RESET_TICK_HAIKU_5_5_TOKENS,
  BUILD_VERIFIER_AGENT,
  CACHE_COOLING_MIN_RECACHE_TOKENS,
  DEFAULT_AUTO_HANDOFF_PCT,
  DEFAULT_AUTO_HANDOFF_TOKENS,
  DOCUMENT_FILE_ID_PATTERN,
  DOCUMENT_PATH_PATTERN,
  FILE_CHANGING_TOOLS,
  FOCUSED_VERIFIER_AGENT,
  FOCUS_STYLE_NAME_PATTERN,
  FOCUS_STYLE_PARAGRAPH_CHARS,
  FOCUS_STYLE_TOTAL_CHARS,
  HAIKU_READY_LINE_PATTERN,
  HANDOFF_DIR_PATTERN,
  HANDOFF_FRONT_MATTER_KIND_PATTERN,
  HANDOFF_LAYOUT_ARG_PATTERN,
  HANDOFF_SAFE_BASH_SEGMENT_PATTERN,
  HANDOFF_SHORTHAND_SAVE_ARG_PATTERN,
  HANDOFF_SKILL_PATTERN,
  HANDOFF_TOOL_NAME_PATTERN,
  IN_FLAG_PATTERN,
  KIND_PICKED_WITH_NO_ARGUMENTS,
  LINKED_PLAN_FALLBACK_PATTERN,
  LINKED_PLAN_HANDOFF_PATTERN,
  LIST_FOREIGN_SECTION_PATTERN,
  LOCAL_MODEL_PATTERN,
  MAX_SCOUT_CHECKOUTS,
  NO_DOCUMENTS_SAVED_PATTERN,
  OTHER_LAYOUT_ARG_PATTERN,
  PICKUP_NON_HANDOFF_WORDS,
  PLAN_AUTO_HANDOFF_CEILING_PCT,
  PLAN_AUTO_HANDOFF_CEILING_TOKENS,
  PLAN_DIR_PATTERN,
  PLAN_FRONT_MATTER_KIND_PATTERN,
  REPLACED_HANDOFF_LINE_PATTERN,
  REPLACES_FLAG_PATTERN,
  REPLACES_FLAG_VALUE_PATTERN,
  REPLACES_FRONT_MATTER_PATTERN,
  SAFE_DOCUMENT_ID_PATTERN,
  SAVED_HANDOFF_LINE_PATTERN,
  SAVED_PLAN_LINE_PATTERN,
  SCOUT_PATH_PATTERN,
  SCOUT_PRIVATE_PATH_PATTERN,
  SCOUT_UNSAFE_PATTERN,
  SEARCH_HANDOFF_LINE_PATTERN,
  SHOW_HANDOFF_COMMAND_PATTERN,
  SHOW_PLAN_COMMAND_PATTERN,
  SHOWN_FILE_LINE_PATTERN,
  SHOWN_INACTIVE_OR_FOREIGN_PATTERN,
  SILENCED_AUTO_HANDOFF_CEILING_PCT,
  STEP_WORKER_URGENT_ELAPSED_MS,
  STEP_WORKER_URGENT_REMAINING_MS,
  STEP_WORKER_WARN_ELAPSED_MS,
  STEP_WORKER_WARN_REMAINING_MS,
  WORKDESK_SAVE_SEGMENT_PATTERN,
  WORKDESK_SHOW_COMMAND_PATTERN,
} from './constants'
import { hasItemsLeft, idsNamedIn, isDocumentEdited, isSaveCommand, type Picked } from './picker'

export type ModelFamily = 'opus' | 'sonnet' | 'haiku' | 'unknown'
export type ModelEnv = { opus?: string; sonnet?: string; haiku?: string; defaultModel?: string }

export const resolveModelId = (modelId: string | undefined, env?: ModelEnv): string => {
  if (typeof modelId !== 'string') {
    return ''
  }
  const trimmed = modelId.trim()
  if (trimmed === '') {
    return ''
  }
  const suffixMatch = /(\[1m\])$/i.exec(trimmed)
  const suffix = suffixMatch?.[1] ?? ''
  const base = suffix !== '' ? trimmed.slice(0, -suffix.length).trim() : trimmed
  const lower = base.toLowerCase()
  const applyPin = (pin: string | undefined): string | undefined => {
    const clean = pin?.trim()
    if (!clean) return undefined
    return suffix !== '' && !/\[1m\]$/i.test(clean) ? `${clean}${suffix}` : clean
  }
  if (lower === 'opus') return applyPin(env?.opus) ?? trimmed
  if (lower === 'sonnet') return applyPin(env?.sonnet) ?? trimmed
  if (lower === 'haiku') return applyPin(env?.haiku) ?? trimmed
  if (lower === 'default') return applyPin(env?.defaultModel) ?? trimmed
  return trimmed
}

export const normalizeModelId = (modelId: string): string => {
  let normalized = modelId.trim().toLowerCase()

  normalized = normalized.replace(/\[1m\]$/i, '')

  if (normalized.includes('/')) {
    normalized = normalized.slice(normalized.lastIndexOf('/') + 1)
  }

  normalized = normalized.replace(/^(?:[a-z]{2,6}(?:-[a-z]+)?\.)?anthropic\./, '')
  normalized = normalized.replace(/(?:-v\d+(?::\d+)?(?::\d+k)?|:\d+)$/, '')
  normalized = normalized.replace(/[-@]\d{8}$/, '').replace(/(\d)[_.](?=\d)/g, '$1-')

  return normalized
}

export const modelFamily = (modelId: string | undefined, env?: ModelEnv): ModelFamily => {
  if (typeof modelId !== 'string') {
    return 'unknown'
  }
  const trimmed = modelId.trim()
  if (trimmed === '') {
    return 'unknown'
  }
  if (LOCAL_MODEL_PATTERN.test(trimmed)) {
    return 'unknown'
  }
  const lower = trimmed.toLowerCase().replace(/\[1m\]$/i, '')
  const matchesEnv = (pin: string | undefined): boolean =>
    pin !== undefined && pin.trim() !== '' && pin.trim().toLowerCase().replace(/\[1m\]$/i, '') === lower
  const matchedFamilies: Array<'opus' | 'sonnet' | 'haiku'> = []
  if (matchesEnv(env?.opus)) {
    matchedFamilies.push('opus')
  }
  if (matchesEnv(env?.sonnet)) {
    matchedFamilies.push('sonnet')
  }
  if (matchesEnv(env?.haiku)) {
    matchedFamilies.push('haiku')
  }
  if (matchedFamilies.length === 1) {
    return matchedFamilies[0]!
  }
  const normalized = normalizeModelId(trimmed)
  if (/^(?:opus|fable)$|^claude-(?:opus|fable)(?:-|$)|^claude-\d+(?:-\d+)*-opus(?:-|$)/.test(normalized)) {
    return 'opus'
  }
  if (/^sonnet$|^claude-sonnet(?:-|$)|^claude-\d+(?:-\d+)*-sonnet(?:-|$)/.test(normalized)) {
    return 'sonnet'
  }
  if (/^haiku$|^claude-haiku(?:-|$)|^claude-\d+(?:-\d+)*-haiku(?:-|$)/.test(normalized)) {
    return 'haiku'
  }
  return 'unknown'
}

export const isCacheSafeEffortModel = (modelId: string | undefined): boolean => {
  if (typeof modelId !== 'string' || modelId.trim() === '') {
    return false
  }
  const normalized = normalizeModelId(modelId)
  // Per-message effort without cache busting on Bedrock runtime is supported on Opus 5.5/5.6 and Sonnet 5.6
  // (not Haiku 5.5 or Sonnet 5.5). Use this conservative allowlist across providers.
  return /^claude-(?:opus-(?:5-[5-9]|[6-9](?:-\d+)*)|sonnet-(?:5-[6-9]|[6-9](?:-\d+)*))$/.test(normalized)
}

export const isHaiku55OrNewer = (modelId: string | undefined): boolean => {
  if (typeof modelId !== 'string' || modelId.trim() === '') {
    return false
  }
  return /^claude-haiku-(?:5-[5-9]|[6-9](?:-\d+)*)$/.test(normalizeModelId(modelId))
}

export const isHaiku45OrOlder = (modelId: string | undefined, env?: ModelEnv): boolean => {
  const resolved = resolveModelId(modelId, env)
  if (modelFamily(resolved, env) !== 'haiku') {
    return false
  }
  return !isHaiku55OrNewer(resolved)
}

export const buildResetThresholdFor = (modelId: string | undefined, env?: ModelEnv): number => {
  const resolved = resolveModelId(modelId, env)
  return modelFamily(resolved, env) === 'haiku' && isHaiku55OrNewer(resolved)
    ? BUILD_RESET_HAIKU_5_5_TOKENS
    : BUILD_RESET_DEFAULT_TOKENS
}

export const buildResetTickThresholdFor = (modelId: string | undefined, env?: ModelEnv): number => {
  const resolved = resolveModelId(modelId, env)
  return modelFamily(resolved, env) === 'haiku' && isHaiku55OrNewer(resolved)
    ? BUILD_RESET_TICK_HAIKU_5_5_TOKENS
    : BUILD_RESET_TICK_DEFAULT_TOKENS
}

export type ModelDisplay = {
  label: string
  family: ModelFamily
  isHaiku45Warning: boolean
}

export const formatModelDisplay = (
  modelId: string | undefined,
  env?: ModelEnv,
  options?: { useBedrock?: boolean },
): ModelDisplay | undefined => {
  const resolved = resolveModelId(modelId, env)
  if (resolved === '') {
    return undefined
  }
  const lower = resolved.toLowerCase().replace(/\[1m\]$/i, '').trim()
  if (lower === 'opusplan') {
    return { label: 'OpusPlan', family: 'opus', isHaiku45Warning: false }
  }
  if (lower === 'default') {
    return { label: 'Default', family: 'unknown', isHaiku45Warning: false }
  }
  let family = modelFamily(resolved, env)
  if (family === 'unknown' && !LOCAL_MODEL_PATTERN.test(resolved)) {
    const displayFamily = /^(?:claude\s+)?(opus|sonnet|haiku)\b/i.exec(resolved)?.[1]?.toLowerCase()
    if (displayFamily === 'opus' || displayFamily === 'sonnet' || displayFamily === 'haiku') {
      family = displayFamily
    }
  }
  if (family !== 'unknown') {
    const normalized = normalizeModelId(resolved)
    const modernVersion = /^claude-(?:opus|fable|sonnet|haiku)-(\d+)(?:-(\d+))?(?:-|$)/.exec(normalized)
    const legacyVersion = /^claude-(\d+)(?:-(\d+))?-(?:opus|sonnet|haiku)(?:-|$)/.exec(normalized)
    const displayVersion = /\b(?:opus|sonnet|haiku)\s+(\d+(?:\.\d+)?)\b/i.exec(resolved)
    const version =
      modernVersion !== null
        ? `${modernVersion[1]}${modernVersion[2] !== undefined ? `.${modernVersion[2]}` : ''}`
        : legacyVersion !== null
          ? `${legacyVersion[1]}${legacyVersion[2] !== undefined ? `.${legacyVersion[2]}` : ''}`
          : displayVersion?.[1]
    const baseName = family === 'opus' ? 'Opus' : family === 'sonnet' ? 'Sonnet' : 'Haiku'
    const isHaiku45Warning =
      options?.useBedrock === true &&
      family === 'haiku' &&
      !isHaiku55OrNewer(resolved) &&
      !(version !== undefined && Number.parseFloat(version) >= 5.5)
    return {
      label: version !== undefined ? `${baseName} ${version}` : baseName,
      family,
      isHaiku45Warning,
    }
  }
  const stripped = resolved
    .replace(/\[1m\]$/i, '')
    .replace(/^[^/]+\//, '')
    .trim()
  if (stripped === '') {
    return undefined
  }
  const shortLabel = stripped.length > 16 ? `${stripped.slice(0, 15)}…` : stripped
  return { label: shortLabel, family: 'unknown', isHaiku45Warning: false }
}

export const evaluateHaiku55Gate = (params: {
  workerEnv?: string
  forcedModel?: string
  subagentModel?: string
  useBedrock?: string
  parentModel: string
  modelEnv: ModelEnv
}): 'ok' | 'disabled' | 'unconfirmed' => {
  const { workerEnv, forcedModel, subagentModel, useBedrock, parentModel, modelEnv } = params
  if (workerEnv === '0') return 'disabled'
  const forcedActive = forcedModel !== undefined && !/^(?:0|false)?$/i.test(forcedModel.trim())
  const subagentActive = subagentModel !== undefined && subagentModel.trim() !== ''
  if (
    (forcedActive && modelFamily(forcedModel, modelEnv) !== 'haiku') ||
    (subagentActive && modelFamily(subagentModel, modelEnv) !== 'haiku')
  ) {
    return 'unconfirmed'
  }
  if (workerEnv === '1') return 'ok'

  const resolveHaikuAlias = (val: string | undefined): string | undefined => {
    const trimmed = val?.trim()
    if (!trimmed) return undefined
    return trimmed.toLowerCase() === 'haiku' ? modelEnv.haiku : trimmed
  }
  const effectiveHaikuPin =
    (forcedActive ? resolveHaikuAlias(forcedModel) : undefined) ??
    (subagentActive ? resolveHaikuAlias(subagentModel) : undefined) ??
    modelEnv.haiku
  const isBedrockActive =
    useBedrock === '1' ||
    BEDROCK_ARN_PATTERN.test(parentModel) ||
    /^(?:global|us|eu|apac|jp|us-gov)\.anthropic\./i.test(parentModel)

  if (effectiveHaikuPin !== undefined && effectiveHaikuPin.trim() !== '') {
    return isHaiku55OrNewer(effectiveHaikuPin) ? 'ok' : 'unconfirmed'
  }
  return isBedrockActive ? 'unconfirmed' : 'ok'
}

export type BuildResetThresholds = { tokenLimit: number; pctLimit: number }

export async function readBuildResetThresholds(
  $: EngineInterface,
  activity: SessionActivity,
  activeModel: string,
  modelEnv: ModelEnv,
): Promise<BuildResetThresholds> {
  const [rawPct, rawTokens] = await Promise.all([
    $.env.get('WORKDESK_AUTO_HANDOFF_PCT').catch(() => undefined),
    $.env.get('WORKDESK_AUTO_HANDOFF_TOKENS').catch(() => undefined),
  ])
  const envPct = parsePositiveNumber(rawPct, DEFAULT_AUTO_HANDOFF_PCT)
  const envTokens = parsePositiveNumber(rawTokens, DEFAULT_AUTO_HANDOFF_TOKENS)
  const modelBaseTokens = buildResetThresholdFor(activeModel, modelEnv)
  const baseTokens = envTokens > 0 ? Math.min(modelBaseTokens, envTokens) : modelBaseTokens

  return {
    tokenLimit: Math.max(baseTokens, activity.buildResetNextTokens ?? 0),
    pctLimit: envPct === 0 ? 0 : (activity.buildResetNextPct ?? envPct),
  }
}

export const shouldTriggerBuildReset = (
  usage: LiveUsage,
  { tokenLimit, pctLimit }: BuildResetThresholds,
): boolean =>
  (tokenLimit > 0 && usage.hasTokens && usage.tokens >= tokenLimit) ||
  (pctLimit > 0 && usage.percent >= pctLimit)

export const describeBuildResetLimit = ({ tokenLimit, pctLimit }: BuildResetThresholds): string => {
  if (tokenLimit > 0 && pctLimit > 0) {
    return `${Math.round(tokenLimit / 1000)}k tokens or ${pctLimit}%`
  }
  if (tokenLimit > 0) {
    return `${Math.round(tokenLimit / 1000)}k tokens`
  }
  return `${pctLimit}%`
}

export const snoozeBuildReset = (
  { tokenLimit, pctLimit }: BuildResetThresholds,
  percent: number,
  tokens: number,
): Pick<SessionActivity, 'buildResetNextTokens' | 'buildResetNextPct'> => ({
  buildResetNextTokens: Math.max(tokenLimit, tokens) + BUILD_RESET_SNOOZE_TOKENS,
  ...(pctLimit > 0
    ? {
        buildResetNextPct: Math.min(
          AUTO_HANDOFF_MAX_PCT,
          Math.max(pctLimit, Math.round(percent)) + BUILD_RESET_SNOOZE_PCT,
        ),
      }
    : {}),
})

export const isBuildResetGraceExpired = (activity: SessionActivity, usage: LiveUsage | undefined): boolean =>
  activity.buildResetHard === true ||
  (activity.buildResetGraceCalls ?? 0) >= BUILD_RESET_GRACE_WORK_CALLS ||
  (usage !== undefined &&
    usage.percent >= (activity.buildResetTriggerPct ?? DEFAULT_AUTO_HANDOFF_PCT) + BUILD_RESET_HARD_HEADROOM_PCT)

export const buildResetNote = (
  usage: LiveUsage,
  thresholds: BuildResetThresholds,
  targetId: string,
  kind: 'plan' | 'handoff' = 'plan',
): string => {
  const resumeCmd = kind === 'handoff' ? `/workdesk:pickup-haiku ${targetId}` : `/workdesk:build ${targetId}`
  const docLabel = kind === 'handoff' ? 'ticked handoff' : 'ticked plan'
  const tail =
    kind === 'handoff'
      ? ''
      : " (focused review stays eligible across resets using the plan's original commit baseline)"
  const reached = usage.hasTokens
    ? `~${Math.round(usage.tokens / 1000)}k tokens (${Math.round(usage.percent)}%)`
    : `${Math.round(usage.percent)}%`
  return `Workdesk Build Reset: Context reached ${reached} (limit ${describeBuildResetLimit(thresholds)} for this model). Do NOT save a handoff document — the ${docLabel} is the handoff. Finish only the current step (at most ${BUILD_RESET_GRACE_WORK_CALLS} grace calls), run its check, tick it in the file, and stop cleanly so the user can /clear and run ${resumeCmd}${tail}.`
}

export const buildResetTickedNote = (targetId: string, kind: 'plan' | 'handoff' = 'plan'): string => {
  const resumeCmd = kind === 'handoff' ? `/workdesk:pickup-haiku ${targetId}` : `/workdesk:build ${targetId}`
  return `Workdesk Build Reset: Step ticked. Stop cleanly now without starting the next step — repository edits and new commands are now blocked so the user can /clear and run ${resumeCmd}.`
}

export const buildResetGraceEndedNote = (targetId: string, kind: 'plan' | 'handoff' = 'plan'): string => {
  const resumeCmd = kind === 'handoff' ? `/workdesk:pickup-haiku ${targetId}` : `/workdesk:build ${targetId}`
  return `Workdesk Build Reset: Grace window ended. Stop starting new steps immediately — repository edits, non-build commands, and subagents are now blocked. Tick any finished step in the file and stop cleanly so the user can /clear and run ${resumeCmd}.`
}

export const buildResetDenyMessage = (targetId: string, kind: 'plan' | 'handoff' = 'plan'): string => {
  const resumeCmd = kind === 'handoff' ? `/workdesk:pickup-haiku ${targetId}` : `/workdesk:build ${targetId}`
  const docLabel = kind === 'handoff' ? 'handoff' : 'plan'
  return `Workdesk Build Reset: Context limit reached. Stop current build work immediately — do not edit repository code, run new step commands, or spawn subagents. Tick any completed step in the ${docLabel} file (and run \`workdesk check\` if needed), then stop cleanly so the user can /clear and run ${resumeCmd}.`
}

export const isEngineVersionAtLeast = (
  version: string | undefined,
  major: number,
  minor: number,
  patch: number,
): boolean => {
  if (typeof version !== 'string') {
    return false
  }
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version.trim())
  if (match === null) {
    return false
  }
  const [curMajor, curMinor, curPatch] = [Number(match[1]), Number(match[2]), Number(match[3])]
  if (curMajor !== major) return curMajor > major
  if (curMinor !== minor) return curMinor > minor
  return curPatch >= patch
}

export async function readModelEnv($: EngineInterface): Promise<ModelEnv> {
  const [opus, sonnet, haiku, defaultModel] = await Promise.all([
    $.env.get('ANTHROPIC_DEFAULT_OPUS_MODEL').catch(() => undefined),
    $.env.get('ANTHROPIC_DEFAULT_SONNET_MODEL').catch(() => undefined),
    $.env.get('ANTHROPIC_DEFAULT_HAIKU_MODEL').catch(() => undefined),
    $.env.get('ANTHROPIC_MODEL').catch(() => undefined),
  ])
  return {
    ...(opus !== undefined ? { opus } : {}),
    ...(sonnet !== undefined ? { sonnet } : {}),
    ...(haiku !== undefined ? { haiku } : {}),
    ...(defaultModel !== undefined ? { defaultModel } : {}),
  }
}

const AUTO_HANDOFF_FAST_PATH_HEADER = [
  'Auto-Handoff fast path: context limit reached — write and save the handoff with minimum tool calls.',
  'In ONE Bash call, run: `git status --short --branch && git log --oneline -n 10 && workdesk list plan && workdesk list handoff`.',
  'Keep `## Goal` locked to the original definition of done (never invent follow-up/polish steps or move goalposts), preserve completed outcomes concisely in `## Done`, and include `- **Progress:**` in `## Current state`.',
  'List ONLY genuinely unfinished items required for `## Goal` in `## Next steps` (write `None.` if the goal is already met; park optional ideas via `workdesk park`). Save via `workdesk save`, give a 2-line summary, and stop immediately.',
].join('\n')

const autoHandoffExistingFastPathHeader = (existingHandoffId: string): string =>
  [
    `Auto-Handoff fast path: context limit reached — update existing #handoff:${existingHandoffId} instead of creating a new one, with minimum tool calls.`,
    `In ONE Bash call, run: \`git status --short --branch && git log --oneline -n 10 && workdesk list plan && workdesk show handoff ${existingHandoffId}\`.`,
    'Keep `## Goal` locked to the original definition of done (never invent follow-up/polish steps or move goalposts), preserve completed outcomes concisely in `## Done`, and include `- **Progress:**` in `## Current state`.',
    `List ONLY genuinely unfinished items required for \`## Goal\` in \`## Next steps\` (write \`None.\` if the goal is already met; park optional ideas via \`workdesk park\`), carry over still-valid constraints, decisions, and open questions, save it via \`workdesk save --replaces ${existingHandoffId}\`, give a 2-line summary, and stop immediately.`,
  ].join('\n')

export const manualHandoffUpdateHeader = (existingHandoffId: string): string =>
  [
    `Active session handoff: #handoff:${existingHandoffId}. Update it via \`workdesk save --replaces ${existingHandoffId}\` instead of creating a separate handoff (run \`workdesk show handoff ${existingHandoffId}\` first if not already read; for genuinely unrelated work, the user can run \`/workdesk:handoff --new\`).`,
    'Keep `## Goal` locked to the original definition of done (never invent follow-up/polish steps or move goalposts), preserve completed outcomes concisely in `## Done`, and include `- **Progress:**` in `## Current state`.',
    'List ONLY genuinely unfinished items required for `## Goal` in `## Next steps` (write `None.` if the goal is already met; park optional ideas via `workdesk park`).',
  ].join('\n')

const COMPACT_HANDOFF_STRIPPED_SUBSECTIONS = [
  'Front-end work needs a screenshot',
  'Screenshots',
  'The order of the steps',
  'Tick each item when it is done',
]

export const compactHandoffSkillPrompt = (text: string, existingHandoffId?: string): string => {
  const header =
    existingHandoffId === undefined
      ? AUTO_HANDOFF_FAST_PATH_HEADER
      : autoHandoffExistingFastPathHeader(existingHandoffId)
  let compacted = text.replace(/(?:^|\r?\n)## 8\. Change a saved handoff\b[\s\S]*$/, '')

  for (const title of COMPACT_HANDOFF_STRIPPED_SUBSECTIONS) {
    const heading = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    compacted = compacted.replace(new RegExp(`(^|\\r?\\n)### ${heading}[\\s\\S]*?(?=\\r?\\n##[#]?\\s|$)`), '$1')
  }

  compacted = compacted.replace(/(?:\r?\n){3,}/g, '\n\n').trim()

  return compacted === '' ? header : `${header}\n\n${compacted}`
}

export const autoHandoffDenyMessage = (existingHandoffId?: string): string =>
  existingHandoffId === undefined
    ? `${AUTO_HANDOFF_DENY_MESSAGE} If you already have a complete answer or report ready from gathered evidence, deliver it cleanly after saving.`
    : `Workdesk Auto-Handoff: Context limit reached. Stop current work immediately — do not edit code or run non-handoff commands. If you already have a complete answer ready, deliver it cleanly; otherwise run /workdesk:handoff to update #handoff:${existingHandoffId} via \`workdesk save --replaces ${existingHandoffId}\` (ticking any finished plan steps), then stop.`

export const autoHandoffGraceEndedNote = (existingHandoffId?: string): string =>
  existingHandoffId === undefined
    ? 'Workdesk Auto-Handoff: Grace window ended. Stop all implementation work immediately. Non-handoff edits and commands are now blocked. If you can already answer from gathered evidence, give the full answer now; otherwise run /workdesk:handoff and save via `workdesk save`, then stop.'
    : `Workdesk Auto-Handoff: Grace window ended. Stop all implementation work immediately. Non-handoff edits and commands are now blocked. If you can already answer from gathered evidence, give the full answer now; otherwise run /workdesk:handoff to update #handoff:${existingHandoffId} via \`workdesk save --replaces ${existingHandoffId}\`, then stop.`

export const autoHandoffWindingDownNote = (
  usage: LiveUsage,
  thresholds: AutoHandoffThresholds,
  existingHandoffId?: string,
): string => {
  const tokenRatio = usage.hasTokens
    ? ` (~${Math.round(usage.tokens / 1000)}k/${Math.round(usage.window / 1000)}k)`
    : ''
  const action =
    existingHandoffId === undefined
      ? 'run /workdesk:handoff and stop.'
      : `run /workdesk:handoff to update #handoff:${existingHandoffId} via \`workdesk save --replaces ${existingHandoffId}\` and stop.`
  return `Workdesk Auto-Handoff: Context reached ${Math.round(usage.percent)}%${tokenRatio} (limit ${describeAutoHandoffLimit(thresholds)}). You have up to ${AUTO_HANDOFF_GRACE_WORK_CALLS} grace work calls — finish only the immediate coherent edit or check, then ${action}`
}

export const autoHandoffStopBlockMessage = (
  kind: 'existing' | 'fresh',
  percent: number | undefined,
  existingHandoffId?: string,
): string => {
  if (kind === 'existing') {
    return existingHandoffId === undefined
      ? 'Workdesk Auto-Handoff: Context reached the auto-handoff limit and no handoff was saved yet. Immediately invoke /workdesk:handoff (ticking any finished plan steps and saving via `workdesk save`), then stop (keeping any finished answer visible above).'
      : `Workdesk Auto-Handoff: Context reached the auto-handoff limit and #handoff:${existingHandoffId} was not updated yet. Immediately invoke /workdesk:handoff to update #handoff:${existingHandoffId} via \`workdesk save --replaces ${existingHandoffId}\` (ticking any finished plan steps), then stop (keeping any finished answer visible above).`
  }
  const rounded = Math.round(percent ?? 0)
  return existingHandoffId === undefined
    ? `Workdesk Auto-Handoff: Context reached ${rounded}%. Immediately invoke /workdesk:handoff to save a handoff for a fresh session, then stop (keeping any finished answer visible above).`
    : `Workdesk Auto-Handoff: Context reached ${rounded}%. Immediately invoke /workdesk:handoff to update #handoff:${existingHandoffId} via \`workdesk save --replaces ${existingHandoffId}\` for a fresh session, then stop (keeping any finished answer visible above).`
}

export const pitStopHandoffNote = (
  contextTokens: number,
  totalUsd: number,
  existingHandoffId?: string,
): string => {
  const target =
    existingHandoffId === undefined
      ? 'for this session'
      : `to update #handoff:${existingHandoffId} via \`workdesk save --replaces ${existingHandoffId}\``
  return `The user chose 'Save handoff now' from the Workdesk Pit-Stop guardrail (~${Math.round(contextTokens / 1000)}k tokens, est. $${totalUsd.toFixed(2)}). Do NOT start new work from their message yet. Immediately run /workdesk:handoff ${target}, include their message as the first unticked item under ## Next steps so nothing is lost, and tell them to run /clear and /workdesk:pickup.`
}

export const pitStopPlanNote = (
  contextTokens: number,
  totalUsd: number,
  existingHandoffId?: string,
): string => {
  const target = existingHandoffId === undefined ? '' : ` #handoff:${existingHandoffId}`
  return `The user chose 'Turn into /workdesk:plan for Haiku build' from the Workdesk Pit-Stop guardrail (~${Math.round(contextTokens / 1000)}k tokens, est. $${totalUsd.toFixed(2)}). Do NOT edit repository files. Immediately run /workdesk:plan${target} to turn the remaining work into a verified plan (including the user's message so nothing is lost), so /workdesk:build can run it on Haiku.`
}

export const planCommandForBatonPass = (handoffId?: string): string =>
  handoffId !== undefined ? `/workdesk:plan #handoff:${handoffId}` : '/workdesk:plan'

type ParsedHeredoc = {
  commandPrefix: string
  heredocTail: string
  body: string
  afterClosing: string
  hasExtraAfterClosing: boolean
  valid: boolean
}

const HEREDOC_TOKEN_PATTERN = /<<(-?)\s*(?:'([^']+)'|"([^"]+)"|([^\s;&|]+))/

const splitHandoffHeredoc = (command: string): ParsedHeredoc | undefined => {
  const heredocIndex = command.indexOf('<<')

  if (heredocIndex === -1) {
    return undefined
  }

  const afterHeredoc = command.slice(heredocIndex)
  const match = /^<<(-?)\s*(?:'([^']+)'|"([^"]+)"|([^\s;&|]+))/.exec(afterHeredoc)

  if (match === null) {
    return { commandPrefix: '', heredocTail: '', body: '', afterClosing: '', hasExtraAfterClosing: false, valid: false }
  }

  const newlineOffset = afterHeredoc.search(/\r?\n/)

  if (newlineOffset === -1) {
    return { commandPrefix: '', heredocTail: '', body: '', afterClosing: '', hasExtraAfterClosing: false, valid: false }
  }

  const commandPrefix = command.slice(0, heredocIndex + newlineOffset)
  const heredocTail = command.slice(heredocIndex + newlineOffset)
  const lines = afterHeredoc.split(/\r?\n/)
  const allowTabs = match[1] === '-'
  const delimiter = match[2] ?? match[3] ?? match[4] ?? ''

  if (delimiter === '') {
    return { commandPrefix: '', heredocTail: '', body: '', afterClosing: '', hasExtraAfterClosing: false, valid: false }
  }

  const closingIndex = lines.findIndex((line, index) => {
    if (index === 0) {
      return false
    }

    return allowTabs ? line.replace(/^\t+/, '') === delimiter : line === delimiter
  })

  const afterClosing = closingIndex === -1 ? '' : lines.slice(closingIndex + 1).join('\n')
  const hasExtraAfterClosing = afterClosing.trim() !== ''
  const body =
    closingIndex === -1 ? lines.slice(1).join('\n') : lines.slice(1, closingIndex).join('\n')

  return { commandPrefix, heredocTail, body, afterClosing, hasExtraAfterClosing, valid: true }
}

type ParsedShellSegment = { text: string; nextOp: string | undefined }

type ShellScanResult = {
  segments: ParsedShellSegment[]
  hasCommandSubstitution: boolean
  hasBackgroundOp: boolean
  unsafeRedirects: string[]
}

const SAFE_NULL_REDIRECT_TARGET = /^\/dev\/(?:null|stdout|stderr)$/
const SAFE_TEMP_REDIRECT_TARGET =
  /^(?:\/tmp\/|\/private\/tmp\/|\/var\/folders\/|\/private\/var\/folders\/|\$(?:TMPDIR|\{TMPDIR(?::-\/(?:private\/)?tmp)?\})(?:\/|$))/
const SAFE_LOG_VAR_TARGET = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?(?:\/[A-Za-z0-9._/-]+)?$/
const PATH_TRAVERSAL_PATTERN = /(?:^|\/)\.\.(?:\/|$)/
const SCRIPT_WRITER_PATTERN =
  /(?:writeFileSync|writeFile|appendFileSync|appendFile|write_text|write_bytes|\bopen\([^)]*(?:,|mode\s*=)[^)]*['"][wa+x]|File\.write\b|File\.open\([^)]*['"][wa+])/

const SAFE_DIRNAME_SUB_PATTERN = /^\$\(\s*dirname\s+(?:"([^"]+)"|'([^']+)'|([^\s)]+))\s*\)$/

const isSafeSonnetRedirectTarget = (target: string, rawCommand: string): boolean => {
  if (PATH_TRAVERSAL_PATTERN.test(target)) {
    return false
  }
  if (SAFE_NULL_REDIRECT_TARGET.test(target) || SAFE_TEMP_REDIRECT_TARGET.test(target)) {
    return true
  }
  const dirnameMatch = SAFE_DIRNAME_SUB_PATTERN.exec(target.trim())
  if (dirnameMatch !== null) {
    const inner = (dirnameMatch[1] ?? dirnameMatch[2] ?? dirnameMatch[3] ?? '').trim()
    if (inner === '' || PATH_TRAVERSAL_PATTERN.test(inner)) {
      return false
    }
    if (/^(?:\/(?:private\/)?tmp\/|\/(?:private\/)?var\/folders\/)[^/]+\//.test(inner)) {
      return true
    }
    return SAFE_LOG_VAR_TARGET.test(inner) && isSafeSonnetRedirectTarget(inner, rawCommand)
  }
  const varMatch = SAFE_LOG_VAR_TARGET.exec(target)
  if (varMatch?.[1] === undefined) {
    return false
  }
  const varName = varMatch[1]
  // If assigned in this command, check EVERY assignment is a temp/mktemp path without traversal
  const assignPattern = new RegExp(`(?:^|[\\s;&|(])${varName}=(?:"([^"]*)"|'([^']*)'|([^\\s;&|)]+))`, 'g')
  const assignments = [...rawCommand.matchAll(assignPattern)]
  if (assignments.length > 0) {
    return assignments.every(match => {
      const val = match[1] ?? match[2] ?? match[3] ?? ''
      return !PATH_TRAVERSAL_PATTERN.test(val) && (/^\$\(mktemp\b|^`mktemp\b/.test(val) || SAFE_TEMP_REDIRECT_TARGET.test(val))
    })
  }
  return /(?:log|tmp|temp|packet)/i.test(varName)
}

const gitSubcommandOf = (args: string[]): { subcommand: string; rest: string[] } => {
  let i = 0
  while (i < args.length) {
    const arg = args[i] ?? ''
    if (arg === '-C' || arg === '-c' || arg === '--git-dir' || arg === '--work-tree' || arg === '--namespace') {
      i += 2
      continue
    }
    if (arg.startsWith('-')) {
      i += 1
      continue
    }
    return { subcommand: arg, rest: args.slice(i + 1) }
  }
  return { subcommand: '', rest: [] }
}

const scanShellCommand = (text: string): ShellScanResult => {
  const normalized = text.replace(/\\\r?\n/g, ' ')
  const segments: ParsedShellSegment[] = []
  const unsafeRedirects: string[] = []
  let hasCommandSubstitution = false
  let hasBackgroundOp = false
  let current = ''
  let quote: "'" | '"' | null = null

  const pushSegment = (nextOp: string | undefined) => {
    const trimmed = current.trim()
    if (trimmed !== '') {
      segments.push({ text: trimmed, nextOp })
    }
    current = ''
  }

  const parseRedirectTarget = (start: number): { target: string; nextIndex: number } => {
    let j = start
    while (j < normalized.length && (normalized[j] === ' ' || normalized[j] === '\t')) {
      j += 1
    }
    let target = ''
    let targetQuote: "'" | '"' | null = null
    while (j < normalized.length) {
      const tc = normalized[j] ?? ''
      if (targetQuote !== null) {
        if (tc === targetQuote) targetQuote = null
        else target += tc
        j += 1
        continue
      }
      if (tc === "'" || tc === '"') {
        targetQuote = tc
        j += 1
        continue
      }
      if (/[\s;|&<>]/.test(tc)) break
      target += tc
      j += 1
    }
    return { target, nextIndex: j }
  }

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i] ?? ''
    const next = normalized[i + 1] ?? ''

    if (quote === "'") {
      current += ch
      if (ch === "'") quote = null
      continue
    }

    if (quote === '"') {
      if (ch === '\\' && next !== '') {
        current += ch + next
        i += 1
        continue
      }
      if (ch === '`' || (ch === '$' && next === '(')) {
        hasCommandSubstitution = true
      }
      current += ch
      if (ch === '"') quote = null
      continue
    }

    // Unquoted context
    if (ch === '\\' && next !== '') {
      current += ch + next
      i += 1
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      current += ch
      continue
    }
    if (ch === '`' || (ch === '$' && next === '(')) {
      hasCommandSubstitution = true
      current += ch
      continue
    }
    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      pushSegment(ch + next)
      i += 1
      continue
    }
    if (ch === '&' && next === '>') {
      let j = i + 2
      let op = '&>'
      if (normalized[j] === '>') {
        op = '&>>'
        j += 1
      }
      const { target, nextIndex } = parseRedirectTarget(j)
      if (!SAFE_NULL_REDIRECT_TARGET.test(target)) {
        unsafeRedirects.push(target || op)
      }
      i = nextIndex - 1
      continue
    }
    if (ch === ';' || ch === '|' || ch === '\n' || ch === '\r') {
      if (ch === '\r' && next === '\n') i += 1
      pushSegment(ch === '\r' ? '\n' : ch)
      continue
    }
    if (ch === '&') {
      hasBackgroundOp = true
      current += ch
      continue
    }
    if (ch === '>') {
      // Check optional leading fd digit at end of current (e.g. `2>&1` or `2>/dev/null`)
      const fdMatch = /(?:^|\s)([0-9]+)$/.exec(current)
      const fd = fdMatch?.[1] ?? ''
      let j = i + 1
      let op = '>'
      if (normalized[j] === '>' || normalized[j] === '|') {
        op += normalized[j]
        j += 1
      } else if (normalized[j] === '&') {
        op += '&'
        j += 1
      }
      const { target, nextIndex } = parseRedirectTarget(j)

      const isSafeFdDup =
        op === '>&' && (target === '1' || target === '2' || target === '-') && (fd === '' || fd === '1' || fd === '2')
      const isSafeNull = (op === '>' || op === '>>' || op === '>|') && SAFE_NULL_REDIRECT_TARGET.test(target)
      if (isSafeFdDup || isSafeNull) {
        if (fd !== '') {
          current = current.slice(0, current.length - fd.length)
        }
        i = nextIndex - 1
        continue
      }
      unsafeRedirects.push(target || op)
      i = nextIndex - 1
      continue
    }
    current += ch
  }
  pushSegment(undefined)
  return { segments, hasCommandSubstitution, hasBackgroundOp, unsafeRedirects }
}

const READ_ONLY_GIT_BRANCH_FLAGS = new Set([
  '-a',
  '--all',
  '-r',
  '--remotes',
  '-l',
  '--list',
  '-v',
  '-vv',
  '--verbose',
  '--show-current',
  '--merged',
  '--no-merged',
  '--contains',
  '--no-contains',
  '--points-at',
  '--color',
  '--no-color',
  '--no-abbrev',
  '--column',
  '--no-column',
  '-q',
  '--quiet',
  '-i',
  '--ignore-case',
])

const tokenizeSegmentArgs = (segment: string): string[] => {
  const tokens: string[] = []
  let cur = ''
  let quote: "'" | '"' | null = null
  let hasToken = false
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i] ?? ''
    const next = segment[i + 1] ?? ''
    if (quote === "'") {
      if (ch === "'") quote = null
      else cur += ch
      continue
    }
    if (quote === '"') {
      if (ch === '\\' && (next === '"' || next === '\\' || next === '$' || next === '`')) {
        cur += next
        i += 1
        continue
      }
      if (ch === '"') quote = null
      else cur += ch
      continue
    }
    if (ch === '\\' && next !== '') {
      cur += next
      hasToken = true
      i += 1
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      hasToken = true
      continue
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(cur)
        cur = ''
        hasToken = false
      }
      continue
    }
    cur += ch
    hasToken = true
  }
  if (hasToken) tokens.push(cur)
  return tokens
}

const isReadOnlyGitBranchArgs = (rest: string[]): boolean => {
  let expectsValue = false
  for (const arg of rest) {
    if (expectsValue) {
      expectsValue = false
      continue
    }
    if (
      arg === '--contains' ||
      arg === '--no-contains' ||
      arg === '--points-at' ||
      arg === '--merged' ||
      arg === '--no-merged' ||
      arg === '--format' ||
      arg === '--sort' ||
      arg === '--color'
    ) {
      expectsValue = true
      continue
    }
    if (
      READ_ONLY_GIT_BRANCH_FLAGS.has(arg) ||
      /^--(?:format|sort|color|abbrev|contains|no-contains|points-at|merged|no-merged)=/.test(arg)
    ) {
      continue
    }
    return false
  }
  return true
}

const isReadOnlyGitSegment = (segment: string): boolean => {
  const tokens = tokenizeSegmentArgs(segment)
  if (tokens[0] !== 'git') return true
  const { subcommand, rest } = gitSubcommandOf(tokens.slice(1))
  if (rest.some(arg => arg === '--output' || arg.startsWith('--output='))) {
    return false
  }
  if (subcommand === 'branch') {
    return isReadOnlyGitBranchArgs(rest)
  }
  return true
}

const READ_ONLY_HANDOFF_GIT_SUBCOMMANDS = new Set(['status', 'log', 'diff', 'branch', 'rev-parse', 'show'])

const isHandoffSafeGitSegment = (segment: string): boolean => {
  const tokens = tokenizeSegmentArgs(segment)
  let i = 0
  while (i < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i] ?? '')) {
    i += 1
  }
  if (tokens[i] !== 'git') return false
  const { subcommand, rest } = gitSubcommandOf(tokens.slice(i + 1))
  if (!READ_ONLY_HANDOFF_GIT_SUBCOMMANDS.has(subcommand)) return false
  if (rest.some(arg => arg === '--output' || arg.startsWith('--output='))) {
    return false
  }
  if (subcommand === 'branch') {
    return isReadOnlyGitBranchArgs(rest)
  }
  return true
}

const isHandoffSafeSegments = (text: string): boolean => {
  const scanned = scanShellCommand(text)
  if (
    scanned.hasCommandSubstitution ||
    scanned.hasBackgroundOp ||
    scanned.unsafeRedirects.length > 0 ||
    scanned.segments.length === 0
  ) {
    return false
  }

  return scanned.segments.every((segment, index) => {
    if (segment.text === 'true' || segment.text === ':') {
      return true
    }
    if (isHandoffSafeGitSegment(segment.text)) {
      return true
    }
    if (HANDOFF_SAFE_BASH_SEGMENT_PATTERN.test(segment.text) && isReadOnlyGitSegment(segment.text)) {
      return true
    }
    const nextSegment = scanned.segments[index + 1]
    return (
      /^\s*cat\s*$/.test(segment.text) &&
      segment.nextOp === '|' &&
      nextSegment !== undefined &&
      WORKDESK_SAVE_SEGMENT_PATTERN.test(nextSegment.text)
    )
  })
}

const SONNET_DISALLOWED_GIT_SUBCOMMANDS = new Set([
  'add',
  'am',
  'apply',
  'cherry-pick',
  'clean',
  'commit',
  'merge',
  'pull',
  'push',
  'rebase',
  'reset',
  'restore',
  'revert',
  'stash',
  'switch',
  'checkout',
  'worktree',
])
const SONNET_DISALLOWED_WORKDESK_SUBCOMMANDS = new Set([
  'mark-verified',
  'tick',
  'archive',
  'tidy',
  'organise',
  'install',
  'uninstall',
  'update',
])

const WORKDESK_NAMESPACES = new Set(['ai', 'doc', 'app', 'dev'])

export const unwrapWorkdeskNamespace = (args: string[]): string[] => {
  if (args.length >= 2 && WORKDESK_NAMESPACES.has(args[0] ?? '')) {
    return args.slice(1)
  }
  return args
}

const isInlineScriptFlag = (cmd: string, arg: string): boolean => {
  if (cmd === 'node') {
    return /^-(?:[A-Za-z]*[ep]|-eval(?:=|$)|-print(?:=|$)|$)/.test(arg)
  }
  if (cmd === 'python' || cmd === 'python3') {
    return /^-(?:[A-Za-z]*c|$)/.test(arg)
  }
  if (cmd === 'ruby') {
    return /^-(?:[A-Za-z]*e|$)/.test(arg)
  }
  return false
}

const VERIFICATION_SAFE_GIT_SUBCOMMANDS = new Set(['add', 'commit', 'push'])

export const isBashRepoMutating = (
  command: string,
  depth = 0,
  options?: { allowGitCommitAndPush?: boolean; ignoreWorkdeskSubcommands?: boolean },
): boolean => {
  const heredoc = splitHandoffHeredoc(command)
  if (heredoc !== undefined && heredoc.valid && heredoc.hasExtraAfterClosing) {
    if (depth >= 3) return true
    if (isBashRepoMutating(heredoc.afterClosing, depth + 1, options)) {
      return true
    }
  }
  const head = heredoc !== undefined && heredoc.valid ? heredoc.commandPrefix.replace(HEREDOC_TOKEN_PATTERN, ' ') : command
  for (const sub of extractCommandSubstitutions(head)) {
    if (depth >= 3) return true
    if (isBashRepoMutating(sub, depth + 1, options)) {
      return true
    }
  }
  const scanned = scanShellCommand(head)
  if (scanned.unsafeRedirects.some(target => !isSafeSonnetRedirectTarget(target, command))) {
    return true
  }
  for (let segIndex = 0; segIndex < scanned.segments.length; segIndex += 1) {
    const segment = scanned.segments[segIndex]
    if (segment === undefined) continue
    const { text } = segment
    const unwrapped = text.replace(/^[\s({]+/, '').replace(/[\s)}]+$/, '')
    const tokens = tokenizeSegmentArgs(unwrapped)
    const { cmd, args } = stripShellWrappers(tokens)
    if (cmd === 'workdesk' || cmd === 'workdesk.mjs') {
      const workdeskArgs = unwrapWorkdeskNamespace(args)
      const subcmd = workdeskArgs.find(arg => !arg.startsWith('-')) ?? ''
      if (options?.ignoreWorkdeskSubcommands !== true && SONNET_DISALLOWED_WORKDESK_SUBCOMMANDS.has(subcmd)) {
        return true
      }
      if (subcmd === 'run-check') {
        const innerCommands = extractRunCheckUnderlyingCommands(unwrapped)
        if (innerCommands.some(inner => depth >= 3 || isBashRepoMutating(inner, depth + 1, options))) {
          return true
        }
      }
      continue
    }
    if (cmd === 'sh' || cmd === 'bash' || cmd === 'zsh') {
      const cIdx = args.findIndex(arg => /^-[a-zA-Z]*c$/.test(arg))
      const innerScript = cIdx !== -1 ? args[cIdx + 1] : undefined
      if (innerScript !== undefined) {
        if (depth >= 3) return true
        if (isBashRepoMutating(innerScript, depth + 1, options)) {
          return true
        }
      }
      if (heredoc !== undefined && heredoc.valid && heredoc.body.trim() !== '') {
        if (depth >= 3) return true
        if (isBashRepoMutating(heredoc.body, depth + 1, options)) {
          return true
        }
      }
      continue
    }
    if (cmd === 'sed' && args.some(arg => arg.startsWith('-i') || arg === '--in-place' || arg.startsWith('--in-place='))) {
      return true
    }
    if (cmd === 'perl' && args.some(arg => /^-[a-zA-Z]*i/.test(arg))) {
      return true
    }
    if (cmd === 'patch') {
      return true
    }
    if (cmd === 'git') {
      const { subcommand, rest } = gitSubcommandOf(args)
      const isAllowedGit =
        options?.allowGitCommitAndPush === true && VERIFICATION_SAFE_GIT_SUBCOMMANDS.has(subcommand)
      if (
        (!isAllowedGit && SONNET_DISALLOWED_GIT_SUBCOMMANDS.has(subcommand)) ||
        (subcommand === 'branch' && !isReadOnlyGitBranchArgs(rest)) ||
        args.some(arg => arg === '--output' || arg.startsWith('--output='))
      ) {
        return true
      }
      continue
    }
    if (cmd === 'rm') {
      const targets = args.filter(arg => !arg.startsWith('-'))
      if (targets.some(t => !isSafeSonnetRedirectTarget(t, command))) {
        return true
      }
    }
    if (cmd === 'tee') {
      const targets = args.filter(arg => !arg.startsWith('-'))
      if (targets.some(t => !isSafeSonnetRedirectTarget(t, command))) {
        return true
      }
    }
    if ((cmd === 'mv' || cmd === 'cp') && args.length >= 2) {
      const dest = args.filter(arg => !arg.startsWith('-')).at(-1) ?? ''
      if (dest !== '' && !isSafeSonnetRedirectTarget(dest, command)) {
        return true
      }
    }
    if (cmd === 'node' || cmd === 'python' || cmd === 'python3' || cmd === 'ruby') {
      const pipedStdin = segIndex > 0 && scanned.segments[segIndex - 1]?.nextOp === '|'
      const hasInlineFlag = args.some(arg => isInlineScriptFlag(cmd, arg))
      if (heredoc !== undefined || pipedStdin || hasInlineFlag) {
        const payload =
          heredoc !== undefined && heredoc.valid
            ? `${unwrapped}\n${heredoc.body}`
            : heredoc !== undefined || pipedStdin
              ? command
              : unwrapped
        if (SCRIPT_WRITER_PATTERN.test(payload)) {
          return true
        }
      }
    }
  }
  return false
}

export const isBashVerificationInvalidating = (command: string): boolean =>
  isBashRepoMutating(command, 0, { allowGitCommitAndPush: true, ignoreWorkdeskSubcommands: true })

const STEP_WORKER_ALLOWED_WORKDESK_SUBCOMMANDS = new Set(['show', 'list', 'browser'])
const PLAN_UPDATER_ALLOWED_WORKDESK_SUBCOMMANDS = new Set([
  'check',
  'show',
  'list',
  'search',
  'build-lessons',
  'stuck-packet',
  'template',
])
const STEP_WORKER_DISALLOWED_GIT_SUBCOMMANDS = new Set([
  'commit',
  'push',
  'pull',
  'merge',
  'cherry-pick',
  'revert',
  'reset',
  'checkout',
  'switch',
  'restore',
  'stash',
  'clean',
  'rebase',
  'worktree',
])
const SHELL_LEADING_KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', 'time'])
const SHELL_WRAPPERS_NO_ARG = new Set(['command', 'builtin', 'exec', 'nohup'])
const WORKDESK_DOC_BASH_PATH_PATTERN =
  /(?:[/\\]Documents[/\\]Workdesk[/\\]|[/\\](?:Handoffs|Plans|Work Logs|Tickets|Reviews|PR Guides|Day Records|Goals|Progress Reports|Codebase Docs|Context Documents|Voice Profiles|Drafts)[/\\][^'"\s;&|]*?\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+\.md\b)/i

export const extractHandoffReadyCounts = (output: string): { ready: number; open: number } | undefined => {
  const match = HAIKU_READY_LINE_PATTERN.exec(output)
  if (match === null) return undefined
  const ready = Number.parseInt(match[1] ?? '', 10)
  const open = Number.parseInt(match[2] ?? '', 10)
  if (!Number.isFinite(ready) || !Number.isFinite(open)) return undefined
  return { ready, open }
}

const extractCommandSubstitutions = (text: string): string[] => {
  const found: string[] = []
  let quote: "'" | '"' | null = null
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? ''
    const next = text[i + 1] ?? ''
    if (quote === "'") {
      if (ch === "'") quote = null
      continue
    }
    if (ch === '\\' && next !== '') {
      i += 1
      continue
    }
    if (quote === null && ch === "'") {
      quote = "'"
      continue
    }
    if (ch === '"') {
      quote = quote === '"' ? null : '"'
      continue
    }
    if (ch === '$' && next === '(') {
      let depth = 1
      let j = i + 2
      while (j < text.length && depth > 0) {
        if (text[j] === '\\' && j + 1 < text.length) {
          j += 2
          continue
        }
        if (text[j] === '$' && text[j + 1] === '(') {
          depth += 1
          j += 2
          continue
        }
        if (text[j] === ')') depth -= 1
        j += 1
      }
      found.push(text.slice(i + 2, depth === 0 ? j - 1 : j))
      i = j - 1
      continue
    }
    if (ch === '`') {
      let j = i + 1
      while (j < text.length && text[j] !== '`') {
        if (text[j] === '\\' && j + 1 < text.length) j += 2
        else j += 1
      }
      found.push(text.slice(i + 1, j))
      i = j
    }
  }
  return found
}

const stripShellWrappers = (tokens: string[]): { cmd: string; args: string[] } => {
  let idx = 0
  while (idx < tokens.length) {
    const tok = tokens[idx] ?? ''
    if (SHELL_LEADING_KEYWORDS.has(tok) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
      idx += 1
      continue
    }
    const base = tok.split('/').at(-1) ?? ''
    if (SHELL_WRAPPERS_NO_ARG.has(base)) {
      idx += 1
      while (idx < tokens.length && (tokens[idx] ?? '').startsWith('-')) idx += 1
      continue
    }
    if (base === 'env') {
      idx += 1
      while (idx < tokens.length) {
        const arg = tokens[idx] ?? ''
        if (arg === '-u' || arg === '-C' || arg === '-S') {
          idx += 2
        } else if (arg.startsWith('-') || /^[A-Za-z_][A-Za-z0-9_]*=/.test(arg)) {
          idx += 1
        } else {
          break
        }
      }
      continue
    }
    if (base === 'timeout' || base === 'nice') {
      idx += 1
      while (idx < tokens.length && (tokens[idx] ?? '').startsWith('-')) {
        const flag = tokens[idx] ?? ''
        idx += flag === '-k' || flag === '-s' || flag === '-n' ? 2 : 1
      }
      if (base === 'timeout' && idx < tokens.length) idx += 1 // duration arg
      continue
    }
    break
  }
  let cmd = (tokens[idx] ?? '').split('/').at(-1) ?? ''
  let args = tokens.slice(idx + 1)
  if (cmd === 'node' && (args[0] ?? '').split('/').at(-1) === 'workdesk.mjs') {
    cmd = 'workdesk.mjs'
    args = args.slice(1)
  }
  return { cmd, args }
}

export const isStepWorkerDisallowedBash = (
  command: string,
  depth = 0,
): { reason: 'doc' | 'cli' | 'git' } | undefined => {
  const heredoc = splitHandoffHeredoc(command)
  if (heredoc !== undefined && heredoc.valid && heredoc.hasExtraAfterClosing) {
    if (depth >= 3) return { reason: 'git' }
    const trailing = isStepWorkerDisallowedBash(heredoc.afterClosing, depth + 1)
    if (trailing !== undefined) return trailing
  }
  const head = heredoc !== undefined && heredoc.valid ? heredoc.commandPrefix.replace(HEREDOC_TOKEN_PATTERN, ' ') : command
  for (const sub of extractCommandSubstitutions(head)) {
    if (depth >= 3) return { reason: 'git' }
    const inner = isStepWorkerDisallowedBash(sub, depth + 1)
    if (inner !== undefined) return inner
  }
  const scanned = scanShellCommand(head)

  if (scanned.unsafeRedirects.some(target => WORKDESK_DOC_BASH_PATH_PATTERN.test(target))) {
    return { reason: 'doc' }
  }

  for (const { text } of scanned.segments) {
    const unwrapped = text.replace(/^[\s({]+/, '').replace(/[\s)}]+$/, '')
    const tokens = tokenizeSegmentArgs(unwrapped)
    const { cmd, args } = stripShellWrappers(tokens)
    if (cmd === 'sh' || cmd === 'bash' || cmd === 'zsh') {
      const cIdx = args.findIndex(arg => /^-[a-zA-Z]*c$/.test(arg))
      const innerScript = cIdx !== -1 ? args[cIdx + 1] : undefined
      if (innerScript !== undefined) {
        if (depth >= 3) return { reason: 'git' }
        const inner = isStepWorkerDisallowedBash(innerScript, depth + 1)
        if (inner !== undefined) return inner
      }
      if (heredoc !== undefined && heredoc.valid && heredoc.body.trim() !== '') {
        if (depth >= 3) return { reason: 'git' }
        const inner = isStepWorkerDisallowedBash(heredoc.body, depth + 1)
        if (inner !== undefined) return inner
      }
    }
    if (cmd === 'workdesk' || cmd === 'workdesk.mjs') {
      const subcmd = unwrapWorkdeskNamespace(args).find(arg => !arg.startsWith('-')) ?? ''
      if (!STEP_WORKER_ALLOWED_WORKDESK_SUBCOMMANDS.has(subcmd)) {
        return { reason: 'cli' }
      }
      continue
    }
    if (cmd === 'git') {
      const { subcommand } = gitSubcommandOf(args)
      if (STEP_WORKER_DISALLOWED_GIT_SUBCOMMANDS.has(subcommand)) {
        return { reason: 'git' }
      }
      continue
    }
    if (WORKDESK_DOC_BASH_PATH_PATTERN.test(unwrapped) && isBashRepoMutating(command, depth)) {
      return { reason: 'doc' }
    }
  }
  return undefined
}

const BROWSER_ALLOW_ENV_OVERRIDE_PATTERN =
  /(?:^|\s)WORKDESK_BROWSER_(?:ALLOWED_URLS|EXTRA_ORIGINS|ALLOWED_URLS_FILE)=/
const BROWSER_ALLOW_ENV_NAME_PATTERN =
  /\bWORKDESK_BROWSER_(?:ALLOWED_URLS|EXTRA_ORIGINS|ALLOWED_URLS_FILE)\b/
const BROWSER_ALLOWLIST_FILE_PATTERN = /(?:^|[/\\])browser-allowed-urls\.json$/i
const BROWSER_ALLOWLIST_BASH_PATH_PATTERN = /(?:^|[\s'"=:/\\])browser-allowed-urls\.json\b/i

const isBrowserAllowlistFilePath = (filePath: string, customFile?: string): boolean => {
  const trimmed = filePath.trim()
  if (trimmed === '') return false
  if (BROWSER_ALLOWLIST_FILE_PATTERN.test(trimmed)) return true
  if (customFile !== undefined && customFile.trim() !== '') {
    const customTrimmed = customFile.trim()
    if (trimmed === customTrimmed) return true
    const customBase = customTrimmed.split(/[/\\]/).at(-1)
    if (customBase !== undefined && customBase !== '' && trimmed.endsWith(`/${customBase}`)) {
      return trimmed.includes(customTrimmed)
    }
  }
  return false
}

const isWorkdeskBrowserAllowMutation = (args: string[]): boolean => {
  const positionals = args.filter(arg => !arg.startsWith('-'))
  if (positionals[0] !== 'browser' || positionals[1] !== 'allow') return false
  const allowAction = (positionals[2] ?? '').toLowerCase()
  return allowAction !== '' && allowAction !== 'list' && allowAction !== 'status'
}

export const isBrowserAllowlistTamperBash = (
  command: string,
  customFile?: string,
  depth = 0,
): boolean => {
  const heredoc = splitHandoffHeredoc(command)
  if (heredoc !== undefined && heredoc.valid && heredoc.hasExtraAfterClosing) {
    if (depth >= 3) return true
    if (isBrowserAllowlistTamperBash(heredoc.afterClosing, customFile, depth + 1)) return true
  }
  const head =
    heredoc !== undefined && heredoc.valid ? heredoc.commandPrefix.replace(HEREDOC_TOKEN_PATTERN, ' ') : command
  for (const sub of extractCommandSubstitutions(head)) {
    if (depth >= 3) return true
    if (isBrowserAllowlistTamperBash(sub, customFile, depth + 1)) return true
  }
  const scanned = scanShellCommand(head)
  if (scanned.unsafeRedirects.some(target => isBrowserAllowlistFilePath(target, customFile))) {
    return true
  }
  for (const { text } of scanned.segments) {
    const unwrapped = text.replace(/^[\s({]+/, '').replace(/[\s)}]+$/, '')
    const tokens = tokenizeSegmentArgs(unwrapped)
    if (tokens.some(token => BROWSER_ALLOW_ENV_OVERRIDE_PATTERN.test(token))) {
      return true
    }
    const { cmd, args } = stripShellWrappers(tokens)
    if (cmd === 'sh' || cmd === 'bash' || cmd === 'zsh') {
      const cIdx = args.findIndex(arg => /^-[a-zA-Z]*c$/.test(arg))
      const innerScript = cIdx !== -1 ? args[cIdx + 1] : undefined
      if (innerScript !== undefined) {
        if (depth >= 3) return true
        if (isBrowserAllowlistTamperBash(innerScript, customFile, depth + 1)) return true
      }
      if (heredoc !== undefined && heredoc.valid && heredoc.body.trim() !== '') {
        if (depth >= 3) return true
        if (isBrowserAllowlistTamperBash(heredoc.body, customFile, depth + 1)) return true
      }
    }
    if (cmd === 'workdesk' || cmd === 'workdesk.mjs') {
      const workdeskArgs = unwrapWorkdeskNamespace(args)
      if (isWorkdeskBrowserAllowMutation(workdeskArgs)) {
        return true
      }
      const subcmd = workdeskArgs.find(arg => !arg.startsWith('-')) ?? ''
      if (subcmd === 'run-check') {
        const innerCommands = extractRunCheckUnderlyingCommands(unwrapped)
        if (innerCommands.some(inner => depth >= 3 || isBrowserAllowlistTamperBash(inner, customFile, depth + 1))) {
          return true
        }
      }
      continue
    }
    if (cmd === 'node') {
      const scriptIdx = args.findIndex(arg => (arg.split('/').at(-1) ?? '') === 'workdesk.mjs')
      if (scriptIdx !== -1 && isWorkdeskBrowserAllowMutation(unwrapWorkdeskNamespace(args.slice(scriptIdx + 1)))) {
        return true
      }
    }
    if (
      (cmd === 'node' || cmd === 'python' || cmd === 'python3' || cmd === 'ruby' || cmd === 'perl') &&
      args.some(arg => isInlineScriptFlag(cmd, arg) || (cmd === 'perl' && /^-[A-Za-z]*e$/.test(arg))) &&
      BROWSER_ALLOW_ENV_NAME_PATTERN.test(unwrapped)
    ) {
      return true
    }
    const mentionsAllowFile =
      BROWSER_ALLOWLIST_BASH_PATH_PATTERN.test(unwrapped) ||
      (customFile !== undefined && customFile.trim() !== '' && unwrapped.includes(customFile.trim()))
    if (mentionsAllowFile && isBashRepoMutating(unwrapped, depth)) {
      return true
    }
  }
  return false
}

export const isBrowserAllowlistTamperTool = (
  call: ToolCallInput,
  customFile?: string,
): boolean => {
  if (FILE_CHANGING_TOOLS.includes(call.tool)) {
    const target = extractTargetFilePath(call)
    return target !== undefined && isBrowserAllowlistFilePath(target, customFile)
  }
  if (call.tool === 'Bash' && typeof call.command === 'string') {
    return isBrowserAllowlistTamperBash(call.command, customFile)
  }
  return false
}

const hasDisallowedPlanUpdaterWorkdeskCli = (command: string, depth = 0): boolean => {
  const heredoc = splitHandoffHeredoc(command)
  if (heredoc !== undefined && heredoc.valid && heredoc.hasExtraAfterClosing) {
    if (depth >= 3) return true
    if (hasDisallowedPlanUpdaterWorkdeskCli(heredoc.afterClosing, depth + 1)) {
      return true
    }
  }
  const head =
    heredoc !== undefined && heredoc.valid ? heredoc.commandPrefix.replace(HEREDOC_TOKEN_PATTERN, ' ') : command
  for (const sub of extractCommandSubstitutions(head)) {
    if (depth >= 3) return true
    if (hasDisallowedPlanUpdaterWorkdeskCli(sub, depth + 1)) {
      return true
    }
  }
  const scanned = scanShellCommand(head)
  for (const { text } of scanned.segments) {
    const unwrapped = text.replace(/^[\s({]+/, '').replace(/[\s)}]+$/, '')
    const tokens = tokenizeSegmentArgs(unwrapped)
    const { cmd, args } = stripShellWrappers(tokens)
    if (cmd === 'sh' || cmd === 'bash' || cmd === 'zsh') {
      const cIdx = args.findIndex(arg => /^-[a-zA-Z]*c$/.test(arg))
      const innerScript = cIdx !== -1 ? args[cIdx + 1] : undefined
      if (innerScript !== undefined) {
        if (depth >= 3) return true
        if (hasDisallowedPlanUpdaterWorkdeskCli(innerScript, depth + 1)) {
          return true
        }
      }
      if (heredoc !== undefined && heredoc.valid && heredoc.body.trim() !== '') {
        if (depth >= 3) return true
        if (hasDisallowedPlanUpdaterWorkdeskCli(heredoc.body, depth + 1)) {
          return true
        }
      }
    }
    if (cmd === 'workdesk' || cmd === 'workdesk.mjs') {
      const subcmd = unwrapWorkdeskNamespace(args).find(arg => !arg.startsWith('-')) ?? ''
      if (!PLAN_UPDATER_ALLOWED_WORKDESK_SUBCOMMANDS.has(subcmd)) {
        return true
      }
    }
  }
  return false
}

export const isPlanUpdaterWrapupAllowedBash = (command: string): boolean => {
  if (isBashRepoMutating(command)) {
    return false
  }
  const heredoc = splitHandoffHeredoc(command)
  let head = command
  if (heredoc !== undefined) {
    if (!heredoc.valid || heredoc.hasExtraAfterClosing) {
      return false
    }
    const strippedPrefix = heredoc.commandPrefix.replace(HEREDOC_TOKEN_PATTERN, ' ')
    if (strippedPrefix.includes('<<')) {
      return false
    }
    head = strippedPrefix
  }
  const scanned = scanShellCommand(head)
  if (
    scanned.hasCommandSubstitution ||
    scanned.hasBackgroundOp ||
    scanned.unsafeRedirects.length > 0 ||
    scanned.segments.length === 0 ||
    scanned.segments.length > 2
  ) {
    return false
  }
  if (scanned.segments.length === 1) {
    const seg = scanned.segments[0]
    if (seg === undefined) return false
    const unwrapped = seg.text.replace(/^[\s({]+/, '').replace(/[\s)}]+$/, '')
    const { cmd, args } = stripShellWrappers(tokenizeSegmentArgs(unwrapped))
    if (cmd !== 'workdesk' && cmd !== 'workdesk.mjs') {
      return false
    }
    const subcmd = unwrapWorkdeskNamespace(args).find(arg => !arg.startsWith('-')) ?? ''
    if (subcmd === 'build-lessons') {
      return true
    }
    return heredoc === undefined && subcmd === 'check'
  }
  const [first, second] = scanned.segments
  if (first === undefined || second === undefined || first.nextOp !== '|') {
    return false
  }
  const firstUnwrapped = first.text.replace(/^[\s({]+/, '').replace(/[\s)}]+$/, '')
  const firstParsed = stripShellWrappers(tokenizeSegmentArgs(firstUnwrapped))
  const isSafeFeeder =
    firstParsed.cmd === 'echo' ||
    firstParsed.cmd === 'printf' ||
    (firstParsed.cmd === 'cat' && heredoc !== undefined && firstParsed.args.length === 0)
  if (!isSafeFeeder) {
    return false
  }
  const secondUnwrapped = second.text.replace(/^[\s({]+/, '').replace(/[\s)}]+$/, '')
  const secondParsed = stripShellWrappers(tokenizeSegmentArgs(secondUnwrapped))
  if (secondParsed.cmd !== 'workdesk' && secondParsed.cmd !== 'workdesk.mjs') {
    return false
  }
  const subcmd = unwrapWorkdeskNamespace(secondParsed.args).find(arg => !arg.startsWith('-')) ?? ''
  return subcmd === 'build-lessons'
}

export const isBuildLessonsRecordBash = (command: string): boolean => {
  const heredoc = splitHandoffHeredoc(command)
  const head =
    heredoc !== undefined && heredoc.valid
      ? heredoc.commandPrefix.replace(HEREDOC_TOKEN_PATTERN, ' ')
      : (command.split('<<')[0] ?? '')
  const scanned = scanShellCommand(head)
  return scanned.segments.some(({ text }) => {
    const unwrapped = text.replace(/^[\s({]+/, '').replace(/[\s)}]+$/, '')
    const { cmd, args } = stripShellWrappers(tokenizeSegmentArgs(unwrapped))
    if (cmd !== 'workdesk' && cmd !== 'workdesk.mjs') {
      return false
    }
    const positionals = unwrapWorkdeskNamespace(args).filter(arg => !arg.startsWith('-'))
    return positionals[0] === 'build-lessons' && positionals[1] === 'record'
  })
}

export const isBuildLessonsRecordSavedOutput = (output: string): boolean =>
  /^(?:Recorded|Already recorded) build lesson:/m.test(output)

export const isPlanUpdaterDisallowedTool = (
  call: ToolCallInput,
  activePlanId?: string,
): 'repo' | 'other_doc' | undefined => {
  if (FILE_CHANGING_TOOLS.includes(call.tool)) {
    if (!isDocumentEdited(call)) {
      return 'repo'
    }
    const targetPath =
      call.tool === 'NotebookEdit'
        ? 'notebook_path' in call && typeof call.notebook_path === 'string'
          ? call.notebook_path
          : ''
        : call.tool === 'Edit' || call.tool === 'Write'
          ? call.file_path
          : ''
    if (!PLAN_DIR_PATTERN.test(targetPath) || PATH_TRAVERSAL_PATTERN.test(targetPath)) {
      return 'other_doc'
    }
    const docIds = idsNamedIn(targetPath, DOCUMENT_PATH_PATTERN)
    if (activePlanId !== undefined && !docIds.includes(activePlanId)) {
      return 'other_doc'
    }
    return undefined
  }
  if (call.tool === 'Bash') {
    if (hasDisallowedPlanUpdaterWorkdeskCli(call.command)) {
      return 'other_doc'
    }
    if (isBashRepoMutating(call.command)) {
      return 'repo'
    }
  }
  return undefined
}

export const isPlanUpdaterNeedsUser = (answer: { text?: string; result?: unknown; isError?: boolean }): boolean => {
  if (answer.isError === true) {
    return false
  }
  const text =
    typeof answer.text === 'string' && answer.text !== ''
      ? answer.text
      : typeof answer.result === 'string'
        ? answer.result
        : ''
  return /^\s*(?:[-*]\s*)?(?:\*\*Result:\*\*|\*\*Result\*\*:|Result:)\s*`?needs-user`?\b/im.test(text)
}

export const isPathInsideRoot = (filePath: string, root: string): boolean => {
  if (filePath.trim() === '' || root.trim() === '') {
    return false
  }
  const cleanRoot = root.replace(/[\\/]+$/, '')
  const cleanPath = filePath.replace(/[\\/]+$/, '')
  if (!/^(?:\/|[A-Za-z]:[\\/])/.test(cleanPath)) {
    // Relative paths resolve against cwd/repo
    return true
  }
  return cleanPath === cleanRoot || cleanPath.startsWith(`${cleanRoot}/`) || cleanPath.startsWith(`${cleanRoot}\\`)
}

const isHandoffSafeBash = (command: string): boolean => {
  const heredoc = splitHandoffHeredoc(command)

  if (heredoc !== undefined) {
    if (!heredoc.valid || heredoc.hasExtraAfterClosing) {
      return false
    }

    const strippedPrefix = heredoc.commandPrefix.replace(HEREDOC_TOKEN_PATTERN, ' ')

    if (strippedPrefix.includes('<<')) {
      return false
    }

    return isHandoffSafeSegments(strippedPrefix)
  }

  return isHandoffSafeSegments(command)
}

export const isHandoffSaveComplete = (e: ToolCallInput): boolean => {
  let markdown: string | undefined

  if (e.tool === 'Write') {
    markdown = e.content
  } else if (e.tool === 'Bash') {
    const heredoc = splitHandoffHeredoc(e.command)
    if (heredoc !== undefined && heredoc.valid) {
      markdown = heredoc.body
    }
  }

  if (markdown === undefined) {
    return false
  }

  const lines = markdown.split(/\r?\n/)
  const nextStepsIndex = lines.findIndex(line => /^##\s+Next steps\s*$/i.test(line))

  if (nextStepsIndex === -1) {
    return false
  }

  const sectionLines: string[] = []
  for (let i = nextStepsIndex + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (/^##\s+/.test(line)) {
      break
    }
    sectionLines.push(line)
  }

  if (!sectionLines.some(line => line.trim() !== '')) {
    return false
  }

  return !sectionLines.some(line => /^\s*[-*+]\s+\[\s\]\s/.test(line))
}

const isBuildResetSafeBash = (command: string): boolean => {
  const heredoc = splitHandoffHeredoc(command)
  if (heredoc !== undefined) {
    return false
  }
  const scanned = scanShellCommand(command)
  if (
    scanned.hasCommandSubstitution ||
    scanned.hasBackgroundOp ||
    scanned.unsafeRedirects.length > 0 ||
    scanned.segments.length === 0
  ) {
    return false
  }
  return scanned.segments.every(
    segment =>
      BUILD_RESET_SAFE_BASH_SEGMENT_PATTERN.test(segment.text) &&
      isReadOnlyGitSegment(segment.text) &&
      !(/\b(?:workdesk|workdesk\.mjs)["']?\s+(?:(?:ai|doc|app|dev)\s+)?run-check\b/.test(segment.text) &&
        isBashRepoMutating(segment.text)),
  )
}

export function isBuildResetSafeTool($: EngineInterface, e: ToolCallInput): boolean {
  if (e.tool === 'Bash') {
    return isBuildResetSafeBash(e.command)
  }

  if (e.tool === 'Read') {
    return idsNamedIn(e.file_path, DOCUMENT_PATH_PATTERN).length > 0 || e.file_path.startsWith($.plugin.root)
  }

  if (e.tool === 'Edit' || e.tool === 'Write') {
    return isDocumentEdited(e)
  }

  return false
}

export function isHandoffSafeTool($: EngineInterface, e: ToolCallInput): boolean {
  if (HANDOFF_TOOL_NAME_PATTERN.test(e.tool)) {
    return true
  }

  if (e.tool === 'Skill') {
    return typeof e.skill === 'string' && HANDOFF_SKILL_PATTERN.test(e.skill)
  }

  if (e.tool === 'Bash') {
    return isHandoffSafeBash(e.command)
  }

  if (e.tool === 'Read') {
    return idsNamedIn(e.file_path, DOCUMENT_PATH_PATTERN).length > 0 || e.file_path.startsWith($.plugin.root)
  }

  if (e.tool === 'Edit' || e.tool === 'Write') {
    return isDocumentEdited(e)
  }

  return false
}

export const extractDocumentIdFromPath = (path: string): string | undefined =>
  DOCUMENT_FILE_ID_PATTERN.exec(path.trim())?.[1]

const frontMatterOf = (text: string): string => /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1] ?? ''

const shownParts = (output: string): { header: string; body: string } => {
  const match = /\r?\n\r?\n/.exec(output)
  if (match === null) {
    return { header: output, body: '' }
  }
  return { header: output.slice(0, match.index), body: output.slice(match.index + match[0].length) }
}

export const extractShownHandoff = (
  output: string,
  command?: string,
): { id: string; isEligible: boolean } | undefined => {
  const fileStart = /^File:\s*/m.exec(output)
  if (fileStart === null) {
    return undefined
  }
  const { header, body } = shownParts(output.slice(fileStart.index))
  const filePath = SHOWN_FILE_LINE_PATTERN.exec(header)?.[1]?.trim()
  if (filePath === undefined) {
    return undefined
  }
  const id = extractDocumentIdFromPath(filePath)
  if (id === undefined) {
    return undefined
  }
  const frontMatter = frontMatterOf(body)
  const isHandoff =
    HANDOFF_DIR_PATTERN.test(filePath) ||
    HANDOFF_FRONT_MATTER_KIND_PATTERN.test(frontMatter) ||
    (command !== undefined && SHOW_HANDOFF_COMMAND_PATTERN.test(command.split('<<')[0] ?? ''))
  if (!isHandoff) {
    return undefined
  }
  const isEligible =
    !SHOWN_INACTIVE_OR_FOREIGN_PATTERN.test(header) && !ARCHIVED_FRONT_MATTER_PATTERN.test(frontMatter)
  return { id, isEligible }
}

export const extractReferencedHandoffId = (reference: string, loadedText: string): string | undefined => {
  if (!/^#handoff:/i.test(reference)) {
    return undefined
  }
  const fileStart = /^File:\s*/m.exec(loadedText)
  if (fileStart === null) {
    return undefined
  }
  const found = extractShownHandoff(loadedText.slice(fileStart.index))
  return found?.isEligible ? found.id : undefined
}

export const extractReplacedHandoffId = (e: ToolCallInput, output: string): string | undefined => {
  const replaced = REPLACED_HANDOFF_LINE_PATTERN.exec(output)?.[1]
  if (replaced !== undefined) {
    return replaced
  }
  if (e.tool === 'Bash') {
    return REPLACES_FLAG_VALUE_PATTERN.exec(e.command.split('<<')[0] ?? '')?.[1]
  }
  if (e.tool === 'Write') {
    return REPLACES_FRONT_MATTER_PATTERN.exec(frontMatterOf(e.content))?.[1]
  }
  return undefined
}

export const extractPickupHandoffUpdate = (
  args: string,
  picked: Picked,
): Partial<SessionActivity> | undefined => {
  const words = args.trim().split(/\s+/).filter(Boolean)
  if ((words.at(-1) ?? '').toLowerCase() === 'list') {
    return undefined
  }
  const [firstWord = KIND_PICKED_WITH_NO_ARGUMENTS, secondWord] = words
  if (firstWord.toLowerCase() !== 'handoff' && PICKUP_NON_HANDOFF_WORDS.has(firstWord.toLowerCase())) {
    return undefined
  }
  if (typeof picked === 'object') {
    return { activeHandoffId: picked.id, pendingPickupHandoff: false }
  }
  const explicitId = firstWord.toLowerCase() === 'handoff' ? secondWord : firstWord
  if (explicitId !== undefined && SAFE_DOCUMENT_ID_PATTERN.test(explicitId)) {
    return { activeHandoffId: explicitId, pendingPickupHandoff: true }
  }
  return { pendingPickupHandoff: true }
}

export const extractBuildPlanUpdate = (
  args: string,
  picked: Picked,
): Partial<SessionActivity> | undefined => {
  if (typeof picked === 'object') {
    return { activePlanId: picked.id }
  }
  const words = args.trim().split(/\s+/).filter(Boolean).map(word => word.replace(/^#plan:/i, ''))
  const explicitId = words.find(word => SAFE_DOCUMENT_ID_PATTERN.test(word))
  return explicitId !== undefined ? { activePlanId: explicitId } : undefined
}

export const extractPlanTrackingUpdate = (
  e: ToolCallInput,
  output: string,
  current?: SessionActivity,
): Partial<SessionActivity> | undefined => {
  const savedPlanId = SAVED_PLAN_LINE_PATTERN.exec(output)?.[1]
  if (savedPlanId !== undefined) {
    return { activePlanId: savedPlanId }
  }
  if (current?.isBuildActive && current.buildTargetKind !== 'handoff' && e.tool === 'Bash') {
    const head = e.command.split('<<')[0] ?? ''
    if (!WORKDESK_SHOW_COMMAND_PATTERN.test(head)) {
      return undefined
    }
    const fileStart = /^File:\s*/m.exec(output)
    if (fileStart === null) {
      return undefined
    }
    const { header, body } = shownParts(output.slice(fileStart.index))
    const filePath = SHOWN_FILE_LINE_PATTERN.exec(header)?.[1]?.trim()
    if (filePath === undefined) {
      return undefined
    }
    const id = extractDocumentIdFromPath(filePath)
    if (id === undefined) {
      return undefined
    }
    const frontMatter = frontMatterOf(body)
    const isPlan =
      SHOW_PLAN_COMMAND_PATTERN.test(head) ||
      PLAN_DIR_PATTERN.test(filePath) ||
      PLAN_FRONT_MATTER_KIND_PATTERN.test(frontMatter)
    if (
      !isPlan ||
      SHOWN_INACTIVE_OR_FOREIGN_PATTERN.test(header) ||
      ARCHIVED_FRONT_MATTER_PATTERN.test(frontMatter)
    ) {
      return undefined
    }
    return { activePlanId: id }
  }
  if (
    current?.isBuildActive &&
    current.buildTargetKind !== 'handoff' &&
    current.activePlanId === undefined &&
    (e.tool === 'Read' || e.tool === 'Edit') &&
    PLAN_DIR_PATTERN.test(e.file_path)
  ) {
    const id = extractDocumentIdFromPath(e.file_path)
    if (id === undefined) {
      return undefined
    }
    if (e.tool === 'Read') {
      const strippedOutput = output.replace(/^\s*\d+→/gm, '')
      if (ARCHIVED_FRONT_MATTER_PATTERN.test(frontMatterOf(strippedOutput))) {
        return undefined
      }
    }
    return { activePlanId: id }
  }
  return undefined
}

const VERIFIER_WARNING_PREFIX = /^\[Workdesk verifier warning:/m
const LEADING_TOOLS_USED_LINES = /^(?:\s*Tools used:[^\r\n]*(?:\r?\n|$))+/i
const BUILD_VERIFIER_FAIL_LINE_PATTERN =
  /^\s*(?:(?:[-*+]|\d+\.|>|#{1,6})\s+)*\*{0,2}(?:Result|Verdict)\*{0,2}\s*:\*{0,2}\s*(?:\*{0,2}`?|`?\*{0,2})(?:fail|blocked)(?:`?\*{0,2}|\*{0,2}`?)(?=$|[\s.,;:)—–-])/im
const BUILD_VERIFIER_HEADING_FAIL_PATTERN =
  /^\s*#{1,6}\s*(?:Result|Verdict)\s*\r?\n(?:\s*\r?\n)?\s*(?:[-*+]\s+)?(?:\*{0,2}`?|`?\*{0,2})(?:fail|blocked)(?:`?\*{0,2}|\*{0,2}`?)(?=$|[\s.,;:)—–-])/im
const BUILD_VERIFIER_PASS_LINE_PATTERN =
  /^\s*(?:(?:[-*+]|\d+\.|>|#{1,6})\s+)*\*{0,2}(?:Result|Verdict)\*{0,2}\s*:\*{0,2}\s*(?:\*{0,2}`?|`?\*{0,2})pass(?:`?\*{0,2}|\*{0,2}`?)(?=$|[\s.,;:)—–-])/im
const BUILD_VERIFIER_HEADING_PASS_PATTERN =
  /^\s*#{1,6}\s*(?:Result|Verdict)\s*\r?\n(?:\s*\r?\n)?\s*(?:[-*+]\s+)?(?:\*{0,2}`?|`?\*{0,2})pass(?:`?\*{0,2}|\*{0,2}`?)(?=$|[\s.,;:)—–-])/im
const FOCUSED_VERIFIER_PASS_LINE_PATTERN =
  /^(?:\*{0,2}(?:Verdict|Result)\*{0,2}\s*:\*{0,2}\s*)?(?:\*{0,2}`?|`?\*{0,2})PASS(?:`?\*{0,2}|\*{0,2}`?)(?:\.?\s*(?:[:—–-].*)?)$/

export const isFocusedVerifierPassText = (text: string): boolean => {
  if (VERIFIER_WARNING_PREFIX.test(text)) {
    return false
  }
  const cleaned = text.replace(LEADING_TOOLS_USED_LINES, '')
  const firstLine =
    cleaned
      .split(/\r?\n/)
      .map(line => line.trim())
      .find(Boolean) ?? ''
  return FOCUSED_VERIFIER_PASS_LINE_PATTERN.test(firstLine)
}

export const isBuildVerifierPassText = (text: string): boolean => {
  if (VERIFIER_WARNING_PREFIX.test(text)) {
    return false
  }
  if (BUILD_VERIFIER_FAIL_LINE_PATTERN.test(text) || BUILD_VERIFIER_HEADING_FAIL_PATTERN.test(text)) {
    return false
  }
  if (BUILD_VERIFIER_PASS_LINE_PATTERN.test(text) || BUILD_VERIFIER_HEADING_PASS_PATTERN.test(text)) {
    return true
  }
  return isFocusedVerifierPassText(text)
}

export const hasVerifierCodeInspectionStats = (result: unknown): boolean => {
  if (result === null || typeof result !== 'object') {
    return false
  }
  const obj = result as {
    toolStats?: { readCount?: unknown; searchCount?: unknown }
    toolsUsed?: unknown
  }
  if (
    obj.toolStats !== undefined &&
    obj.toolStats !== null &&
    typeof obj.toolStats === 'object' &&
    ((typeof obj.toolStats.readCount === 'number' && obj.toolStats.readCount > 0) ||
      (typeof obj.toolStats.searchCount === 'number' && obj.toolStats.searchCount > 0))
  ) {
    return true
  }
  return (
    Array.isArray(obj.toolsUsed) &&
    obj.toolsUsed.some(tool => tool === 'Read' || tool === 'Grep' || tool === 'Glob' || tool === 'LSP')
  )
}

type VerifierResultShape = {
  turnLimit?: unknown
  noReportNote?: unknown
  handback?: unknown
  handbackReport?: { text?: unknown }
  content?: unknown
  harnessNoteCount?: unknown
  harnessTailCount?: unknown
  toolsUsedLine?: unknown
  adviceNotes?: unknown
  resolvedModel?: unknown
  modelsUsed?: unknown
}

const stripLeadingHarnessLines = (raw: string, result: VerifierResultShape | undefined): string => {
  let text = raw.trimStart()
  if (typeof result?.toolsUsedLine === 'string' && result.toolsUsedLine.trim() !== '') {
    const prefix = result.toolsUsedLine.trim()
    if (text.startsWith(prefix)) {
      text = text.slice(prefix.length).trimStart()
    }
  }
  if (Array.isArray(result?.adviceNotes)) {
    for (const note of result.adviceNotes) {
      if (typeof note === 'string' && note.trim() !== '' && text.startsWith(note.trim())) {
        text = text.slice(note.trim().length).trimStart()
      }
    }
  }
  return text.replace(LEADING_TOOLS_USED_LINES, '')
}

export const extractVerifierReportText = (
  answer: { text?: string; result?: unknown },
  reportedText?: string,
): string => {
  const result =
    answer.result !== null && typeof answer.result === 'object'
      ? (answer.result as VerifierResultShape)
      : undefined
  if (
    result?.handbackReport !== null &&
    typeof result?.handbackReport === 'object' &&
    typeof result.handbackReport.text === 'string' &&
    result.handbackReport.text.trim() !== ''
  ) {
    return result.handbackReport.text
  }
  if (typeof reportedText === 'string' && reportedText.trim() !== '') {
    return reportedText
  }
  if (Array.isArray(result?.content)) {
    const blocks = result.content
    const start =
      typeof result.harnessNoteCount === 'number' && result.harnessNoteCount > 0 ? result.harnessNoteCount : 0
    const end =
      typeof result.harnessTailCount === 'number' && result.harnessTailCount > 0
        ? Math.max(start, blocks.length - result.harnessTailCount)
        : blocks.length
    const fromContent = blocks
      .slice(start, end)
      .filter(
        (block): block is { type: 'text'; text: string } =>
          block !== null &&
          typeof block === 'object' &&
          (block as { type?: unknown }).type === 'text' &&
          typeof (block as { text?: unknown }).text === 'string',
      )
      .map(block => block.text)
      .join('\n')
      .trim()
    if (fromContent !== '') {
      return fromContent
    }
  }
  return stripLeadingHarnessLines(answer.text ?? '', result)
}

export const evaluateVerifierOutcome = (
  subagentType: string,
  answer: { isError?: boolean; text?: string; result?: unknown },
  modelEnv: ModelEnv,
  extra?: { reportedText?: string; reportStatus?: string; fallbackModel?: string },
): { outcome: 'passed' | 'not_passed'; reason?: string } => {
  if (answer.isError === true) {
    return { outcome: 'not_passed', reason: `${subagentType} returned an error` }
  }
  if (extra?.reportStatus !== undefined && extra.reportStatus !== 'completed') {
    return {
      outcome: 'not_passed',
      reason: `${subagentType} ended with status "${extra.reportStatus}" instead of "completed"`,
    }
  }
  if (VERIFIER_WARNING_PREFIX.test(answer.text ?? '')) {
    return { outcome: 'not_passed', reason: `${subagentType} ended without a valid completed verdict` }
  }
  const result =
    answer.result !== null && typeof answer.result === 'object'
      ? (answer.result as VerifierResultShape)
      : undefined
  if (result?.turnLimit !== undefined) {
    return { outcome: 'not_passed', reason: `${subagentType} stopped at its turn limit` }
  }
  if (result?.noReportNote !== undefined) {
    return { outcome: 'not_passed', reason: `${subagentType} ended without returning a report` }
  }
  if (result?.handback === 'withheld') {
    return { outcome: 'not_passed', reason: `${subagentType} report was withheld` }
  }
  if (typeof result?.resolvedModel === 'string' && result.resolvedModel.trim() !== '') {
    if (modelFamily(result.resolvedModel, modelEnv) !== 'sonnet') {
      return {
        outcome: 'not_passed',
        reason: `${subagentType} ran on ${result.resolvedModel} instead of Sonnet`,
      }
    }
  } else if (Array.isArray(result?.modelsUsed) && result.modelsUsed.length > 0) {
    if (!result.modelsUsed.some(model => typeof model === 'string' && modelFamily(model, modelEnv) === 'sonnet')) {
      return {
        outcome: 'not_passed',
        reason: `${subagentType} ran on ${result.modelsUsed.join(', ')} instead of Sonnet`,
      }
    }
  } else if (typeof extra?.fallbackModel === 'string' && extra.fallbackModel.trim() !== '') {
    if (modelFamily(extra.fallbackModel, modelEnv) !== 'sonnet') {
      return {
        outcome: 'not_passed',
        reason: `${subagentType} ran on ${extra.fallbackModel} instead of Sonnet`,
      }
    }
  }
  const text = extractVerifierReportText(answer, extra?.reportedText)
  if (subagentType === FOCUSED_VERIFIER_AGENT) {
    return isFocusedVerifierPassText(text)
      ? { outcome: 'passed' }
      : { outcome: 'not_passed', reason: `${subagentType} did not return PASS on its verdict line` }
  }
  if (subagentType === BUILD_VERIFIER_AGENT) {
    return isBuildVerifierPassText(text)
      ? { outcome: 'passed' }
      : { outcome: 'not_passed', reason: `${subagentType} did not return an explicit Result: pass verdict` }
  }
  return { outcome: 'not_passed', reason: `unrecognized verifier agent "${subagentType}"` }
}

export const classifyVerifierOutcome = (
  subagentType: string,
  answer: { isError?: boolean; text?: string; result?: unknown },
  modelEnv: ModelEnv,
  extra?: { reportedText?: string; reportStatus?: string; fallbackModel?: string },
): 'passed' | 'not_passed' => evaluateVerifierOutcome(subagentType, answer, modelEnv, extra).outcome

export const extractHandoffTrackingUpdate = (
  e: ToolCallInput,
  output: string,
  current: SessionActivity,
): Partial<SessionActivity> | undefined => {
  const savedId = extractSavedHandoffId(e, output)
  if (savedId !== undefined) {
    return { activeHandoffId: savedId, pendingPickupHandoff: false }
  }
  if (e.tool === 'Edit' && HANDOFF_DIR_PATTERN.test(e.file_path)) {
    const id = extractDocumentIdFromPath(e.file_path)
    if (id !== undefined && current.activeHandoffId === undefined) {
      return { activeHandoffId: id, pendingPickupHandoff: false }
    }
  }
  if (e.tool === 'Bash') {
    const head = e.command.split('<<')[0] ?? ''
    if (WORKDESK_SHOW_COMMAND_PATTERN.test(head)) {
      const shown = extractShownHandoff(output, e.command)
      if (shown !== undefined) {
        if (current.pendingPickupHandoff) {
          if (shown.isEligible) {
            return { activeHandoffId: shown.id, pendingPickupHandoff: false }
          }
          return {
            activeHandoffId: current.activeHandoffId === shown.id ? undefined : current.activeHandoffId,
            pendingPickupHandoff: false,
          }
        }
        if (shown.isEligible && current.referencedHandoffId !== shown.id) {
          return { referencedHandoffId: shown.id }
        }
      }
    } else if (!isSaveCommand(e)) {
      const directId = BASH_HANDOFF_PATH_PATTERN.exec(head)?.[1]
      if (directId !== undefined && current.referencedHandoffId !== directId) {
        return { referencedHandoffId: directId }
      }
    }
  }
  if (e.tool === 'Read' && HANDOFF_DIR_PATTERN.test(e.file_path)) {
    const id = extractDocumentIdFromPath(e.file_path)
    const strippedOutput = output.replace(/^\s*\d+→/gm, '')
    if (
      id !== undefined &&
      current.referencedHandoffId !== id &&
      !ARCHIVED_FRONT_MATTER_PATTERN.test(frontMatterOf(strippedOutput))
    ) {
      return { referencedHandoffId: id }
    }
  }
  return undefined
}

export const rewriteHandoffSaveWithReplaces = (e: ToolCallInput, existingHandoffId: string): ToolCallInput => {
  if (e.tool !== 'Bash' || !SAFE_DOCUMENT_ID_PATTERN.test(existingHandoffId)) {
    return e
  }
  const heredoc = splitHandoffHeredoc(e.command)
  const rawPrefix = heredoc !== undefined && heredoc.valid ? heredoc.commandPrefix : e.command.split('<<')[0] ?? ''
  const tail = heredoc !== undefined && heredoc.valid ? heredoc.heredocTail : e.command.slice(rawPrefix.length)
  const parts = rawPrefix.replace(/\\\r?\n/g, ' ').split(/(&&|\|\||;|\||\r?\n)/)
  let changed = false

  for (let i = 0; i < parts.length; i += 2) {
    const segment = parts[i] ?? ''
    const match = WORKDESK_SAVE_SEGMENT_PATTERN.exec(segment)
    if (match === null) {
      continue
    }
    const prefix = match[1] ?? ''
    const rest = match[2] ?? ''
    if (REPLACES_FLAG_PATTERN.test(rest) || IN_FLAG_PATTERN.test(rest)) {
      continue
    }
    const isHandoffSave =
      HANDOFF_LAYOUT_ARG_PATTERN.test(rest) ||
      (!OTHER_LAYOUT_ARG_PATTERN.test(rest) && HANDOFF_SHORTHAND_SAVE_ARG_PATTERN.test(rest))
    if (!isHandoffSave) {
      continue
    }
    parts[i] = `${prefix} --replaces ${existingHandoffId}${rest}`
    changed = true
  }

  return changed ? { ...e, command: `${parts.join('')}${tail}` } : e
}

export async function resolveActiveHandoffId(
  $: EngineInterface,
  activity: SessionActivity,
): Promise<string | undefined> {
  const directId =
    activity.activeHandoffId !== undefined && SAFE_DOCUMENT_ID_PATTERN.test(activity.activeHandoffId)
      ? activity.activeHandoffId
      : undefined
  const planId =
    activity.activePlanId !== undefined && SAFE_DOCUMENT_ID_PATTERN.test(activity.activePlanId)
      ? activity.activePlanId
      : undefined

  if (directId === undefined && planId === undefined) {
    return undefined
  }

  const listed = await $.process
    .run([`${$.plugin.root}/bin/workdesk`, 'list', '--fast', 'handoff'])
    .catch(() => undefined)
  const listOk = listed !== undefined && listed.exitCode === 0 && listed.stdout.trim() !== ''
  const hasAuthoritativeHandoffList =
    listOk &&
    (NO_DOCUMENTS_SAVED_PATTERN.test(listed.stdout) ||
      parseListedDocuments(listed.stdout).some(doc => doc.kind === 'handoff'))
  const localHandoffs = hasAuthoritativeHandoffList
    ? (() => {
        const foreignIndex = listed.stdout.search(LIST_FOREIGN_SECTION_PATTERN)
        const localSection = foreignIndex === -1 ? listed.stdout : listed.stdout.slice(0, foreignIndex)
        return parseListedDocuments(localSection).filter(doc => doc.kind === 'handoff')
      })()
    : undefined

  if (directId !== undefined) {
    if (localHandoffs === undefined || localHandoffs.some(doc => doc.id === directId)) {
      return directId
    }
  }

  if (planId !== undefined && localHandoffs !== undefined && localHandoffs.length > 0) {
    const searched = await $.process
      .run([`${$.plugin.root}/bin/workdesk`, 'search', '--kind', 'handoff', `#plan:${planId}`])
      .catch(() => undefined)
    if (searched !== undefined && searched.exitCode === 0) {
      const matchedIds = new Set(
        Array.from(searched.stdout.matchAll(SEARCH_HANDOFF_LINE_PATTERN), ([, id]) => id).filter(
          (id): id is string => id !== undefined,
        ),
      )
      const localMatches = localHandoffs.filter(doc => matchedIds.has(doc.id))
      const unfinished = localMatches.find(doc => doc.progress === undefined || hasItemsLeft(doc.progress))
      return (unfinished ?? localMatches[0])?.id
    }
  }

  return undefined
}

export const extractSavedHandoffId = (e: ToolCallInput, output: string): string | undefined => {
  const saved = SAVED_HANDOFF_LINE_PATTERN.exec(output)?.[1]

  if (saved !== undefined) {
    return saved
  }

  if (e.tool === 'Write' && HANDOFF_DIR_PATTERN.test(e.file_path)) {
    return idsNamedIn(e.file_path, DOCUMENT_PATH_PATTERN)[0]
  }

  return undefined
}

const findFallbackLinkedPlanId = (text: string): string | undefined => {
  const lines = text.split(/\r?\n/)
  let inNextSteps = false

  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      if (inNextSteps) {
        break
      }

      inNextSteps = /^##\s+Next steps\s*$/i.test(line)
      continue
    }

    if (inNextSteps && /^\s*-\s+\[\s\]/.test(line)) {
      const id = LINKED_PLAN_FALLBACK_PATTERN.exec(line)?.[1]

      if (id !== undefined) {
        return id
      }
    }
  }

  return undefined
}

export const extractLinkedPlanId = (e: ToolCallInput): string | undefined => {
  const text = e.tool === 'Bash' ? e.command : e.tool === 'Write' ? e.content : undefined

  if (text === undefined) {
    return undefined
  }

  return LINKED_PLAN_HANDOFF_PATTERN.exec(text)?.[1] ?? findFallbackLinkedPlanId(text)
}

export type AutoHandoffThresholds = { pctThreshold: number; tokenThreshold: number }

export async function readAutoHandoffThresholds(
  $: EngineInterface,
  activity: SessionActivity,
): Promise<AutoHandoffThresholds> {
  const [rawPct, rawTokens] = await Promise.all([
    $.env.get('WORKDESK_AUTO_HANDOFF_PCT').catch(() => undefined),
    $.env.get('WORKDESK_AUTO_HANDOFF_TOKENS').catch(() => undefined),
  ])
  const envPct = parsePositiveNumber(rawPct, DEFAULT_AUTO_HANDOFF_PCT)
  const envTokens = parsePositiveNumber(rawTokens, DEFAULT_AUTO_HANDOFF_TOKENS)

  return {
    pctThreshold: envPct === 0 ? 0 : (activity.autoHandoffNextPct ?? envPct),
    tokenThreshold: envTokens === 0 ? 0 : (activity.autoHandoffNextTokens ?? envTokens),
  }
}

export const shouldTriggerAutoHandoff = (
  usage: LiveUsage,
  { pctThreshold, tokenThreshold }: AutoHandoffThresholds,
): boolean =>
  pctThreshold > 0 &&
  (usage.percent >= pctThreshold || (tokenThreshold > 0 && usage.hasTokens && usage.tokens >= tokenThreshold))

export const shouldBypassAutoHandoffForPlan = (
  usage: LiveUsage,
  activity: SessionActivity,
  thresholds: AutoHandoffThresholds,
): boolean => {
  if (activity.pendingPlanBuildId !== undefined) {
    return true
  }
  if (activity.isPlanActive !== true) {
    return false
  }
  if (usage.percent >= PLAN_AUTO_HANDOFF_CEILING_PCT) {
    return false
  }
  if (thresholds.tokenThreshold > 0 && usage.hasTokens) {
    const planTokenCeiling = Math.max(PLAN_AUTO_HANDOFF_CEILING_TOKENS, thresholds.tokenThreshold)
    if (usage.tokens >= planTokenCeiling) {
      return false
    }
  }
  return true
}

export const describeAutoHandoffLimit = ({ pctThreshold, tokenThreshold }: AutoHandoffThresholds): string =>
  tokenThreshold > 0 ? `${Math.round(tokenThreshold / 1000)}k tokens or ${pctThreshold}%` : `${pctThreshold}%`

export const snoozeAutoHandoff = (
  { pctThreshold, tokenThreshold }: AutoHandoffThresholds,
  percent: number,
  tokens: number,
): Pick<SessionActivity, 'autoHandoffNextPct' | 'autoHandoffNextTokens'> => ({
  autoHandoffNextPct: Math.min(
    AUTO_HANDOFF_MAX_PCT,
    Math.max(pctThreshold, Math.round(percent)) + AUTO_HANDOFF_SNOOZE_PCT,
  ),
  autoHandoffNextTokens: Math.max(tokenThreshold, tokens) + AUTO_HANDOFF_SNOOZE_TOKENS,
})

export const isGraceExpired = (activity: SessionActivity, usage: LiveUsage | undefined): boolean =>
  (activity.autoHandoffGraceCalls ?? 0) >= AUTO_HANDOFF_GRACE_WORK_CALLS ||
  (usage !== undefined &&
    usage.percent >= (activity.autoHandoffTriggerPct ?? DEFAULT_AUTO_HANDOFF_PCT) + AUTO_HANDOFF_HARD_HEADROOM_PCT)

export const nextCommandForBatonPass = (handoffId?: string, linkedPlanId?: string): string =>
  linkedPlanId !== undefined
    ? `/workdesk:build ${linkedPlanId}`
    : handoffId !== undefined
      ? `/workdesk:pickup handoff ${handoffId}`
      : '/workdesk:pickup'

export const parseSlashCommand = (text: string): { command: string; args: string } | undefined => {
  const trimmed = text.trim()
  if (!trimmed.startsWith('/')) return undefined
  const match = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(trimmed)
  if (match === null || match[1] === undefined) return undefined
  return { command: match[1], args: (match[2] ?? '').trim() }
}

export async function continueAfterBatonClear(
  $: Pick<EngineInterface, 'prompt' | 'ui' | 'command'>,
  action: 'pickup' | 'clear',
  nextCommand: string,
  linkedPlanId?: string,
): Promise<void> {
  if (action === 'pickup' && linkedPlanId === undefined) {
    const parsed = parseSlashCommand(nextCommand)
    const ran =
      parsed !== undefined
        ? await $.command.run({ command: parsed.command, args: parsed.args }).catch(() => undefined)
        : undefined
    if (ran === undefined) {
      await $.prompt.fill({ text: nextCommand, mode: 'replace' }).catch(() => undefined)
    }
  } else {
    await $.prompt.fill({ text: nextCommand, mode: 'replace' }).catch(() => undefined)
    if (action === 'pickup' && linkedPlanId !== undefined) {
      $.ui.toast(`Session cleared — press Enter to run ${nextCommand} on Haiku.`)
    }
  }
}

export async function continueAfterReplanClear(
  $: Pick<EngineInterface, 'prompt' | 'ui' | 'command'>,
  planId: string,
  fallbackNotice: () => void,
): Promise<void> {
  const ran = await $.command.run({ command: 'workdesk:plan', args: planId }).catch(() => undefined)
  if (ran === undefined) {
    await $.prompt.fill({ text: `/workdesk:plan ${planId}`, mode: 'replace' }).catch(() => undefined)
    fallbackNotice()
  }
}

const scoutCheckoutPaths = (args: string): string[] => [
  ...new Set(
    Array.from(args.matchAll(SCOUT_PATH_PATTERN), match => match.slice(1).find(value => value !== undefined) ?? '')
      .filter(path => /[\\/]/.test(path) && !/^(?:[a-z]+:\/\/|[\\/]{2})/i.test(path)),
  ),
]

const absoluteScoutPath = (cwd: string, path: string): string =>
  /^(?:\/|[A-Za-z]:[\\/])/.test(path) ? path : `${cwd.replace(/[\\/]$/, '')}/${path}`

async function checkoutRoot($: EngineInterface, path: string): Promise<string | undefined> {
  const directory = await $.fs.stat(path, { resolve: true }).catch(() => undefined)
  if (directory?.kind !== 'dir' || directory.realPath === undefined) return undefined
  const git = await $.process.run(['git', '-C', directory.realPath, 'rev-parse', '--show-toplevel'])
  if (git.exitCode !== 0 || git.stdout.trim() === '') return undefined
  const root = await $.fs.stat(git.stdout.trim(), { resolve: true }).catch(() => undefined)
  return root?.kind === 'dir' ? root.realPath : undefined
}

const isExternalCandidatePath = (path: string): boolean =>
  /^(?:\/|[A-Za-z]:[\\/]|~|\.\.(?:[\\/]|$))/.test(path)

export async function scoutRootsFor($: EngineInterface, args: string): Promise<string[]> {
  const named = scoutCheckoutPaths(args)
  if (named.length > MAX_SCOUT_CHECKOUTS) return []
  const cwd = await $.session.cwd()
  const active = await checkoutRoot($, cwd)
  if (active === undefined) return []
  if (named.length === 0) return [active]
  const roots = await Promise.all(
    named.map(async path => {
      const directory = await $.fs.stat(absoluteScoutPath(cwd, path), { resolve: true }).catch(() => undefined)
      if (directory?.realPath === undefined) {
        return isExternalCandidatePath(path) ? undefined : null
      }
      if (isPathInsideRoot(directory.realPath, active)) {
        return directory.realPath === active ? active : null
      }
      if (directory.kind !== 'dir') return undefined
      const root = await checkoutRoot($, directory.realPath)
      return root === directory.realPath ? root : undefined
    }),
  )
  if (roots.some(root => root === undefined)) return []
  return [...new Set([active, ...roots.filter((root): root is string => typeof root === 'string')])]
}

export async function scopedScoutCall(
  $: EngineInterface,
  e: ToolCallInput,
  roots: string[],
): Promise<ToolCallInput | undefined> {
  const tool = e as { tool: string; file_path?: string; path?: string; pattern?: string; glob?: string }
  const isGlobOrGrep = tool.tool === 'Glob' || tool.tool === 'Grep'
  const path =
    tool.tool === 'Read'
      ? tool.file_path
      : isGlobOrGrep
        ? typeof tool.path === 'string' && tool.path.trim() !== ''
          ? tool.path
          : roots[0]
        : undefined
  if (typeof path !== 'string' || path.trim() === '') return undefined
  const filePattern = tool.tool === 'Glob' ? tool.pattern : tool.tool === 'Grep' ? tool.glob : undefined
  if (
    (tool.tool === 'Glob' && typeof filePattern !== 'string') ||
    (typeof filePattern === 'string' &&
      (SCOUT_UNSAFE_PATTERN.test(filePattern) || SCOUT_PRIVATE_PATH_PATTERN.test(filePattern)))
  ) {
    return undefined
  }
  let real: string | undefined
  if (/^(?:\/|[A-Za-z]:[\\/])/.test(path)) {
    real = (await $.fs.stat(path, { resolve: true }).catch(() => undefined))?.realPath
  } else {
    const primaryBase = roots[0]
    if (primaryBase !== undefined) {
      real = (await $.fs.stat(absoluteScoutPath(primaryBase, path), { resolve: true }).catch(() => undefined))?.realPath
    }
    if (real === undefined) {
      const sessionCwd = await $.session.cwd().catch(() => undefined)
      if (sessionCwd !== undefined && sessionCwd !== primaryBase) {
        real = (await $.fs.stat(absoluteScoutPath(sessionCwd, path), { resolve: true }).catch(() => undefined))
          ?.realPath
      }
    }
  }
  if (real === undefined) return undefined
  const allowed = roots.some(root => {
    const separator = /^[A-Za-z]:\\/.test(root) ? '\\' : '/'
    const inside = real === root || real.startsWith(`${root}${separator}`)
    return inside && !SCOUT_PRIVATE_PATH_PATTERN.test(real.slice(root.length))
  })
  if (!allowed) return undefined
  return Object.assign({}, e as object, tool.tool === 'Read' ? { file_path: real } : { path: real }) as ToolCallInput
}

export const extractArchivedDocument = (
  call: ToolCallInput,
  output: string,
): { kind: string; id: string } | undefined => {
  if (call.tool !== 'Bash' || !ARCHIVING_COMMAND_PATTERN.test(call.command)) {
    return undefined
  }
  const match = ARCHIVED_DOC_LINE_PATTERN.exec(output)
  if (match === null || match[1] === undefined || match[2] === undefined) {
    return undefined
  }
  return { kind: match[1], id: match[2] }
}

export const buildThrashAdvisoryNote = (
  reason: 'failed_checks' | 'edits' | 'same_file' | 'identical_fail',
  count: number,
  detail?: string,
): string => {
  if (reason === 'same_file') {
    return `Workdesk build thrash check: ${count} edits to ${detail ?? 'the same file'} without ticking a step. Stop patching blindly — run the step's check via \`workdesk run-check\`, or assemble \`workdesk stuck-packet --from-ledger\` and escalate to \`workdesk:plan-updater\`.`
  }
  if (reason === 'identical_fail') {
    return `Workdesk build thrash check: the same check failure repeated ${count} times${detail ? ` (${detail})` : ''}. Pause and assemble \`workdesk stuck-packet --from-ledger\` for \`workdesk:plan-updater\` (or fall back to \`workdesk:hard-step\` / \`/workdesk:plan\`).`
  }
  return reason === 'failed_checks'
    ? `Workdesk build thrash check: ${count} post-edit check runs have failed without ticking a step. Pause and classify the failure (code bug vs check/plan bug vs env/tool blocker vs flaky). After two genuine failures, run \`workdesk stuck-packet\` and spawn \`workdesk:plan-updater\` to repair the plan/check facts — or fall back to \`workdesk:hard-step\` (within the 1-unplanned-escalation cap) or \`/workdesk:plan\` if needed.`
    : `Workdesk build thrash check: ${count} repo file edits since the last checklist tick. Run the current step's \`Done when:\` check now and tick it if passing, or use \`workdesk stuck-packet\` + \`workdesk:plan-updater\` (falling back to \`workdesk:hard-step\` or \`/workdesk:plan\` if needed) if blocked.`
}

export const compactPlanSkillPrompt = (text: string): string => {
  if (!/^The work to plan:/m.test(text) || !/^## 7\. Change a saved plan\b/m.test(text)) {
    return text
  }
  const trimmedArgs = (/^The work to plan:[ \t]*(.*)$/m.exec(text)?.[1] ?? '').trim()
  if (trimmedArgs === '') {
    return text
  }
  const isSimplify = /^simplify(?:\s|$)/i.test(trimmedArgs)
  const isEditExisting =
    !isSimplify &&
    (/#plan:/i.test(trimmedArgs) ||
      /\b\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+\b/i.test(trimmedArgs) ||
      /\b(?:change|edit|update|amend|revise|modify|rework|fix|tweak|replan|stuck|blocked|failed\s+build|build\s+failed|step\s+\d+|existing\s+plan|saved\s+plan|this\s+plan|the\s+\S+\s+plan)\b/i.test(
        trimmedArgs,
      ))
  if (isEditExisting) {
    return text
  }
  let compacted = text
  if (isSimplify) {
    compacted = compacted.replace(/(?:^|\r?\n)## 1\. Settle the facts first[\s\S]*?(?=\r?\n## 3\. )/, '\n\n')
    compacted = compacted.replace(/(?:^|\r?\n)## 7\. Change a saved plan[\s\S]*?(?=\r?\n## 8\. )/, '\n\n')
  } else {
    compacted = compacted.replace(/(?:^|\r?\n)## 7\. Change a saved plan[\s\S]*$/, '')
    compacted = compacted.replace(/(?:^|\r?\n)### Tick each item when it is done[\s\S]*?(?=\r?\n##[#]?\s|$)/, '')
  }
  return compacted.replace(/(?:\r?\n){3,}/g, '\n\n').trim()
}

const STUCK_PLAN_MENTION_PATTERN = /#plan:[a-z0-9-]+|\bplan\b/i
const STUCK_PLAN_ACTION_PATTERN =
  /^\/(?:workdesk:)?plan\b|\b(?:update|updating|change|changing|edit|editing|fix|fixing|revise|revising|amend|amending|rework|reworking|replan|replanning|simplify|simplifying|adjust|adjusting|tighten|tightening)\b/i
const STUCK_PLAN_BUILD_ISSUE_PATTERN =
  /\b(?:haiku|build(?:\s+(?:session|step|run))?)\b[\s\S]{0,80}\b(?:stuck|blocked|fail(?:ed|ing|s)?|thrash(?:ed|ing)?|struggl(?:ed|ing|es)?|can'?t|cannot|unable|loop(?:ed|ing)?|couldn'?t|got\s+lost)\b|\b(?:stuck|blocked|thrash(?:ed|ing)?|fail(?:ed|ing)?)\b[\s\S]{0,80}\b(?:haiku|\/workdesk:build|build\s+step|during\s+(?:the\s+)?build)\b|\b(?:stuck\s+on\s+step\s+\d+|step\s+\d+\s+(?:is\s+|got\s+)?stuck)\b/i

export const isStuckPlanUpdatePrompt = (text: string): boolean =>
  STUCK_PLAN_MENTION_PATTERN.test(text) &&
  STUCK_PLAN_ACTION_PATTERN.test(text) &&
  STUCK_PLAN_BUILD_ISSUE_PATTERN.test(text)

const UTF8_ENCODER = new TextEncoder()
const UTF8_DECODER = new TextDecoder()

export const utf8ByteLength = (text: string): number => UTF8_ENCODER.encode(text).length

const RG_OR_GREP_CMD_PATTERN =
  /^(?:(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s]+)\s+)|(?:cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*&&\s*))*(?:rg|grep)\b/
const BARE_EXIT_1_ONLY_PATTERN =
  /^(?:exit\s+code\s+1|command\s+exited\s+with(?:\s+non-zero)?\s+(?:status\s+)?(?:code\s+)?1)\.?$/i
const RUN_CHECK_EXIT_1_HEADER_PATTERN = /^Receipt:\s*#\d+\s*\(FAIL,\s*exit\s+1\b/i

export const isCheckCommandExecutionSuccessful = (
  command: string,
  answer: { isError?: boolean; text?: string; result?: unknown },
): boolean => {
  if (answer.isError !== true) {
    return true
  }
  const trimmedOutput = (answer.text ?? '').trim()
  const runCheckUnderlying = extractRunCheckUnderlyingCommands(command)
  if (runCheckUnderlying.length === 1 && RG_OR_GREP_CMD_PATTERN.test(runCheckUnderlying[0]!.trim())) {
    return RUN_CHECK_EXIT_1_HEADER_PATTERN.test(trimmedOutput) && !trimmedOutput.includes('\n---\n')
  }
  if (!RG_OR_GREP_CMD_PATTERN.test(command.trim())) {
    return false
  }
  if (trimmedOutput === '' || BARE_EXIT_1_ONLY_PATTERN.test(trimmedOutput)) {
    return true
  }
  const resultObj =
    answer.result !== null && typeof answer.result === 'object'
      ? (answer.result as { stdout?: unknown; stderr?: unknown })
      : undefined
  return (
    typeof resultObj?.stdout === 'string' &&
    resultObj.stdout.trim() === '' &&
    typeof resultObj?.stderr === 'string' &&
    resultObj.stderr.trim() === '' &&
    !/\bexit(?:ed)?(?:\s+with)?(?:\s+code|\s+status)?\s+(?:[2-9]|[1-9]\d+)\b/i.test(trimmedOutput)
  )
}

export const normalizePlanContract = (markdown: string): string => {
  const normalized = markdown.replace(/\r\n/g, '\n').replace(/\r/g, '')
  const body = normalized.replace(/^---\n[\s\S]*?\n---\n*/, '')
  return body
    .split('\n')
    .filter(
      line =>
        line.trim() !== '' &&
        !/^(?:\s*(?:[-*+]\s+)?(?:!\[|No screenshot:)|\s+[-*+]\s+\[[ xX]\]\s)/.test(line),
    )
    .map(line => line.replace(/^([-*+]\s+)\[[ xX]\]/, '$1[ ]').trimEnd())
    .join('\n')
    .trim()
}

const DIRECT_BROWSER_SHOT_CMD_PATTERN =
  /\b(?:workdesk|workdesk\.mjs)["']?\s+(?:(?:ai|doc|app|dev)\s+)?browser\s+(?:verify|screenshot)\b/

export const extractDirectBrowserScreenshots = (command: string, output: string): string[] => {
  const head = command.split('<<')[0] ?? ''
  if (
    !DIRECT_BROWSER_SHOT_CMD_PATTERN.test(head) ||
    /\b(?:workdesk|workdesk\.mjs)["']?\s+(?:(?:ai|doc|app|dev)\s+)?run-check\b/.test(head)
  ) {
    return []
  }
  const paths: string[] = []
  let currentVerdict: 'PASS' | 'FAIL' | undefined
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim()
    const verdict = /^Browser verification:\s*(PASS|FAIL)$/i.exec(line)
    if (verdict?.[1] !== undefined) {
      currentVerdict = verdict[1].toUpperCase() as 'PASS' | 'FAIL'
      continue
    }
    const shot = /^Screenshot:\s*(\/.+\.(?:png|jpe?g|gif|webp))$/i.exec(line)
    if (shot?.[1] !== undefined && currentVerdict !== 'FAIL') {
      const shotPath = shot[1].trim()
      if (!paths.includes(shotPath)) {
        paths.push(shotPath)
      }
    }
  }
  return paths
}

export const extractShowChecksScreenshotIssues = (
  checksOutput: string,
): { uncopied: number; unattached: number; missing: boolean } => ({
  uncopied: Number(/^Uncopied screenshots:\s*(\d+)\s*$/m.exec(checksOutput)?.[1] ?? 0),
  unattached: Number(/^Unattached screenshots:\s*(\d+)\s*$/m.exec(checksOutput)?.[1] ?? 0),
  missing: /^Missing screenshots:\s*yes\s*$/m.test(checksOutput),
})

const sliceUtf8Head = (text: string, maxBytes: number): string => {
  if (maxBytes <= 0 || text === '') return ''
  if (utf8ByteLength(text) <= maxBytes) return text
  const bytes = UTF8_ENCODER.encode(text)
  return UTF8_DECODER.decode(bytes.subarray(0, maxBytes)).replace(/\uFFFD+$/, '')
}

const sliceUtf8Tail = (text: string, maxBytes: number): string => {
  if (maxBytes <= 0 || text === '') return ''
  if (utf8ByteLength(text) <= maxBytes) return text
  const bytes = UTF8_ENCODER.encode(text)
  return UTF8_DECODER.decode(bytes.subarray(Math.max(0, bytes.length - maxBytes))).replace(/^\uFFFD+/, '')
}

const TOOL_OUTPUT_ERROR_LINE =
  /(?:^\s*(?:✖|FAIL\b|ERROR\b|Error:|TypeError:|ReferenceError:|AssertionError|SyntaxError:|FAILED\b|Traceback|panic:|not ok\b|error TS\d+|error\[E\d+\])|\b(?:AssertionError|Expected|Received|\d+ failed)\b)/i

export const isWorkdeskStructuredOutput = (text: string): boolean =>
  /^(?:Saved |File:|Progress:|Receipt:|Required checks \(\d+\):|Mode: (?:focused|full)|Packet:|Browser verification:|Recorded build lesson:|# (?:Build lessons|Plan|Handoff))/m.test(
    text.trimStart().slice(0, 400),
  )

export const compactToolOutput = (text: string, budgetBytes: number, spillPath?: string): string => {
  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const totalBytes = utf8ByteLength(normalized)
  if (totalBytes <= budgetBytes) {
    return text
  }
  const lines = normalized.split('\n')
  const head = lines.slice(0, 20)
  const tail = lines.slice(-35)
  const middleErrors = lines
    .slice(20, Math.max(20, lines.length - 35))
    .filter(line => TOOL_OUTPUT_ERROR_LINE.test(line))
    .slice(0, 20)
  const sizeKb = (totalBytes / 1024).toFixed(1)
  const spillNote =
    spillPath === undefined
      ? `[Output trimmed from ${sizeKb} KB to stay within context budget.]`
      : `[Output trimmed from ${sizeKb} KB to stay within context budget. Full log: ${spillPath}]`
  const assembled = [
    ...head,
    ...(middleErrors.length > 0 ? ['... [matched errors] ...', ...middleErrors] : []),
    `... [${Math.max(0, lines.length - head.length - tail.length)} lines omitted] ...`,
    ...tail,
    '',
    spillNote,
  ].join('\n')
  const maxAllowed = Math.max(512, budgetBytes)
  if (utf8ByteLength(assembled) <= maxAllowed) {
    return assembled
  }
  const suffix = `\n\n${spillNote}`
  const marker = '\n... [content trimmed] ...\n'
  const bodyBudget = Math.max(128, maxAllowed - utf8ByteLength(suffix) - utf8ByteLength(marker))
  if (middleErrors.length > 0) {
    const headText = sliceUtf8Head(head.join('\n'), Math.floor(bodyBudget * 0.25))
    const errText = sliceUtf8Head(middleErrors.join('\n'), Math.floor(bodyBudget * 0.3))
    const errMarker = '\n... [matched errors] ...\n'
    const tailBudget = Math.max(64, bodyBudget - utf8ByteLength(headText) - utf8ByteLength(errText) - utf8ByteLength(errMarker))
    const tailText = sliceUtf8Tail(tail.join('\n'), tailBudget)
    const candidate = `${headText}${errMarker}${errText}${marker}${tailText}${suffix}`
    if (utf8ByteLength(candidate) <= maxAllowed) {
      return candidate
    }
  }
  const headBudget = Math.floor(bodyBudget * 0.3)
  const tailBudget = Math.max(64, bodyBudget - headBudget)
  const headText = sliceUtf8Head(normalized, headBudget)
  const tailText = sliceUtf8Tail(normalized, tailBudget)
  return `${headText}${marker}${tailText}${suffix}`
}

export const extractRunCheckUnderlyingCommands = (bashCommand: string): string[] => {
  const heredoc = splitHandoffHeredoc(bashCommand)
  const head =
    heredoc !== undefined && heredoc.valid
      ? heredoc.commandPrefix.replace(HEREDOC_TOKEN_PATTERN, ' ')
      : (bashCommand.split('<<')[0] ?? '')
  if (!/\b(?:workdesk|workdesk\.mjs)["']?\s+(?:(?:ai|doc|app|dev)\s+)?run-check\b/.test(head)) {
    return []
  }
  const scanned = scanShellCommand(head)
  const extracted: string[] = []
  for (const segment of scanned.segments) {
    const unwrapped = segment.text.replace(/^[\s({]+/, '').replace(/[\s)}]+$/, '')
    const { cmd, args } = stripShellWrappers(tokenizeSegmentArgs(unwrapped))
    if (cmd !== 'workdesk' && cmd !== 'workdesk.mjs') {
      continue
    }
    const workdeskArgs = unwrapWorkdeskNamespace(args)
    const subIdx = workdeskArgs.findIndex(arg => !arg.startsWith('-'))
    if (subIdx === -1 || workdeskArgs[subIdx] !== 'run-check') {
      continue
    }
    for (let i = subIdx + 1; i < workdeskArgs.length; i += 1) {
      const arg = workdeskArgs[i] ?? ''
      if (arg === '--command') {
        const value = (workdeskArgs[i + 1] ?? '').trim()
        if (value !== '' && !extracted.includes(value)) {
          extracted.push(value)
        }
        i += 1
        continue
      }
      if (arg.startsWith('--command=')) {
        const value = arg.slice('--command='.length).trim()
        if (value !== '' && !extracted.includes(value)) {
          extracted.push(value)
        }
        continue
      }
      if (arg === '--') {
        const rest = workdeskArgs.slice(i + 1).join(' ').trim()
        if (rest !== '' && !extracted.includes(rest)) {
          extracted.push(rest)
        }
        break
      }
    }
  }
  return extracted
}

export const extractRunCheckUnderlyingCommand = (bashCommand: string): string | undefined =>
  extractRunCheckUnderlyingCommands(bashCommand)[0]

export const extractErrorSignatureFromOutput = (output: string): string | undefined => {
  const match = /^Error signature:\s*([a-f0-9]{8,64})\s*$/m.exec(output)
  return match?.[1]
}

export const isThrashNoiseBash = (command: string): boolean => {
  const first = (command.split('<<')[0] ?? '').trim()
  return /^(?:mktemp\b|cd(?:\s|$)|pwd\b|git\s+(?:status|diff|log|rev-parse|branch|show)\b|(?:node\s+)?["']?(?:[^;\s"'|&]+\/)?(?:workdesk|workdesk\.mjs)["']?\s+(?:(?:ai|doc|app|dev)\s+)?(?:show|list|check|tick|plan-draft|build-lessons|stuck-packet|build-packet|park)\b)/.test(
    first,
  )
}

export const isPlanReaderDisallowedBash = (command: string): boolean => isBashRepoMutating(command)

export const extractHardStepPlanFix = (answer: { text?: string; result?: unknown; isError?: boolean }): boolean => {
  if (answer.isError === true) {
    return false
  }
  const text =
    typeof answer.text === 'string' && answer.text !== ''
      ? answer.text
      : typeof answer.result === 'string'
        ? answer.result
        : ''
  return /(?:^|\n)\s*[-*]?\s*\**Plan fix:\**\s+\S+/i.test(text)
}

export const extractTargetFilePath = (call: ToolCallInput): string | undefined => {
  if (call.tool === 'Edit' || call.tool === 'Write') {
    return typeof call.file_path === 'string' ? call.file_path : undefined
  }
  if (call.tool === 'NotebookEdit' && 'notebook_path' in call && typeof call.notebook_path === 'string') {
    return call.notebook_path
  }
  return undefined
}

export const trimToWordLimit = (text: string, maxWords: number): string => {
  const words = text.split(/\s+/).filter(Boolean)
  if (words.length <= maxWords) {
    return text
  }
  return `${words.slice(0, maxWords).join(' ')}\n\n[trimmed to ${maxWords}-word scout budget]`
}

export const formatTokenCount = (tokens: number): string => {
  if (!Number.isFinite(tokens) || tokens <= 0) {
    return '0k'
  }
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000
    return `${Number.isInteger(m) ? m.toFixed(0) : m.toFixed(1).replace(/\.0$/, '')}M`
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1000)}k`
  }
  return '<1k'
}

export const formatDocSlug = (id: string, maxLen = 22): string => {
  const slug = id.replace(/^\d{4}-\d{2}-\d{2}-\d{6}-/, '') || id
  if (slug.length <= maxLen) {
    return slug
  }
  const trimmed = slug.slice(0, Math.max(1, maxLen - 1)).replace(/-+$/, '')
  return `${trimmed || slug.slice(0, 1)}…`
}

export const formatContextBar = (tokens: number, limitTokens: number, width = 5): { filled: string; empty: string } => {
  if (width <= 0 || !Number.isFinite(limitTokens) || limitTokens <= 0 || !Number.isFinite(tokens) || tokens <= 0) {
    return { filled: '', empty: '─'.repeat(Math.max(0, width)) }
  }
  const ratio = Math.max(0, Math.min(1, tokens / limitTokens))
  const filledCount = Math.max(1, Math.min(width, Math.round(ratio * width)))
  return {
    filled: '━'.repeat(filledCount),
    empty: '─'.repeat(width - filledCount),
  }
}

export type StatusCacheInfo = {
  text: string
  tone: 'success' | 'warning' | 'muted'
  state: 'warm' | 'expiring' | 'cold'
}

export const formatCacheStatus = (
  promptCache: SessionPromptCache | undefined,
  now: number,
): StatusCacheInfo | undefined => {
  if (promptCache === undefined) {
    return undefined
  }
  const coldTone =
    (promptCache.recacheTokens ?? 0) >= CACHE_COOLING_MIN_RECACHE_TOKENS ? ('warning' as const) : ('muted' as const)
  if (promptCache.isWarm !== true) {
    return { text: '○ cold', tone: coldTone, state: 'cold' }
  }
  if (promptCache.expiresAt !== undefined && Number.isFinite(promptCache.expiresAt)) {
    const remainingMs = promptCache.expiresAt - now
    if (remainingMs <= 0) {
      return { text: '○ cold', tone: coldTone, state: 'cold' }
    }
    if (remainingMs < 60_000) {
      return { text: `◐ ${promptCache.ttl} <1m`, tone: 'warning', state: 'expiring' }
    }
    const mins = Math.ceil(remainingMs / 60_000)
    return { text: `● ${promptCache.ttl} ${mins}m`, tone: 'success', state: 'warm' }
  }
  return { text: `● ${promptCache.ttl}`, tone: 'success', state: 'warm' }
}

export const nextCacheStatusRefreshDelayMs = (
  promptCache: SessionPromptCache | undefined,
  now: number,
): number | undefined => {
  if (
    promptCache === undefined ||
    promptCache.isWarm !== true ||
    promptCache.expiresAt === undefined ||
    !Number.isFinite(promptCache.expiresAt)
  ) {
    return undefined
  }
  const remainingMs = promptCache.expiresAt - now
  if (remainingMs <= 0 || remainingMs > 3_700_000) {
    return undefined
  }
  if (remainingMs <= 60_000) {
    return Math.max(250, remainingMs + 100)
  }
  if (promptCache.ttl === '1h' && remainingMs > 5 * 60_000) {
    const fiveMinBlocks = Math.ceil(remainingMs / (5 * 60_000))
    const targetRemaining = Math.max(5 * 60_000, (fiveMinBlocks - 1) * 5 * 60_000)
    return Math.max(1_000, remainingMs - targetRemaining + 100)
  }
  const mins = Math.ceil(remainingMs / 60_000)
  const targetRemaining = (mins - 1) * 60_000
  return Math.max(1_000, remainingMs - targetRemaining + 100)
}

export const resolveEffectiveTokenBudget = (params: {
  isBuildActive?: boolean
  isPlanActive?: boolean
  autoHandoffSilenced?: boolean
  guardrailsExempt?: boolean
  window?: number
  buildResetThresholds?: BuildResetThresholds
  buildTickThreshold?: number
  autoHandoffThresholds?: AutoHandoffThresholds
}): { limitTokens?: number; warnTokens?: number } => {
  const window = typeof params.window === 'number' && Number.isFinite(params.window) && params.window > 0 ? params.window : 0
  const smallestPositive = (values: number[]): number | undefined => {
    const positives = values.filter(v => Number.isFinite(v) && v > 0)
    return positives.length > 0 ? Math.min(...positives) : undefined
  }

  if (params.guardrailsExempt === true) {
    return window > 0 ? { limitTokens: window } : {}
  }

  if (params.isBuildActive === true && params.buildResetThresholds !== undefined) {
    const pctTokens =
      params.buildResetThresholds.pctLimit > 0 && window > 0
        ? Math.round((window * params.buildResetThresholds.pctLimit) / 100)
        : 0
    const limitTokens = smallestPositive([params.buildResetThresholds.tokenLimit, pctTokens]) ?? (window > 0 ? window : undefined)
    const warnTokens =
      params.buildTickThreshold !== undefined && params.buildTickThreshold > 0
        ? limitTokens !== undefined
          ? Math.min(params.buildTickThreshold, limitTokens)
          : params.buildTickThreshold
        : undefined
    return {
      ...(limitTokens !== undefined ? { limitTokens } : {}),
      ...(warnTokens !== undefined ? { warnTokens } : {}),
    }
  }

  if (params.autoHandoffSilenced === true) {
    const emergency = window > 0 ? Math.round((window * SILENCED_AUTO_HANDOFF_CEILING_PCT) / 100) : undefined
    return emergency !== undefined ? { limitTokens: emergency } : {}
  }

  if (params.autoHandoffThresholds !== undefined) {
    if (params.autoHandoffThresholds.pctThreshold <= 0) {
      return window > 0 ? { limitTokens: window } : {}
    }
    const effPct =
      params.isPlanActive === true
        ? Math.max(PLAN_AUTO_HANDOFF_CEILING_PCT, params.autoHandoffThresholds.pctThreshold)
        : params.autoHandoffThresholds.pctThreshold
    const effTokens =
      params.autoHandoffThresholds.tokenThreshold > 0
        ? params.isPlanActive === true
          ? Math.max(PLAN_AUTO_HANDOFF_CEILING_TOKENS, params.autoHandoffThresholds.tokenThreshold)
          : params.autoHandoffThresholds.tokenThreshold
        : 0
    const pctTokens = effPct > 0 && window > 0 ? Math.round((window * effPct) / 100) : 0
    const limitTokens = smallestPositive([effTokens, pctTokens]) ?? (window > 0 ? window : undefined)
    return limitTokens !== undefined ? { limitTokens } : {}
  }

  return window > 0 ? { limitTokens: window } : {}
}

export type WorkdeskStatusMode = 'BUILD' | 'PLAN' | 'PICKUP' | 'HANDOFF'

export type WorkdeskStatusView = {
  mode?: { label: WorkdeskStatusMode; tone: 'build' | 'plan' | 'pickup' | 'warning' | 'error' }
  doc?: {
    kind: 'plan' | 'handoff'
    id: string
    slug: string
    progress?: string
    isComplete?: boolean
    showKindPrefix: boolean
  }
  model?: ModelDisplay
  subagent?: string
  context?: {
    tokens?: number
    limitTokens?: number
    text: string
    bar?: { filled: string; empty: string }
    tone: 'muted' | 'success' | 'warning' | 'error'
  }
  cache?: StatusCacheInfo
  alert?: { text: string; tone: 'success' | 'warning' | 'error' }
  costText?: string
}

export type WorkdeskStatusInput = {
  planId?: string
  handoffId?: string
  pendingPlanBuildId?: string
  pendingReplanId?: string
  isBuildActive?: boolean
  buildTargetKind?: 'plan' | 'handoff'
  isPlanActive?: boolean
  fromPickup?: boolean
  autoHandoffPhase?: SessionActivity['autoHandoffPhase']
  buildResetTriggered?: boolean
  buildResetHard?: boolean
  buildVerifierOutcome?: SessionActivity['buildVerifierOutcome']
  planReaderMissing?: boolean
  docProgress?: string
  modelId?: string
  modelLabel?: string
  modelEnv?: ModelEnv
  useBedrock?: boolean
  activeSubagent?: string
  tokens?: number
  window?: number
  limitTokens?: number
  warnTokens?: number
  promptCache?: SessionPromptCache
  cacheTtl?: '5m' | '1h'
  now?: number
  costUsd?: number
  costHasUnknownPrice?: boolean
}

export const selectStatusDocument = (params: {
  planId?: string
  handoffId?: string
  pendingPlanBuildId?: string
  isBuildActive?: boolean
  buildTargetKind?: 'plan' | 'handoff'
  isPlanActive?: boolean
  fromPickup?: boolean
}): { kind: 'plan' | 'handoff'; id: string; showKindPrefix: boolean } | undefined => {
  if (params.isBuildActive === true) {
    if (params.buildTargetKind === 'handoff' && params.handoffId !== undefined) {
      return { kind: 'handoff', id: params.handoffId, showKindPrefix: true }
    }
    if (params.planId !== undefined) {
      return { kind: 'plan', id: params.planId, showKindPrefix: false }
    }
    if (params.handoffId !== undefined) {
      return { kind: 'handoff', id: params.handoffId, showKindPrefix: true }
    }
    return undefined
  }
  if (params.pendingPlanBuildId !== undefined) {
    return { kind: 'plan', id: params.pendingPlanBuildId, showKindPrefix: false }
  }
  if (params.isPlanActive === true) {
    if (params.planId !== undefined) {
      return { kind: 'plan', id: params.planId, showKindPrefix: false }
    }
    if (params.handoffId !== undefined) {
      return { kind: 'handoff', id: params.handoffId, showKindPrefix: true }
    }
    return undefined
  }
  if (params.fromPickup === true && params.handoffId !== undefined) {
    return { kind: 'handoff', id: params.handoffId, showKindPrefix: false }
  }
  if (params.planId !== undefined) {
    return { kind: 'plan', id: params.planId, showKindPrefix: true }
  }
  if (params.handoffId !== undefined) {
    return { kind: 'handoff', id: params.handoffId, showKindPrefix: true }
  }
  return undefined
}

export const buildWorkdeskStatusView = (params: WorkdeskStatusInput): WorkdeskStatusView => {
  const mode: WorkdeskStatusView['mode'] =
    params.autoHandoffPhase === 'required'
      ? { label: 'HANDOFF', tone: 'error' }
      : params.autoHandoffPhase === 'winding_down'
        ? { label: 'HANDOFF', tone: 'warning' }
        : params.isBuildActive === true
          ? { label: 'BUILD', tone: 'build' }
          : params.isPlanActive === true || params.pendingPlanBuildId !== undefined
            ? { label: 'PLAN', tone: 'plan' }
            : params.fromPickup === true && params.handoffId !== undefined
              ? { label: 'PICKUP', tone: 'pickup' }
              : undefined

  const selectedDoc = selectStatusDocument(params)
  const docProgress = params.docProgress?.trim() || undefined
  const progressMatch = docProgress !== undefined ? /^(\d+)\/(\d+)$/.exec(docProgress) : null
  const isDocComplete =
    progressMatch !== null && Number(progressMatch[2]) > 0 && Number(progressMatch[1]) >= Number(progressMatch[2])
  const doc: WorkdeskStatusView['doc'] =
    selectedDoc !== undefined
      ? {
          kind: selectedDoc.kind,
          id: selectedDoc.id,
          slug: formatDocSlug(selectedDoc.id),
          ...(docProgress !== undefined ? { progress: docProgress } : {}),
          ...(isDocComplete ? { isComplete: true } : {}),
          showKindPrefix: selectedDoc.showKindPrefix,
        }
      : undefined

  const model: ModelDisplay | undefined =
    params.modelId !== undefined && params.modelId.trim() !== ''
      ? formatModelDisplay(params.modelId, params.modelEnv, { useBedrock: params.useBedrock })
      : params.modelLabel !== undefined && params.modelLabel.trim() !== ''
        ? {
            label: params.modelLabel.trim(),
            family: modelFamily(params.modelLabel, params.modelEnv),
            isHaiku45Warning: false,
          }
        : undefined

  const tokens = typeof params.tokens === 'number' && Number.isFinite(params.tokens) && params.tokens > 0 ? params.tokens : 0
  const limitTokens =
    typeof params.limitTokens === 'number' && Number.isFinite(params.limitTokens) && params.limitTokens > 0
      ? params.limitTokens
      : typeof params.window === 'number' && Number.isFinite(params.window) && params.window > 0
        ? params.window
        : undefined
  const warnTokens =
    typeof params.warnTokens === 'number' && Number.isFinite(params.warnTokens) && params.warnTokens > 0
      ? params.warnTokens
      : undefined

  let context: WorkdeskStatusView['context']
  if (tokens > 0 || limitTokens !== undefined) {
    const text =
      limitTokens !== undefined
        ? `${formatTokenCount(tokens)}/${formatTokenCount(limitTokens)}`
        : formatTokenCount(tokens)
    const bar = limitTokens !== undefined ? formatContextBar(tokens, limitTokens, 5) : undefined
    const ratio = limitTokens !== undefined && limitTokens > 0 ? tokens / limitTokens : 0
    const tone: 'muted' | 'success' | 'warning' | 'error' =
      params.buildResetHard === true || params.autoHandoffPhase === 'required' || ratio >= 0.9
        ? 'error'
        : params.buildResetTriggered === true ||
            params.autoHandoffPhase === 'winding_down' ||
            (warnTokens !== undefined && tokens >= warnTokens) ||
            ratio >= 0.7
          ? 'warning'
          : tokens > 0
            ? 'success'
            : 'muted'
    context = {
      ...(tokens > 0 ? { tokens } : {}),
      ...(limitTokens !== undefined ? { limitTokens } : {}),
      text,
      ...(bar !== undefined ? { bar } : {}),
      tone,
    }
  }

  const now = params.now ?? Date.now()
  const cache: StatusCacheInfo | undefined =
    params.promptCache !== undefined
      ? formatCacheStatus(params.promptCache, now)
      : params.cacheTtl !== undefined && tokens > 0
        ? { text: `${params.cacheTtl} cache`, tone: 'muted', state: 'warm' }
        : undefined

  let alert: WorkdeskStatusView['alert']
  if (params.buildResetTriggered === true && params.buildResetHard === true) {
    alert = { text: 'Reset required', tone: 'error' }
  } else if (params.autoHandoffPhase === 'required') {
    alert = { text: 'Handoff due', tone: 'error' }
  } else if (params.buildResetTriggered === true) {
    alert = { text: 'Reset soon', tone: 'warning' }
  } else if (params.autoHandoffPhase === 'winding_down') {
    alert = { text: 'Handoff soon', tone: 'warning' }
  } else if (params.autoHandoffPhase === 'saved') {
    alert = { text: 'Handoff saved · /clear', tone: 'success' }
  } else if (params.pendingReplanId !== undefined) {
    alert = { text: 'Replan needed', tone: 'warning' }
  } else if (params.planReaderMissing === true) {
    alert = { text: 'Teach-Back pending', tone: 'warning' }
  } else if (params.isBuildActive === true && params.buildVerifierOutcome === 'passed') {
    alert = { text: 'Verified ✓', tone: 'success' }
  } else if (model?.isHaiku45Warning === true) {
    alert = { text: 'Pin Haiku 5.5', tone: 'warning' }
  }

  const costText =
    typeof params.costUsd === 'number' &&
    Number.isFinite(params.costUsd) &&
    params.costUsd >= 0.01 &&
    params.costHasUnknownPrice !== true
      ? `~$${params.costUsd.toFixed(2)}`
      : undefined

  return {
    ...(mode !== undefined ? { mode } : {}),
    ...(doc !== undefined ? { doc } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(params.activeSubagent !== undefined ? { subagent: params.activeSubagent } : {}),
    ...(context !== undefined ? { context } : {}),
    ...(cache !== undefined ? { cache } : {}),
    ...(alert !== undefined ? { alert } : {}),
    ...(costText !== undefined ? { costText } : {}),
  }
}

export const hasWorkdeskActivity = (view: WorkdeskStatusView): boolean =>
  view.mode !== undefined || view.doc !== undefined || view.subagent !== undefined || view.alert !== undefined

export type WorkdeskStatusBridgePayload = {
  updatedAt: number
  mode?: WorkdeskStatusMode
  modeTone?: 'build' | 'plan' | 'pickup' | 'warning' | 'error'
  doc?: WorkdeskStatusView['doc']
  subagent?: string
  alert?: WorkdeskStatusView['alert']
}

export const buildWorkdeskStatusBridgePayload = (
  view: WorkdeskStatusView,
  updatedAt: number,
): WorkdeskStatusBridgePayload => ({
  updatedAt,
  ...(view.mode !== undefined ? { mode: view.mode.label, modeTone: view.mode.tone } : {}),
  ...(view.doc !== undefined ? { doc: view.doc } : {}),
  ...(view.subagent !== undefined ? { subagent: view.subagent } : {}),
  ...(view.alert !== undefined ? { alert: view.alert } : {}),
})

export const resolveStatusBridgePaths = (
  transcriptPath: string | undefined,
  fallbackConfigDir: string | undefined,
): { configDir?: string; bandFlagPath?: string; statusFilePath?: string } => {
  let configDir: string | undefined
  let sessionId: string | undefined
  const rawTranscript = transcriptPath?.trim() ?? ''
  if (rawTranscript !== '') {
    const normalized = rawTranscript.replace(/\\/g, '/')
    const match = /^(.*)\/projects\/[^/]+\/([^/]+)\.jsonl$/i.exec(normalized)
    if (match !== null) {
      const derivedDir = match[1]?.trim() ?? ''
      const rawSession = match[2]?.trim() ?? ''
      if (derivedDir !== '') {
        configDir = derivedDir
      }
      if (/^[A-Za-z0-9._-]+$/.test(rawSession)) {
        sessionId = rawSession
      }
    }
  }
  if (configDir === undefined) {
    const fallback = fallbackConfigDir?.trim().replace(/[\\/]+$/, '') ?? ''
    if (fallback !== '') {
      configDir = fallback
    }
  }
  if (configDir === undefined) {
    return {}
  }
  return {
    configDir,
    bandFlagPath: `${configDir}/.workdesk-band`,
    ...(sessionId !== undefined ? { statusFilePath: `${configDir}/workdesk-status/${sessionId}.json` } : {}),
  }
}

export const formatWorkdeskStatusLine = (params: WorkdeskStatusInput): string | undefined => {
  const view = buildWorkdeskStatusView(params)
  if (
    view.mode === undefined &&
    view.doc === undefined &&
    view.model === undefined &&
    view.context === undefined &&
    view.alert === undefined
  ) {
    return undefined
  }
  const leftParts = ['◆ Workdesk']
  if (view.mode !== undefined) {
    leftParts.push(view.mode.label)
  }
  if (view.doc !== undefined) {
    const label = view.doc.showKindPrefix ? `${view.doc.kind}:${view.doc.slug}` : view.doc.slug
    leftParts.push(view.doc.progress !== undefined ? `${label} [${view.doc.progress}]` : label)
  }

  const segments = [leftParts.join(' ')]
  if (view.model !== undefined) {
    const modelText = view.model.isHaiku45Warning ? `${view.model.label}!` : view.model.label
    segments.push(view.subagent !== undefined ? `${modelText} ▸ ${view.subagent}` : modelText)
  } else if (view.subagent !== undefined) {
    segments.push(`▸ ${view.subagent}`)
  }
  if (view.context !== undefined) {
    segments.push(view.context.text)
  }
  if (view.cache !== undefined) {
    segments.push(view.cache.text)
  }
  if (view.alert !== undefined) {
    segments.push(view.alert.text)
  }
  if (view.costText !== undefined) {
    segments.push(view.costText)
  }
  return segments.join(' · ')
}

export type StepWorkerWatch = {
  startedAt: number
  cacheExpiresAt?: number
  cacheTtl: '5m' | '1h'
  wasWarmAtSpawn?: boolean
  stage: 0 | 1 | 2
}

export const stepWorkerWatchdogStage = (watch: StepWorkerWatch, now: number): 0 | 1 | 2 => {
  if (watch.cacheTtl === '1h') {
    return 0
  }
  if (watch.cacheExpiresAt !== undefined) {
    const remainingMs = watch.cacheExpiresAt - now
    if (remainingMs <= STEP_WORKER_URGENT_REMAINING_MS) return 2
    if (remainingMs <= STEP_WORKER_WARN_REMAINING_MS) return 1
    return 0
  }
  const elapsedMs = now - watch.startedAt
  if (elapsedMs >= STEP_WORKER_URGENT_ELAPSED_MS) return 2
  if (elapsedMs >= STEP_WORKER_WARN_ELAPSED_MS) return 1
  return 0
}

export const stepWorkerWatchdogNote = (stage: 1 | 2): string =>
  stage === 2
    ? 'Workdesk cache watchdog (urgent): Parent Opus 5m prompt cache is about to expire — finish only the current check and return your report immediately so the parent session stays warm.'
    : 'Workdesk cache watchdog: Parent Opus 5m prompt cache expires soon — finish the current item and its check, then return your report now rather than starting another item in this batch.'

const normalizeCheckCommand = (text: string): string => text.trim().replace(/\s+/g, ' ')
const stripCommandQuotes = (text: string): string => text.replace(/["']/g, '')
const escapeForRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const matchesCommandBoundary = (haystack: string, needle: string): boolean => {
  if (needle === '') {
    return false
  }
  const pattern = new RegExp(`(?:^|[\\s;&|(=\\n])${escapeForRegex(needle)}(?:$|[\\s;&|)><\\n])`)
  return pattern.test(haystack)
}

const stripLeadingDotSlash = (token: string): string => token.replace(/^\.\//, '')

const canonicalizeSingleCommand = (raw: string): string => {
  const cleaned = raw
    .trim()
    .replace(/^[\s({!]+/, '')
    .replace(/[\s)}]+$/, '')
    .replace(/\s+\|\|\s+true$/i, '')
    .replace(/\s+2>&1(?=\s|$)/g, '')
    .replace(/\s+>\s*\/dev\/null(?=\s|$)/g, '')
    .trim()
  const tokens = tokenizeSegmentArgs(cleaned).map(tok =>
    tok.startsWith('--') && tok.includes('=') ? tok : stripLeadingDotSlash(tok),
  )
  const expanded: string[] = []
  for (const tok of tokens) {
    const eqMatch = /^(--(?:prefix|dir|cwd|test-name-pattern|test-reporter))=(.+)$/.exec(tok)
    if (eqMatch !== null) {
      expanded.push(eqMatch[1]!, stripLeadingDotSlash(eqMatch[2]!))
    } else {
      expanded.push(tok)
    }
  }
  if (expanded[0] === 'npm') {
    if (expanded[1] === 'run' && expanded[2] === 'test') {
      expanded.splice(1, 1)
    } else if (expanded[1] === '--prefix' && expanded[3] === 'run' && expanded[4] === 'test') {
      expanded.splice(3, 1)
    }
  }
  return expanded.join(' ')
}

const splitCommandWithDirPrefix = (cmd: string): { dir?: string; inner: string } => {
  const trimmed = cmd.trim().replace(/^[\s({]+/, '').replace(/[\s)}]+$/, '')
  const cdMatch = /^cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))\s*&&\s*(.+)$/.exec(trimmed)
  if (cdMatch !== null) {
    const dir = stripLeadingDotSlash((cdMatch[1] ?? cdMatch[2] ?? cdMatch[3] ?? '').replace(/\/+$/, ''))
    return { dir, inner: canonicalizeSingleCommand(cdMatch[4] ?? '') }
  }
  const canonical = canonicalizeSingleCommand(trimmed)
  const npmPrefix = /^npm\s+--prefix\s+(\S+)\s+(.+)$/.exec(canonical)
  if (npmPrefix !== null) {
    return { dir: stripLeadingDotSlash(npmPrefix[1]!.replace(/\/+$/, '')), inner: `npm ${npmPrefix[2]!}` }
  }
  const pnpmDir = /^pnpm\s+(?:--dir|-C)\s+(\S+)\s+(.+)$/.exec(canonical)
  if (pnpmDir !== null) {
    return { dir: stripLeadingDotSlash(pnpmDir[1]!.replace(/\/+$/, '')), inner: `pnpm ${pnpmDir[2]!}` }
  }
  const yarnCwd = /^yarn\s+--cwd\s+(\S+)\s+(.+)$/.exec(canonical)
  if (yarnCwd !== null) {
    return { dir: stripLeadingDotSlash(yarnCwd[1]!.replace(/\/+$/, '')), inner: `yarn ${yarnCwd[2]!}` }
  }
  const gitC = /^git\s+-C\s+(\S+)\s+(.+)$/.exec(canonical)
  if (gitC !== null) {
    return { dir: stripLeadingDotSlash(gitC[1]!.replace(/\/+$/, '')), inner: `git ${gitC[2]!}` }
  }
  return { inner: canonical }
}

const dirSuffixMatches = (execDir: string | undefined, reqDir: string | undefined): boolean => {
  if (reqDir === undefined) {
    return execDir === undefined
  }
  if (execDir === undefined) {
    return false
  }
  return execDir === reqDir || execDir.endsWith(`/${reqDir}`)
}

const TEST_FILTER_FLAGS = new Set([
  '--test-name-pattern',
  '-t',
  '-k',
  '--grep',
  '-g',
  '--filter',
  '--testNamePattern',
])

const parseTestRunnerInvocation = (
  canonical: string,
): { runner: string; hasFilter: boolean; filterKey: string; targets: string[] } | undefined => {
  const tokens = canonical.split(' ').filter(Boolean)
  let runner = ''
  let restIdx = 0
  if (tokens[0] === 'node' && tokens[1] === '--test') {
    runner = 'node --test'
    restIdx = 2
  } else if (tokens[0] === 'pytest' || tokens[0] === 'jest' || tokens[0] === 'vitest') {
    runner = tokens[0]
    restIdx = tokens[0] === 'vitest' && tokens[1] === 'run' ? 2 : 1
  } else if (
    (tokens[0] === 'npx' || tokens[0] === 'pnpm' || tokens[0] === 'bunx') &&
    (tokens[1] === 'vitest' || tokens[1] === 'jest')
  ) {
    runner = tokens[1]
    restIdx = tokens[1] === 'vitest' && tokens[2] === 'run' ? 3 : 2
  } else if ((tokens[0] === 'python' || tokens[0] === 'python3') && tokens[1] === '-m' && tokens[2] === 'pytest') {
    runner = 'pytest'
    restIdx = 3
  } else if (tokens[0] === 'uv' && tokens[1] === 'run' && tokens[2] === 'pytest') {
    runner = 'pytest'
    restIdx = 3
  } else if (tokens[0] === 'bun' && tokens[1] === 'test') {
    runner = 'bun test'
    restIdx = 2
  } else if (tokens[0] === 'npm' && tokens[1] === 'test' && tokens[2] === '--') {
    runner = 'npm test --'
    restIdx = 3
  } else {
    return undefined
  }
  const targets: string[] = []
  const filterParts: string[] = []
  let hasFilter = false
  for (let i = restIdx; i < tokens.length; i += 1) {
    const tok = tokens[i] ?? ''
    if (tok === '--') continue
    if (tok.startsWith('-')) {
      const flagName = tok.split('=')[0] ?? tok
      if (TEST_FILTER_FLAGS.has(flagName)) {
        hasFilter = true
        if (tok.includes('=')) {
          filterParts.push(tok)
        } else {
          filterParts.push(`${flagName}=${tokens[i + 1] ?? ''}`)
          i += 1
        }
        continue
      }
      if (!tok.includes('=') && (flagName === '--test-reporter' || flagName === '--config' || flagName === '-c')) {
        i += 1
      }
    } else {
      targets.push(stripLeadingDotSlash(tok))
    }
  }
  return targets.length > 0 ? { runner, hasFilter, filterKey: filterParts.join('\u001f'), targets } : undefined
}

const targetMatchesGlobOrLiteral = (execTarget: string, reqTarget: string): boolean => {
  if (execTarget === reqTarget) return true
  if (!execTarget.includes('*')) return false
  const regexStr = execTarget
    .split('*')
    .map(part => escapeForRegex(part))
    .join('[^/]+')
  return new RegExp(`^${regexStr}$`).test(reqTarget)
}

const expandExecutedSegments = (cmd: string): Array<{ dir?: string; inner: string }> => {
  const results: Array<{ dir?: string; inner: string }> = []
  results.push(splitCommandWithDirPrefix(cmd))
  const scanned = scanShellCommand(cmd.split('<<')[0] ?? '')
  let activeCd: string | undefined
  for (const segment of scanned.segments) {
    const unwrapped = segment.text.replace(/^[\s({]+/, '').replace(/[\s)}]+$/, '')
    const pureCd = /^cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))$/.exec(unwrapped)
    if (pureCd !== null) {
      const nextDir = stripLeadingDotSlash((pureCd[1] ?? pureCd[2] ?? pureCd[3] ?? '').replace(/\/+$/, ''))
      activeCd = nextDir === '-' ? undefined : nextDir
      continue
    }
    const split = splitCommandWithDirPrefix(unwrapped)
    if (split.dir !== undefined) {
      results.push(split)
    } else if (activeCd !== undefined) {
      results.push({ dir: activeCd, inner: split.inner })
      results.push({ inner: split.inner })
    } else {
      results.push(split)
    }
    if (segment.nextOp === '|' || segment.text.endsWith(')')) {
      activeCd = undefined
    }
  }
  return results
}

export const extractRequiredCheckCommands = (checksOutput: string): string[] => {
  const lines = checksOutput.split(/\r?\n/)
  const headerIndex = lines.findIndex(line => /^Required checks \(\d+\):\s*$/.test(line))
  if (headerIndex === -1) {
    return []
  }
  const commands: string[] = []
  for (let i = headerIndex + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (!/^\s+\d+\.\s+/.test(line)) {
      break
    }
    const match = /^\s+\d+\.\s+`([^`]+)`(?:\s+\(|$)/.exec(line)
    const command = match?.[1]?.trim()
    if (command !== undefined && command !== '' && !commands.includes(command)) {
      commands.push(command)
    }
  }
  return commands
}

export const CORE_PROTECTED_TOOLS: ReadonlySet<string> = new Set([
  'Read',
  'Edit',
  'Write',
  'Bash',
  'Glob',
  'Grep',
  'Agent',
  'Skill',
  'AskUserQuestion',
  'ToolSearch',
  'LSP',
])

export interface TrimConfigState {
  mode: 'denylist' | 'allowlist'
  disabled: ReadonlySet<string>
  allowed: ReadonlySet<string>
}

const EMPTY_TRIM_CONFIG: TrimConfigState = {
  mode: 'denylist',
  disabled: new Set(),
  allowed: new Set(),
}

export const parseTrimConfigJson = (stdout: string): TrimConfigState => {
  try {
    const parsed: unknown = JSON.parse(stdout)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return EMPTY_TRIM_CONFIG
    }
    const obj = parsed as { mode?: unknown; disabled?: unknown; allowed?: unknown }
    const mode = obj.mode === 'allowlist' ? 'allowlist' : 'denylist'
    const disabled = new Set(
      Array.isArray(obj.disabled)
        ? obj.disabled.filter((item): item is string => typeof item === 'string' && !CORE_PROTECTED_TOOLS.has(item))
        : [],
    )
    const allowed = new Set(
      Array.isArray(obj.allowed)
        ? obj.allowed.filter((item): item is string => typeof item === 'string' && !CORE_PROTECTED_TOOLS.has(item))
        : [],
    )
    return { mode, disabled, allowed }
  } catch {
    return EMPTY_TRIM_CONFIG
  }
}

export const isTrimmedTool = (toolName: string, config: TrimConfigState): boolean => {
  if (CORE_PROTECTED_TOOLS.has(toolName)) {
    return false
  }
  if (config.disabled.has(toolName)) {
    return true
  }
  if (config.allowed.has(toolName)) {
    return false
  }
  if (toolName.startsWith('mcp__')) {
    const secondSep = toolName.indexOf('__', 5)
    if (secondSep > 5) {
      const server = toolName.slice(0, secondSep)
      if (config.disabled.has(server)) return true
      if (config.allowed.has(server)) return false
    }
  }
  return config.mode === 'allowlist'
}

export const findMissingExecutedCommands = (
  requiredCommands: string[],
  executedBashCommands: string[],
): string[] => {
  const normalizedExecuted = executedBashCommands.map(cmd => {
    const normalized = normalizeCheckCommand(cmd)
    return {
      normalized,
      unquoted: stripCommandQuotes(normalized),
      segments: expandExecutedSegments(cmd),
    }
  })
  return requiredCommands.filter(required => {
    const normalizedReq = normalizeCheckCommand(required)
    const unquotedReq = stripCommandQuotes(normalizedReq)
    const reqSplit = splitCommandWithDirPrefix(required)
    const reqTest = parseTestRunnerInvocation(reqSplit.inner)
    return !normalizedExecuted.some(({ normalized, unquoted, segments }) => {
      if (matchesCommandBoundary(normalized, normalizedReq) || matchesCommandBoundary(unquoted, unquotedReq)) {
        return true
      }
      return segments.some(execSeg => {
        if (!dirSuffixMatches(execSeg.dir, reqSplit.dir)) {
          return false
        }
        if (execSeg.inner === reqSplit.inner) {
          return true
        }
        if (reqTest !== undefined) {
          const execTest = parseTestRunnerInvocation(execSeg.inner)
          if (
            execTest !== undefined &&
            execTest.runner === reqTest.runner &&
            (!execTest.hasFilter || (reqTest.hasFilter && execTest.filterKey === reqTest.filterKey)) &&
            reqTest.targets.every(reqTarget =>
              execTest.targets.some(execTarget => targetMatchesGlobOrLiteral(execTarget, reqTarget)),
            )
          ) {
            return true
          }
        }
        return false
      })
    })
  })
}

export type FocusStyleDrift = {
  narratedTools: boolean
  denseWall: boolean
}

export const isWorkdeskFocusStyle = (
  style: { name: string; isKeepingCodingInstructions?: boolean } | null | undefined,
): boolean => {
  if (style === null || style === undefined) {
    return false
  }
  if (!FOCUS_STYLE_NAME_PATTERN.test(style.name.trim())) {
    return false
  }
  return style.isKeepingCodingInstructions !== false
}

const stripFencedCodeBlocks = (text: string): string => text.replace(/```[\s\S]*?```/g, '')

const isStructuredBlockLine = (line: string): boolean => /^\s*(?:[-*+]|\d+\.|#|>|\||```)/.test(line)

export const detectFocusStyleDrift = (
  answer: string,
  nonAskToolCount: number,
  isSlashCommandTurn = false,
): FocusStyleDrift => {
  if (isSlashCommandTurn) {
    return { narratedTools: false, denseWall: false }
  }
  const trimmed = answer.trim()
  if (trimmed.length === 0) {
    return { narratedTools: false, denseWall: false }
  }
  if (nonAskToolCount > 0) {
    return { narratedTools: true, denseWall: false }
  }
  const nonCode = stripFencedCodeBlocks(trimmed).trim()
  if (nonCode.length === 0) {
    return { narratedTools: false, denseWall: false }
  }
  if (nonCode.length > FOCUS_STYLE_TOTAL_CHARS) {
    return { narratedTools: false, denseWall: true }
  }
  const hasDenseParagraph = nonCode.split(/\n\s*\n/).some(block => {
    const lines = block
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean)
    if (lines.every(isStructuredBlockLine)) {
      return false
    }
    const plainChars = lines.filter(line => !isStructuredBlockLine(line)).join(' ').length
    return plainChars > FOCUS_STYLE_PARAGRAPH_CHARS
  })
  return { narratedTools: false, denseWall: hasDenseParagraph }
}

export const focusStyleReminderNote = (drift: FocusStyleDrift): string =>
  drift.narratedTools
    ? 'Focus style reminder: emit 0 text before or between tool calls; lead with a 1-line outcome; use short bold-lead bullets (<=5, no prose walls); cite path:line; end with Done or one Next step. Full detail in Workdesk docs and errors.'
    : 'Focus style reminder: lead with a 1-line answer or status; use short bold-lead bullets (<=5, 1-2 lines, no prose walls); summary before depth; cite path:line; end with Done or one Next step. Full detail in Workdesk docs and errors.'
