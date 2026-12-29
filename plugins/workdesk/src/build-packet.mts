import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import type { Stats } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'

import { findSavedPlan, isFromRemovedCheckoutOf } from './build-lessons.mjs'
import { isActive, resolveRepoIdentity, revisionOf, splitFrontMatter, stepsOf } from './documents.mjs'
import type { DocumentRecord, ParsedSection } from './types.mjs'

const MAX_PACKET_BYTES = 56 * 1024
const MAX_PACKET_LINES = 1600
const MAX_PLAN_BYTES = 20 * 1024
const MAX_LOG_BYTES = 8 * 1024
const MAX_INPUT_BYTES = 32 * 1024
const MAX_CODE_BYTES = 512 * 1024
const MAX_CONTEXT_FILE_BYTES = 12 * 1024
const MAX_PATHS = 16
const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const SECRET_TEXT = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,}|xox[baprs]-[A-Za-z0-9-]{12,}|(?:AKIA|ASIA)[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/i
const SECRET_ASSIGNMENT = /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|client[_-]?secret)\s*[:=]\s*['"][^'"\s]{8,}['"]/i
const SAFE_CODE_EXTENSION = /\.(?:[cm]?[jt]sx?|py|rb|go|rs|java|kt|swift|c|cc|cpp|h|hpp|cs|sh|fish|zsh|sql|md|txt|html|css|scss|json|toml|ya?ml)$/i
const RISKY_PATH = /(?:^|[/._ -])(?:auth(?:entication|orization)?|security|secrets?|credentials?|passwords?|(?:auth|access|refresh|session|api)[._ -]?tokens?|permissions?|crypto(?:graphy)?|migrations?|deploy(?:ment)?|infra(?:structure)?|payments?|billing|lockfiles?)(?:$|[/._ -])|(?:^|\/)(?:package-lock\.json|Cargo\.lock|go\.sum|Dockerfile|Makefile)$/i
const RISKY_CHANGE = /\b(?:needs judgement|production database|authentication|authorization|encryption|credentials?|passwords?|secrets?|payment processing|schema migration|delete (?:data|records)|send (?:email|messages)|post (?:messages|publicly))\b/i
const RISKY_DIFF_LINE = /^\+(?!\+\+).*(?:\b(?:DROP|ALTER|TRUNCATE)\s+TABLE\b|\bDELETE\s+FROM\b|\brejectUnauthorized\s*:\s*false\b|\bdangerouslySetInnerHTML\b|\bcreateCipher\b|\bbypassPermissions\b)/i
const RISKY_INSTRUCTION = /!\[|\bNo screenshot:/i
const COMMAND_PATTERN = /^(?:node|npm|npx|pnpm|yarn|bun|deno|python3?|uv|pytest|poetry|pipenv|go|cargo|rustc|make|cmake|ctest|meson|ninja|swift|xcodebuild|dotnet|mvn|gradle|ruby|bundle|rake|rspec|php|composer|dart|flutter|bash|sh|zsh|fish|shellcheck|git|rg|grep|test|find|jq|vitest|jest|ruff|eslint|tsc|mypy|tox|nox|workdesk|\.\/[\w./-]+)(?:\s|$)/

export interface BuildPacketOptions {
  file: string
  revision: string
  baseline: string
  fingerprintOnly?: boolean
  input?: unknown
}

export type BuildPacketResult =
  | { mode: 'focused'; fingerprint: string; path?: undefined }
  | { mode: 'focused'; path: string; fingerprint: string }
  | { mode: 'full'; reason: string }

interface GitAtOptions {
  allowed?: number[]
}

interface GitAtResult {
  status: number | null
  text: string
}

interface PlanDetails {
  instructions: string[]
  commands: string[]
  redCommands: string[]
}

interface IntermediateDiff {
  label: string
  diff: string
}

interface CandidateSnapshot {
  names: string[]
  head: string
  status: string[]
  diff: string
  intermediate: IntermediateDiff[]
  fingerprint: string
}

interface CheckEntryInput {
  command: string
  exitCode: number
  output?: unknown
  outputFile?: unknown
}

interface CheckReport {
  command: string
  exitCode: number
  output: string
}

interface PacketSnapshot {
  body: string
  details: PlanDetails
  candidate: CandidateSnapshot
  context: string
  fingerprint: string
}

const isCommand = (text: string): boolean => COMMAND_PATTERN.test(text)
const hash = (text: string): string => createHash('sha256').update(text).digest('hex')
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

class FullReview extends Error {}
function requireFocused(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new FullReview(reason)
}

const safeText = (text: unknown): text is string =>
  // oxlint-disable-next-line no-control-regex
  typeof text === 'string' && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffd]/u.test(text) &&
  !SECRET_TEXT.test(text) && !SECRET_ASSIGNMENT.test(text)

const gitOverrides = new Map<string, string[]>()
const gitAt = (cwd: string, args: string[], { allowed = [0] }: GitAtOptions = {}): GitAtResult => {
  const pathOptions = args[0] === 'check-ignore' ? [] : ['--literal-pathspecs']
  const ran = spawnSync('git', ['-C', cwd, '-c', 'core.fsmonitor=false', ...(gitOverrides.get(cwd) ?? []), ...pathOptions, ...args], {
    encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout: 10000,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
  })
  requireFocused(ran.status !== null && allowed.includes(ran.status) && !ran.error, 'Git could not produce bounded, complete evidence.')
  return { status: ran.status, text: ran.stdout }
}

const gitText = (cwd: string, ...args: string[]): string => gitAt(cwd, args).text
const disableGitFilters = (root: string): void => {
  // Status and diff can otherwise launch a locally configured clean/process filter.
  const names = gitAt(root, ['config', '--name-only', '--get-regexp', '^filter\\.'], { allowed: [0, 1] }).text
  const filters = [...new Set(names.trim().split('\n').filter(Boolean).map(name => {
    const match = /^filter\.([\w.-]+)\.(?:clean|smudge|process|required)$/i.exec(name)
    requireFocused(match !== null, 'Git has an unsupported filter configuration.')
    return match[1]
  }))]
  gitOverrides.set(root, filters.flatMap(filter => [
    '-c', `filter.${filter}.clean=`, '-c', `filter.${filter}.smudge=`,
    '-c', `filter.${filter}.process=`, '-c', `filter.${filter}.required=false`,
  ]))
}
const splitNul = (text: string): string[] => text.split('\0').filter(Boolean)
const safePath = (path: string): boolean =>
  // oxlint-disable-next-line no-control-regex
  !isAbsolute(path) && !/[\u0000-\u001f\u007f\ufffd\\:]/u.test(path) &&
  path.split('/').every(part => part !== '' && !part.startsWith('.')) &&
  SAFE_CODE_EXTENSION.test(path) && !RISKY_PATH.test(path)

const checkedPath = (root: string, path: string): { absolute: string; stats: Stats | undefined } => {
  requireFocused(safePath(path), 'A changed or named path is sensitive, high-risk or unsupported.')
  let directory = root
  for (const component of path.split('/').slice(0, -1)) {
    directory = join(directory, component)
    const stats = lstatSync(directory, { throwIfNoEntry: false })
    requireFocused(stats === undefined || stats.isDirectory(), 'A path has a symlink or an unsupported parent.')
    if (stats === undefined) break
  }
  const absolute = join(root, path)
  const stats = lstatSync(absolute, { throwIfNoEntry: false })
  requireFocused(stats === undefined || (stats.isFile() && stats.size <= MAX_CODE_BYTES && stats.nlink === 1),
    'A named path is a link, binary, oversized or unsupported file.')
  requireFocused(gitAt(root, ['check-ignore', '--no-index', '--quiet', '--', path], { allowed: [0, 1] }).status === 1,
    'A changed or named path is ignored by Git.')
  return { absolute, stats }
}

const readText = (path: string, limit: number): string => {
  const stats = lstatSync(path, { throwIfNoEntry: false })
  requireFocused(stats?.isFile() && stats.size <= limit, 'A required evidence file is missing or oversized.')
  const text = readFileSync(path, 'utf8')
  requireFocused(safeText(text), 'The evidence contains unsafe, binary or potentially sensitive text.')
  return text
}

const treeMode = (root: string, commit: string, path: string): string | undefined => {
  const entries = splitNul(gitText(root, 'ls-tree', '-z', commit, '--', path))
  if (entries.length === 0) return undefined
  requireFocused(entries.length === 1, 'A named path has an ambiguous Git tree entry.')
  const mode = entries[0].split(' ')[0]
  requireFocused(/^100(?:644|755)$/.test(mode), 'A path is a Git link or unsupported file.')
  return mode
}

const baseSource = (root: string, base: string, path: string): string | undefined => {
  if (treeMode(root, base, path) === undefined) return undefined
  const size = Number(gitText(root, 'cat-file', '-s', `${base}:${path}`).trim())
  requireFocused(Number.isFinite(size) && size <= MAX_CODE_BYTES, 'A required baseline source is too large.')
  const text = gitText(root, 'cat-file', 'blob', `${base}:${path}`)
  requireFocused(safeText(text), 'Baseline evidence contains potentially sensitive or non-text content.')
  return text
}

const inlineCode = (text: string): string[] => Array.from(text.matchAll(/`([^`\n]+)`/g), match => match[1])
const sectionOf = (plan: DocumentRecord, name: string): ParsedSection | undefined =>
  plan.sections.find(section => section.name === name)
const mentions = (line: string, path: string): boolean => {
  const literal = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp('(?:^|[\\s"\'`(])' + literal + '(?=$|[\\s"\'`:),.;])').test(line)
}

const linesOfStep = (step: { lines?: unknown }): string[] =>
  Array.isArray(step.lines) ? step.lines.filter((line): line is string => typeof line === 'string') : []

const hasOnlyAssumptions = (text: string): boolean => {
  const trimmed = text.trim()
  if (/^(?:[-*+]\s*)?None\.?$/i.test(trimmed)) return true
  const lines = trimmed.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  return (
    lines.length >= 2 &&
    /^###\s+Assumptions\s*$/i.test(lines[0]) &&
    lines.slice(1).every(line => !line.startsWith('###'))
  )
}

const planDetails = (plan: DocumentRecord): PlanDetails => {
  const steps = stepsOf(sectionOf(plan, 'Steps') ?? { contentLines: [] })
  requireFocused(steps.length > 0 && steps.every(step => step.isDone), 'Focused review needs every plan step to be completed.')
  const instructions = steps.flatMap(step => linesOfStep(step).filter(line => !/^\s*[-*+]\s+\**(?:Done when|Depends on):/i.test(line)))
  requireFocused(!instructions.filter(line => !/^\s*[-*+]\s+\**Read:/i.test(line)).some(line => RISKY_CHANGE.test(line)),
    'A step has a potentially high-risk change or judgement call.')
  const questions = sectionOf(plan, 'Open questions')?.body.trim()
  requireFocused(hasOnlyAssumptions(questions ?? ''), 'The plan has open questions or missing question evidence.')
  const stepChecks = steps.map(step => {
    const stepLines = linesOfStep(step)
    const lines = stepLines.filter(line => /\bDone when:/i.test(line))
    const commands = [...new Set(lines.flatMap(inlineCode).filter(isCommand))]
    requireFocused(commands.length > 0,
      'A completed step has no explicit command to check.')
    const hasTest = stepLines.some(line => /^\s*[-*+]\s+\**Test:/i.test(line))
    const explicitRed = lines.some(line => /\bfail(?:s|ed)?\b.*\bbefore\b/i.test(line))
    requireFocused(!(hasTest || explicitRed) || commands.length === 1,
      'A test step has ambiguous failing regression-check evidence.')
    return { commands, red: hasTest || explicitRed }
  })
  const finalChecks = sectionOf(plan, 'Checks')?.body ?? ''
  const finalCommands = inlineCode(finalChecks).filter(isCommand)
  requireFocused(finalCommands.length > 0, 'The plan has no explicit final check command.')
  const commands = [...new Set([...stepChecks.flatMap(step => step.commands), ...finalCommands])]
  const redCommands = stepChecks.filter(step => step.red).flatMap(step => step.commands)
  return { instructions, commands, redCommands }
}

const DIFF_OPTIONS = ['--no-ext-diff', '--no-textconv', '--no-renames', '--ignore-submodules=none', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', '--unified=6']

const candidateSnapshot = (root: string, base: string, instructions: string[]): CandidateSnapshot => {
  const head = gitText(root, 'rev-parse', '--verify', 'HEAD^{commit}').trim()
  requireFocused(COMMIT.test(head) && gitAt(root, ['merge-base', '--is-ancestor', base, head], { allowed: [0, 1] }).status === 0,
    'The plan baseline is not an ancestor of this checkout.')
  const flags = splitNul(gitText(root, 'ls-files', '-v', '-z'))
  requireFocused(!flags.some(entry => /^[a-zS] /.test(entry)), 'The Git index hides some working-tree changes.')
  const status = splitNul(gitText(root, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules=none'))
  requireFocused(status.every(entry => /^(?:\?\?|[ MAD][ MAD]) /.test(entry)), 'The checkout contains unmerged or unsupported changes.')
  const names = [...new Set([
    ...splitNul(gitText(root, 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--ignore-submodules=none', '--name-only', '-z', base, 'HEAD', '--')),
    ...status.map(entry => entry.slice(3)),
  ])].sort()
  requireFocused(names.length > 0 && names.length <= MAX_PATHS, 'There are no reviewable changes or too many changed files.')
  requireFocused(names.every(path => instructions.some(line => mentions(line, path))), 'A changed file is outside the explicit step scope.')

  const patches: string[] = []
  const intermediate: IntermediateDiff[] = []
  for (const path of names) {
    const { absolute, stats } = checkedPath(root, path)
    if (stats !== undefined) readText(absolute, MAX_CODE_BYTES)
    treeMode(root, base, path)
    treeMode(root, head, path)
    const index = splitNul(gitText(root, 'ls-files', '--stage', '-z', '--', path))
    requireFocused(index.length <= 1 && index.every(entry => /^100(?:644|755) [a-f0-9]+ 0\t/.test(entry)),
      'The Git index contains a link or unsupported file.')
    const attributes = splitNul(gitText(root, 'check-attr', '-z', 'filter', 'working-tree-encoding', 'diff', '--', path))
    requireFocused(attributes.filter((_, i) => i % 3 === 2).every(value => value === 'unspecified' || value === 'unset'),
      'A changed file uses a Git filter or special diff driver.')
    const isNew = status.includes(`?? ${path}`)
    const tracked = gitText(root, 'diff', ...DIFF_OPTIONS, base, '--', path)
    if (tracked) patches.push(tracked)
    if (isNew) patches.push(gitAt(root, ['diff', ...DIFF_OPTIONS, '--no-index', '--', '/dev/null', path], { allowed: [0, 1] }).text)
    const staged = gitText(root, 'diff', ...DIFF_OPTIONS, '--cached', base, '--', path)
    const committed = gitText(root, 'diff', ...DIFF_OPTIONS, base, head, '--', path)
    // A different intermediate index or commit version needs to be reviewed too.
    for (const [label, diff] of [['Index', staged], ['Committed', committed]] as const) {
      if (diff && diff !== tracked && !intermediate.some(entry => entry.diff === diff)) intermediate.push({ label, diff })
    }
  }
  requireFocused(patches.length > 0, 'The candidate has no final implementation diff.')
  const diff = patches.join('\n')
  requireFocused(safeText(diff) && intermediate.every(entry => safeText(entry.diff)) &&
    ![diff, ...intermediate.map(entry => entry.diff)].some(text => /^Binary files /m.test(text)),
    'A diff contains binary or potentially sensitive data.')
  requireFocused(
    ![diff, ...intermediate.map(entry => entry.diff)].some(text => text.split('\n').some(line => RISKY_DIFF_LINE.test(line))),
    'A diff adds high-risk database, security, or permission-bypass code.',
  )
  const fingerprint = hash(JSON.stringify([root, base, head, status, diff, intermediate]))
  return { names, head, status, diff, intermediate, fingerprint }
}

const contextFor = (root: string, base: string, planBody: string, changedPaths: string[]): string => {
  const paths = new Map<string, Array<[number, number]>>(changedPaths.map(path => [path, []]))
  for (const code of inlineCode(planBody)) {
    const match = /^([^\n:]+\.[A-Za-z0-9]+)(?::(\d+)(?:-(\d+))?)?$/.exec(code)
    if (match === null || (!match[1].includes('/') && !SAFE_CODE_EXTENSION.test(match[1]))) continue
    const [, path, start, end] = match
    // Command snippets often end in a source filename and are not paths.
    if (isCommand(code) || path.includes(' --')) continue
    checkedPath(root, path)
    const ranges = paths.get(path) ?? []
    if (!paths.has(path)) paths.set(path, ranges)
    if (start !== undefined) ranges.push([Number(start), Number(end ?? start)])
  }
  requireFocused(paths.size <= MAX_PATHS, 'Too many files are needed to explain the plan.')
  const contexts: string[] = []
  for (const [path, ranges] of paths) {
    const { stats } = checkedPath(root, path)
    const source = baseSource(root, base, path)
    requireFocused(source !== undefined || (changedPaths.includes(path) && stats !== undefined), 'A named context file is missing at the baseline.')
    if (source === undefined) continue
    if (Buffer.byteLength(source) <= MAX_CONTEXT_FILE_BYTES) {
      contexts.push(`${path} (complete baseline source)\n${source}`)
      continue
    }
    requireFocused(changedPaths.includes(path) || ranges.length > 0, 'A large unchanged context file needs explicit line ranges.')
    const lines = source.split('\n')
    const excerpts: Array<[number, number]> = [[1, Math.min(90, lines.length)], ...ranges]
    for (const [first, last] of excerpts) {
      requireFocused(first >= 1 && last >= first && last <= lines.length && last - first < 180, 'A named source range is invalid or too large.')
      contexts.push(`${path} (baseline lines ${first}-${last})\n${lines.slice(first - 1, last).map((line, index) => `${first + index}: ${line}`).join('\n')}`)
    }
  }
  return contexts.join('\n\n')
}

const checkOutput = (entry: CheckEntryInput): string => {
  if (entry.output !== undefined || typeof entry.outputFile !== 'string' || !isAbsolute(entry.outputFile)) {
    throw new FullReview('A check is missing its actual output.')
  }
  const directory = dirname(entry.outputFile)
  const directoryStats = lstatSync(directory, { throwIfNoEntry: false })
  const fileStats = lstatSync(entry.outputFile, { throwIfNoEntry: false })
  const privateDirectory = directoryStats !== undefined && directoryStats.isDirectory() && (directoryStats.mode & 0o077) === 0 &&
    realpathSync(dirname(directory)) === realpathSync(tmpdir()) && /^workdesk-build-checks(?:\.[A-Za-z0-9]+|-[a-f0-9]{12,64})$/.test(basename(directory))
  requireFocused(privateDirectory && fileStats?.isFile() && fileStats.nlink === 1 && (fileStats.mode & 0o077) === 0 &&
    (process.getuid === undefined || (directoryStats.uid === process.getuid() && fileStats.uid === process.getuid())),
    'A check output file is not in a private, regular temporary log.')
  return readText(entry.outputFile, MAX_LOG_BYTES)
}

// A filtered Node run can report a passing test file even when no test matched.
// Only recognize complete native spec/TAP evidence here. Other formats need a full review.
const checkNodeEvidence = ({ command, exitCode, output }: CheckReport): void => {
  if (!/^node\s+--test(?:\s|$)/.test(command)) return
  const summaries = [...output.matchAll(/^[ℹ#] tests (\d+)\r?\n[ℹ#] suites \d+\r?\n[ℹ#] pass (\d+)\r?\n[ℹ#] fail (\d+)\r?\n[ℹ#] cancelled (\d+)\r?\n[ℹ#] skipped (\d+)\r?\n[ℹ#] todo (\d+)\r?\n[ℹ#] duration_ms [\d.]+\r?$/gm)]
  requireFocused(summaries.length === 1, 'The Node test output has no unique complete test-count summary.')
  const [tests, passed, failed, cancelled, skipped, todo] = summaries[0].slice(1).map(Number)
  const fileResult = /^(?:[✔✖] |(?:not )?ok \d+ - )[^\r\n]+\.(?:[cm]?[jt]sx?)(?: \([\d.]+ms\))?\r?$/m
  requireFocused(tests > 0 && !fileResult.test(output) && !/^1\.\.0\s*$/m.test(output),
    'The Node test output may contain only a file result or an empty selection.')
  requireFocused(cancelled === 0 && skipped === 0 && todo === 0 && tests === passed + failed,
    'The Node test output has skipped, cancelled, todo or inconsistent test counts.')
  requireFocused(exitCode === 0 ? failed === 0 && passed > 0 : failed > 0,
    'The Node test counts do not establish the observed check result.')
}

const checkBrowserEvidence = ({ command, exitCode, output }: CheckReport): void => {
  if (!/^workdesk\s+browser\s+verify(?:\s|$)/.test(command)) return
  const verdicts = [...output.matchAll(/^Browser verification: (PASS|FAIL)\r?$/gm)]
  requireFocused(verdicts.length === 1, 'The browser verification output has no unique PASS/FAIL verdict.')
  const verdict = verdicts[0][1]
  requireFocused(exitCode === 0 ? verdict === 'PASS' : verdict === 'FAIL',
    'The browser verification verdict does not match the observed exit code.')
  const summaries = [...output.matchAll(/^Checks: (\d+)\/(\d+) passed \(([^)\r\n]+)\)\r?$/gm)]
  requireFocused(summaries.length === 1, 'The browser verification output has no unique checks summary.')
  const passed = Number(summaries[0][1])
  const total = Number(summaries[0][2])
  const stats = summaries[0][3]
  requireFocused(total > 0 && passed <= total, 'The browser verification output has invalid check counts.')
  if (exitCode === 0) {
    requireFocused(
      passed === total &&
      /\bconsoleErrors=0\b/.test(stats) &&
      /\bpageErrors=0\b/.test(stats) &&
      /\bnonBlank=yes\b/.test(stats),
      'The browser verification summary does not establish a clean passing page.',
    )
  }
}

const isCheckEntry = (value: unknown): value is CheckEntryInput =>
  isPlainObject(value) &&
  typeof value.command === 'string' &&
  typeof value.exitCode === 'number' &&
  Number.isInteger(value.exitCode) &&
  value.exitCode >= 0 &&
  value.exitCode <= 255

const checkEvidence = (input: unknown, { commands, redCommands }: PlanDetails): string => {
  if (typeof input !== 'string' || Buffer.byteLength(input) > MAX_INPUT_BYTES) {
    throw new FullReview('Check evidence is missing or too large.')
  }
  let parsed: unknown
  try { parsed = JSON.parse(input) } catch { throw new FullReview('Check evidence is not valid JSON.') }
  const checks = isPlainObject(parsed) ? parsed.checks : undefined
  requireFocused(Array.isArray(checks) && checks.length > 0 && checks.length <= 24, 'A bounded list of actual check results is required.')
  const reports: CheckReport[] = checks.map(entry => {
    if (!isCheckEntry(entry) || !commands.includes(entry.command)) {
      throw new FullReview('A check result does not match an explicit plan command.')
    }
    const output = checkOutput(entry)
    requireFocused(output.trim() !== '' && Buffer.byteLength(output) <= MAX_LOG_BYTES && safeText(output),
      'A check has empty, oversized or potentially sensitive output.')
    const report: CheckReport = { command: entry.command, exitCode: entry.exitCode, output }
    checkNodeEvidence(report)
    checkBrowserEvidence(report)
    return report
  })
  for (const command of commands) {
    const results = reports.filter(report => report.command === command)
    requireFocused(results.at(-1)?.exitCode === 0, 'A required plan command is missing or has no final successful result.')
    if (redCommands.includes(command)) {
      requireFocused(results.slice(0, -1).some(result => result.exitCode !== 0), 'The plan requires earlier failing regression-check evidence.')
    }
  }
  return reports.map(({ command, exitCode, output }) => `Command: ${command}\nExit code: ${exitCode}\nOutput:\n${output}`).join('\n\n')
}

const createSnapshot = ({ file, revision, baseline }: { file: string; revision: string; baseline: string }): PacketSnapshot => {
  const saved = findSavedPlan(file)
  const { plan } = saved
  requireFocused(saved.revision === revision && isActive(plan), 'The saved plan changed, was replaced or is archived.')
  requireFocused(plan.fields.repo !== undefined && plan.fields.repo === resolveRepoIdentity(), 'The plan belongs to a different or unknown repository.')
  const root = realpathSync(gitText(process.cwd(), 'rev-parse', '--show-toplevel').trim())
  disableGitFilters(root)
  const commonDir = realpathSync(gitText(root, 'rev-parse', '--path-format=absolute', '--git-common-dir').trim())
  requireFocused(
    isFromRemovedCheckoutOf(plan.fields, commonDir) ||
      (plan.fields.cwd !== undefined &&
        isAbsolute(plan.fields.cwd) &&
        realpathSync(gitText(plan.fields.cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir').trim()) === commonDir),
    'The saved plan has no matching repository worktree.',
  )
  requireFocused(COMMIT.test(baseline) && /^[a-f0-9]{4,64}$/.test(plan.fields.commit ?? '') &&
    gitText(root, 'rev-parse', '--verify', `${plan.fields.commit}^{commit}`).trim() === baseline,
    'The recorded baseline does not match the plan starting commit.')
  const text = readText(plan.path, MAX_PLAN_BYTES)
  const { body } = splitFrontMatter(text)
  requireFocused(!RISKY_INSTRUCTION.test(body), 'The plan needs a visual, linked-document or wider review.')
  const details = planDetails(plan)
  const candidate = candidateSnapshot(root, baseline, details.instructions)
  const context = contextFor(root, baseline, body, candidate.names)
  requireFocused(revisionOf(plan.path) === revision, 'The plan changed while evidence was being collected.')
  return { body, details, candidate, context, fingerprint: hash(JSON.stringify([revision, candidate.fingerprint, context])) }
}

export const buildPacket = ({ file, revision, baseline, fingerprintOnly = false, input }: BuildPacketOptions): BuildPacketResult => {
  let directory: string | undefined
  try {
    const args = { file, revision, baseline }
    const snapshot = createSnapshot(args)
    const { body, details, candidate, context, fingerprint } = snapshot
    const evidence = fingerprintOnly ? '' : checkEvidence(input, details)
    const sections = [
      '# Saved plan (current complete body)', body.trim(),
      '# Candidate checkout', `Plan revision: ${revision}\nBaseline commit: ${baseline}\nCurrent HEAD: ${candidate.head}\nChanged files (repository-relative):\n${candidate.names.join('\n')}`,
      '# Complete candidate Git diff (including tests and new files)', candidate.diff,
      ...candidate.intermediate.flatMap(({ label, diff }) => [`# ${label} changes differing from the final candidate`, diff]),
      '# Relevant baseline source (complete for small files, referenced excerpts and change context for large files)', context,
      '# Actual checks supplied by the builder (including earlier regression failures when required)', evidence,
    ]
    const packet = sections.join('\n\n') + '\n'
    requireFocused(Buffer.byteLength(packet) <= MAX_PACKET_BYTES && packet.split('\n').length <= MAX_PACKET_LINES,
      'The focused review packet exceeds its size or line budget.')
    requireFocused(createSnapshot(args).fingerprint === fingerprint, 'The plan or checkout changed while evidence was collected.')
    if (fingerprintOnly) return { mode: 'focused', fingerprint }
    directory = mkdtempSync(join(tmpdir(), 'workdesk-build-packet-'))
    const path = join(directory, 'packet.md')
    writeFileSync(path, packet, { mode: 0o600, flag: 'wx' })
    return { mode: 'focused', path, fingerprint }
  } catch (error) {
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
    return { mode: 'full', reason: error instanceof FullReview ? error.message : 'The plan or checkout evidence could not be collected safely.' }
  }
}
