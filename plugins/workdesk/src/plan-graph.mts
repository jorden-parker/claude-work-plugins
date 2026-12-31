// Stage 1 Plan Graph (`workdesk plan`):
// 0-token Context Pack -> Partitioned CODE_SCOUT (1 or 2 ||, fail-closed barrier)
// -> Warm Opus PLAN_DRAFTER (+ optional Clarify Gate + 0-token Draft Validator + JSON-patch revisions)
// -> Adversarial Sonnet PLAN_SKEPTIC (Haiku teach-back fallback on <=2-step routine plans)
// -> Human Plan Approval Gate ($0) -> in-process saveDocument(PLAN_LAYOUT) + docId-linked checkpoint.

import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { listBuildLessons } from './build-lessons.mjs'
import { pickDocumentInteractively } from './doc-picker.mjs'
import {
  type ClaudeAuthConfig,
  type ClaudeRunOptions,
  type ClaudeRunResult,
  type LiveAgentEvent,
  type ModelFamily,
  type TurnTelemetry,
  type UsagePricer,
  extractFencedWorkdeskResult,
  loadClaudeAuthConfig,
  runClaudeHeadless,
} from './claude-driver.mjs'
import {
  NOTHING_TO_RECORD,
  findProblemsInFile,
  findReferencedDocument,
  normalizeMarkdown,
  parseDocument,
  readLayout,
  saveDocument,
  slugify,
  stepsOf,
} from './documents.mjs'
import { numberSteps } from './layout.mjs'
import { CHECKLIST_ITEM_PATTERN, SECTION_LINE_PATTERN, createFenceTracker } from './markdown-parser.mjs'
import { resolveProjectDir, resolveProjectName } from './projects.mjs'
import {
  type RunActivityEvent,
  appendActivityEvent,
  formatLiveTickerLine,
  sanitizeActivityEvents,
  sanitizeActivityTitle,
} from './run-ledger.mjs'
import { priceUsage } from './spend.mjs'
import type { Layout } from './types.mjs'

// ── Explicit compile-time loop-cap constants (Draft v0.5 §6) ─────────────────

export const MAX_CLARIFY_ROUNDS = 1
export const MAX_DRAFT_VALIDATION_RETRIES = 2
export const MAX_SKEPTIC_CYCLES_DEFAULT = 1
export const MAX_SKEPTIC_CYCLES_STRICT = 2
export const MAX_HUMAN_TWEAKS = 5
export const MAX_SUPERSTEPS = 60
export const DEFAULT_MAX_RUN_USD = 2.5

export const PLAN_GRAPH_LOOP_CAPS = {
  maxClarifyRounds: MAX_CLARIFY_ROUNDS,
  maxDraftValidationRetries: MAX_DRAFT_VALIDATION_RETRIES,
  maxSkepticCyclesDefault: MAX_SKEPTIC_CYCLES_DEFAULT,
  maxSkepticCyclesStrict: MAX_SKEPTIC_CYCLES_STRICT,
  maxHumanTweaks: MAX_HUMAN_TWEAKS,
  maxSupersteps: MAX_SUPERSTEPS,
  defaultMaxRunUsd: DEFAULT_MAX_RUN_USD,
} as const

export const ANTI_SLOP_RUBRIC = [
  '1. No tautological checks: every Done when: and ## Checks command must prove real changed behavior, never a no-op or trivial grep/echo that passes without the fix.',
  '2. No unverified callers: open and verify every caller, import, export, and setting affected by renamed or changed symbols; report any omitted caller.',
  '3. No oversized steps: every unticked step must make one bounded change (<= ~1 hour) that Haiku can execute without guessing or splitting.',
  '4. No skipped edge cases: verify null/empty/missing, repeated/idempotent, error, and boundary paths—plus test fixture/mock ordering constraints—against actual repo files.',
] as const

const MAX_CLAUDE_MD_BYTES = 4096
const MAX_RECIPES_BYTES = 1024
const MAX_LESSONS_BYTES = 3072
const MAX_LISTED_FILES = 350

const FIGMA_URL_PATTERN = /https?:\/\/(?:www\.)?figma\.com\/[^\s)>\]]+/gi
const HANDOFF_REF_PATTERN = /(?:^|[\s#])handoff:([A-Za-z0-9._-]+)/i
const DOC_REF_PATTERN = /(?:^|[\s#])doc:([A-Za-z0-9._-]+)/i
const READ_DETAIL_PATTERN = /^\s+[-*+]\s+\**read:/i
const TEST_DETAIL_PATTERN = /^\s+[-*+]\s+\**test:/i
const BACKTICK_PATH_PATTERN = /`([^`\n]+)`/g
const FILE_PATH_LIKE_PATTERN = /^(?:[A-Za-z0-9._-]+\/)+[A-Za-z0-9._-]+(?:\.[A-Za-z0-9]+)?$/
const ROOT_FILE_LIKE_PATTERN =
  /^[A-Za-z0-9._-]+\.(?:json|jsonc|md|mdx|yml|yaml|toml|mjs|cjs|mts|cts|ts|tsx|js|jsx|py|go|rs|sh|txt|cfg|ini|lock)$/
const TEST_OR_CONFIG_FILE_PATTERN =
  /(?:^|\/)(?:tests?|specs?|__tests__|fixtures?|helpers?)\/|\.(?:test|spec)\.[A-Za-z0-9]+$|^(?:package\.json|tsconfig.*\.json|\.eslintrc.*|oxlint.*|vitest\.config.*|jest\.config.*|playwright\.config.*|pyproject\.toml|Cargo\.toml|go\.mod|Makefile)$/i

const LAYOUT_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'layouts', 'plan.json')
const loadPlanLayout = (): Layout => readLayout(LAYOUT_PATH)

// ── Public Types ─────────────────────────────────────────────────────────────

export type ScoutPartition = 'focused' | 'impl+callers' | 'tests+config'
export type ScoutMode = 'auto' | 'single' | 'parallel'
export type AgentRole = 'CODE_SCOUT' | 'PLAN_DRAFTER' | 'PLAN_SKEPTIC'

export interface ScoutFileCitation {
  path: string
  lines?: string
  fact: string
}

export interface ScoutBrief {
  partition: ScoutPartition
  summary: string
  relevantFiles: ScoutFileCitation[]
  callersOrConfig: string[]
  checkCommands: string[]
  gaps: string[]
}

export interface ScoutValidationResult {
  valid: boolean
  errors: string[]
  missingPaths: string[]
  citedPaths: string[]
}

export interface PlanPatchOp {
  op: 'set_title' | 'replace_section' | 'append_section' | 'replace_step' | 'insert_step' | 'delete_step'
  section?: string
  step?: number
  title?: string
  content?: string
}

export interface PlanJsonPatch {
  title?: string
  sections?: Record<string, string>
  stepEdits?: Array<{
    step: number
    action?: 'replace' | 'insert_before' | 'insert_after' | 'delete'
    markdown?: string
  }>
  ops?: PlanPatchOp[]
  fullMarkdown?: string
  markdown?: string
}

export interface PlanPatchResult {
  ok: boolean
  markdown: string
  appliedOps: number
  usedFallback: boolean
  errors: string[]
}

export interface ClarifyQuestion {
  question: string
  options: string[]
  recommendation?: string
}

export interface SkepticCritique {
  severity: 'blocking' | 'minor'
  location: string
  issue: string
  fix: string
}

export interface SkepticResult {
  verdict: 'PASS' | 'CRITIQUE'
  modelFamily: ModelFamily
  teachBackMode: boolean
  summary: string
  tradeoffs: string[]
  critiques: SkepticCritique[]
}

export interface AgentCostEntry {
  node: string
  role: AgentRole
  modelFamily: ModelFamily
  responseModel: string | null
  turns: number
  inputTokens: number
  cacheWriteTokens: number
  cacheReadTokens: number
  outputTokens: number
  promptTokens: number
  cacheHitPct: number
  usd: number
}

export type PlanCheckpointStatus =
  | 'initialized'
  | 'scouting'
  | 'drafting'
  | 'clarifying'
  | 'validating'
  | 'skeptic'
  | 'awaiting_approval'
  | 'completed'
  | 'paused'
  | 'failed'

export interface PlanCheckpoint {
  version: 1
  graphName: 'plan'
  runId: string
  title?: string | null
  createdAt: string
  startedAt?: string
  updatedAt: string
  status: PlanCheckpointStatus
  cwd: string
  project: string
  goal: string
  replacesId?: string
  belongsTo?: string
  strictPlan: boolean
  docId?: string
  docPath?: string
  figmaUrls: string[]
  scoutMode: 'focused' | 'parallel'
  degradedScoutWarnings: string[]
  scoutBriefs: ScoutBrief[]
  draftMarkdown?: string
  draftTitle?: string
  drafterSessionId?: string
  skepticResult?: SkepticResult
  clarifyQuestions?: ClarifyQuestion[]
  clarifyAnswers?: string
  counters: {
    supersteps: number
    clarifyRounds: number
    draftValidationRetries: number
    skepticCycles: number
    humanTweaks: number
  }
  budget: {
    maxRunUsd: number
    totalUsd: number
  }
  ledger: AgentCostEntry[]
  events?: RunActivityEvent[]
  lastError?: string
}

export interface ContextPack {
  cwd: string
  repoRoot: string
  project: string
  allTrackedFiles: string[]
  boundedFileListing: string
  filesTruncated: boolean
  packageScripts: Record<string, string>
  buildLessons: string
  recipesSnippet: string
  claudeMdExcerpt: string
  handoffContext: string
  figmaUrls: string[]
}

export type ClaudeRunner = (options: ClaudeRunOptions) => Promise<ClaudeRunResult>

export type PlanApprovalDecision =
  | { action: 'approve' }
  | { action: 'tweak'; note: string }
  | { action: 'quit' }

export interface PlanGraphOptions {
  goal: string
  cwd?: string
  replacesId?: string
  belongsTo?: string
  strictPlan?: boolean
  maxBudgetUsd?: number
  maxSkepticCycles?: number
  scoutMode?: ScoutMode
  allowDegradedScout?: boolean
  autoApprove?: boolean
  nonInteractive?: boolean
  resumeRunId?: string
  runsDir?: string
  authConfig?: ClaudeAuthConfig
  claudeBinary?: string
  claudeRunner?: ClaudeRunner
  signal?: AbortSignal
  log?: (line: string) => void
  onTurn?: (nodeLabel: string, turn: TurnTelemetry) => void
  onClarify?: (questions: ClarifyQuestion[]) => Promise<string | null>
  onApproval?: (summary: {
    runId: string
    markdown: string
    skeptic: SkepticResult | null
    totalUsd: number
    ledger: AgentCostEntry[]
  }) => Promise<PlanApprovalDecision>
}

export interface PlanGraphResult {
  status: 'saved' | 'paused' | 'failed'
  exitCode: 0 | 1 | 20
  runId: string
  checkpointPath: string
  linkedDocCheckpointPath?: string
  docId?: string
  docPath?: string
  markdown?: string
  skepticResult?: SkepticResult
  totalUsd: number
  ledger: AgentCostEntry[]
  warnings: string[]
  error?: string
}

// ── Utilities & Pricing ──────────────────────────────────────────────────────

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const fmtUsd = (value: number): string => `$${value.toFixed(4)}`

const fmtTok = (value: number): string => (value >= 1000 ? `${(value / 1000).toFixed(1)}k` : `${value}`)

export const spendPricer: UsagePricer = input => {
  const res = priceUsage({
    model: input.model,
    fallbackFamily: input.fallbackFamily,
    input: input.input,
    cacheWrite5m: input.cacheWrite5m,
    cacheWrite1h: input.cacheWrite1h,
    cacheRead: input.cacheRead,
    output: input.output,
    webSearchRequests: input.webSearchRequests,
    speed: input.speed,
    inferenceGeo: input.inferenceGeo,
  })
  return {
    usd: res.usd,
    promptTokens: res.promptTokens,
    pricedBy: res.pricedBy,
  }
}

const truncateUtf8 = (text: string, maxBytes: number): { text: string; truncated: boolean } => {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) {
    return { text, truncated: false }
  }
  const suffix = `\n... [truncated to ${maxBytes} bytes]`
  const suffixBytes = Buffer.byteLength(suffix, 'utf8')
  const budget = Math.max(0, maxBytes - suffixBytes)
  let end = Math.min(text.length, budget)
  while (end > 0 && Buffer.byteLength(text.slice(0, end), 'utf8') > budget) {
    end -= 1
  }
  return { text: `${text.slice(0, end).trimEnd()}${suffix}`.slice(0, maxBytes), truncated: true }
}

const normalizeRepoRelPath = (rawPath: string): string => {
  let clean = rawPath.trim().replace(/^`+|`+$/g, '')
  clean = clean.replace(/:\d+(?:-\d+)?$/, '').replace(/#L\d+(?:-L?\d+)?$/i, '')
  return clean.replace(/^\.\//, '')
}

const withCwd = <T,>(targetCwd: string, fn: () => T): T => {
  const prev = process.cwd()
  if (resolve(prev) === resolve(targetCwd)) {
    return fn()
  }
  process.chdir(targetCwd)
  try {
    return fn()
  } finally {
    process.chdir(prev)
  }
}

// ── Checkpoint Store (0o600 Atomic JSON, Zero Secrets) ───────────────────────

export const resolveRunsDir = (overrideDir?: string, env: NodeJS.ProcessEnv = process.env): string => {
  if (overrideDir && overrideDir.trim() !== '') {
    return resolve(overrideDir.trim())
  }
  const explicit = env.WORKDESK_RUNS_DIR?.trim()
  if (explicit) {
    return resolve(explicit)
  }
  const dataHome = env.XDG_DATA_HOME?.trim() || join(homedir(), '.local', 'share')
  return join(dataHome, 'workdesk', 'runs')
}

export const buildRunId = (goal: string, now: Date = new Date()): string => {
  const pad = (n: number): string => String(n).padStart(2, '0')
  const ts = [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    '-',
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join('')
  const slug = slugify(goal, 'plan').slice(0, 36)
  return `plan-${ts}-${slug}`
}

export const checkpointPathFor = (runsDir: string, id: string): string => join(runsDir, `${id}.json`)

const sanitizeCheckpoint = (cp: PlanCheckpoint): PlanCheckpoint => ({
  version: 1,
  graphName: 'plan',
  runId: cp.runId,
  title: sanitizeActivityTitle(cp.title ?? cp.draftTitle ?? cp.goal),
  createdAt: cp.createdAt,
  startedAt: cp.startedAt ?? cp.createdAt,
  updatedAt: cp.updatedAt,
  status: cp.status,
  cwd: cp.cwd,
  project: cp.project,
  goal: cp.goal,
  ...(cp.replacesId ? { replacesId: cp.replacesId } : {}),
  ...(cp.belongsTo ? { belongsTo: cp.belongsTo } : {}),
  strictPlan: cp.strictPlan,
  ...(cp.docId ? { docId: cp.docId } : {}),
  ...(cp.docPath ? { docPath: cp.docPath } : {}),
  figmaUrls: [...cp.figmaUrls],
  scoutMode: cp.scoutMode,
  degradedScoutWarnings: [...cp.degradedScoutWarnings],
  scoutBriefs: cp.scoutBriefs,
  ...(cp.draftMarkdown !== undefined ? { draftMarkdown: cp.draftMarkdown } : {}),
  ...(cp.draftTitle !== undefined ? { draftTitle: cp.draftTitle } : {}),
  ...(cp.drafterSessionId ? { drafterSessionId: cp.drafterSessionId } : {}),
  ...(cp.skepticResult ? { skepticResult: cp.skepticResult } : {}),
  ...(cp.clarifyQuestions ? { clarifyQuestions: cp.clarifyQuestions } : {}),
  ...(cp.clarifyAnswers !== undefined ? { clarifyAnswers: cp.clarifyAnswers } : {}),
  counters: { ...cp.counters },
  budget: { ...cp.budget },
  ledger: [...cp.ledger],
  events: sanitizeActivityEvents(cp.events ?? [], cp.updatedAt),
  ...(cp.lastError ? { lastError: cp.lastError } : {}),
})

export const writeCheckpointAtomic = (runsDir: string, id: string, checkpoint: PlanCheckpoint): string => {
  mkdirSync(runsDir, { recursive: true, mode: 0o700 })
  const target = checkpointPathFor(runsDir, id)
  const temp = join(runsDir, `.${id}.${process.pid}.${randomUUID()}.tmp`)
  const payload = `${JSON.stringify(sanitizeCheckpoint(checkpoint), null, 2)}\n`
  try {
    writeFileSync(temp, payload, { flag: 'wx', mode: 0o600 })
    renameSync(temp, target)
    chmodSync(target, 0o600)
    return target
  } finally {
    rmSync(temp, { force: true })
  }
}

export const readCheckpoint = (runsDir: string, runIdOrPath: string): PlanCheckpoint => {
  const candidate =
    runIdOrPath.endsWith('.json') || runIdOrPath.includes('/') || runIdOrPath.includes('\\')
      ? resolve(runIdOrPath)
      : checkpointPathFor(runsDir, runIdOrPath)
  const parsed: unknown = JSON.parse(readFileSync(candidate, 'utf8'))
  if (!isRecord(parsed) || parsed.version !== 1 || parsed.graphName !== 'plan' || typeof parsed.runId !== 'string') {
    throw new Error(`Invalid Stage 1 plan checkpoint: ${candidate}`)
  }
  return parsed as unknown as PlanCheckpoint
}

// ── 0-Token Context Pack ─────────────────────────────────────────────────────

export const extractFigmaUrls = (text: string): string[] => {
  const found = text.match(FIGMA_URL_PATTERN) ?? []
  return [...new Set(found.map(u => u.replace(/[.,;]+$/, '')))]
}

const listTrackedFiles = (cwd: string): string[] => {
  const res = spawnSync('git', ['-C', cwd, 'ls-files'], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
  if (res.status !== 0) return []
  return res.stdout
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
}

const scoreFileRelevance = (filePath: string, keywords: string[]): number => {
  const lower = filePath.toLowerCase()
  let score = 0
  for (const kw of keywords) {
    if (lower.includes(kw)) score += 3
  }
  if (/^readme|^claude\.md|^package\.json/i.test(lower)) score += 2
  if (/\.(?:mts|ts|tsx|mjs|js|py|go|rs)$/.test(lower)) score += 1
  return score
}

const boundTrackedFiles = (allFiles: string[], goal: string): { listing: string; truncated: boolean } => {
  if (allFiles.length <= MAX_LISTED_FILES) {
    return { listing: allFiles.join('\n'), truncated: false }
  }
  const keywords = [
    ...new Set(
      goal
        .toLowerCase()
        .split(/[^a-z0-9._-]+/)
        .filter(w => w.length >= 3),
    ),
  ]
  const prioritized = [...allFiles]
    .sort((a, b) => scoreFileRelevance(b, keywords) - scoreFileRelevance(a, keywords) || a.localeCompare(b))
    .slice(0, MAX_LISTED_FILES)
    .sort()
  return {
    listing: `${prioritized.join('\n')}\n... (${allFiles.length - prioritized.length} additional tracked files omitted; use Glob/Grep to inspect)`,
    truncated: true,
  }
}

const readPackageScripts = (repoRoot: string): Record<string, string> => {
  const pkgPath = join(repoRoot, 'package.json')
  if (!existsSync(pkgPath)) return {}
  try {
    const parsed: unknown = JSON.parse(readFileSync(pkgPath, 'utf8'))
    if (!isRecord(parsed) || !isRecord(parsed.scripts)) return {}
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(parsed.scripts)) {
      if (typeof v === 'string') out[k] = v
    }
    return out
  } catch {
    return {}
  }
}

const readRecipesSnippet = (repoRoot: string, project: string, runsDir: string): string => {
  const dataDir = dirname(runsDir)
  const candidates = [
    join(runsDir, 'recipes.json'),
    join(dataDir, 'recipes', `${project}.json`),
    join(dataDir, 'recipes.json'),
    join(repoRoot, '.workdesk', 'recipes.json'),
    join(repoRoot, 'recipes.json'),
  ]
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue
    try {
      const stat = lstatSync(candidate)
      if (!stat.isFile()) continue
      const raw = readFileSync(candidate, 'utf8').trim()
      if (raw === '') continue
      return truncateUtf8(raw, MAX_RECIPES_BYTES).text
    } catch {
      // Ignore unreadable recipe files.
    }
  }
  return ''
}

const readRepoClaudeMdExcerpt = (repoRoot: string): string => {
  const candidates = ['CLAUDE.md', 'AGENTS.md', join('.claude', 'CLAUDE.md')]
  const parts: string[] = []
  for (const rel of candidates) {
    const filePath = join(repoRoot, rel)
    if (!existsSync(filePath)) continue
    try {
      const raw = readFileSync(filePath, 'utf8').trim()
      if (raw === '') continue
      parts.push(`<!-- ${rel} -->\n${raw}`)
    } catch {
      // Ignore unreadable instruction files.
    }
  }
  if (parts.length === 0) return ''
  return truncateUtf8(parts.join('\n\n'), MAX_CLAUDE_MD_BYTES).text
}

const readBuildLessonsSafe = (cwd: string): string => {
  try {
    const text = withCwd(cwd, () => listBuildLessons())
    return truncateUtf8(text.trim(), MAX_LESSONS_BYTES).text
  } catch {
    return ''
  }
}

const extractHandoffContext = (cwd: string, goal: string, project: string): string => {
  const handoffMatch = HANDOFF_REF_PATTERN.exec(goal)
  if (handoffMatch) {
    const handoffId = handoffMatch[1]
    try {
      const doc = withCwd(cwd, () => findReferencedDocument('handoff', project, handoffId))
      if (doc) {
        const keepNames = new Set([
          'Goal',
          'User instructions and constraints',
          'Decisions and dead ends',
          'Next steps',
        ])
        const excerpt = doc.sections
          .filter(s => keepNames.has(s.name))
          .map(s => `## ${s.name}\n${s.body}`)
          .join('\n\n')
        return truncateUtf8(`# Referenced #handoff:${doc.id} (${doc.title})\n\n${excerpt}`, 4096).text
      }
    } catch {
      return ''
    }
  }
  const docMatch = DOC_REF_PATTERN.exec(goal)
  if (!docMatch) return ''
  try {
    const doc = withCwd(cwd, () => findReferencedDocument('doc', project, docMatch[1]))
    if (!doc) return ''
    return truncateUtf8(`# Referenced #doc:${doc.id} (${doc.title})\n\n${doc.body}`, 4096).text
  } catch {
    return ''
  }
}

export const gatherContextPack = (cwd: string, goal: string, runsDir: string): ContextPack => {
  const resolvedCwd = resolve(cwd)
  const gitTop = spawnSync('git', ['-C', resolvedCwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' })
  const repoRoot = gitTop.status === 0 && gitTop.stdout.trim() !== '' ? gitTop.stdout.trim() : resolveProjectDir(resolvedCwd)
  const project = resolveProjectName(resolvedCwd)
  const allTrackedFiles = listTrackedFiles(repoRoot)
  const bounded = boundTrackedFiles(allTrackedFiles, goal)
  const packageScripts = readPackageScripts(repoRoot)
  const buildLessons = readBuildLessonsSafe(resolvedCwd)
  const recipesSnippet = readRecipesSnippet(repoRoot, project, runsDir)
  const claudeMdExcerpt = readRepoClaudeMdExcerpt(repoRoot)
  const handoffContext = extractHandoffContext(resolvedCwd, goal, project)
  const figmaUrls = extractFigmaUrls(`${goal}\n${handoffContext}`)

  return {
    cwd: resolvedCwd,
    repoRoot,
    project,
    allTrackedFiles,
    boundedFileListing: bounded.listing,
    filesTruncated: bounded.truncated,
    packageScripts,
    buildLessons,
    recipesSnippet,
    claudeMdExcerpt,
    handoffContext,
    figmaUrls,
  }
}

// ── Scout Partitioning, Parser & 0-Token Barrier Validator ───────────────────

export const chooseScoutPartitions = (
  goal: string,
  allTrackedFiles: string[],
  mode: ScoutMode = 'auto',
): ScoutPartition[] => {
  if (mode === 'single') return ['focused']
  if (mode === 'parallel') return ['impl+callers', 'tests+config']

  const hasTestsOrConfig = allTrackedFiles.some(f => TEST_OR_CONFIG_FILE_PATTERN.test(f))
  const hasImplFiles = allTrackedFiles.some(f => !TEST_OR_CONFIG_FILE_PATTERN.test(f))
  const explicitFileMentions = goal.match(/`[^`]+\.[a-z0-9]+`/gi) ?? []

  if (allTrackedFiles.length <= 12 || !hasTestsOrConfig || !hasImplFiles) {
    return ['focused']
  }
  if (explicitFileMentions.length === 1 && allTrackedFiles.length <= 25) {
    return ['focused']
  }
  return ['impl+callers', 'tests+config']
}

const parseScoutOutput = (res: ClaudeRunResult, partition: ScoutPartition): ScoutBrief => {
  const json = extractFencedWorkdeskResult(res.text)
  if (json) {
    const summary = typeof json.summary === 'string' ? json.summary.trim() : ''
    const rawFiles = Array.isArray(json.relevantFiles) ? json.relevantFiles : Array.isArray(json.files) ? json.files : []
    const relevantFiles: ScoutFileCitation[] = []
    for (const item of rawFiles) {
      if (isRecord(item) && typeof item.path === 'string') {
        const cleanPath = normalizeRepoRelPath(item.path)
        const fact = typeof item.fact === 'string' ? item.fact.trim() : typeof item.role === 'string' ? item.role.trim() : ''
        const lines = typeof item.lines === 'string' ? item.lines.trim() : undefined
        if (cleanPath) relevantFiles.push({ path: cleanPath, ...(lines ? { lines } : {}), fact })
      } else if (typeof item === 'string' && item.trim() !== '') {
        relevantFiles.push({ path: normalizeRepoRelPath(item), fact: 'cited in brief' })
      }
    }
    const callersOrConfig = Array.isArray(json.callersOrConfig)
      ? json.callersOrConfig.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map(s => s.trim())
      : []
    const checkCommands = Array.isArray(json.checkCommands)
      ? json.checkCommands.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map(s => s.trim())
      : []
    const gaps = Array.isArray(json.gaps)
      ? json.gaps.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map(s => s.trim())
      : []

    return {
      partition,
      summary,
      relevantFiles,
      callersOrConfig,
      checkCommands,
      gaps,
    }
  }

  // Fallback parser for plain text / markdown scout reports
  const text = res.text.trim()
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const cited: ScoutFileCitation[] = []
  const seenPaths = new Set<string>()
  for (const line of lines) {
    for (const m of line.matchAll(BACKTICK_PATH_PATTERN)) {
      const candidate = normalizeRepoRelPath(m[1] ?? '')
      if ((FILE_PATH_LIKE_PATTERN.test(candidate) || ROOT_FILE_LIKE_PATTERN.test(candidate)) && !seenPaths.has(candidate)) {
        seenPaths.add(candidate)
        cited.push({ path: candidate, fact: line.slice(0, 160) })
      }
    }
  }
  const summary = lines.slice(0, 3).join(' ').slice(0, 400)
  return {
    partition,
    summary,
    relevantFiles: cited,
    callersOrConfig: lines.filter(l => /^[-*]/.test(l)).slice(0, 8),
    checkCommands: [],
    gaps: [],
  }
}

export const validateScoutBrief = (
  brief: ScoutBrief,
  knownFiles: Set<string> | string[],
): ScoutValidationResult => {
  const knownSet =
    knownFiles instanceof Set
      ? new Set([...knownFiles].map(normalizeRepoRelPath))
      : new Set(knownFiles.map(normalizeRepoRelPath))

  const errors: string[] = []
  const missingPaths: string[] = []
  const citedPaths: string[] = []

  if (brief.summary.trim().length < 5) {
    errors.push(`Scout (${brief.partition}) summary is empty or too short`)
  }
  if (!Array.isArray(brief.relevantFiles) || brief.relevantFiles.length === 0) {
    errors.push(`Scout (${brief.partition}) relevantFiles section is empty`)
  } else {
    for (const entry of brief.relevantFiles) {
      const cleanPath = normalizeRepoRelPath(entry.path)
      if (!cleanPath) {
        errors.push(`Scout (${brief.partition}) contains an empty file citation`)
        continue
      }
      citedPaths.push(cleanPath)
      if (entry.fact.trim() === '') {
        errors.push(`Scout (${brief.partition}) citation \`${cleanPath}\` is missing a fact/evidence note`)
      }
      if (knownSet.size > 0 && !knownSet.has(cleanPath)) {
        missingPaths.push(cleanPath)
      }
    }
  }

  if (
    (!Array.isArray(brief.callersOrConfig) || brief.callersOrConfig.length === 0) &&
    (!Array.isArray(brief.checkCommands) || brief.checkCommands.length === 0) &&
    (!Array.isArray(brief.gaps) || brief.gaps.length === 0)
  ) {
    errors.push(`Scout (${brief.partition}) must provide non-empty callersOrConfig, checkCommands, or gaps`)
  }

  if (missingPaths.length > 0) {
    errors.push(
      `Scout (${brief.partition}) cited non-existent tracked path(s) not in git ls-files: ${missingPaths.join(', ')}`,
    )
  }

  return {
    valid: errors.length === 0,
    errors,
    missingPaths,
    citedPaths,
  }
}

// ── 0-Token Draft Layout & Read: Path Validator ──────────────────────────────

export interface DraftValidationResult {
  valid: boolean
  problems: string[]
}

const checkReadPathsAndFigmaUrls = (
  markdown: string,
  cwd: string,
  knownFiles: Set<string>,
  requiredFigmaUrls: string[],
): string[] => {
  const problems: string[] = []
  const parsed = parseDocument(markdown)
  const stepsSection = parsed.sections.find(s => s.name === 'Steps')
  if (stepsSection) {
    const steps = stepsOf(stepsSection)
    for (const step of steps) {
      if (step.isDone) continue
      const earlierLines = steps.slice(0, step.number - 1).flatMap(s => s.lines)
      const isCreatedEarlier = (relPath: string): boolean =>
        earlierLines.some(line => !READ_DETAIL_PATTERN.test(line) && !TEST_DETAIL_PATTERN.test(line) && line.includes(relPath))

      for (const line of step.lines) {
        if (!READ_DETAIL_PATTERN.test(line)) continue
        for (const match of line.matchAll(BACKTICK_PATH_PATTERN)) {
          const candidate = normalizeRepoRelPath(match[1] ?? '')
          if (!FILE_PATH_LIKE_PATTERN.test(candidate) && !ROOT_FILE_LIKE_PATTERN.test(candidate)) {
            continue
          }
          if (isCreatedEarlier(candidate)) continue
          const existsOnDisk = existsSync(resolve(cwd, candidate))
          const existsInGit = knownFiles.has(candidate)
          if (!existsOnDisk && !existsInGit) {
            problems.push(
              `step ${step.number} in ## Steps reads \`${candidate}\`, which does not exist on disk or in git ls-files`,
            )
          }
        }
      }
    }
  }

  for (const figmaUrl of requiredFigmaUrls) {
    if (!markdown.includes(figmaUrl)) {
      problems.push(`plan dropped required Figma URL: ${figmaUrl} — preserve it verbatim in ## Background or ## Steps`)
    }
  }

  return problems
}

export const validatePlanDraft = (
  markdown: string,
  cwd: string,
  knownFiles: Set<string> | string[],
  requiredFigmaUrls: string[] = [],
): DraftValidationResult => {
  const layout = loadPlanLayout()
  const normalized = numberSteps(layout, normalizeMarkdown(markdown))
  const knownSet =
    knownFiles instanceof Set
      ? new Set([...knownFiles].map(normalizeRepoRelPath))
      : new Set(knownFiles.map(normalizeRepoRelPath))

  const tempDir = mkdtempSync(join(tmpdir(), 'workdesk-plan-val-'))
  const tempFile = join(tempDir, 'draft.md')
  let layoutProblems: string[] = []
  try {
    const project = withCwd(cwd, () => resolveProjectName(cwd))
    writeFileSync(tempFile, `---\nproject: ${project}\n---\n\n${normalized}`, { mode: 0o600 })
    layoutProblems = withCwd(cwd, () => findProblemsInFile(layout, tempFile))
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }

  const extraProblems = checkReadPathsAndFigmaUrls(normalized, cwd, knownSet, requiredFigmaUrls)
  const deduped = [...new Set([...layoutProblems, ...extraProblems])]

  return {
    valid: deduped.length === 0,
    problems: deduped,
  }
}

// ── Warm JSON-Patch Application (with Safe Full-Markdown Fallback) ───────────

interface SplitPlanDoc {
  title: string
  sections: Array<{ name: string; body: string }>
}

const splitPlanSections = (markdown: string): SplitPlanDoc => {
  const lines = markdown.replace(/\r/g, '').split('\n')
  const fences = createFenceTracker()
  let title = ''
  const sections: Array<{ name: string; lines: string[] }> = []
  let current: { name: string; lines: string[] } | null = null

  for (const line of lines) {
    const { isFenceLine, isInFence } = fences.step(line)
    if (!isFenceLine && !isInFence) {
      if (title === '' && /^#\s+/.test(line)) {
        title = line.replace(/^#\s+/, '').trim()
        continue
      }
      const secMatch = SECTION_LINE_PATTERN.exec(line)
      if (secMatch) {
        current = { name: secMatch[1].trim(), lines: [] }
        sections.push(current)
        continue
      }
    }
    if (current) {
      current.lines.push(line)
    }
  }

  return {
    title,
    sections: sections.map(s => ({ name: s.name, body: s.lines.join('\n').trim() })),
  }
}

interface EditableStepBlock {
  lines: string[]
}

const parseStepBlocks = (stepsBody: string): { preamble: string[]; steps: EditableStepBlock[] } => {
  if (stepsBody.trim() === '' || stepsBody.trim() === NOTHING_TO_RECORD) {
    return { preamble: [], steps: [] }
  }
  const lines = stepsBody.split('\n')
  const preamble: string[] = []
  const steps: EditableStepBlock[] = []
  const fences = createFenceTracker()

  for (const line of lines) {
    const { isFenceLine, isInFence } = fences.step(line)
    if (!isFenceLine && !isInFence && CHECKLIST_ITEM_PATTERN.test(line)) {
      steps.push({ lines: [line] })
    } else if (steps.length > 0) {
      steps[steps.length - 1].lines.push(line)
    } else {
      preamble.push(line)
    }
  }
  return { preamble, steps }
}

const normalizeSingleStepContent = (rawContent: string): string[] => {
  const trimmedLines = rawContent
    .replace(/\r/g, '')
    .split('\n')
    .filter((l, idx, arr) => !(idx === 0 && l.trim() === '') && !(idx === arr.length - 1 && l.trim() === ''))
  if (trimmedLines.length === 0) return []

  const first = trimmedLines[0]
  if (CHECKLIST_ITEM_PATTERN.test(first)) {
    // Strip explicit number so `numberSteps` renumbers consistently from top.
    trimmedLines[0] = first.replace(/^([-*+]\s+\[[ xX]\]\s+)\d+[.)]\s+/, '$1')
  } else {
    const cleaned = first.replace(/^[-*+]\s+/, '').replace(/^\d+[.)]\s+/, '').trim()
    trimmedLines[0] = `- [ ] ${cleaned}`
  }
  return trimmedLines
}

const renderStepBlocks = (preamble: string[], steps: EditableStepBlock[]): string => {
  const preambleTrimmed = preamble.join('\n').trim()
  if (steps.length === 0) {
    return NOTHING_TO_RECORD
  }
  const stepText = steps
    .map(s => {
      const [first = '', ...rest] = s.lines
      const strippedFirst = first.replace(/^([-*+]\s+\[[ xX]\]\s+)\d+[.)]\s+/, '$1')
      return [strippedFirst, ...rest].join('\n').trimEnd()
    })
    .join('\n')
  return preambleTrimmed ? `${preambleTrimmed}\n${stepText}` : stepText
}

const reassemblePlanMarkdown = (doc: SplitPlanDoc, layout: Layout): string => {
  const parts: string[] = [`# ${doc.title || 'Untitled plan'}`]
  for (const sec of doc.sections) {
    parts.push(`\n## ${sec.name}\n\n${sec.body.trim() || NOTHING_TO_RECORD}`)
  }
  return numberSteps(layout, normalizeMarkdown(`${parts.join('\n')}\n`))
}

const looksLikeFullPlanMarkdown = (text: string): boolean =>
  /^#\s+\S/m.test(text) && /^##\s+Goal\b/m.test(text) && /^##\s+Steps\b/m.test(text)

const unwrapMarkdownFence = (text: string): string => {
  const trimmed = text.trim()
  const match = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i.exec(trimmed)
  return match ? match[1].trim() : trimmed
}

export const applyPlanJsonPatch = (markdown: string, patchInput: PlanJsonPatch | string | unknown): PlanPatchResult => {
  const layout = loadPlanLayout()
  const validSectionNames = new Set(layout.sections.map(s => s.name))

  let candidate: unknown = patchInput
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim()
    if (trimmed.startsWith('{')) {
      try {
        candidate = JSON.parse(trimmed)
      } catch {
        // Fall through to full-markdown check.
      }
    } else {
      const unwrapped = unwrapMarkdownFence(trimmed)
      if (looksLikeFullPlanMarkdown(unwrapped)) {
        return {
          ok: true,
          markdown: numberSteps(layout, normalizeMarkdown(unwrapped)),
          appliedOps: 1,
          usedFallback: true,
          errors: [],
        }
      }
      return {
        ok: false,
        markdown,
        appliedOps: 0,
        usedFallback: false,
        errors: ['Patch string is neither valid JSON nor full plan Markdown'],
      }
    }
  }

  if (!isRecord(candidate)) {
    return {
      ok: false,
      markdown,
      appliedOps: 0,
      usedFallback: false,
      errors: ['Patch must be a JSON object or full plan Markdown'],
    }
  }

  const patch = candidate as PlanJsonPatch
  const fallbackRaw =
    typeof patch.fullMarkdown === 'string'
      ? patch.fullMarkdown
      : typeof patch.markdown === 'string'
        ? patch.markdown
        : undefined
  if (fallbackRaw !== undefined && fallbackRaw.trim() !== '') {
    const unwrapped = unwrapMarkdownFence(fallbackRaw)
    if (looksLikeFullPlanMarkdown(unwrapped)) {
      return {
        ok: true,
        markdown: numberSteps(layout, normalizeMarkdown(unwrapped)),
        appliedOps: 1,
        usedFallback: true,
        errors: [],
      }
    }
  }

  const doc = splitPlanSections(markdown)
  const ops: PlanPatchOp[] = []

  if (typeof patch.title === 'string' && patch.title.trim() !== '') {
    ops.push({ op: 'set_title', title: patch.title.trim() })
  }
  if (isRecord(patch.sections)) {
    for (const [section, content] of Object.entries(patch.sections)) {
      if (typeof content === 'string') {
        ops.push({ op: 'replace_section', section, content })
      }
    }
  }
  if (Array.isArray(patch.stepEdits)) {
    for (const edit of patch.stepEdits) {
      if (!isRecord(edit) || typeof edit.step !== 'number') continue
      const action = edit.action ?? 'replace'
      const content = typeof edit.markdown === 'string' ? edit.markdown : ''
      if (action === 'delete') {
        ops.push({ op: 'delete_step', step: edit.step })
      } else if (action === 'insert_before') {
        ops.push({ op: 'insert_step', step: edit.step, content })
      } else if (action === 'insert_after') {
        ops.push({ op: 'insert_step', step: edit.step + 1, content })
      } else {
        ops.push({ op: 'replace_step', step: edit.step, content })
      }
    }
  }
  if (Array.isArray(patch.ops)) {
    for (const op of patch.ops) {
      if (isRecord(op) && typeof op.op === 'string') {
        ops.push(op as unknown as PlanPatchOp)
      }
    }
  }

  if (ops.length === 0) {
    return {
      ok: false,
      markdown,
      appliedOps: 0,
      usedFallback: false,
      errors: ['Patch contained no applicable operations'],
    }
  }

  const errors: string[] = []
  let appliedOps = 0

  const findSection = (name: string): { name: string; body: string } | undefined =>
    doc.sections.find(s => s.name.toLowerCase() === name.trim().toLowerCase())

  for (const op of ops) {
    switch (op.op) {
      case 'set_title': {
        if (typeof op.title !== 'string' || op.title.trim() === '') {
          errors.push('set_title requires a non-empty title')
          break
        }
        doc.title = op.title.trim().replace(/^#+\s*/, '')
        appliedOps += 1
        break
      }
      case 'replace_section': {
        const name = op.section?.trim() ?? ''
        if (!validSectionNames.has(name) && !findSection(name)) {
          errors.push(`Unknown section "${name}" in replace_section`)
          break
        }
        const target = findSection(name)
        if (!target) {
          errors.push(`Section ## ${name} not found in plan`)
          break
        }
        target.body = (op.content ?? '').trim() || NOTHING_TO_RECORD
        appliedOps += 1
        break
      }
      case 'append_section': {
        const name = op.section?.trim() ?? ''
        const target = findSection(name)
        if (!target) {
          errors.push(`Section ## ${name} not found in plan`)
          break
        }
        const addition = (op.content ?? '').trim()
        if (addition === '') {
          errors.push(`append_section for ## ${name} requires non-empty content`)
          break
        }
        target.body = target.body === NOTHING_TO_RECORD || target.body === '' ? addition : `${target.body}\n${addition}`
        appliedOps += 1
        break
      }
      case 'replace_step':
      case 'insert_step':
      case 'delete_step': {
        const stepsSec = findSection('Steps')
        if (!stepsSec) {
          errors.push('Section ## Steps not found in plan')
          break
        }
        const stepNum = typeof op.step === 'number' && Number.isInteger(op.step) ? op.step : 0
        const { preamble, steps } = parseStepBlocks(stepsSec.body)

        if (op.op === 'replace_step') {
          if (stepNum < 1 || stepNum > steps.length) {
            errors.push(`replace_step index ${stepNum} out of range (1..${steps.length})`)
            break
          }
          const lines = normalizeSingleStepContent(op.content ?? '')
          if (lines.length === 0) {
            errors.push(`replace_step ${stepNum} requires non-empty content`)
            break
          }
          steps[stepNum - 1] = { lines }
          stepsSec.body = renderStepBlocks(preamble, steps)
          appliedOps += 1
        } else if (op.op === 'insert_step') {
          if (stepNum < 1 || stepNum > steps.length + 1) {
            errors.push(`insert_step index ${stepNum} out of range (1..${steps.length + 1})`)
            break
          }
          const lines = normalizeSingleStepContent(op.content ?? '')
          if (lines.length === 0) {
            errors.push(`insert_step ${stepNum} requires non-empty content`)
            break
          }
          steps.splice(stepNum - 1, 0, { lines })
          stepsSec.body = renderStepBlocks(preamble, steps)
          appliedOps += 1
        } else {
          if (stepNum < 1 || stepNum > steps.length) {
            errors.push(`delete_step index ${stepNum} out of range (1..${steps.length})`)
            break
          }
          steps.splice(stepNum - 1, 1)
          stepsSec.body = renderStepBlocks(preamble, steps)
          appliedOps += 1
        }
        break
      }
      default: {
        errors.push(`Unsupported patch op: ${String((op as { op: unknown }).op)}`)
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, markdown, appliedOps, usedFallback: false, errors }
  }

  return {
    ok: true,
    markdown: reassemblePlanMarkdown(doc, layout),
    appliedOps,
    usedFallback: false,
    errors: [],
  }
}

// ── Prompts for Stage 1 Micro-Agents ─────────────────────────────────────────

const buildScoutSystemPrompt = (partition: ScoutPartition, claudeMdExcerpt: string): string => {
  const focus =
    partition === 'focused'
      ? 'Inspect implementation files, callers, tests, and build/check scripts relevant to the goal.'
      : partition === 'impl+callers'
        ? 'Focus ONLY on implementation files, interfaces/types, callers, and settings/config affected by the goal. Leave test suites to the parallel test scout.'
        : 'Focus ONLY on test files, test helpers/fixtures, mocking patterns, and build/lint/test scripts in package.json or CI config.'

  return [
    `You are CODE_SCOUT (${partition}), a read-only Stage 1 reconnaissance micro-agent.`,
    'You have ONLY Read, Glob, and Grep (zero Bash, zero Edit/Write, zero MCPs).',
    focus,
    'Only cite file paths that actually exist in the repository (`git ls-files` or verified via Read/Glob). Never invent paths.',
    'Batch parallel Read/Glob/Grep calls and finish within maxTurns. Reserve your final turn to emit a concise brief ending with a fenced ```workdesk-result JSON block:',
    '```workdesk-result',
    '{',
    `  "partition": "${partition}",`,
    '  "summary": "1-3 sentence verified overview",',
    '  "relevantFiles": [{ "path": "repo/relative/path.ts", "lines": "10-42", "fact": "what it defines/does" }],',
    '  "callersOrConfig": ["symbol or caller path:line and behavior"],',
    '  "checkCommands": ["exact runnable check command from package.json/repo"],',
    '  "gaps": ["anything unresolved or empty if none"]',
    '}',
    '```',
    ...(claudeMdExcerpt ? ['\n## Repository CLAUDE.md excerpt\n', claudeMdExcerpt] : []),
  ].join('\n')
}

const buildScoutUserPrompt = (
  pack: ContextPack,
  goal: string,
  partition: ScoutPartition,
  retryErrors?: string[],
): string => {
  const scriptsText =
    Object.keys(pack.packageScripts).length === 0
      ? '(none)'
      : Object.entries(pack.packageScripts)
          .map(([k, v]) => `- npm run ${k}: ${v}`)
          .join('\n')

  return [
    `Goal: ${goal}`,
    `Project: ${pack.project}`,
    `Partition: ${partition}`,
    ...(retryErrors && retryErrors.length > 0
      ? ['', 'PRIOR ATTEMPT FAILED VALIDATION — FIX THESE ISSUES:', ...retryErrors.map(e => `- ${e}`)]
      : []),
    ...(pack.handoffContext ? ['', pack.handoffContext] : []),
    ...(pack.figmaUrls.length > 0 ? ['', 'Figma URLs (preserve verbatim, do NOT fetch):', ...pack.figmaUrls] : []),
    '',
    'Tracked files (`git ls-files`):',
    pack.boundedFileListing || '(no tracked files)',
    '',
    'package.json scripts:',
    scriptsText,
    ...(pack.recipesSnippet ? ['', 'Verified recipes.json (<=1 KB):', pack.recipesSnippet] : []),
  ].join('\n')
}

const buildDrafterSystemPrompt = (claudeMdExcerpt: string): string =>
  [
    'You are PLAN_DRAFTER, a warm Opus 5.5 Stage 1 planning micro-agent.',
    'Tools: Read, Glob, Grep ONLY (0 Bash, 0 Edit/Write, 0 MCPs).',
    'Read only decisive files not already fully settled by CODE_SCOUT. Do NOT implement code.',
    '',
    'Workdesk Plan Layout (STRICT — 8 sections in exact order, no extra ## headings, no <placeholders>):',
    '# <Short title naming the work (<=100 chars)>',
    '## Goal',
    '## Background',
    '## Scope',
    '## Approach',
    '## Steps',
    '## Risks',
    '## Checks',
    '## Open questions',
    '',
    'Critical rules:',
    '- Every empty section must contain ONLY `None.` on its own line.',
    '- `## Steps` must be a numbered checklist `- [ ] 1. **Verb...** in `path` (about X minutes)` with `- Done when: `cmd`` indented below each step.',
    '- Every step must mutate something (never start a step with Read/Investigate/Understand/Explore/Decide).',
    '- Cite ONLY existing files under `- Read: ` (unless created by an earlier step). Brand-new test files go under `- Test: `, NEVER `- Read: `.',
    '- Preserve any `https://figma.com/...` URL from the goal verbatim in `## Background` or `## Steps` so Stage 2 can fetch it.',
    '- Never quote the user verbatim or include personal names/emails/secrets.',
    '',
    'Output options:',
    '1. If an ambiguous product choice changes the steps AND you have not asked yet, emit:',
    '```workdesk-result',
    '{ "outcome": "clarify", "questions": [{ "question": "...", "options": ["A", "B"], "recommendation": "A" }] }',
    '```',
    '2. Otherwise, for initial draft emit the complete plan Markdown (starting with `# <Title>`).',
    '3. For warm revisions (validation fixes, skeptic critiques, or human tweaks), emit a compact targeted JSON patch instead of rewriting the whole plan:',
    '```workdesk-result',
    '{',
    '  "ops": [',
    '    { "op": "replace_step", "step": 2, "content": "- [ ] **...** (about 15 minutes)\\n  - Read: `...`\\n  - Done when: `...`" },',
    '    { "op": "replace_section", "section": "Risks", "content": "..." }',
    '  ]',
    '}',
    '```',
    ...(claudeMdExcerpt ? ['\n## Repository CLAUDE.md excerpt\n', claudeMdExcerpt] : []),
  ].join('\n')

const buildDrafterInitialPrompt = (
  goal: string,
  pack: ContextPack,
  briefs: ScoutBrief[],
  degradedWarnings: string[],
): string => {
  const scriptsText =
    Object.keys(pack.packageScripts).length === 0
      ? '(none)'
      : Object.entries(pack.packageScripts)
          .map(([k, v]) => `- npm run ${k}: ${v}`)
          .join('\n')

  return [
    `# Planning Goal\n${goal}`,
    ...(pack.figmaUrls.length > 0
      ? ['\n## Required Figma URLs (preserve verbatim in saved plan)\n', ...pack.figmaUrls.map(u => `- ${u}`)]
      : []),
    ...(pack.handoffContext ? ['', pack.handoffContext] : []),
    ...(degradedWarnings.length > 0
      ? ['\n## DEGRADED_SCOUT WARNING\n', ...degradedWarnings, 'Verify any unscouted area directly with Read/Glob/Grep before drafting steps.']
      : []),
    '\n## CODE_SCOUT Briefs\n',
    JSON.stringify(briefs, null, 2),
    '\n## package.json scripts\n',
    scriptsText,
    ...(pack.recipesSnippet ? ['\n## Verified recipes.json\n', pack.recipesSnippet] : []),
    ...(pack.buildLessons ? ['\n## Recent Build Lessons\n', pack.buildLessons] : []),
    '\nDraft the complete Workdesk plan now (or emit `clarify` JSON if a blocking product ambiguity exists).',
  ].join('\n')
}

const buildSkepticSystemPrompt = (teachBackMode: boolean, claudeMdExcerpt: string): string =>
  [
    `You are PLAN_SKEPTIC, an adversarial ${teachBackMode ? 'Haiku 5.5 teach-back' : 'Sonnet 5.5'} Stage 1 plan auditor.`,
    'Tools: Read, Glob, Grep ONLY (0 Bash, 0 Edit/Write, 0 MCPs).',
    'Try to break the draft plan against actual repository files before the human sees it.',
    '',
    'Mandatory 4-Bullet Anti-Slop Rubric:',
    ...ANTI_SLOP_RUBRIC,
    '',
    'Verify cited files, symbols, callers, and Done when commands with Read/Grep, then end with a fenced ```workdesk-result JSON block:',
    '```workdesk-result',
    '{',
    '  "verdict": "PASS" | "CRITIQUE",',
    '  "summary": "1-2 sentence audit summary",',
    '  "tradeoffs": ["key tradeoff or assumption the human should notice"],',
    '  "critiques": [{ "severity": "blocking" | "minor", "location": "Step N | ## Checks | Missing caller", "issue": "...", "fix": "..." }]',
    '}',
    '```',
    'Return `"verdict": "PASS"` with `"critiques": []` ONLY when all 4 anti-slop checks pass against real repo code.',
    ...(claudeMdExcerpt ? ['\n## Repository CLAUDE.md excerpt\n', claudeMdExcerpt] : []),
  ].join('\n')

// ── Output Parsers ───────────────────────────────────────────────────────────

const parseClarifyQuestions = (text: string): ClarifyQuestion[] | null => {
  const json = extractFencedWorkdeskResult(text)
  if (!json || json.outcome !== 'clarify' || !Array.isArray(json.questions)) return null
  const questions: ClarifyQuestion[] = []
  for (const item of json.questions.slice(0, 3)) {
    if (!isRecord(item) || typeof item.question !== 'string' || item.question.trim() === '') continue
    const options = Array.isArray(item.options)
      ? item.options.filter((o): o is string => typeof o === 'string' && o.trim() !== '')
      : []
    const recommendation = typeof item.recommendation === 'string' ? item.recommendation.trim() : undefined
    questions.push({ question: item.question.trim(), options, ...(recommendation ? { recommendation } : {}) })
  }
  return questions.length > 0 ? questions : null
}

const extractDraftMarkdownFromResponse = (text: string): string | null => {
  const json = extractFencedWorkdeskResult(text)
  if (json && typeof json.markdown === 'string' && json.markdown.trim() !== '') {
    return unwrapMarkdownFence(json.markdown)
  }
  if (json && typeof json.fullMarkdown === 'string' && json.fullMarkdown.trim() !== '') {
    return unwrapMarkdownFence(json.fullMarkdown)
  }
  const unwrapped = unwrapMarkdownFence(text)
  if (looksLikeFullPlanMarkdown(unwrapped)) {
    return unwrapped
  }
  const titleIdx = unwrapped.search(/^#\s+\S/m)
  if (titleIdx >= 0) {
    const sliced = unwrapped.slice(titleIdx).trim()
    if (looksLikeFullPlanMarkdown(sliced)) return sliced
  }
  return null
}

const parseSkepticResponse = (
  res: ClaudeRunResult,
  modelFamily: ModelFamily,
  teachBackMode: boolean,
): SkepticResult | null => {
  const json = extractFencedWorkdeskResult(res.text)
  if (!json) return null
  const rawVerdict = typeof json.verdict === 'string' ? json.verdict.trim().toUpperCase() : ''
  if (rawVerdict !== 'PASS' && rawVerdict !== 'CRITIQUE') return null

  const summary = typeof json.summary === 'string' ? json.summary.trim() : ''
  const tradeoffs = Array.isArray(json.tradeoffs)
    ? json.tradeoffs.filter((t): t is string => typeof t === 'string' && t.trim() !== '').map(t => t.trim())
    : []
  const critiques: SkepticCritique[] = []
  if (Array.isArray(json.critiques)) {
    for (const c of json.critiques) {
      if (!isRecord(c)) continue
      const issue = typeof c.issue === 'string' ? c.issue.trim() : ''
      if (!issue) continue
      const severity = c.severity === 'minor' ? 'minor' : 'blocking'
      const location = typeof c.location === 'string' && c.location.trim() !== '' ? c.location.trim() : 'Plan'
      const fix = typeof c.fix === 'string' ? c.fix.trim() : ''
      critiques.push({ severity, location, issue, fix })
    }
  }

  return {
    verdict: rawVerdict,
    modelFamily,
    teachBackMode,
    summary: summary || (rawVerdict === 'PASS' ? 'All checks passed.' : 'Critiques raised.'),
    tradeoffs,
    critiques,
  }
}

const recordLedgerEntry = (
  ledger: AgentCostEntry[],
  node: string,
  role: AgentRole,
  modelFamily: ModelFamily,
  res: ClaudeRunResult,
): void => {
  const cacheWriteTokens = res.usage.cacheWrite5m + res.usage.cacheWrite1h
  const lastTurnPrompt =
    res.turns.length > 0
      ? res.turns[res.turns.length - 1].promptTokens
      : res.usage.input + cacheWriteTokens + res.usage.cacheRead
  const totalInputWindow = res.usage.input + cacheWriteTokens + res.usage.cacheRead
  const cacheHitPct = totalInputWindow > 0 ? Math.round((res.usage.cacheRead / totalInputWindow) * 100) : 0

  ledger.push({
    node,
    role,
    modelFamily,
    responseModel: res.responseModel,
    turns: res.turns.length,
    inputTokens: res.usage.input,
    cacheWriteTokens,
    cacheReadTokens: res.usage.cacheRead,
    outputTokens: res.usage.output,
    promptTokens: lastTurnPrompt,
    cacheHitPct,
    usd: res.totalUsd,
  })
}

const formatLedgerLines = (ledger: AgentCostEntry[], totalUsd: number): string[] => {
  const lines = ['Cost Ledger:']
  for (const e of ledger) {
    lines.push(
      `  ${e.node.padEnd(22)} ${e.modelFamily.padEnd(6)} turns=${String(e.turns).padEnd(2)} cacheHit=${String(e.cacheHitPct).padStart(3)}%  ${fmtUsd(e.usd)}`,
    )
  }
  lines.push(`  ${'TOTAL'.padEnd(22)} ${fmtUsd(totalUsd)}`)
  return lines
}

// ── Fail-Closed Parallel Scout Barrier ───────────────────────────────────────

interface ScoutBarrierOutcome {
  ok: boolean
  briefs: ScoutBrief[]
  degradedWarnings: string[]
  totalUsd: number
  error?: string
}

const runScoutBarrier = async (params: {
  partitions: ScoutPartition[]
  pack: ContextPack
  goal: string
  authConfig: ClaudeAuthConfig
  runner: ClaudeRunner
  claudeBinary?: string
  priorRunUsd: number
  maxRunUsd: number
  signal?: AbortSignal
  ledger: AgentCostEntry[]
  log: (line: string) => void
  onTurn?: (nodeLabel: string, turn: TurnTelemetry) => void
  onEvent?: (nodeLabel: string, event: LiveAgentEvent) => void
}): Promise<ScoutBarrierOutcome> => {
  const { partitions, pack, goal, authConfig, runner, claudeBinary, maxRunUsd, signal, ledger, log, onTurn, onEvent } = params
  let runningUsd = params.priorRunUsd
  const knownSet = new Set(pack.allTrackedFiles.map(normalizeRepoRelPath))

  const runSingleScout = async (
    partition: ScoutPartition,
    attemptLabel: string,
    branchSignal: AbortSignal,
    retryErrors?: string[],
  ): Promise<{ ok: boolean; brief?: ScoutBrief; errors: string[]; res?: ClaudeRunResult }> => {
    const nodeLabel = `CODE_SCOUT:${partition}${attemptLabel}`
    const userPrompt = buildScoutUserPrompt(pack, goal, partition, retryErrors)
    let turnEmitted = false
    const res = await runner({
      prompt: userPrompt,
      cwd: pack.cwd,
      authConfig,
      modelFamily: 'haiku',
      isolation: 'bare',
      tools: ['Read', 'Glob', 'Grep'],
      allowedTools: ['Read', 'Glob', 'Grep'],
      addDirs: [pack.repoRoot],
      permissionMode: 'default',
      maxTurns: 8,
      effort: 'low',
      systemPrompt: buildScoutSystemPrompt(partition, pack.claudeMdExcerpt),
      persistSession: true,
      pricer: spendPricer,
      priorRunUsd: runningUsd,
      onTurn: turn => {
        turnEmitted = true
        onTurn?.(nodeLabel, turn)
      },
      onEvent: evt => onEvent?.(nodeLabel, evt),
      signal: branchSignal,
      claudeBinary,
    })
    if (!turnEmitted) {
      for (const turn of res.turns) onTurn?.(nodeLabel, turn)
    }
    runningUsd += res.totalUsd
    recordLedgerEntry(ledger, nodeLabel, 'CODE_SCOUT', 'haiku', res)

    if (res.aborted) {
      return { ok: false, errors: [`${nodeLabel} aborted`], res }
    }
    if (res.isError || res.exitCode !== 0) {
      return {
        ok: false,
        errors: [`${nodeLabel} failed (${res.errorText || res.subtype || `exit ${res.exitCode ?? 'unknown'}`})`],
        res,
      }
    }
    const brief = parseScoutOutput(res, partition)
    const validation = validateScoutBrief(brief, knownSet)
    if (!validation.valid) {
      return { ok: false, brief, errors: validation.errors, res }
    }
    return { ok: true, brief, errors: [], res }
  }

  // Group AbortController kills all parallel sibling branches if interrupted or aborted.
  const groupController = new AbortController()
  const onParentAbort = (): void => groupController.abort()
  if (signal) {
    if (signal.aborted) groupController.abort()
    else signal.addEventListener('abort', onParentAbort, { once: true })
  }

  try {
    const initialResults = await Promise.allSettled(
      partitions.map(p => runSingleScout(p, '', groupController.signal)),
    )

    const briefsByPartition = new Map<ScoutPartition, ScoutBrief>()
    const failedBranches: Array<{ partition: ScoutPartition; errors: string[] }> = []

    partitions.forEach((partition, idx) => {
      const settled = initialResults[idx]
      if (settled.status === 'fulfilled' && settled.value.ok && settled.value.brief) {
        briefsByPartition.set(partition, settled.value.brief)
      } else {
        const errs =
          settled.status === 'fulfilled'
            ? settled.value.errors
            : [settled.reason instanceof Error ? settled.reason.message : String(settled.reason)]
        failedBranches.push({ partition, errors: errs })
      }
    })

    const degradedWarnings: string[] = []

    // Fail-closed all-required barrier with 1x single-branch retry for failed branches.
    if (failedBranches.length > 0 && !groupController.signal.aborted) {
      for (const failed of failedBranches) {
        if (runningUsd > maxRunUsd) {
          degradedWarnings.push(`DEGRADED_SCOUT (${failed.partition}): skipped retry due to budget cap`)
          continue
        }
        log(`▸ Barrier: retrying failed branch CODE_SCOUT:${failed.partition} (1x)...`)
        const retried = await runSingleScout(failed.partition, '#retry', groupController.signal, failed.errors)
        if (retried.ok && retried.brief) {
          briefsByPartition.set(failed.partition, retried.brief)
        } else {
          degradedWarnings.push(
            `DEGRADED_SCOUT (${failed.partition}): ${retried.errors.join('; ') || 'failed after 1x retry'}`,
          )
        }
      }
    }

    const briefs = partitions.flatMap(p => {
      const b = briefsByPartition.get(p)
      return b ? [b] : []
    })

    const allSatisfied = briefs.length === partitions.length
    return {
      ok: allSatisfied,
      briefs,
      degradedWarnings,
      totalUsd: runningUsd,
      ...(allSatisfied ? {} : { error: degradedWarnings.join(' | ') || 'Scout barrier failed' }),
    }
  } finally {
    signal?.removeEventListener('abort', onParentAbort)
  }
}


// ── Interactive Terminal Gates ($0) ──────────────────────────────────────────

const defaultClarifyPrompt = async (
  questions: ClarifyQuestion[],
  log: (line: string) => void,
): Promise<string | null> => {
  if (!process.stdin.isTTY) {
    return null
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    log('\n── Clarify Gate ($0) ──')
    const answers: string[] = []
    for (let i = 0; i < questions.length; i += 1) {
      const q = questions[i]
      log(`${i + 1}. ${q.question}`)
      q.options.forEach((opt, idx) => log(`   ${idx + 1}) ${opt}`))
      if (q.recommendation) log(`   Recommended: ${q.recommendation}`)
      const raw = (await rl.question('Answer (blank = accept recommended / proceed): ')).trim()
      answers.push(`${q.question} => ${raw || q.recommendation || 'Use best assumption'}`)
    }
    return answers.join('\n')
  } finally {
    rl.close()
  }
}

const defaultApprovalPrompt = async (
  summary: {
    runId: string
    markdown: string
    skeptic: SkepticResult | null
    totalUsd: number
    ledger: AgentCostEntry[]
  },
  log: (line: string) => void,
): Promise<PlanApprovalDecision> => {
  if (!process.stdin.isTTY) {
    return { action: 'quit' }
  }
  const parsed = parseDocument(summary.markdown)
  const goalText = parsed.sections.find(s => s.name === 'Goal')?.body.split('\n')[0] ?? ''
  const stepsSec = parsed.sections.find(s => s.name === 'Steps')
  const stepList = stepsSec ? stepsOf(stepsSec) : []
  const estimateLine = stepsSec?.body.split('\n')[0] ?? ''

  log('\n── Human Plan Approval Gate ($0) ──')
  log(`Run:      ${summary.runId}`)
  log(`Title:    ${parsed.title ?? '(untitled)'}`)
  if (goalText) log(`Goal:     ${goalText}`)
  log(`Steps:    ${stepList.length} (${estimateLine.startsWith('- [') ? 'no total estimate line' : estimateLine})`)
  if (summary.skeptic) {
    log(
      `Skeptic:  ${summary.skeptic.verdict} (${summary.skeptic.modelFamily}${summary.skeptic.teachBackMode ? ' teach-back' : ''}) — ${summary.skeptic.summary}`,
    )
    for (const t of summary.skeptic.tradeoffs) log(`  Tradeoff: ${t}`)
    for (const c of summary.skeptic.critiques) {
      log(`  [${c.severity}] ${c.location}: ${c.issue}${c.fix ? ` -> ${c.fix}` : ''}`)
    }
  }
  for (const line of formatLedgerLines(summary.ledger, summary.totalUsd)) {
    log(line)
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const choice = (await rl.question('\n[a] Approve & save  [e] 1-line tweak  [q] Checkpoint & exit 20: '))
      .trim()
      .toLowerCase()
    if (choice === 'a' || choice === 'approve') {
      return { action: 'approve' }
    }
    if (choice === 'e' || choice === 'edit' || choice === 'tweak') {
      const note = (await rl.question('1-line tweak for PLAN_DRAFTER: ')).trim()
      if (note) return { action: 'tweak', note }
      return { action: 'quit' }
    }
    return { action: 'quit' }
  } finally {
    rl.close()
  }
}

// ── Main Stage 1 Plan Graph Orchestrator ─────────────────────────────────────

export const runPlanGraph = async (options: PlanGraphOptions): Promise<PlanGraphResult> => {
  const cwd = resolve(options.cwd ?? process.cwd())
  const runsDir = resolveRunsDir(options.runsDir)
  const log = options.log ?? ((): void => {})
  const runner = options.claudeRunner ?? runClaudeHeadless
  const maxRunUsd = options.maxBudgetUsd ?? DEFAULT_MAX_RUN_USD
  const strictPlan = options.strictPlan === true
  const maxSkepticCycles =
    options.maxSkepticCycles ?? (strictPlan ? MAX_SKEPTIC_CYCLES_STRICT : MAX_SKEPTIC_CYCLES_DEFAULT)

  let checkpoint: PlanCheckpoint
  if (options.resumeRunId) {
    checkpoint = readCheckpoint(runsDir, options.resumeRunId)
    checkpoint.updatedAt = new Date().toISOString()
    checkpoint.startedAt = checkpoint.startedAt ?? checkpoint.createdAt
    checkpoint.title = sanitizeActivityTitle(checkpoint.title ?? checkpoint.draftTitle ?? checkpoint.goal)
    checkpoint.events = sanitizeActivityEvents(checkpoint.events ?? [], checkpoint.updatedAt)
    // Clear warm session ID if resuming from an unexpected interrupt rather than a clean gate.
    if (checkpoint.status !== 'awaiting_approval' && checkpoint.status !== 'clarifying') {
      checkpoint.drafterSessionId = undefined
    }
    if (checkpoint.counters.draftValidationRetries >= MAX_DRAFT_VALIDATION_RETRIES) {
      checkpoint.counters.draftValidationRetries = 0
    }
  } else {
    const now = new Date()
    const runId = buildRunId(options.goal, now)
    const packInit = gatherContextPack(cwd, options.goal, runsDir)
    const partitions = chooseScoutPartitions(options.goal, packInit.allTrackedFiles, options.scoutMode ?? 'auto')
    checkpoint = {
      version: 1,
      graphName: 'plan',
      runId,
      title: sanitizeActivityTitle(options.goal),
      createdAt: now.toISOString(),
      startedAt: now.toISOString(),
      updatedAt: now.toISOString(),
      status: 'initialized',
      cwd: packInit.cwd,
      project: packInit.project,
      goal: options.goal,
      ...(options.replacesId ? { replacesId: options.replacesId } : {}),
      ...(options.belongsTo ? { belongsTo: options.belongsTo } : {}),
      strictPlan,
      figmaUrls: packInit.figmaUrls,
      scoutMode: partitions.length > 1 ? 'parallel' : 'focused',
      degradedScoutWarnings: [],
      scoutBriefs: [],
      counters: {
        supersteps: 0,
        clarifyRounds: 0,
        draftValidationRetries: 0,
        skepticCycles: 0,
        humanTweaks: 0,
      },
      budget: {
        maxRunUsd,
        totalUsd: 0,
      },
      ledger: [],
      events: [],
    }
  }

  let liveWriteTimer: ReturnType<typeof setTimeout> | undefined
  let lastLiveWriteAt = 0
  let liveDirty = false

  const clearLiveTimer = (): void => {
    if (liveWriteTimer !== undefined) {
      clearTimeout(liveWriteTimer)
      liveWriteTimer = undefined
    }
    liveDirty = false
  }

  const flushCheckpointLive = (): void => {
    clearLiveTimer()
    lastLiveWriteAt = Date.now()
    checkpoint.updatedAt = new Date().toISOString()
    try {
      checkpointPath = writeCheckpointAtomic(runsDir, checkpoint.runId, checkpoint)
    } catch {
      // Never crash graph execution on live telemetry writes.
    }
  }

  const scheduleLiveCheckpointWrite = (): void => {
    liveDirty = true
    const elapsed = Date.now() - lastLiveWriteAt
    if (elapsed >= 150) {
      flushCheckpointLive()
      return
    }
    if (liveWriteTimer === undefined) {
      liveWriteTimer = setTimeout(() => {
        liveWriteTimer = undefined
        if (liveDirty) {
          flushCheckpointLive()
        }
      }, Math.max(1, 150 - elapsed))
      liveWriteTimer.unref?.()
    }
  }

  const recordActivity = (input: Omit<RunActivityEvent, 'seq' | 'ts'>, immediate = false): void => {
    checkpoint.events = appendActivityEvent(checkpoint.events ?? [], input)
    if (immediate) {
      flushCheckpointLive()
    } else {
      scheduleLiveCheckpointWrite()
    }
  }

  const emitLiveAgentEvent = (nodeLabel: string, evt: LiveAgentEvent): void => {
    if (evt.type === 'init') {
      recordActivity({
        node: nodeLabel,
        kind: 'node_start',
        summary: `Init ${evt.model ?? 'claude'} (${evt.tools.length} tools, ${evt.mcpCount} MCP)`,
        ...(evt.model ? { model: evt.model } : {}),
      })
    } else if (evt.type === 'tool_use') {
      recordActivity({
        node: nodeLabel,
        kind: 'tool',
        tool: evt.toolName,
        summary: evt.summary || evt.toolName,
        turn: evt.turnIndex,
      })
    } else if (evt.type === 'text') {
      recordActivity({
        node: nodeLabel,
        kind: 'text',
        summary: evt.preview,
        turn: evt.turnIndex,
      })
    }
    const tickerLine = formatLiveTickerLine(nodeLabel, evt)
    if (tickerLine !== null) {
      log(tickerLine)
    }
  }

  let checkpointPath = writeCheckpointAtomic(runsDir, checkpoint.runId, checkpoint)
  lastLiveWriteAt = Date.now()
  const saveCp = (status?: PlanCheckpointStatus): void => {
    clearLiveTimer()
    if (status) checkpoint.status = status
    if (checkpoint.draftTitle) {
      checkpoint.title = sanitizeActivityTitle(checkpoint.draftTitle) ?? checkpoint.title
    }
    checkpoint.updatedAt = new Date().toISOString()
    checkpointPath = writeCheckpointAtomic(runsDir, checkpoint.runId, checkpoint)
    lastLiveWriteAt = Date.now()
  }

  const pauseWithExit20 = (reason?: string): PlanGraphResult => {
    if (reason) checkpoint.lastError = reason
    checkpoint.events = appendActivityEvent(checkpoint.events ?? [], {
      node: checkpoint.status,
      kind: 'pause',
      summary: reason ?? 'Paused for user input',
    })
    saveCp('paused')
    return {
      status: 'paused',
      exitCode: 20,
      runId: checkpoint.runId,
      checkpointPath,
      markdown: checkpoint.draftMarkdown,
      skepticResult: checkpoint.skepticResult,
      totalUsd: checkpoint.budget.totalUsd,
      ledger: checkpoint.ledger,
      warnings: checkpoint.degradedScoutWarnings,
      ...(reason ? { error: reason } : {}),
    }
  }

  const failRun = (error: string): PlanGraphResult => {
    checkpoint.lastError = error
    checkpoint.events = appendActivityEvent(checkpoint.events ?? [], {
      node: checkpoint.status,
      kind: 'error',
      summary: error,
    })
    saveCp('failed')
    return {
      status: 'failed',
      exitCode: 1,
      runId: checkpoint.runId,
      checkpointPath,
      markdown: checkpoint.draftMarkdown,
      skepticResult: checkpoint.skepticResult,
      totalUsd: checkpoint.budget.totalUsd,
      ledger: checkpoint.ledger,
      warnings: checkpoint.degradedScoutWarnings,
      error,
    }
  }

  const checkSafetyRails = (): PlanGraphResult | null => {
    if (options.signal?.aborted) {
      return pauseWithExit20('Interrupted by signal')
    }
    if (checkpoint.counters.supersteps >= MAX_SUPERSTEPS) {
      return pauseWithExit20(`Superstep cap exceeded (${checkpoint.counters.supersteps}/${MAX_SUPERSTEPS})`)
    }
    if (checkpoint.budget.totalUsd > checkpoint.budget.maxRunUsd) {
      return pauseWithExit20(
        `Budget cap exceeded (${fmtUsd(checkpoint.budget.totalUsd)} > ${fmtUsd(checkpoint.budget.maxRunUsd)})`,
      )
    }
    checkpoint.counters.supersteps += 1
    return null
  }

  let liveCombinedUsd = checkpoint.budget.totalUsd
  const emitTurn = (nodeLabel: string, turn: TurnTelemetry): void => {
    liveCombinedUsd += turn.turnUsd
    const normalizedTurn: TurnTelemetry = { ...turn, runUsd: liveCombinedUsd }
    options.onTurn?.(nodeLabel, normalizedTurn)
    log(
      `  [${nodeLabel} t${normalizedTurn.turnIndex}] ${normalizedTurn.model ?? 'model'} · ${normalizedTurn.tools.join(',') || 'text'} · ${fmtTok(normalizedTurn.promptTokens)} tok${normalizedTurn.isWarm ? ' (warm)' : ' (cold)'} · +${fmtUsd(normalizedTurn.turnUsd)} · total ${fmtUsd(normalizedTurn.runUsd)}`,
    )
  }

  const authConfig = options.authConfig ?? loadClaudeAuthConfig(cwd)
  const pack = gatherContextPack(cwd, checkpoint.goal, runsDir)
  checkpoint.figmaUrls = pack.figmaUrls

  // ── 1. CODE_SCOUT (1 focused or 2 || partitioned) + Fail-Closed Barrier ────
  if (checkpoint.scoutBriefs.length === 0) {
    const rail = checkSafetyRails()
    if (rail) return rail
    saveCp('scouting')
    const partitions = chooseScoutPartitions(checkpoint.goal, pack.allTrackedFiles, options.scoutMode ?? 'auto')
    recordActivity({ node: 'CODE_SCOUT', kind: 'node_start', summary: `Scouting (${partitions.join(' || ')})` }, true)
    log(`▸ [1/4] CODE_SCOUT (${partitions.join(' || ')})...`)

    const scoutOutcome = await runScoutBarrier({
      partitions,
      pack,
      goal: checkpoint.goal,
      authConfig,
      runner,
      claudeBinary: options.claudeBinary,
      priorRunUsd: checkpoint.budget.totalUsd,
      maxRunUsd: checkpoint.budget.maxRunUsd,
      signal: options.signal,
      ledger: checkpoint.ledger,
      log,
      onTurn: emitTurn,
      onEvent: emitLiveAgentEvent,
    })

    checkpoint.budget.totalUsd = scoutOutcome.totalUsd
    checkpoint.scoutBriefs = scoutOutcome.briefs
    checkpoint.degradedScoutWarnings = scoutOutcome.degradedWarnings
    saveCp()

    if (options.signal?.aborted) {
      return pauseWithExit20('Interrupted during CODE_SCOUT')
    }
    if (!scoutOutcome.ok) {
      if (!options.allowDegradedScout || scoutOutcome.briefs.length === 0) {
        return failRun(
          scoutOutcome.error ?? 'Fail-closed CODE_SCOUT barrier failed after 1x single-branch retry',
        )
      }
      log(`  ! ${scoutOutcome.degradedWarnings.join(' | ')} (continuing with degraded brief)`)
    }
  }

  // Helper: call warm Opus PLAN_DRAFTER
  const runDrafter = async (prompt: string, maxTurns = 5): Promise<ClaudeRunResult> => {
    const nodeLabel = checkpoint.drafterSessionId ? 'PLAN_DRAFTER:warm' : 'PLAN_DRAFTER'
    recordActivity({ node: nodeLabel, kind: 'node_start', summary: `Drafting plan (${nodeLabel})`, model: 'opus' }, true)
    let turnEmitted = false
    const res = await runner({
      prompt,
      cwd: pack.cwd,
      authConfig,
      modelFamily: 'opus',
      isolation: 'bare',
      tools: ['Read', 'Glob', 'Grep'],
      allowedTools: ['Read', 'Glob', 'Grep'],
      addDirs: [pack.repoRoot],
      permissionMode: 'default',
      maxTurns,
      effort: 'medium',
      systemPrompt: buildDrafterSystemPrompt(pack.claudeMdExcerpt),
      keepWarm: true,
      systemPromptSnapshot: 'on',
      persistSession: true,
      resumeSessionId: checkpoint.drafterSessionId,
      pricer: spendPricer,
      priorRunUsd: checkpoint.budget.totalUsd,
      onTurn: turn => {
        turnEmitted = true
        emitTurn(nodeLabel, turn)
      },
      onEvent: evt => emitLiveAgentEvent(nodeLabel, evt),
      signal: options.signal,
      claudeBinary: options.claudeBinary,
    })
    if (!turnEmitted) {
      for (const turn of res.turns) emitTurn(nodeLabel, turn)
    }
    checkpoint.budget.totalUsd += res.totalUsd
    if (res.sessionId) checkpoint.drafterSessionId = res.sessionId
    recordLedgerEntry(checkpoint.ledger, nodeLabel, 'PLAN_DRAFTER', 'opus', res)
    saveCp()
    return res
  }

  // Helper: apply draft revision (JSON patch preferred, full markdown fallback)
  const applyDrafterRevision = (currentMarkdown: string, responseText: string): { ok: boolean; markdown: string; error?: string } => {
    const jsonPatch = extractFencedWorkdeskResult(responseText)
    if (jsonPatch) {
      const patched = applyPlanJsonPatch(currentMarkdown, jsonPatch)
      if (patched.ok) return { ok: true, markdown: patched.markdown }
      // Check if response also contained full markdown outside/inside
      const full = extractDraftMarkdownFromResponse(responseText)
      if (full) return { ok: true, markdown: full }
      return { ok: false, markdown: currentMarkdown, error: patched.errors.join('; ') }
    }
    const directPatch = applyPlanJsonPatch(currentMarkdown, responseText)
    if (directPatch.ok) return { ok: true, markdown: directPatch.markdown }
    const full = extractDraftMarkdownFromResponse(responseText)
    if (full) return { ok: true, markdown: full }
    return { ok: false, markdown: currentMarkdown, error: directPatch.errors.join('; ') }
  }

  // Helper: 0-token Draft Validator + up to MAX_DRAFT_VALIDATION_RETRIES warm fixes
  const validateWithRetries = async (): Promise<PlanGraphResult | null> => {
    while (checkpoint.draftMarkdown !== undefined) {
      saveCp('validating')
      const val = validatePlanDraft(checkpoint.draftMarkdown, pack.cwd, pack.allTrackedFiles, checkpoint.figmaUrls)
      if (val.valid) {
        return null
      }
      if (checkpoint.counters.draftValidationRetries >= MAX_DRAFT_VALIDATION_RETRIES) {
        return pauseWithExit20(
          `Draft validation failed after ${MAX_DRAFT_VALIDATION_RETRIES} retries: ${val.problems.join(' | ')}`,
        )
      }
      const rail = checkSafetyRails()
      if (rail) return rail
      checkpoint.counters.draftValidationRetries += 1
      log(
        `  ! Draft validation found ${val.problems.length} issue(s) — warm PLAN_DRAFTER retry ${checkpoint.counters.draftValidationRetries}/${MAX_DRAFT_VALIDATION_RETRIES}...`,
      )
      const fixPrompt = [
        'The 0-token draft validator rejected your plan with these exact errors:',
        ...val.problems.map(p => `- ${p}`),
        '',
        'Emit a compact ```workdesk-result JSON patch fixing ONLY those problems (or full Markdown if structural).',
      ].join('\n')
      const fixRes = await runDrafter(fixPrompt, 3)
      if (options.signal?.aborted) return pauseWithExit20('Interrupted during draft validation fix')
      if (fixRes.isError || fixRes.exitCode !== 0) {
        return failRun(`PLAN_DRAFTER validation fix failed: ${fixRes.errorText || fixRes.subtype || fixRes.exitCode}`)
      }
      const applied = applyDrafterRevision(checkpoint.draftMarkdown, fixRes.text)
      if (!applied.ok) {
        checkpoint.lastError = applied.error
      } else {
        checkpoint.draftMarkdown = applied.markdown
        checkpoint.draftTitle = parseDocument(applied.markdown).title
      }
      saveCp()
    }
    return failRun('Draft markdown missing during validation')
  }

  // ── 2. Warm Opus PLAN_DRAFTER + Optional Clarify Gate (max 1) ─────────────
  if (!checkpoint.draftMarkdown) {
    const rail = checkSafetyRails()
    if (rail) return rail
    saveCp('drafting')
    log('▸ [2/4] PLAN_DRAFTER (Opus 5.5, --bare, warm)...')

    const initialRes = await runDrafter(
      buildDrafterInitialPrompt(checkpoint.goal, pack, checkpoint.scoutBriefs, checkpoint.degradedScoutWarnings),
      5,
    )
    if (options.signal?.aborted) return pauseWithExit20('Interrupted during PLAN_DRAFTER')
    if (initialRes.isError || initialRes.exitCode !== 0) {
      return failRun(`PLAN_DRAFTER failed: ${initialRes.errorText || initialRes.subtype || initialRes.exitCode}`)
    }

    const clarifyQuestions = parseClarifyQuestions(initialRes.text)
    if (clarifyQuestions && checkpoint.counters.clarifyRounds < MAX_CLARIFY_ROUNDS) {
      checkpoint.clarifyQuestions = clarifyQuestions
      saveCp('clarifying')

      let answerText: string | null = null
      if (options.onClarify) {
        answerText = await options.onClarify(clarifyQuestions)
      } else if (!options.nonInteractive) {
        answerText = await defaultClarifyPrompt(clarifyQuestions, log)
      }

      checkpoint.counters.clarifyRounds += 1
      checkpoint.clarifyAnswers = answerText ?? 'Proceed with recommended defaults and record assumptions in ## Open questions.'
      saveCp('drafting')

      const rail2 = checkSafetyRails()
      if (rail2) return rail2
      const afterClarify = await runDrafter(
        `Human Clarify Gate answers:\n${checkpoint.clarifyAnswers}\n\nNow output the complete Workdesk plan Markdown.`,
        5,
      )
      if (options.signal?.aborted) return pauseWithExit20('Interrupted after Clarify Gate')
      if (afterClarify.isError || afterClarify.exitCode !== 0) {
        return failRun(`PLAN_DRAFTER after clarify failed: ${afterClarify.errorText || afterClarify.subtype || afterClarify.exitCode}`)
      }
      const md = extractDraftMarkdownFromResponse(afterClarify.text)
      if (!md) {
        return failRun('PLAN_DRAFTER did not produce valid plan Markdown after Clarify Gate')
      }
      checkpoint.draftMarkdown = numberSteps(loadPlanLayout(), normalizeMarkdown(md))
      checkpoint.draftTitle = parseDocument(checkpoint.draftMarkdown).title
      saveCp()
    } else {
      const md = extractDraftMarkdownFromResponse(initialRes.text)
      if (!md) {
        return failRun('PLAN_DRAFTER did not produce valid plan Markdown')
      }
      checkpoint.draftMarkdown = numberSteps(loadPlanLayout(), normalizeMarkdown(md))
      checkpoint.draftTitle = parseDocument(checkpoint.draftMarkdown).title
      saveCp()
    }

    const valOutcome = await validateWithRetries()
    if (valOutcome) return valOutcome
  } else if (!checkpoint.skepticResult) {
    const valOutcome = await validateWithRetries()
    if (valOutcome) return valOutcome
  }

  // ── 3. Adversarial PLAN_SKEPTIC ↔ PLAN_DRAFTER Loop ────────────────────────
  const runSkepticOnce = async (markdown: string): Promise<{ result?: SkepticResult; earlyReturn?: PlanGraphResult }> => {
    const rail = checkSafetyRails()
    if (rail) return { earlyReturn: rail }
    saveCp('skeptic')

    const parsed = parseDocument(markdown)
    const stepsSec = parsed.sections.find(s => s.name === 'Steps')
    const steps = stepsSec ? stepsOf(stepsSec) : []
    const hasNeedsJudgement = steps.some(s => s.lines.some(l => /\bNeeds judgement:/i.test(l)))
    const teachBackMode = !strictPlan && steps.length <= 2 && !hasNeedsJudgement
    const modelFamily: ModelFamily = teachBackMode ? 'haiku' : 'sonnet'
    const nodeLabel = teachBackMode ? 'PLAN_SKEPTIC:teachback' : 'PLAN_SKEPTIC'

    log(
      `▸ [3/4] ${nodeLabel} (${modelFamily === 'haiku' ? 'Haiku 5.5 <=2-step teach-back' : 'Sonnet 5.5 adversarial'}, --bare)...`,
    )
    recordActivity({ node: nodeLabel, kind: 'node_start', summary: `Auditing draft (${modelFamily})`, model: modelFamily }, true)

    const skepticPrompt = [
      'Audit this draft Workdesk plan against the actual repository files and the 4-bullet anti-slop rubric.',
      ...(pack.buildLessons ? ['\n## Recent Build Lessons\n', pack.buildLessons] : []),
      '\n## Draft Plan\n',
      markdown,
    ].join('\n')

    let turnEmitted = false
    const res = await runner({
      prompt: skepticPrompt,
      cwd: pack.cwd,
      authConfig,
      modelFamily,
      isolation: 'bare',
      tools: ['Read', 'Glob', 'Grep'],
      allowedTools: ['Read', 'Glob', 'Grep'],
      addDirs: [pack.repoRoot],
      permissionMode: 'default',
      maxTurns: 6,
      effort: 'medium',
      systemPrompt: buildSkepticSystemPrompt(teachBackMode, pack.claudeMdExcerpt),
      persistSession: true,
      pricer: spendPricer,
      priorRunUsd: checkpoint.budget.totalUsd,
      onTurn: turn => {
        turnEmitted = true
        emitTurn(nodeLabel, turn)
      },
      onEvent: evt => emitLiveAgentEvent(nodeLabel, evt),
      signal: options.signal,
      claudeBinary: options.claudeBinary,
    })
    if (!turnEmitted) {
      for (const turn of res.turns) emitTurn(nodeLabel, turn)
    }
    checkpoint.budget.totalUsd += res.totalUsd
    recordLedgerEntry(checkpoint.ledger, nodeLabel, 'PLAN_SKEPTIC', modelFamily, res)
    saveCp()

    if (options.signal?.aborted) return { earlyReturn: pauseWithExit20('Interrupted during PLAN_SKEPTIC') }
    if (res.isError || res.exitCode !== 0) {
      return { earlyReturn: failRun(`PLAN_SKEPTIC failed: ${res.errorText || res.subtype || res.exitCode}`) }
    }

    let parsedSkeptic = parseSkepticResponse(res, modelFamily, teachBackMode)
    // 1-turn warm-cache format-repair retry when decision node omits fenced JSON.
    if (!parsedSkeptic && res.sessionId) {
      const repairRail = checkSafetyRails()
      if (repairRail) return { earlyReturn: repairRail }
      let repairTurnEmitted = false
      const repairRes = await runner({
        prompt:
          'Format repair: emit ONLY the fenced ```workdesk-result JSON object with fields verdict ("PASS"|"CRITIQUE"), summary, tradeoffs, and critiques.',
        cwd: pack.cwd,
        authConfig,
        modelFamily,
        isolation: 'bare',
        tools: ['Read', 'Glob', 'Grep'],
        allowedTools: ['Read', 'Glob', 'Grep'],
        permissionMode: 'default',
        maxTurns: 1,
        effort: 'low',
        systemPrompt: buildSkepticSystemPrompt(teachBackMode, pack.claudeMdExcerpt),
        resumeSessionId: res.sessionId,
        systemPromptSnapshot: 'on',
        persistSession: true,
        pricer: spendPricer,
        priorRunUsd: checkpoint.budget.totalUsd,
        onTurn: turn => {
          repairTurnEmitted = true
          emitTurn(`${nodeLabel}:repair`, turn)
        },
        onEvent: evt => emitLiveAgentEvent(`${nodeLabel}:repair`, evt),
        signal: options.signal,
        claudeBinary: options.claudeBinary,
      })
      if (!repairTurnEmitted) {
        for (const turn of repairRes.turns) emitTurn(`${nodeLabel}:repair`, turn)
      }
      checkpoint.budget.totalUsd += repairRes.totalUsd
      recordLedgerEntry(checkpoint.ledger, `${nodeLabel}:repair`, 'PLAN_SKEPTIC', modelFamily, repairRes)
      saveCp()
      parsedSkeptic = parseSkepticResponse(repairRes, modelFamily, teachBackMode)
    }

    if (!parsedSkeptic) {
      return { earlyReturn: failRun('PLAN_SKEPTIC failed to return structured ```workdesk-result JSON') }
    }
    return { result: parsedSkeptic }
  }

  if (!checkpoint.skepticResult && checkpoint.draftMarkdown) {
    while (true) {
      const audit = await runSkepticOnce(checkpoint.draftMarkdown)
      if (audit.earlyReturn) return audit.earlyReturn
      checkpoint.skepticResult = audit.result
      saveCp()

      if (audit.result?.verdict === 'PASS') {
        break
      }
      if (checkpoint.counters.skepticCycles >= maxSkepticCycles) {
        log(
          `  ! Skeptic cycle cap (${maxSkepticCycles}) reached — surfacing both plan and remaining critiques at Human Approval.`,
        )
        break
      }

      const rail = checkSafetyRails()
      if (rail) return rail
      checkpoint.counters.skepticCycles += 1
      log(
        `  ▸ Skeptic raised ${audit.result?.critiques.length ?? 0} critique(s) — warm Opus JSON-patch revision ${checkpoint.counters.skepticCycles}/${maxSkepticCycles}...`,
      )

      const critiquePrompt = [
        'PLAN_SKEPTIC audited your plan and found these issues:',
        JSON.stringify(audit.result, null, 2),
        '',
        'Apply minimal fixes as a compact ```workdesk-result JSON patch (`ops` / `sections` / `stepEdits`). Only fall back to full Markdown if structural rewrites are required.',
      ].join('\n')
      const revRes = await runDrafter(critiquePrompt, 4)
      if (options.signal?.aborted) return pauseWithExit20('Interrupted during warm plan revision')
      if (revRes.isError || revRes.exitCode !== 0) {
        return failRun(`PLAN_DRAFTER revision failed: ${revRes.errorText || revRes.subtype || revRes.exitCode}`)
      }
      const patched = applyDrafterRevision(checkpoint.draftMarkdown, revRes.text)
      if (!patched.ok) {
        return failRun(`PLAN_DRAFTER revision could not be applied: ${patched.error}`)
      }
      checkpoint.draftMarkdown = patched.markdown
      checkpoint.draftTitle = parseDocument(patched.markdown).title
      saveCp()

      const valOutcome = await validateWithRetries()
      if (valOutcome) return valOutcome
    }
  }

  // ── 4. Human Plan Approval Gate ($0) + In-Process Save ─────────────────────
  const layout = loadPlanLayout()
  while (checkpoint.draftMarkdown) {
    saveCp('awaiting_approval')
    log('▸ [4/4] Human Plan Approval Gate ($0)...')

    let decision: PlanApprovalDecision
    if (options.autoApprove) {
      decision = { action: 'approve' }
    } else if (options.onApproval) {
      decision = await options.onApproval({
        runId: checkpoint.runId,
        markdown: checkpoint.draftMarkdown,
        skeptic: checkpoint.skepticResult ?? null,
        totalUsd: checkpoint.budget.totalUsd,
        ledger: checkpoint.ledger,
      })
    } else if (options.nonInteractive) {
      decision = { action: 'quit' }
    } else {
      decision = await defaultApprovalPrompt(
        {
          runId: checkpoint.runId,
          markdown: checkpoint.draftMarkdown,
          skeptic: checkpoint.skepticResult ?? null,
          totalUsd: checkpoint.budget.totalUsd,
          ledger: checkpoint.ledger,
        },
        log,
      )
    }

    if (decision.action === 'quit') {
      return pauseWithExit20()
    }

    if (decision.action === 'tweak') {
      if (checkpoint.counters.humanTweaks >= MAX_HUMAN_TWEAKS) {
        return pauseWithExit20(`Human tweak cap reached (${MAX_HUMAN_TWEAKS})`)
      }
      const rail = checkSafetyRails()
      if (rail) return rail
      checkpoint.counters.humanTweaks += 1
      saveCp('drafting')
      const tweakRes = await runDrafter(
        `Human requested this 1-line tweak:\n${decision.note}\n\nApply it via a compact \`\`\`workdesk-result JSON patch.`,
        3,
      )
      if (options.signal?.aborted) return pauseWithExit20('Interrupted during tweak revision')
      if (tweakRes.isError || tweakRes.exitCode !== 0) {
        return failRun(`PLAN_DRAFTER tweak failed: ${tweakRes.errorText || tweakRes.subtype || tweakRes.exitCode}`)
      }
      const patched = applyDrafterRevision(checkpoint.draftMarkdown, tweakRes.text)
      if (!patched.ok) {
        return failRun(`PLAN_DRAFTER tweak patch failed: ${patched.error}`)
      }
      checkpoint.draftMarkdown = patched.markdown
      checkpoint.draftTitle = parseDocument(patched.markdown).title
      saveCp()

      const valOutcome = await validateWithRetries()
      if (valOutcome) return valOutcome
      continue
    }

    // Approve & Save in-process via saveDocument(PLAN_LAYOUT, ...)
    const saved = withCwd(pack.cwd, () =>
      saveDocument(layout, checkpoint.draftMarkdown!, checkpoint.replacesId, undefined, {
        belongsTo: checkpoint.belongsTo,
      }),
    )

    if (saved.problems.length > 0 || !saved.id || !saved.path) {
      return failRun(`saveDocument rejected plan: ${saved.problems.join(' | ') || 'unknown save error'}`)
    }

    clearLiveTimer()
    checkpoint.docId = saved.id
    checkpoint.docPath = saved.path
    checkpoint.title = sanitizeActivityTitle(checkpoint.draftTitle ?? parseDocument(checkpoint.draftMarkdown!).title ?? checkpoint.goal)
    checkpoint.events = appendActivityEvent(checkpoint.events ?? [], {
      node: 'APPROVAL',
      kind: 'node_end',
      summary: `Saved plan #plan:${saved.id}`,
    })
    checkpoint.status = 'completed'
    checkpoint.updatedAt = new Date().toISOString()

    // Persist updated pre-save checkpoint AND link it to <docId>.json (0o600 atomic).
    checkpointPath = writeCheckpointAtomic(runsDir, checkpoint.runId, checkpoint)
    const linkedDocCheckpointPath = writeCheckpointAtomic(runsDir, saved.id, checkpoint)

    log(`\nSaved plan: ${saved.path} (#plan:${saved.id})`)
    for (const line of formatLedgerLines(checkpoint.ledger, checkpoint.budget.totalUsd)) {
      log(line)
    }

    return {
      status: 'saved',
      exitCode: 0,
      runId: checkpoint.runId,
      checkpointPath,
      linkedDocCheckpointPath,
      docId: saved.id,
      docPath: saved.path,
      markdown: checkpoint.draftMarkdown,
      skepticResult: checkpoint.skepticResult,
      totalUsd: checkpoint.budget.totalUsd,
      ledger: checkpoint.ledger,
      warnings: checkpoint.degradedScoutWarnings,
    }
  }

  return failRun('Plan Graph terminated without a draft plan')
}

// ── CLI Entrypoint (`planGraphCommand`) ──────────────────────────────────────

const PLAN_GRAPH_OPTIONS = {
  replaces: { type: 'string' },
  for: { type: 'string' },
  in: { type: 'string' },
  'strict-plan': { type: 'boolean' },
  'max-budget': { type: 'string' },
  resume: { type: 'string' },
  yes: { type: 'boolean', short: 'y' },
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
} as const

const PLAN_GRAPH_USAGE = `Usage: workdesk plan "<goal>" [options]

Options:
  --in <folder>         Repository checkout path (default: current directory)
  --replaces <id>       Earlier plan id this new plan replaces
  --for <epic|tool>     Epic or tool owner (#epic:<id> or #tool:<id>)
  --strict-plan         Force Sonnet 5.5 skeptic on <=2-step plans & allow 2 skeptic cycles
  --max-budget <usd>    Maximum run USD cap before pause (default: ${DEFAULT_MAX_RUN_USD})
  --resume <runId>      Resume a paused Stage 1 checkpoint
  -y, --yes             Auto-approve and save at Human Plan Approval Gate
  --json                Print final structured result as JSON
  -h, --help            Show this help message
`

export const planGraphCommand = async (...args: string[]): Promise<void> => {
  let values: {
    replaces?: string
    for?: string
    in?: string
    'strict-plan'?: boolean
    'max-budget'?: string
    resume?: string
    yes?: boolean
    json?: boolean
    help?: boolean
  }
  let positionals: string[]

  try {
    ;({ values, positionals } = parseArgs({
      args,
      options: PLAN_GRAPH_OPTIONS,
      allowPositionals: true,
    }))
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n${PLAN_GRAPH_USAGE}`)
    process.exitCode = 2
    return
  }

  if (values.help) {
    process.stdout.write(PLAN_GRAPH_USAGE)
    return
  }

  let goal = positionals.join(' ').trim()
  const cwd = values.in ? (isAbsolute(values.in) ? values.in : resolve(process.cwd(), values.in)) : process.cwd()
  if (goal === '' && !values.resume && process.stdin.isTTY && values.json !== true) {
    const picked = await pickDocumentInteractively({
      title: 'Pick a handoff or doc to plan from:',
      kinds: ['handoff', 'doc'],
      cwd,
      allowNone: true,
      noneLabel: 'None (type a planning goal)',
    })
    if (picked.status === 'cancelled') {
      return
    }
    if (picked.status === 'picked') {
      goal = picked.candidate.ref
    } else if (picked.status === 'none') {
      const rl = createInterface({ input: process.stdin, output: process.stdout })
      try {
        goal = (await rl.question('Planning goal: ')).trim()
      } finally {
        rl.close()
      }
      if (goal === '') {
        return
      }
    }
  }
  if (goal === '' && !values.resume) {
    process.stderr.write(`Provide a planning goal or --resume <runId>.\n${PLAN_GRAPH_USAGE}`)
    process.exitCode = 2
    return
  }

  let maxBudgetUsd = DEFAULT_MAX_RUN_USD
  if (values['max-budget'] !== undefined) {
    const parsed = Number(values['max-budget'])
    if (!Number.isFinite(parsed) || parsed <= 0) {
      process.stderr.write(`Invalid --max-budget: ${values['max-budget']}\n`)
      process.exitCode = 2
      return
    }
    maxBudgetUsd = parsed
  }

  if (!existsSync(cwd)) {
    process.stderr.write(`Checkout directory does not exist: ${cwd}\n`)
    process.exitCode = 2
    return
  }

  const controller = new AbortController()
  const onSigint = (): void => {
    controller.abort()
  }
  process.on('SIGINT', onSigint)

  try {
    const result = await runPlanGraph({
      goal: goal || 'Resumed plan',
      cwd,
      replacesId: values.replaces,
      belongsTo: values.for,
      strictPlan: values['strict-plan'] === true,
      maxBudgetUsd,
      resumeRunId: values.resume,
      autoApprove: values.yes === true,
      signal: controller.signal,
      log: values.json ? undefined : line => process.stdout.write(`${line}\n`),
    })

    if (values.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    } else if (result.status === 'paused') {
      process.stdout.write(
        `Paused Stage 1 checkpoint at ${result.checkpointPath} (resume with: workdesk plan --resume ${result.runId})\n`,
      )
    } else if (result.status === 'failed') {
      process.stderr.write(`Plan Graph failed: ${result.error ?? 'unknown error'}\n`)
    }

    process.exitCode = result.exitCode
  } finally {
    process.removeListener('SIGINT', onSigint)
  }
}
