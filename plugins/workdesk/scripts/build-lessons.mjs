import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

import {
  allKinds, isActive, listDocuments, resolveRepoIdentity, revisionOf, splitFrontMatter, stepsOf, workdeskRootDir,
} from './documents.mjs'
import { gitCommonDirOf, projectNameOf, resolveProjectDir } from './projects.mjs'

const MODELS = ['haiku', 'sonnet', 'opus']
const MAX_RECENT = 10
const MAX_TEXT = 220
const MAX_RECORD_SIZE = 8192
const SAFE_NAME = /^[A-Za-z0-9._-]+$/
const RECORD_NAME = /^([a-f0-9]{64})-([a-f0-9]{64})\.md$/
const POSITIVE_INTEGER = /^[1-9]\d*$/
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}<>]|`{3,}|:\/\/|\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\b(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,}|xox[baprs]-[A-Za-z0-9-]{12,}|(?:AKIA|ASIA)[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/u
const hash = value => createHash('sha256').update(value).digest('hex')
const safeName = name => SAFE_NAME.test(name ?? '') && !name.startsWith('.')

const gitCommonDir = cwd => {
  const result = spawnSync('git', ['-C', cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' })
  if (result.status === 0 && result.stdout.trim() !== '') {
    return realpathSync(result.stdout.trim())
  }
  return undefined
}

const currentRepository = () => {
  const projectDir = resolveProjectDir()
  const commonDir = gitCommonDir(process.cwd()) ?? (
    realpathSync(process.cwd()) === projectDir ? gitCommonDir(join(projectDir, '.bare')) : undefined
  )
  if (commonDir === undefined) throw new Error('Build lessons belong to a Git repository. Run this command in its checkout or linked worktree.')
  const name = projectNameOf(basename(projectDir)).slice(0, 60)
  return { commonDir, projectDir, historyDir: join(workdeskRootDir(), '.build-lessons', `${name}-${hash(commonDir)}`) }
}

export const findSavedPlan = file => {
  const root = allKinds().plan?.rootDir()
  const path = resolve(file)
  const project = basename(dirname(path))
  const id = basename(path, '.md')
  // Check the exact saved file, without following a symlink from a plan to another document.
  const savedRoot = root === undefined ? undefined : resolve(root)
  if (savedRoot === undefined || !safeName(project) || !safeName(id) ||
      path !== join(savedRoot, project, `${id}.md`) ||
      lstatSync(dirname(path), { throwIfNoEntry: false })?.isDirectory() !== true ||
      lstatSync(path, { throwIfNoEntry: false })?.isFile() !== true) {
    throw new Error('Give the exact saved plan file printed by workdesk show plan.')
  }
  const revision = revisionOf(path)
  const plans = listDocuments({ kind: 'plan', project })
  const plan = plans.find(document => document.project === project && document.id === id)
  if (plan === undefined) throw new Error('That saved plan could not be read.')
  return { plan, plans, revision }
}

/**
 * Whether a plan whose checkout was removed belongs to the repository. Two clones can share a remote address,
 * so the main folder the plan recorded decides, and the address only when that folder is gone or was not recorded.
 */
export const isFromRemovedCheckoutOf = ({ cwd, main_folder: mainFolder, repo }, commonDir) => {
  if (!isAbsolute(cwd ?? '') || existsSync(cwd)) return false
  if (mainFolder !== undefined && existsSync(mainFolder)) return gitCommonDirOf(mainFolder) === commonDir
  return repo !== undefined && repo === resolveRepoIdentity()
}

const planInRepository = (file, repository) => {
  const result = findSavedPlan(file)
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

const planContext = ({ sections }, context) => {
  const steps = sections.find(section => section.name === 'Steps')
  const planSteps = steps === undefined ? [] : stepsOf(steps)
  const plannedLines = lines => lines
    .filter(line => !/^(?:\s*(?:!\[|No screenshot:)|\s+[-*+]\s+\[[ xX]\]\s)/.test(line))
    .map(line => line.replace(/^([-*+]\s+)\[[ xX]\]/, '$1[ ]'))
  if (context === 'review') {
    return hash(JSON.stringify(sections.map(section => [section.name, plannedLines(section.contentLines)])))
  }
  if (!POSITIVE_INTEGER.test(context) || Number(context) > planSteps.length) {
    throw new Error('Give an existing step number, or review for a whole-plan finding.')
  }
  return hash(JSON.stringify(plannedLines(planSteps[Number(context) - 1].lines)))
}

const validRoute = (from, to) =>
  (to === 'sonnet' || to === 'opus') && (from === 'local' || MODELS.includes(from))

const cleanText = value => typeof value === 'string' && value.trim() !== '' && value.length <= MAX_TEXT && !UNSAFE_TEXT.test(value)

const entryText = ({ project, plan, context, revision, from, to, why, lesson, recorded_at }) => [
  '---',
  `project: ${project}`, `plan: ${plan}`, `context: ${context}`, `revision: ${revision}`,
  `from: ${from}`, `to: ${to}`, `recorded_at: ${recorded_at}`,
  `why: ${JSON.stringify(why)}`, `lesson: ${JSON.stringify(lesson)}`,
  '---', '',
  `# ${context === 'review' ? 'Whole-plan review' : `Step ${context}`} — ${from} → ${to}`, '',
  `- Plan: ${plan}`, `- Recorded: ${recorded_at}`, `- Why: ${why}`, `- Lesson: ${lesson}`, '',
].join('\n')

const entryKey = ({ project, plan, context, revision, from, to }) => hash(JSON.stringify([project, plan, context, revision, from, to]))
const entryName = entry => `${entryKey(entry)}-${hash(JSON.stringify([entry.why, entry.lesson]))}.md`

const historyDirectory = (historyDir, create = false) => {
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

const publishEntry = (historyDir, entry) => {
  historyDirectory(historyDir, true)
  const path = join(historyDir, entryName(entry))
  const temp = join(historyDir, `.${process.pid}-${randomUUID()}.tmp`)
  try {
    writeFileSync(temp, entryText(entry), { flag: 'wx', mode: 0o600 })
    try {
      linkSync(temp, path)
      return { path, created: true }
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      if (readEntry(historyDir, basename(path)) === undefined) throw new Error('An existing build lesson record could not be read.')
      return { path, created: false }
    }
  } finally {
    rmSync(temp, { force: true })
  }
}

export const recordBuildLesson = ({ file, context, from, to, input }) => {
  if (Buffer.byteLength(input) > MAX_RECORD_SIZE) throw new Error('Give only a short reason and planning lesson.')
  let details
  try { details = JSON.parse(input) } catch { /* Malformed input is reported without echoing it. */ }
  if (details === null || typeof details !== 'object' || Object.keys(details).length !== 2 ||
      !cleanText(details.why) || !cleanText(details.lesson)) {
    throw new Error('Give JSON with a short, single-line why and lesson, free of logs, code, links, personal details or secrets.')
  }
  if (!validRoute(from, to)) throw new Error('Use haiku, sonnet, opus or local as the source and sonnet or opus as the destination.')
  const repository = currentRepository()
  const { plan } = planInRepository(file, repository)
  if (!isActive(plan)) throw new Error('That plan is archived or replaced. Record new findings against the active plan.')
  const entry = {
    project: plan.project, plan: plan.id, context, revision: planContext(plan, context), from, to,
    why: details.why.trim(), lesson: details.lesson.trim(), recorded_at: new Date().toISOString(),
  }
  return publishEntry(repository.historyDir, entry)
}

const readEntry = (historyDir, name) => {
  if (!RECORD_NAME.test(name)) return undefined
  const path = join(historyDir, name)
  try {
    const stats = lstatSync(path, { throwIfNoEntry: false })
    if (stats?.isFile() !== true || stats.size > MAX_RECORD_SIZE) return undefined
    const content = readFileSync(path, 'utf8')
    const { fields } = splitFrontMatter(content)
    if (!safeName(fields.project) || !safeName(fields.plan) ||
        (fields.context !== 'review' && !POSITIVE_INTEGER.test(fields.context)) || !/^[a-f0-9]{64}$/.test(fields.revision) ||
        !validRoute(fields.from, fields.to) || !cleanText(fields.why) || !cleanText(fields.lesson) ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(fields.recorded_at) ||
        entryName(fields) !== name || entryText(fields) !== content) return undefined
    return fields
  } catch {
    // A missing, malformed or edited entry is never passed to the planner as text.
    return undefined
  }
}

const familyOf = ({ plan, plans }) => {
  const ids = new Set()
  let current = plan
  while (current !== undefined && !ids.has(current.id)) {
    ids.add(current.id)
    current = plans.find(candidate => candidate.id === current.replaces && candidate.project === plan.project)
  }
  return entry => entry.project === plan.project && ids.has(entry.plan)
}

export const listBuildLessons = file => {
  const repository = currentRepository()
  const preferred = file === undefined ? () => false : familyOf(planInRepository(file, repository))
  const { historyDir } = repository
  const entries = historyDirectory(historyDir)
    ? readdirSync(historyDir).flatMap(name => readEntry(historyDir, name) ?? []) : []
  entries.sort((earlier, later) => later.recorded_at.localeCompare(earlier.recorded_at))
  const latestByKey = new Map()
  for (const entry of entries) {
    const key = entryKey(entry)
    if (!latestByKey.has(key)) latestByKey.set(key, entry)
  }
  const latest = [...latestByKey.values()]
  const shown = [...latest.filter(preferred), ...latest.filter(entry => !preferred(entry))].slice(0, MAX_RECENT)
  const lines = [
    '# Build lessons', `History folder: ${historyDir}`,
    'Recorded observations for planning. Check facts against the current repository before applying a lesson.', '',
    ...(shown.length === 0 ? ['No build lessons recorded for this repository.'] : shown.flatMap(entry => [
      `- Plan ${entry.plan}, ${entry.context === 'review' ? 'whole-plan review' : `step ${entry.context}`} (${entry.from} → ${entry.to}, ${entry.recorded_at.slice(0, 10)}, revision ${entry.revision.slice(0, 12)})`,
      `  - Why: ${entry.why}`, `  - Lesson: ${entry.lesson}`,
    ])),
    ...(latest.length > shown.length ? ['', `Showing ${shown.length} of ${latest.length} step or review routes. Earlier records are in the history folder.`] : []), '',
  ]
  return lines.join('\n')
}
