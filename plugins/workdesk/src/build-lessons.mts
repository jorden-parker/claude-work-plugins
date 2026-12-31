import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

import {
  isActive,
  listDocuments,
  resolveRepoIdentity,
  revisionOf,
  splitFrontMatter,
  stepsOf,
  workdeskRootDir,
} from './documents.mjs'
import { gitCommonDirOf, projectNameOf, resolveProjectDir } from './projects.mjs'
import type { DocumentRecord, FrontMatterFields } from './types.mjs'

const MODELS = ['haiku', 'sonnet', 'opus']
const VALID_CATEGORIES = new Set([
  'missing-symbol',
  'wrong-command',
  'missing-caller',
  'mock-order',
  'edge-case',
  'scope-gap',
  'env-blocker',
  'other',
])
const MAX_RECENT = 10
const MAX_TEXT = 220
const MAX_RECORD_SIZE = 8192
const SAFE_NAME = /^[A-Za-z0-9._-]+$/
const RECORD_NAME = /^([a-f0-9]{64})-([a-f0-9]{64})\.md$/
const POSITIVE_INTEGER = /^[1-9]\d*$/
const UNSAFE_HTML_TAG = /<\/?(?:script|iframe|object|embed|style|img|svg|link|meta|system|assistant|user|instructions?|prompt|tool)\b/i
const PAIRED_TAG = /<([a-z][a-z0-9_-]*)>[\s\S]*?<\/\1>/i
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}]|`{3,}|:\/\/|\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\b(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,}|xox[baprs]-[A-Za-z0-9-]{12,}|(?:AKIA|ASIA)[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/u

export interface SavedPlanResult {
  plan: DocumentRecord
  plans: DocumentRecord[]
  revision: string
}

export interface BuildLessonEntry {
  project: string
  plan: string
  context: string
  revision: string
  from: string
  to: string
  why: string
  lesson: string
  category?: string
  recorded_at: string
}

export interface RecordBuildLessonInput {
  file: string
  context: string
  from: string
  to: string
  input: string
}

export interface RecordBuildLessonResult {
  path: string
  created: boolean
}

interface RepositoryInfo {
  commonDir: string
  projectDir: string
  historyDir: string
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const errorCodeOf = (error: unknown): string | undefined =>
  error !== null && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined

const hash = (value: string): string => createHash('sha256').update(value).digest('hex')
const safeName = (name: unknown): name is string =>
  typeof name === 'string' && SAFE_NAME.test(name) && !name.startsWith('.')

const gitCommonDir = (cwd: string): string | undefined => {
  const result = spawnSync('git', ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' })
  if (result.status === 0 && result.stdout.trim() !== '') {
    return realpathSync(result.stdout.trim())
  }
  return undefined
}

const currentRepository = (): RepositoryInfo => {
  const projectDir = resolveProjectDir()
  const commonDir = gitCommonDir(process.cwd()) ?? (
    realpathSync(process.cwd()) === projectDir ? gitCommonDir(join(projectDir, '.bare')) : undefined
  )
  if (commonDir === undefined) throw new Error('Build lessons belong to a Git repository. Run this command in its checkout or linked worktree.')
  const name = projectNameOf(basename(projectDir)).slice(0, 60)
  return { commonDir, projectDir, historyDir: join(workdeskRootDir(), '.build-lessons', `${name}-${hash(commonDir)}`) }
}

export const findSavedPlan = (file: string): SavedPlanResult => {
  const path = resolve(file.replace(/^~(?=\/|$)/, homedir()))
  // Check the exact saved file, without following a symlink from a plan to another document.
  const isPlainFile =
    lstatSync(dirname(path), { throwIfNoEntry: false })?.isDirectory() === true &&
    lstatSync(path, { throwIfNoEntry: false })?.isFile() === true
  const plan = isPlainFile ? listDocuments({ kind: 'plan' }).find(document => document.path === path) : undefined
  if (plan === undefined || !safeName(plan.project) || !safeName(plan.id)) {
    throw new Error('Give the exact saved plan file printed by workdesk show plan.')
  }
  const revision = revisionOf(path)
  return { plan, plans: listDocuments({ kind: 'plan', project: plan.project }), revision }
}

export const findSavedPlanOrHandoff = (file: string): SavedPlanResult => {
  const path = resolve(file.replace(/^~(?=\/|$)/, homedir()))
  const isPlainFile =
    lstatSync(dirname(path), { throwIfNoEntry: false })?.isDirectory() === true &&
    lstatSync(path, { throwIfNoEntry: false })?.isFile() === true
  const doc = isPlainFile
    ? listDocuments().find(document => (document.kind === 'plan' || document.kind === 'handoff') && document.path === path)
    : undefined
  if (doc === undefined || !safeName(doc.project) || !safeName(doc.id)) {
    throw new Error('Give the exact saved plan or handoff file printed by workdesk show.')
  }
  const revision = revisionOf(path)
  return { plan: doc, plans: listDocuments({ kind: doc.kind, project: doc.project }), revision }
}

/**
 * Whether a plan whose checkout was removed belongs to the repository. Two clones can share a remote address,
 * so the main folder the plan recorded decides, and the address only when that folder is gone or was not recorded.
 */
export const isFromRemovedCheckoutOf = ({ cwd, main_folder: mainFolder, repo }: FrontMatterFields, commonDir: string): boolean => {
  if (cwd === undefined || !isAbsolute(cwd) || existsSync(cwd)) return false
  if (mainFolder !== undefined && existsSync(mainFolder)) return gitCommonDirOf(mainFolder) === commonDir
  return repo !== undefined && repo === resolveRepoIdentity()
}

const planInRepository = (file: string, repository: RepositoryInfo, allowHandoff = false): SavedPlanResult => {
  const result = allowHandoff ? findSavedPlanOrHandoff(file) : findSavedPlan(file)
  const { fields } = result.plan
  // Plans saved in linked worktrees share the Git common directory. The container path also
  // identifies a plan from a removed worktree in a repository with a .bare directory.
  const savedDirectory = fields.cwd && isAbsolute(fields.cwd) ? fields.cwd : undefined
  const savedCommonDir = savedDirectory === undefined ? undefined : gitCommonDir(savedDirectory)
  const removedBareWorktree = savedDirectory !== undefined && !existsSync(savedDirectory) &&
    basename(repository.commonDir) === '.bare' && resolveProjectDir(savedDirectory) === repository.projectDir
  if (savedCommonDir !== repository.commonDir && !removedBareWorktree &&
      !isFromRemovedCheckoutOf(fields, repository.commonDir)) {
    throw new Error('The plan belongs to a different repository or has no saved repository location.')
  }
  return result
}

const linesOfStep = (step: { lines?: unknown }): string[] =>
  Array.isArray(step.lines) ? step.lines.filter((line): line is string => typeof line === 'string') : []

const planContext = ({ sections, kind }: Pick<DocumentRecord, 'sections' | 'kind'>, context: string): string => {
  const steps = sections.find(section => section.name === (kind === 'handoff' ? 'Next steps' : 'Steps'))
  const planSteps = steps === undefined ? [] : stepsOf(steps)
  const plannedLines = (lines: string[]): string[] => lines
    .filter(line => !/^(?:\s*(?:!\[|No screenshot:)|\s+[-*+]\s+\[[ xX]\]\s)/.test(line))
    .map(line => line.replace(/^([-*+]\s+)\[[ xX]\]/, '$1[ ]'))
  if (context === 'review') {
    return hash(JSON.stringify(sections.map(section => [section.name, plannedLines(section.contentLines)])))
  }
  if (!POSITIVE_INTEGER.test(context) || Number(context) > planSteps.length) {
    throw new Error('Give an existing step number, or review for a whole-plan finding.')
  }
  return hash(JSON.stringify(plannedLines(linesOfStep(planSteps[Number(context) - 1]))))
}

const validRoute = (from: unknown, to: unknown): boolean =>
  (to === 'sonnet' || to === 'opus') && (from === 'local' || (typeof from === 'string' && MODELS.includes(from)))

const cleanText = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim() !== '' &&
  value.length <= MAX_TEXT &&
  !UNSAFE_TEXT.test(value) &&
  !UNSAFE_HTML_TAG.test(value) &&
  !PAIRED_TAG.test(value)

const entryText = ({ project, plan, context, revision, from, to, why, lesson, category, recorded_at }: BuildLessonEntry): string => [
  '---',
  `project: ${project}`, `plan: ${plan}`, `context: ${context}`, `revision: ${revision}`,
  `from: ${from}`, `to: ${to}`, `recorded_at: ${recorded_at}`,
  ...(category === undefined ? [] : [`category: ${category}`]),
  `why: ${JSON.stringify(why)}`, `lesson: ${JSON.stringify(lesson)}`,
  '---', '',
  `# ${context === 'review' ? 'Whole-plan review' : `Step ${context}`} — ${from} → ${to}`, '',
  `- Plan: ${plan}`, `- Recorded: ${recorded_at}`,
  ...(category === undefined ? [] : [`- Category: ${category}`]),
  `- Why: ${why}`, `- Lesson: ${lesson}`, '',
].join('\n')

const entryKey = ({
  project,
  plan,
  context,
  revision,
  from,
  to,
}: Pick<BuildLessonEntry, 'project' | 'plan' | 'context' | 'revision' | 'from' | 'to'>): string =>
  hash(JSON.stringify([project, plan, context, revision, from, to]))

const entryName = (entry: BuildLessonEntry): string =>
  `${entryKey(entry)}-${hash(JSON.stringify(entry.category === undefined ? [entry.why, entry.lesson] : [entry.why, entry.lesson, entry.category]))}.md`

const historyDirectory = (historyDir: string, create = false): boolean => {
  const base = dirname(historyDir)
  if (create) mkdirSync(workdeskRootDir(), { recursive: true })
  for (const dir of [base, historyDir]) {
    if (create) mkdirSync(dir, { mode: 0o700, recursive: true })
    const stats = lstatSync(dir, { throwIfNoEntry: false })
    if (stats === undefined) return false
    if (!stats.isDirectory()) throw new Error('The build lesson history path is not a safe directory.')
  }
  return true
}

const publishEntry = (historyDir: string, entry: BuildLessonEntry): RecordBuildLessonResult => {
  historyDirectory(historyDir, true)
  const path = join(historyDir, entryName(entry))
  const temp = join(historyDir, `.${process.pid}-${randomUUID()}.tmp`)
  try {
    writeFileSync(temp, entryText(entry), { flag: 'wx', mode: 0o600 })
    try {
      linkSync(temp, path)
      return { path, created: true }
    } catch (error) {
      if (errorCodeOf(error) !== 'EEXIST') throw error
      if (readEntry(historyDir, basename(path)) === undefined) throw new Error('An existing build lesson record could not be read.')
      return { path, created: false }
    }
  } finally {
    rmSync(temp, { force: true })
  }
}

const validateLessonField = (field: 'why' | 'lesson', value: unknown): string => {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`JSON field "${field}" must be a non-empty single-line string.`)
  }
  const trimmed = value.trim()
  if (trimmed.length > MAX_TEXT) {
    throw new Error(`JSON field "${field}" is ${trimmed.length} characters (max ${MAX_TEXT}). Shorten it to one concise sentence.`)
  }
  if (/[\p{Cc}\p{Cf}]/u.test(trimmed)) {
    throw new Error(`JSON field "${field}" must be a single line without newlines or control characters.`)
  }
  if (UNSAFE_TEXT.test(trimmed) || UNSAFE_HTML_TAG.test(trimmed) || PAIRED_TAG.test(trimmed)) {
    throw new Error(`JSON field "${field}" must not contain code fences, URLs (://), angle-bracket tags, emails, or secrets.`)
  }
  return trimmed
}

export const recordBuildLesson = ({ file, context, from, to, input }: RecordBuildLessonInput): RecordBuildLessonResult => {
  if (Buffer.byteLength(input) > MAX_RECORD_SIZE) throw new Error('Give only a short reason and planning lesson.')
  let details: unknown
  try { details = JSON.parse(input) } catch { /* Malformed input is reported without echoing it. */ }
  const allowedKeys = new Set(['why', 'lesson', 'category'])
  if (!isPlainObject(details)) {
    throw new Error('Give a JSON object on standard input with single-line "why" and "lesson" fields (and optional "category").')
  }
  if (Object.keys(details).some(key => !allowedKeys.has(key))) {
    throw new Error('Give only "why", "lesson", and optional "category" in the JSON object.')
  }
  const why = validateLessonField('why', details.why)
  const lesson = validateLessonField('lesson', details.lesson)
  if (details.category !== undefined && (typeof details.category !== 'string' || !VALID_CATEGORIES.has(details.category))) {
    throw new Error(`Invalid category. Use one of: ${[...VALID_CATEGORIES].join(', ')}.`)
  }
  const normalizedContext = context.trim().toLowerCase() === 'review' ? 'review' : context.trim()
  const normalizedFrom = from.trim().toLowerCase()
  const normalizedTo = to.trim().toLowerCase()
  if (!validRoute(normalizedFrom, normalizedTo)) throw new Error('Use haiku, sonnet, opus or local as the source and sonnet or opus as the destination.')
  const repository = currentRepository()
  const { plan } = planInRepository(file, repository, true)
  if (!isActive(plan)) throw new Error('That document is archived or replaced. Record new findings against the active document.')
  const entry: BuildLessonEntry = {
    project: plan.project, plan: plan.id, context: normalizedContext, revision: planContext(plan, normalizedContext),
    from: normalizedFrom, to: normalizedTo,
    why, lesson,
    ...(typeof details.category === 'string' ? { category: details.category } : {}),
    recorded_at: new Date().toISOString(),
  }
  return publishEntry(repository.historyDir, entry)
}

const readEntry = (historyDir: string, name: string): BuildLessonEntry | undefined => {
  if (!RECORD_NAME.test(name)) return undefined
  const path = join(historyDir, name)
  try {
    const stats = lstatSync(path, { throwIfNoEntry: false })
    if (stats?.isFile() !== true || stats.size > MAX_RECORD_SIZE) return undefined
    const content = readFileSync(path, 'utf8')
    const { fields } = splitFrontMatter(content)
    const { project, plan, context, revision, from, to, why, lesson, category, recorded_at } = fields
    if (!safeName(project) || !safeName(plan) ||
        (context !== 'review' && (typeof context !== 'string' || !POSITIVE_INTEGER.test(context))) ||
        typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision) ||
        typeof from !== 'string' || typeof to !== 'string' || !validRoute(from, to) ||
        !cleanText(why) || !cleanText(lesson) ||
        (category !== undefined && (typeof category !== 'string' || !VALID_CATEGORIES.has(category))) ||
        typeof recorded_at !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(recorded_at)) {
      return undefined
    }
    const entry: BuildLessonEntry = {
      project, plan, context, revision, from, to, why, lesson,
      ...(typeof category === 'string' ? { category } : {}),
      recorded_at,
    }
    if (entryName(entry) !== name || entryText(entry) !== content) return undefined
    return entry
  } catch {
    // A missing, malformed or edited entry is never passed to the planner as text.
    return undefined
  }
}

const familyOf = ({ plan, plans }: Pick<SavedPlanResult, 'plan' | 'plans'>): ((entry: BuildLessonEntry) => boolean) => {
  const ids = new Set<string>()
  let current: DocumentRecord | undefined = plan
  while (current !== undefined && !ids.has(current.id)) {
    ids.add(current.id)
    const replacesId: string | undefined = current.replaces
    current = replacesId === undefined
      ? undefined
      : plans.find(candidate => candidate.id === replacesId && candidate.project === plan.project)
  }
  return entry => entry.project === plan.project && ids.has(entry.plan)
}

const deduplicateLatest = (entries: BuildLessonEntry[]): BuildLessonEntry[] => {
  const sorted = [...entries].sort((earlier, later) => later.recorded_at.localeCompare(earlier.recorded_at))
  const latestByKey = new Map<string, BuildLessonEntry>()
  for (const entry of sorted) {
    const key = entryKey(entry)
    if (!latestByKey.has(key)) latestByKey.set(key, entry)
  }
  return [...latestByKey.values()]
}

export const readAllBuildLessons = (): BuildLessonEntry[] => {
  const lessonsRoot = join(workdeskRootDir(), '.build-lessons')
  let dirNames: string[]
  try {
    if (lstatSync(lessonsRoot, { throwIfNoEntry: false })?.isDirectory() !== true) return []
    dirNames = readdirSync(lessonsRoot)
  } catch {
    return []
  }

  const entries: BuildLessonEntry[] = []
  for (const dirName of dirNames) {
    const historyDir = join(lessonsRoot, dirName)
    try {
      if (lstatSync(historyDir, { throwIfNoEntry: false })?.isDirectory() !== true) continue
      for (const fileName of readdirSync(historyDir)) {
        const entry = readEntry(historyDir, fileName)
        if (entry !== undefined) entries.push(entry)
      }
    } catch {
      // Skip unreadable directories so one damaged folder does not hide other lessons.
    }
  }
  return deduplicateLatest(entries)
}

export const buildLessonsForDocument = (document: DocumentRecord, allPlans: DocumentRecord[]): BuildLessonEntry[] => {
  if (document.kind !== 'plan') return []
  const matchesFamily = familyOf({ plan: document, plans: allPlans })
  return readAllBuildLessons().filter(matchesFamily)
}

export const buildLessonsForProject = (project?: string, limit = 50): BuildLessonEntry[] => {
  const entries = readAllBuildLessons()
  const filtered = project === undefined ? entries : entries.filter(entry => entry.project === project)
  return limit <= 0 ? [] : filtered.slice(0, limit)
}

export const listBuildLessons = (file?: string, files?: string[]): string => {
  const repository = currentRepository()
  const preferred = file === undefined ? (): boolean => false : familyOf(planInRepository(file, repository, true))
  const fileTerms = (files ?? [])
    .map(raw => raw.trim().toLowerCase())
    .filter(Boolean)
    .flatMap(term => [term, basename(term)])
  const matchesFiles = (entry: BuildLessonEntry): boolean => {
    if (fileTerms.length === 0) return false
    const haystack = `${entry.why} ${entry.lesson}`.toLowerCase()
    return fileTerms.some(term => term.length >= 3 && haystack.includes(term))
  }
  const { historyDir } = repository
  const entries = historyDirectory(historyDir)
    ? readdirSync(historyDir).flatMap(name => readEntry(historyDir, name) ?? []) : []
  const latest = deduplicateLatest(entries)
  const categoryCounts = new Map<string, number>()
  const lessonCounts = new Map<string, number>()
  for (const entry of latest) {
    if (entry.category !== undefined) {
      categoryCounts.set(entry.category, (categoryCounts.get(entry.category) ?? 0) + 1)
    }
    const normLesson = entry.lesson.toLowerCase().replace(/\s+/g, ' ').trim()
    lessonCounts.set(normLesson, (lessonCounts.get(normLesson) ?? 0) + 1)
  }
  const scored = (entry: BuildLessonEntry): number => (preferred(entry) ? 2 : matchesFiles(entry) ? 1 : 0)
  const shown = [...latest]
    .sort((a, b) => scored(b) - scored(a) || b.recorded_at.localeCompare(a.recorded_at))
    .slice(0, MAX_RECENT)
  const recurrenceNote = (entry: BuildLessonEntry): string => {
    const normLesson = entry.lesson.toLowerCase().replace(/\s+/g, ' ').trim()
    const count = Math.max(
      lessonCounts.get(normLesson) ?? 1,
      entry.category !== undefined ? (categoryCounts.get(entry.category) ?? 1) : 1,
    )
    if (count < 2) return ''
    return count >= 3
      ? ` [seen ${count}x — consider promoting to CLAUDE.md or #doc:]`
      : ` [seen ${count}x]`
  }
  const lines = [
    '# Build lessons', `History folder: ${historyDir}`,
    'Recorded observations for planning. Check facts against the current repository before applying a lesson.', '',
    ...(shown.length === 0 ? ['No build lessons recorded for this repository.'] : shown.flatMap(entry => [
      `- Plan ${entry.plan}, ${entry.context === 'review' ? 'whole-plan review' : `step ${entry.context}`} (${entry.from} → ${entry.to}, ${entry.recorded_at.slice(0, 10)}, revision ${entry.revision.slice(0, 12)}${entry.category === undefined ? '' : `, category ${entry.category}`})${recurrenceNote(entry)}`,
      `  - Why: ${entry.why}`, `  - Lesson: ${entry.lesson}`,
    ])),
    ...(latest.length > shown.length ? ['', `Showing ${shown.length} of ${latest.length} step or review routes. Earlier records are in the history folder.`] : []), '',
  ]
  return lines.join('\n')
}
