import type { EngineInterface, ToolCallInput } from 'claude-code'

import type { SessionActivity } from '../types'
import { parsePositiveNumber, type LiveUsage } from './atoms'
import {
  AUTO_HANDOFF_GRACE_WORK_CALLS,
  AUTO_HANDOFF_HARD_HEADROOM_PCT,
  AUTO_HANDOFF_MAX_PCT,
  AUTO_HANDOFF_SNOOZE_PCT,
  AUTO_HANDOFF_SNOOZE_TOKENS,
  DEFAULT_AUTO_HANDOFF_PCT,
  DEFAULT_AUTO_HANDOFF_TOKENS,
  DOCUMENT_PATH_PATTERN,
  HANDOFF_SAFE_BASH_SEGMENT_PATTERN,
  HANDOFF_SKILL_PATTERN,
  LINKED_PLAN_FALLBACK_PATTERN,
  LINKED_PLAN_HANDOFF_PATTERN,
  MAX_SCOUT_CHECKOUTS,
  SAVED_HANDOFF_LINE_PATTERN,
  SCOUT_PATH_PATTERN,
  SCOUT_PRIVATE_PATH_PATTERN,
  SCOUT_UNSAFE_PATTERN,
} from './constants'
import { idsNamedIn, isDocumentEdited } from './picker'

const AUTO_HANDOFF_FAST_PATH_HEADER = [
  'Auto-Handoff fast path: context limit reached — write and save the handoff with minimum tool calls.',
  'In ONE Bash call, run: `git status --short --branch && git log --oneline -n 10 && workdesk list plan`.',
  'Write the handoff concisely, save it via `workdesk save`, give a 2-line summary, and stop immediately.',
].join('\n')

const COMPACT_HANDOFF_STRIPPED_SUBSECTIONS = [
  'Front-end work needs a screenshot',
  'Screenshots',
  'The order of the steps',
  'Tick each item when it is done',
]

export const compactHandoffSkillPrompt = (text: string): string => {
  let compacted = text.replace(/(?:^|\r?\n)## 8\. Change a saved handoff\b[\s\S]*$/, '')

  for (const title of COMPACT_HANDOFF_STRIPPED_SUBSECTIONS) {
    const heading = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    compacted = compacted.replace(new RegExp(`(^|\\r?\\n)### ${heading}[\\s\\S]*?(?=\\r?\\n##[#]?\\s|$)`), '$1')
  }

  compacted = compacted.replace(/(?:\r?\n){3,}/g, '\n\n').trim()

  return compacted === '' ? AUTO_HANDOFF_FAST_PATH_HEADER : `${AUTO_HANDOFF_FAST_PATH_HEADER}\n\n${compacted}`
}

const isHandoffSafeSegments = (text: string): boolean => {
  if (/\$\(|`/.test(text)) {
    return false
  }

  const segments = text
    .split(/&&|\|\||;|\||\r?\n/)
    .map(segment => segment.trim())
    .filter(Boolean)

  return segments.length > 0 && segments.every(segment => HANDOFF_SAFE_BASH_SEGMENT_PATTERN.test(segment))
}

const isHandoffSafeBash = (command: string): boolean => {
  const heredocIndex = command.indexOf('<<')

  if (heredocIndex !== -1) {
    const afterHeredoc = command.slice(heredocIndex)
    const match = /^<<(-?)\s*(?:'([^']+)'|"([^"]+)"|([^\s;&|]+))/.exec(afterHeredoc)

    if (match === null) {
      return false
    }

    const head = command.slice(0, heredocIndex)

    if (!isHandoffSafeSegments(head)) {
      return false
    }

    const lines = afterHeredoc.split(/\r?\n/)
    const restOfFirstLine = (lines[0] ?? '').slice(match[0].length)

    if (/[;&|`]|\$\(/.test(restOfFirstLine)) {
      return false
    }

    const allowTabs = match[1] === '-'
    const delimiter = match[2] ?? match[3] ?? match[4] ?? ''

    if (delimiter === '') {
      return false
    }

    const closingIndex = lines.findIndex((line, index) => {
      if (index === 0) {
        return false
      }

      return allowTabs ? line.replace(/^\t+/, '') === delimiter : line === delimiter
    })

    if (closingIndex !== -1 && lines.slice(closingIndex + 1).join('\n').trim() !== '') {
      return false
    }

    return true
  }

  return isHandoffSafeSegments(command)
}

export function isHandoffSafeTool($: EngineInterface, e: ToolCallInput): boolean {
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

export const extractSavedHandoffId = (e: ToolCallInput, output: string): string | undefined => {
  const saved = SAVED_HANDOFF_LINE_PATTERN.exec(output)?.[1]

  if (saved !== undefined) {
    return saved
  }

  if (e.tool === 'Write' && /[/\\]Handoffs[/\\]/i.test(e.file_path)) {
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

export async function continueAfterBatonClear(
  $: Pick<EngineInterface, 'prompt' | 'ui'>,
  action: 'pickup' | 'clear',
  nextCommand: string,
  linkedPlanId?: string,
): Promise<void> {
  if (action === 'pickup' && linkedPlanId === undefined) {
    await $.prompt.submit({ text: nextCommand }).catch(() => undefined)
  } else {
    await $.prompt.fill({ text: nextCommand, mode: 'replace' }).catch(() => undefined)
    if (action === 'pickup' && linkedPlanId !== undefined) {
      $.ui.toast(`Session cleared — press Enter to run ${nextCommand} on Haiku.`)
    }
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

export async function scoutRootsFor($: EngineInterface, args: string): Promise<string[]> {
  const named = scoutCheckoutPaths(args)
  if (named.length === 0 || named.length > MAX_SCOUT_CHECKOUTS) return []
  const cwd = await $.session.cwd()
  const active = await checkoutRoot($, cwd)
  if (active === undefined) return []
  const roots = await Promise.all(
    named.map(async path => {
      const directory = await $.fs.stat(absoluteScoutPath(cwd, path), { resolve: true }).catch(() => undefined)
      if (directory?.kind !== 'dir' || directory.realPath === undefined) return undefined
      const root = await checkoutRoot($, directory.realPath)
      return root === directory.realPath ? root : undefined
    }),
  )
  if (roots.some(root => root === undefined)) return []
  const unique = [...new Set([active, ...roots.filter((root): root is string => root !== undefined)])]
  return unique.length > 1 ? unique : []
}

export async function scopedScoutCall(
  $: EngineInterface,
  e: ToolCallInput,
  roots: string[],
): Promise<ToolCallInput | undefined> {
  const tool = e as { tool: string; file_path?: string; path?: string; pattern?: string; glob?: string }
  const path = tool.tool === 'Read' ? tool.file_path : ['Glob', 'Grep'].includes(tool.tool) ? tool.path : undefined
  if (typeof path !== 'string' || path.trim() === '') return undefined
  const filePattern = tool.tool === 'Glob' ? tool.pattern : tool.tool === 'Grep' ? tool.glob : undefined
  if (
    (tool.tool === 'Glob' && typeof filePattern !== 'string') ||
    (typeof filePattern === 'string' &&
      (SCOUT_UNSAFE_PATTERN.test(filePattern) || SCOUT_PRIVATE_PATH_PATTERN.test(filePattern)))
  ) {
    return undefined
  }
  const real = (await $.fs.stat(absoluteScoutPath(await $.session.cwd(), path), { resolve: true }).catch(() => undefined))
    ?.realPath
  if (real === undefined) return undefined
  const allowed = roots.some(root => {
    const separator = /^[A-Za-z]:\\/.test(root) ? '\\' : '/'
    const inside = real === root || real.startsWith(`${root}${separator}`)
    return inside && !SCOUT_PRIVATE_PATH_PATTERN.test(real.slice(root.length))
  })
  if (!allowed) return undefined
  return Object.assign({}, e as object, tool.tool === 'Read' ? { file_path: real } : { path: real }) as ToolCallInput
}
