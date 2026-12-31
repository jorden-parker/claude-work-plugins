import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { answerFor, isRawAnswer, readAnswers } from './answers.mjs'
import {
  BACKTICKED_REFERENCE_PATTERN,
  collectMultiSegmentProjectNames,
  normalizeProjectNamesInMarkdown,
  tidyDocumentsWithDeps,
  type ProjectNameCollectionOptions,
  type TidyResult,
} from './document-tidy.mjs'
import {
  RAW_FOLDER_NAME,
  allKinds,
  findLayoutProblems,
  folderNameOf,
  isKind,
  isLayoutStoredFor,
  isNumberedChecklist,
  isSafeName,
  numberSteps,
  readLayout,
  refreshLayouts,
  renderTemplate,
  repositoriesNamedIn,
  storeLayout,
  workdeskRootDir,
  type RegisteredKind,
} from './layout.mjs'
import {
  CHECKLIST_ITEM_PATTERN,
  CODE_FENCE_PATTERN,
  FRONT_MATTER_PATTERN,
  NOTHING_TO_RECORD,
  RAW_FRONT_MATTER_PATTERN,
  SECTION_LINE_PATTERN,
  TASK_LINE_PATTERN,
  TASK_NUMBER_PATTERN,
  UNTICKED_ITEM_PATTERN,
  createFenceTracker,
  describeMoment,
  escapeRegExp,
  nonFencedBody,
  normalizeMarkdown,
  parseDocument,
  progressOf,
  slugify,
  splitFrontMatter,
  stepDependenciesOf,
  stepsOf,
  tasksOf,
  toTitleCase,
  withoutTaskMarks,
  withoutTaskNumber,
} from './markdown-parser.mjs'
import {
  PROJECTS_FOLDER_NAME,
  chooseOwnerName,
  createPlacer,
  homeDirOfOwnerFile,
  isInSharedFolder,
  listDocumentFiles,
  ownerNameOf,
  usualFilesOf,
  type DocumentFileEntry,
} from './places.mjs'
import {
  gitCommonDirOf,
  removedFolderOfSession,
  resolveProjectDir,
  resolveProjectName,
  runGitInProject,
} from './projects.mjs'
import type { DocumentLocation, DocumentRecord, FrontMatterFields, Layout, ParsedSection, Progress } from './types.mjs'

export {
  CODE_FENCE_PATTERN,
  NOTHING_TO_RECORD,
  RAW_FOLDER_NAME,
  SECTION_LINE_PATTERN,
  allKinds,
  createFenceTracker,
  describeMoment,
  escapeRegExp,
  findLayoutProblems,
  folderNameOf,
  isKind,
  isLayoutStoredFor,
  nonFencedBody,
  normalizeMarkdown,
  parseDocument,
  progressOf,
  readLayout,
  refreshLayouts,
  renderTemplate,
  resolveProjectName,
  slugify,
  splitFrontMatter,
  stepDependenciesOf,
  stepsOf,
  storeLayout,
  tasksOf,
  toTitleCase,
  withoutTaskMarks,
  withoutTaskNumber,
  workdeskRootDir,
}

export const IMAGE_CONTENT_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
}

const IMAGE_OR_INLINE_CODE_PATTERN =
  /(`+)[^\n]*?\1|!\[((?:\[[^\]\n]*\]|[^[\]\n])*)\]\((<[^>\n]+>(?:\s+"[^"\n]*")?|[^)\n]+)\)/g
const IMAGE_TITLE_PATTERN = /\s+"[^"]*"$/
const ANGLE_BRACKETED_PATTERN = /^<(.*)>$/
const WEB_IMAGE_PATTERN = /^(https?:|data:|\/\/)/i
const NAMED_IMAGE_PATTERNS = [
  /`([^`\n]+)`/g,
  /\]\(<?([^)>\n]+)>?\)/g,
  /([^\s`()[\]<>"'|]+\.(?:png|jpe?g|gif|webp))\b/gi,
]
const READ_DETAIL_PATTERN = /^\s+[-*+]\s+\**read:/i
const NAMED_FILE_PATTERN = /`((?:[^\s`/~<>*{}:]+\/)+[^\s`/<>*{}:]+\.[A-Za-z0-9]+)(?::\d+(?:-\d+)?)?`/g
const ROOT_FILE_PATTERN = /`([A-Za-z0-9._-]+\.(?:json|jsonc|md|mdx|yml|yaml|toml|mjs|cjs|mts|cts|ts|tsx|js|jsx|py|go|rs|sh|txt|cfg|ini|lock))(?::\d+(?:-\d+)?)?`/g
const NPM_RUN_SCRIPT_PATTERN = /\bnpm\s+run\s+([A-Za-z0-9:._-]+)(?=$|\s|;|&&|\|)/g
const ID_TIMESTAMP_PREFIX_PATTERN = /^\d{4}-\d{2}-\d{2}-\d{6}/
const NO_BRANCH_NAMES = ['none', 'unknown', 'detached']
const LEADING_ENV_ASSIGNMENT_PATTERN = /^(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s]+)\s+)+/
const LEADING_CD_AND_PATTERN = /^cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*&&\s*/
const ZERO_ARG_PLAN_COMMAND_PATTERN =
  /^(?:pytest|make|ctest|ninja|xcodebuild|rake|rspec|vitest|jest|ruff|eslint|tsc|mypy|tox|nox|just|mise|biome|oxlint|playwright|cypress|pre-commit|prek|\.\/[\w./-]+|(?:[\w.-]+\/)*(?:bin|\.bin|scripts)\/[\w./-]+)(?:\s|$)/
const ARG_REQUIRED_PLAN_COMMAND_PATTERN =
  /^(?:node|npm|npx|pnpm|yarn|bun|bunx|pnpx|deno|python3?|uv|poetry|pipenv|go|cargo|rustc|cmake|meson|swift|dotnet|mvn|gradle|ruby|bundle|php|composer|dart|flutter|bash|sh|zsh|fish|shellcheck|git|rg|grep|test|find|jq|workdesk|nx|turbo|curl|gh|docker|terraform|helm|kubectl|mix|elixir|sbt|lein|zig|awk|sed|diff|ls|wc|env|timeout)\s+\S/

export const isPlanCommand = (text: string): boolean => {
  let trimmed = text.trim()
  if (trimmed === '' || trimmed.includes('\n')) {
    return false
  }
  let changed = true
  while (changed) {
    changed = false
    const withoutEnv = trimmed.replace(LEADING_ENV_ASSIGNMENT_PATTERN, '')
    if (withoutEnv !== trimmed) {
      trimmed = withoutEnv.trimStart()
      changed = true
    }
    const withoutCd = trimmed.replace(LEADING_CD_AND_PATTERN, '')
    if (withoutCd !== trimmed) {
      trimmed = withoutCd.trimStart()
      changed = true
    }
  }
  return ZERO_ARG_PLAN_COMMAND_PATTERN.test(trimmed) || ARG_REQUIRED_PLAN_COMMAND_PATTERN.test(trimmed)
}

export const isBrowserVerifyCommand = (command: string): boolean =>
  /(?:^|[\s;&|(])workdesk\s+browser\s+verify(?:\s|$)/.test(command)

export const isBrowserScreenshotCommand = (command: string): boolean =>
  /(?:^|[\s;&|(])workdesk\s+browser\s+(?:verify\b[^\n]*?(?:--screenshot\b|--before\b)|screenshot(?:\s|$))/.test(command)

const CHECKS_EVIDENCE_LINE_PATTERN =
  /^\s*(?:[-*+]\s+)?(?:!\[[^\]]*\]\([^)\n]+\)\s*$|No screenshot:\s*.+)$/i

export interface PlanCheckEntry {
  command: string
  sources: string[]
  fromFinalChecks: boolean
  requiresRed: boolean
}

export interface PlanChecksSummary {
  commands: PlanCheckEntry[]
  stepCommands: string[]
  finalCommands: string[]
  unparsedFinalChecks: string[]
  stepsMissingCommand: number[]
  stepsAmbiguousRed: number[]
}

const inlineCodeSpansOf = (text: string): string[] =>
  Array.from(text.matchAll(/`([^`\n]+)`/g), match => match[1])

const fencedLinesOf = (text: string): string[] => {
  const result: string[] = []
  let buffer = ''
  for (const rawLine of text.split(/\r?\n/)) {
    const line = buffer === '' ? rawLine.trim() : `${buffer} ${rawLine.trim()}`
    if (/(?<!\\)\\$/.test(line)) {
      buffer = line.slice(0, -1).trimEnd()
      continue
    }
    buffer = ''
    if (line !== '' && !line.startsWith('#')) {
      result.push(line)
    }
  }
  if (buffer !== '' && !buffer.startsWith('#')) {
    result.push(buffer)
  }
  return result
}

export const extractPlanChecks = (plan: Pick<DocumentRecord, 'sections'>): PlanChecksSummary => {
  const byCommand = new Map<string, PlanCheckEntry>()
  const addCommand = (command: string, source: string, fromFinalChecks: boolean, requiresRed: boolean): void => {
    const existing = byCommand.get(command)
    if (existing !== undefined) {
      if (!existing.sources.includes(source)) {
        existing.sources.push(source)
      }
      if (fromFinalChecks) existing.fromFinalChecks = true
      if (requiresRed) existing.requiresRed = true
    } else {
      byCommand.set(command, { command, sources: [source], fromFinalChecks, requiresRed })
    }
  }

  const stepsMissingCommand: number[] = []
  const stepsAmbiguousRed: number[] = []
  const stepCommands: string[] = []
  const finalCommands: string[] = []
  const unparsedFinalChecks: string[] = []

  const stepsSection = plan.sections.find(section => section.name === 'Steps')
  if (stepsSection !== undefined) {
    for (const step of stepsOf(stepsSection)) {
      const stepLines = Array.isArray(step.lines)
        ? step.lines.filter((line): line is string => typeof line === 'string')
        : []
      const doneWhenLines = stepLines.filter(line => /\bDone when(?::|\s+`)/i.test(line))
      const commands = [...new Set(doneWhenLines.flatMap(inlineCodeSpansOf).filter(isPlanCommand))]
      if (commands.length === 0) {
        stepsMissingCommand.push(step.number)
      }
      const hasTest = stepLines.some(line => /^\s*[-*+]\s+\**Test:/i.test(line))
      const explicitRed = doneWhenLines.some(line => /\bfail(?:s|ed)?\b.*\bbefore\b/i.test(line))
      const requiresRed = hasTest || explicitRed
      if (requiresRed && commands.length !== 1) {
        stepsAmbiguousRed.push(step.number)
      }
      for (const command of commands) {
        if (!stepCommands.includes(command)) {
          stepCommands.push(command)
        }
        addCommand(command, `Step ${step.number}`, false, requiresRed)
      }
    }
  }

  const checksSection = plan.sections.find(section => section.name === 'Checks')
  const checksBody = checksSection?.body.trim() ?? ''
  if (checksBody !== '' && checksBody !== NOTHING_TO_RECORD) {
    const blocks: Array<{ type: 'fence'; lines: string[] } | { type: 'line'; text: string }> = []
    const fences = createFenceTracker()
    let currentFence: string[] | undefined

    for (const rawLine of checksBody.split(/\r?\n/)) {
      const { isFenceLine, isInFence } = fences.step(rawLine)
      if (isFenceLine) {
        if (currentFence !== undefined) {
          blocks.push({ type: 'fence', lines: currentFence })
          currentFence = undefined
        } else {
          currentFence = []
        }
        continue
      }
      if (isInFence) {
        currentFence?.push(rawLine)
        continue
      }
      const trimmed = rawLine.trim()
      if (trimmed !== '') {
        blocks.push({ type: 'line', text: trimmed })
      }
    }
    if (currentFence !== undefined && currentFence.length > 0) {
      blocks.push({ type: 'fence', lines: currentFence })
    }

    for (let i = 0; i < blocks.length; i += 1) {
      const block = blocks[i]
      if (block.type === 'fence') {
        for (const cmdLine of fencedLinesOf(block.lines.join('\n'))) {
          if (isPlanCommand(cmdLine)) {
            if (!finalCommands.includes(cmdLine)) {
              finalCommands.push(cmdLine)
            }
            addCommand(cmdLine, '## Checks', true, false)
          }
        }
        continue
      }
      const line = block.text
      if (/^#{3,}\s/.test(line) || line === NOTHING_TO_RECORD || CHECKS_EVIDENCE_LINE_PATTERN.test(line)) {
        continue
      }
      const foundCommands = inlineCodeSpansOf(line).filter(isPlanCommand)
      if (foundCommands.length > 0) {
        for (const command of foundCommands) {
          if (!finalCommands.includes(command)) {
            finalCommands.push(command)
          }
          addCommand(command, '## Checks', true, false)
        }
      } else {
        const nextIsFence = blocks[i + 1]?.type === 'fence'
        if (nextIsFence && line.endsWith(':')) {
          continue
        }
        const cleaned = line.replace(/^[-*+]\s+/, '').trim()
        if (cleaned !== '' && cleaned !== NOTHING_TO_RECORD) {
          unparsedFinalChecks.push(cleaned)
        }
      }
    }
  }

  return {
    commands: [...byCommand.values()],
    stepCommands,
    finalCommands,
    unparsedFinalChecks,
    stepsMissingCommand,
    stepsAmbiguousRed,
  }
}

export const formatPlanChecks = (plan: Pick<DocumentRecord, 'sections'>): string => {
  const { commands, unparsedFinalChecks } = extractPlanChecks(plan)
  const total = commands.length + unparsedFinalChecks.length
  if (total === 0) {
    return ''
  }
  const lines: string[] = [`Required checks (${total}):`]
  let index = 1
  for (const entry of commands) {
    lines.push(`  ${index}. \`${entry.command}\` (${entry.sources.join(', ')})`)
    index += 1
  }
  for (const manual of unparsedFinalChecks) {
    lines.push(`  ${index}. [manual] ${manual} (## Checks)`)
    index += 1
  }
  return `${lines.join('\n')}\n`
}

export interface StoredDocument extends DocumentRecord {
  location: DocumentLocation
  bodyRevision: string
  replaces: string | undefined
  replacedBy?: string
  repositories?: string[]
}

export interface ListedDocument extends StoredDocument {
  repositories: string[]
  replacedBy: string | undefined
}

const requireRevision = (path: string, expectedRevision: string | undefined): void => {
  if (expectedRevision !== undefined && revisionOf(path) !== expectedRevision) {
    throw new Error('The plan changed since it was reviewed. Review its current revision before marking verification.')
  }
}

export const writeFileAtomic = (filePath: string, content: string, expectedRevision?: string): void => {
  mkdirSync(dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`

  try {
    writeFileSync(tempPath, content)
    requireRevision(filePath, expectedRevision)
    renameSync(tempPath, filePath)
  } catch (error) {
    try {
      rmSync(tempPath, { force: true })
    } catch {
      // Best-effort cleanup of temp file.
    }
    throw error
  }
}

export const revisionOf = (path: string): string =>
  createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 16)

const bodyRevisionOf = (body: string): string =>
  createHash('sha256').update(body).digest('hex').slice(0, 16)

export const verifiedCommitOf = ({
  fields,
  bodyRevision,
}: {
  fields: FrontMatterFields
  bodyRevision?: string
}): string | undefined =>
  fields.verified_revision === undefined || fields.verified_revision === bodyRevision ? fields.verified_commit : undefined

export const canReplace = (replacesId: string | undefined, id: string): boolean => {
  if (replacesId === undefined || replacesId === id) {
    return false
  }
  const replacesTs = ID_TIMESTAMP_PREFIX_PATTERN.exec(replacesId)?.[0]
  const idTs = ID_TIMESTAMP_PREFIX_PATTERN.exec(id)?.[0]

  return replacesTs !== undefined && idTs !== undefined
    ? replacesTs <= idTs
    : replacesId.localeCompare(id) < 0
}

const runGit = (...gitArguments: string[]): string => {
  const ran = spawnSync('git', gitArguments, { encoding: 'utf8' })

  return ran.status === 0 ? ran.stdout.trim() : ''
}

const stripGitPathSuffix = (value: string): string =>
  value.replace(/\/+$/, '').replace(/\.git$/i, '').replace(/\/+$/, '')

const normalizeRepoUrl = (rawUrl: string): string => {
  const trimmed = rawUrl.trim()

  if (trimmed === '') {
    return ''
  }

  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(trimmed)

  if (schemeMatch !== null) {
    const [, scheme, rest] = schemeMatch

    if (scheme.toLowerCase() === 'file') {
      return `local:${stripGitPathSuffix(rest).replace(/^localhost(?=\/)/i, '')}`
    }

    try {
      const parsed = new URL(trimmed)
      const cleanPath = stripGitPathSuffix(parsed.pathname)

      return `${parsed.host}${cleanPath}`.toLowerCase()
    } catch {
      const pathFreeOfQuery = rest.split(/[?#]/, 1)[0] ?? ''
      const slashIndex = pathFreeOfQuery.indexOf('/')
      const authority = slashIndex === -1 ? pathFreeOfQuery : pathFreeOfQuery.slice(0, slashIndex)
      const rawPath = slashIndex === -1 ? '' : pathFreeOfQuery.slice(slashIndex)
      const host = authority.replace(/^.*@/, '')

      return `${host}${stripGitPathSuffix(rawPath)}`.toLowerCase()
    }
  }

  const scpMatch = /^(?:[^/:]*@)?([^/:]+):(.+)$/.exec(trimmed)

  if (scpMatch !== null) {
    const [, host, path] = scpMatch
    const cleanPath = stripGitPathSuffix(path.split(/[?#]/, 1)[0] ?? '')

    return `${host}/${cleanPath.replace(/^\/+/, '')}`.toLowerCase()
  }

  return `local:${stripGitPathSuffix(trimmed)}`
}

export const resolveRepoIdentity = (): string => {
  const originUrl = runGit('remote', 'get-url', 'origin')
  const normalized = originUrl === '' ? '' : normalizeRepoUrl(originUrl)

  return normalized !== '' ? normalized : `local:${resolveProjectDir()}`
}

const describeCheckout = ({ filedUnder }: Pick<Layout, 'filedUnder'>): FrontMatterFields => {
  if (filedUnder !== undefined) {
    return { branch: 'none', commit: 'none' }
  }

  const projectDir = resolveProjectDir()
  const removedFolder = removedFolderOfSession()

  return {
    ...(removedFolder === undefined
      ? {
          branch: runGit('rev-parse', '--git-dir') === '' ? 'none' : runGit('branch', '--show-current') || 'detached',
          commit: runGit('rev-parse', '--short', 'HEAD') || 'none',
          cwd: realpathSync(process.cwd()),
        }
      : { branch: 'unknown', commit: 'unknown', cwd: removedFolder }),
    repo: resolveRepoIdentity(),
    main_folder: gitCommonDirOf(projectDir) === undefined ? undefined : projectDir,
  }
}

export const findSavedMainFolder = (removedFolder: string): string | undefined =>
  listDocuments().find(
    ({ fields }) =>
      isAbsolute(fields.cwd ?? '') &&
      (removedFolder === fields.cwd || removedFolder.startsWith(`${fields.cwd}/`)) &&
      fields.main_folder !== undefined &&
      gitCommonDirOf(fields.main_folder) !== undefined,
  )?.fields.main_folder

const findRecordedVersion = ({
  main_folder: mainFolder,
  branch,
  commit,
}: FrontMatterFields): { projectDir: string; version: string } | undefined => {
  const projectDir = mainFolder !== undefined && existsSync(mainFolder) ? mainFolder : resolveProjectDir()
  const names = [
    ...(branch === undefined || NO_BRANCH_NAMES.includes(branch) ? [] : [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`]),
    ...(commit !== undefined && /^[a-f0-9]{4,64}$/.test(commit) ? [commit] : []),
  ]
  const version = names.find(
    name => runGitInProject(projectDir, 'rev-parse', '--verify', '--quiet', `${name}^{commit}`) !== '',
  )

  return version === undefined ? undefined : { projectDir, version }
}

const isInVersion = ({ projectDir, version }: { projectDir: string; version: string }, path: string): boolean =>
  runGitInProject(projectDir, 'cat-file', '-t', `${version}:${path.replace(/^\.\//, '')}`) !== ''

interface MissingFile {
  number: number
  sectionName: string
  path: string
  canBeChecked: boolean
}

const findMissingFiles = (layout: Layout, sections: ParsedSection[], savedFields?: FrontMatterFields): MissingFile[] => {
  const readyNames = layout.sections.filter(section => section.isReadyToBuild).map(section => section.name)
  const readySections = sections.filter(section => readyNames.includes(section.name))

  if (readySections.length === 0) {
    return []
  }

  const folders = [process.cwd(), runGit('rev-parse', '--show-toplevel') || process.cwd(), dirname(resolveProjectDir())]
  const isFromGit = savedFields?.branch !== undefined && savedFields.branch !== 'none'
  const recorded = isFromGit ? findRecordedVersion(savedFields) : undefined
  const isThere = (path: string): boolean =>
    folders.some(folder => existsSync(join(folder, path))) || (recorded !== undefined && isInVersion(recorded, path))

  return readySections.flatMap(section => {
    const steps = stepsOf(section)

    return steps
      .filter(step => !step.isDone)
      .flatMap(({ number, lines }) => {
        const linesBefore = steps.slice(0, number - 1).flatMap(step => step.lines)
        const isMadeBefore = (path: string): boolean =>
          linesBefore.some(line => !READ_DETAIL_PATTERN.test(line) && line.includes(path))
        const filesToRead = lines
          .filter(line => READ_DETAIL_PATTERN.test(line))
          .flatMap(line => [
            ...Array.from(line.matchAll(NAMED_FILE_PATTERN), ([, path]) => path),
            ...Array.from(line.matchAll(ROOT_FILE_PATTERN), ([, path]) => path),
          ])

        return [...new Set(filesToRead)]
          .filter(path => !isMadeBefore(path) && !isThere(path))
          .map(path => ({ number, sectionName: section.name, path, canBeChecked: !isFromGit || recorded !== undefined }))
      })
  })
}

const findMissingNpmScripts = (layout: Layout, sections: ParsedSection[]): string[] => {
  if (!layout.sections.some(section => section.isReadyToBuild)) {
    return []
  }
  const root = runGit('rev-parse', '--show-toplevel') || process.cwd()
  const pkgPath = join(root, 'package.json')
  if (!existsSync(pkgPath)) {
    return []
  }
  let scripts: Record<string, unknown>
  try {
    const parsed = JSON.parse(readFileSync(pkgPath, 'utf8')) as { scripts?: unknown }
    if (parsed.scripts === null || typeof parsed.scripts !== 'object' || Array.isArray(parsed.scripts)) {
      return []
    }
    scripts = parsed.scripts as Record<string, unknown>
  } catch {
    return []
  }
  let packageJsonTouchedByStep: number | undefined
  for (const section of sections) {
    if (section.name !== 'Steps') continue
    for (const step of stepsOf(section)) {
      if (step.lines.some(line => /\bpackage\.json\b/i.test(line))) {
        packageJsonTouchedByStep =
          packageJsonTouchedByStep === undefined ? step.number : Math.min(packageJsonTouchedByStep, step.number)
      }
    }
  }
  const problems: string[] = []
  const seen = new Set<string>()
  const checkCommandText = (label: string, cmd: string, stepNumber?: number): void => {
    if (/(?:\s|^)(?:--prefix|--workspace|-w)(?:\s|=)|\bcd\s/.test(cmd)) {
      return
    }
    if (
      packageJsonTouchedByStep !== undefined &&
      (stepNumber === undefined || packageJsonTouchedByStep <= stepNumber)
    ) {
      return
    }
    for (const match of cmd.matchAll(NPM_RUN_SCRIPT_PATTERN)) {
      const scriptName = match[1]
      if (scriptName !== undefined && !Object.hasOwn(scripts, scriptName)) {
        const key = `${label}:${scriptName}`
        if (!seen.has(key)) {
          seen.add(key)
          problems.push(`${label} runs \`npm run ${scriptName}\`, which is not defined in package.json scripts`)
        }
      }
    }
  }
  for (const section of sections) {
    if (section.name === 'Steps') {
      for (const step of stepsOf(section)) {
        if (step.isDone) continue
        for (const line of step.lines) {
          if (/^\s*[-*+]\s+\**Done when:/i.test(line)) {
            for (const cmd of inlineCodeSpansOf(line)) {
              if (isPlanCommand(cmd)) checkCommandText(`step ${step.number} in ## Steps`, cmd, step.number)
            }
          }
        }
      }
    } else if (section.name === 'Checks') {
      for (const cmd of inlineCodeSpansOf(section.body)) {
        if (isPlanCommand(cmd)) checkCommandText('## Checks', cmd)
      }
    }
  }
  return problems
}

const describeMissingFileProblems = (missingFiles: MissingFile[]): string[] =>
  missingFiles
    .filter(({ canBeChecked }) => canBeChecked)
    .map(
      ({ number, sectionName, path }) =>
        `step ${number} in ## ${sectionName} reads \`${path}\`, which is not there: find the right file, and give its path from the repository root`,
    )

const describeUncheckedFiles = (missingFiles: MissingFile[]): string[] =>
  missingFiles
    .filter(({ canBeChecked }) => !canBeChecked)
    .map(
      ({ number, sectionName, path }) =>
        `step ${number} in ## ${sectionName} reads \`${path}\`, which is not in this checkout, and the branch and commit the document was saved from are gone`,
    )

const writeToUnusedPath = (pathWithoutExtension: string, fileTextFor: (id: string) => string): string => {
  const takenIds = new Set(listDocumentFiles().map(({ path }) => basename(path, '.md')))

  for (let copyNumber = 1; ; copyNumber += 1) {
    const candidatePath = `${pathWithoutExtension}${copyNumber === 1 ? '' : `-${copyNumber}`}.md`

    if (takenIds.has(basename(candidatePath, '.md'))) {
      continue
    }
    try {
      writeFileSync(candidatePath, fileTextFor(basename(candidatePath, '.md')), { flag: 'wx' })

      return candidatePath
    } catch (failure) {
      if ((failure as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw failure
      }
    }
  }
}

const findBacktickedReferenceProblems = (sections: ParsedSection[], project: string | undefined): string[] => {
  if (!isSafeName(project ?? '')) {
    return []
  }

  return [
    ...new Set(
      sections.flatMap(section =>
        Array.from(nonFencedBody(section.body).matchAll(BACKTICKED_REFERENCE_PATTERN)).flatMap(
          ([, reference, kind, id]) =>
            findReferencedDocument(kind, project ?? '', id) === undefined
              ? []
              : [`remove backticks around \`${reference}\` in ## ${section.name} so it links to the saved document`],
        ),
      ),
    ),
  ]
}

interface ImageMatch {
  written: string
  altText: string
  target: string
}

const rewriteImages = (markdown: string, rewriteImage: (match: ImageMatch) => string): string => {
  const fences = createFenceTracker()

  return markdown
    .split('\n')
    .map(line => {
      const { isFenceLine, isInFence } = fences.step(line)

      return isFenceLine || isInFence
        ? line
        : line.replace(IMAGE_OR_INLINE_CODE_PATTERN, (written, backticks: string | undefined, altText: string, writtenTarget: string) => {
            if (backticks !== undefined) {
              return written
            }
            const target = writtenTarget.trim().replace(IMAGE_TITLE_PATTERN, '').replace(ANGLE_BRACKETED_PATTERN, '$1')

            return WEB_IMAGE_PATTERN.test(target) ? written : rewriteImage({ written, altText, target })
          })
    })
    .join('\n')
}

const isImageName = (name: string): boolean => Object.hasOwn(IMAGE_CONTENT_TYPES, extname(name).toLowerCase())

const readFileOrNothing = (path: string): Buffer | undefined => {
  try {
    return readFileSync(path)
  } catch {
    return undefined
  }
}

const chooseImageName = (path: string, takenNames: Set<string>): string => {
  const extension = extname(path).toLowerCase()
  const stem = slugify(basename(path, extname(path)), 'image')
  let name = `${stem}${extension}`

  for (let copyNumber = 2; takenNames.has(name); copyNumber += 1) {
    name = `${stem}-${copyNumber}${extension}`
  }

  return name
}

interface CollectedImage {
  name: string
  bytes: Buffer
}

const collectImages = (
  markdown: string,
  searchDirs: string[],
  savedImagesDir: string | undefined,
): {
  problems: string[]
  newImages: CollectedImage[]
  shownPictures: Buffer[]
  linkFrom: (id: string) => string
} => {
  const takenNames = new Set(
    savedImagesDir !== undefined && existsSync(savedImagesDir) ? readdirSync(savedImagesDir) : [],
  )
  const problems = new Set<string>()
  const newImages = new Map<string, CollectedImage>()
  const shownPictures: Buffer[] = []

  rewriteImages(markdown, ({ written, altText, target }) => {
    if (altText.trim() === '') {
      problems.add(`say what the image shows between the square brackets: ${written}`)
    }
    if (!isImageName(target)) {
      problems.add(`${target} is not an image Workdesk shows (${Object.keys(IMAGE_CONTENT_TYPES).join(', ')})`)
      return written
    }
    if (newImages.has(target)) {
      return written
    }

    const [found] = searchDirs
      .map(dir => resolve(dir, target))
      .flatMap(path => {
        const bytes = readFileOrNothing(path)

        return bytes === undefined ? [] : [{ path, bytes }]
      })

    if (found === undefined) {
      problems.add(
        `there is no image file at ${target}. Give the full path of a file that can be read, inside < > when the path has brackets in it`,
      )
      return written
    }
    shownPictures.push(found.bytes)
    if (dirname(found.path) !== savedImagesDir) {
      const name = chooseImageName(found.path, takenNames)
      takenNames.add(name)
      newImages.set(target, { name, bytes: found.bytes })
    }

    return written
  })

  return {
    problems: [...problems],
    newImages: [...newImages.values()],
    shownPictures,
    linkFrom: id =>
      rewriteImages(markdown, ({ written, altText, target }) => {
        const collected = newImages.get(target)
        return collected !== undefined ? `![${altText}](${id}/${collected.name})` : written
      }),
  }
}

const isKeptInGit = (path: string): boolean => runGit('-C', dirname(path), 'ls-files', '--error-unmatch', basename(path)) !== ''

const findCitedImageProblems = (layout: Layout, sections: ParsedSection[], shownPictures: Buffer[]): string[] => {
  const rawSourceNames = layout.sections.filter(section => section.isRawSource).map(section => section.name)
  const isShown = (path: string): boolean => {
    const bytes = readFileOrNothing(path)

    return bytes === undefined || shownPictures.some(picture => picture.equals(bytes))
  }

  return sections.filter(section => !rawSourceNames.includes(section.name)).flatMap(({ name, body }) => {
    const text = rewriteImages(nonFencedBody(body), () => '')
    const namedImages = new Set(
      NAMED_IMAGE_PATTERNS.flatMap(pattern => Array.from(text.matchAll(pattern), ([, named]) => named.trim())).filter(
        isImageName,
      ),
    )

    return [...namedImages]
      .filter(named => {
        const path = resolve(named.replace(/^~(?=\/)/, homedir()))

        return !isShown(path) && !isKeptInGit(path)
      })
      .map(
        named =>
          `## ${name} names the picture ${named} and does not show it. Put it in on a line of its own: ![What the screenshot shows](${named})`,
      )
  })
}

const writeImages = (imagesDir: string, images: CollectedImage[]): void => {
  if (images.length === 0) {
    return
  }
  mkdirSync(imagesDir, { recursive: true })
  images.forEach(({ name, bytes }) => writeFileSync(join(imagesDir, name), bytes))
}

export const imagesDirOf = (documentPath: string): string => documentPath.replace(/\.md$/, '')

export const findSavedImage = (document: Pick<DocumentRecord, 'path'>, name: string): string | undefined => {
  const path = join(imagesDirOf(document.path), name)

  return isSafeName(name) && isImageName(name) && existsSync(path) ? path : undefined
}

export interface SavedImageRef {
  target: string
  name: string
  path: string
}

export const listSavedImages = (document: Pick<DocumentRecord, 'id' | 'path'>, markdown: string): SavedImageRef[] => {
  const images = new Map<string, SavedImageRef>()

  rewriteImages(markdown, ({ written, target }) => {
    const [folderName, name, ...deeper] = target.split('/')
    const path = folderName === document.id && name && deeper.length === 0 ? findSavedImage(document, name) : undefined

    if (path !== undefined) {
      images.set(target, { target, name, path })
    }

    return written
  })

  return [...images.values()]
}

const GENERIC_SHOT_STEM_PATTERN = /^shot-\d{10,}-[a-f0-9]+$/i
const MAX_ATTACHED_IMAGE_BYTES = 16 * 1024 * 1024

export const describeScreenshotLabel = (shotPath: string, url?: string, viewport?: string): string => {
  const clean = (value: string): string => value.replace(/[\r\n[\]]+/g, ' ').replace(/\s+/g, ' ').trim()
  const ext = extname(shotPath)
  const rawStem = basename(shotPath, ext).trim()
  const strippedStem = rawStem.replace(/^after[-_\s]+/i, '').replace(/[-_]+/g, ' ').trim()
  const isGeneric = rawStem === '' || GENERIC_SHOT_STEM_PATTERN.test(rawStem)
  const cleanViewport = viewport === undefined ? '' : clean(viewport).replace(/[()]/g, '').replace(/\s+/g, ' ').trim()
  let pathHint = ''
  if (url !== undefined && url.trim() !== '') {
    try {
      const parsed = new URL(url.trim())
      if (parsed.pathname !== '' && parsed.pathname !== '/') {
        pathHint = clean(parsed.pathname)
      }
    } catch {
      // ignore unparseable URL
    }
  }
  const baseLabel = !isGeneric && strippedStem !== '' ? clean(strippedStem) : pathHint || 'verified page'
  const firstVpToken = cleanViewport.split(' ')[0]?.toLowerCase() ?? ''
  const suffix =
    cleanViewport !== '' && (firstVpToken === '' || !baseLabel.toLowerCase().includes(firstVpToken))
      ? ` (${cleanViewport})`
      : ''
  return `After: ${baseLabel}${suffix}`
}

export const findUncopiedImagesInFile = (filePath: string): string[] => {
  const fileText = readFileSync(filePath, 'utf8').replace(/\r/g, '')
  const { body } = splitFrontMatter(fileText)
  const docId = basename(filePath, '.md')
  const uncopied: string[] = []

  rewriteImages(body, ({ written, target }) => {
    const [folderName, name, ...deeper] = target.split('/')
    const isSavedBeside =
      folderName === docId &&
      name !== undefined &&
      name !== '' &&
      deeper.length === 0 &&
      findSavedImage({ path: filePath }, name) !== undefined
    if (!isSavedBeside && !uncopied.includes(target)) {
      uncopied.push(target)
    }
    return written
  })

  return uncopied
}

export const planHasAfterScreenshotOrNote = (
  plan: Pick<DocumentRecord, 'id' | 'path' | 'sections'>,
): boolean => {
  for (const section of plan.sections) {
    if (section.name !== 'Steps' && section.name !== 'Checks') continue
    if (listSavedImages(plan, section.body).length > 0) return true
    if (/(?:^|\n)\s*(?:[-*+]\s+)?No screenshot:/i.test(nonFencedBody(section.body))) return true
  }
  return false
}

export interface ScreenshotAttachmentInput {
  path: string
  alt?: string
  step?: number
  section?: string
}

export interface AttachedScreenshotEntry {
  sourcePath: string
  savedPath: string
  target: string
  step?: number
  section: string
}

export interface AttachScreenshotsResult {
  attached: AttachedScreenshotEntry[]
  skipped: Array<{ sourcePath: string; reason: string }>
  problems: string[]
}

const collectBytesInMarkdown = (filePath: string, markdown: string): Buffer[] => {
  const docDir = dirname(resolve(filePath))
  const found: Buffer[] = []
  rewriteImages(markdown, ({ written, target }) => {
    const resolved = resolve(docDir, target.replace(/^~(?=\/)/, homedir()))
    const bytes = readFileOrNothing(resolved)
    if (bytes !== undefined) found.push(bytes)
    return written
  })
  return found
}

const formatImageTarget = (path: string): string => (/[\s()]/.test(path) ? `<${path}>` : path)

export const attachScreenshotsToDocument = (
  layout: Layout,
  filePath: string,
  attachments: ScreenshotAttachmentInput[],
): AttachScreenshotsResult => {
  if (attachments.length === 0) {
    return { attached: [], skipped: [], problems: [] }
  }
  const fileText = readFileSync(filePath, 'utf8').replace(/\r/g, '')
  const { body } = splitFrontMatter(fileText)
  const frontMatter = fileText.slice(0, fileText.length - body.length)
  const bodyLines = body.split('\n')

  const checklistNames = new Set(
    (layout.sections ?? []).filter(section => section.isChecklist).map(section => section.name),
  )
  const sectionRanges = new Map<string, { start: number; end: number; name: string }>()
  const topLevelSteps: Array<{ number: number; isDone: boolean; section: string; start: number; end: number }> = []
  const fences = createFenceTracker()
  let currentSection: { start: number; end: number; name: string } | undefined

  for (let i = 0; i < bodyLines.length; i += 1) {
    const trimmedEnd = bodyLines[i].trimEnd()
    const { isFenceLine, isInFence } = fences.step(trimmedEnd)
    if (isFenceLine || isInFence) continue
    const sectionMatch = SECTION_LINE_PATTERN.exec(trimmedEnd)
    if (sectionMatch !== null) {
      if (currentSection !== undefined) currentSection.end = i
      if (topLevelSteps.length > 0 && topLevelSteps[topLevelSteps.length - 1].end === -1) {
        topLevelSteps[topLevelSteps.length - 1].end = i
      }
      currentSection = { start: i, end: bodyLines.length, name: sectionMatch[1].trim() }
      sectionRanges.set(currentSection.name, currentSection)
      continue
    }
    if (currentSection !== undefined && checklistNames.has(currentSection.name) && CHECKLIST_ITEM_PATTERN.test(bodyLines[i])) {
      if (topLevelSteps.length > 0 && topLevelSteps[topLevelSteps.length - 1].end === -1) {
        topLevelSteps[topLevelSteps.length - 1].end = i
      }
      topLevelSteps.push({
        number: topLevelSteps.length + 1,
        isDone: !UNTICKED_ITEM_PATTERN.test(bodyLines[i]),
        section: currentSection.name,
        start: i,
        end: -1,
      })
    }
  }
  if (topLevelSteps.length > 0 && topLevelSteps[topLevelSteps.length - 1].end === -1) {
    topLevelSteps[topLevelSteps.length - 1].end = bodyLines.length
  }

  const docBytes = collectBytesInMarkdown(filePath, body)
  const stepBytes = new Map<number, Buffer[]>()
  for (const step of topLevelSteps) {
    stepBytes.set(step.number, collectBytesInMarkdown(filePath, bodyLines.slice(step.start, step.end).join('\n')))
  }

  interface PlannedInsertion {
    anchorEnd: number
    anchorStart: number
    indent: string
    line: string
    sourcePath: string
    bytes: Buffer
    step?: number
    section: string
  }

  const insertions: PlannedInsertion[] = []
  const skipped: Array<{ sourcePath: string; reason: string }> = []
  const problems: string[] = []

  for (const item of attachments) {
    const expanded = item.path.trim().replace(/^~(?=\/|$)/, homedir())
    const resolved = resolve(expanded)
    const stats = lstatSync(resolved, { throwIfNoEntry: false })
    if (stats === undefined || !stats.isFile() || stats.size === 0 || stats.size > MAX_ATTACHED_IMAGE_BYTES) {
      problems.push(`Screenshot is missing or not a readable regular image file: ${item.path}`)
      continue
    }
    if (!isImageName(resolved)) {
      problems.push(`${item.path} is not a supported image (${Object.keys(IMAGE_CONTENT_TYPES).join(', ')}).`)
      continue
    }
    const bytes = readFileOrNothing(resolved)
    if (bytes === undefined) {
      problems.push(`Could not read screenshot file: ${item.path}`)
      continue
    }
    const alt = (item.alt?.trim() || describeScreenshotLabel(resolved)).replace(/[\r\n[\]]+/g, ' ').replace(/\s+/g, ' ').trim()

    if (item.step !== undefined) {
      const targetStep = topLevelSteps.find(entry => entry.number === item.step)
      if (targetStep === undefined) {
        problems.push(`Step ${item.step} does not exist in this document.`)
        continue
      }
      const existing = stepBytes.get(targetStep.number) ?? []
      if (existing.some(buf => buf.equals(bytes))) {
        skipped.push({ sourcePath: resolved, reason: 'already attached to step' })
        continue
      }
      existing.push(bytes)
      stepBytes.set(targetStep.number, existing)
      docBytes.push(bytes)
      insertions.push({
        anchorStart: targetStep.start,
        anchorEnd: targetStep.end,
        indent: '  ',
        line: `  ![${alt}](${formatImageTarget(resolved)})`,
        sourcePath: resolved,
        bytes,
        step: targetStep.number,
        section: targetStep.section,
      })
      continue
    }

    if (docBytes.some(buf => buf.equals(bytes))) {
      skipped.push({ sourcePath: resolved, reason: 'already attached to document' })
      continue
    }

    const wantedSectionName = item.section ?? 'Checks'
    const targetSection = sectionRanges.get(wantedSectionName)
    const sectionBody =
      targetSection === undefined ? '' : bodyLines.slice(targetSection.start + 1, targetSection.end).join('\n').trim()
    if (targetSection !== undefined && sectionBody !== '' && sectionBody !== NOTHING_TO_RECORD) {
      docBytes.push(bytes)
      insertions.push({
        anchorStart: targetSection.start + 1,
        anchorEnd: targetSection.end,
        indent: '',
        line: `![${alt}](${formatImageTarget(resolved)})`,
        sourcePath: resolved,
        bytes,
        section: targetSection.name,
      })
      continue
    }

    const fallbackStep = [...topLevelSteps].reverse().find(entry => entry.isDone) ?? topLevelSteps.at(-1)
    if (fallbackStep === undefined) {
      skipped.push({ sourcePath: resolved, reason: `no ${wantedSectionName} section or step available` })
      continue
    }
    const existing = stepBytes.get(fallbackStep.number) ?? []
    if (existing.some(buf => buf.equals(bytes))) {
      skipped.push({ sourcePath: resolved, reason: 'already attached to step' })
      continue
    }
    existing.push(bytes)
    stepBytes.set(fallbackStep.number, existing)
    docBytes.push(bytes)
    insertions.push({
      anchorStart: fallbackStep.start,
      anchorEnd: fallbackStep.end,
      indent: '  ',
      line: `  ![${alt}](${formatImageTarget(resolved)})`,
      sourcePath: resolved,
      bytes,
      step: fallbackStep.number,
      section: fallbackStep.section,
    })
  }

  if (insertions.length === 0) {
    return { attached: [], skipped, problems }
  }

  const groupedByAnchor = new Map<number, { anchorStart: number; items: PlannedInsertion[] }>()
  for (const ins of insertions) {
    const group = groupedByAnchor.get(ins.anchorEnd)
    if (group === undefined) {
      groupedByAnchor.set(ins.anchorEnd, { anchorStart: ins.anchorStart, items: [ins] })
    } else {
      group.items.push(ins)
    }
  }

  const sortedAnchors = [...groupedByAnchor.entries()].sort(([a], [b]) => b - a)
  const nextBodyLines = [...bodyLines]
  for (const [anchorEnd, { anchorStart, items }] of sortedAnchors) {
    let lastNonEmpty = anchorEnd - 1
    while (lastNonEmpty >= anchorStart && nextBodyLines[lastNonEmpty].trim() === '') {
      lastNonEmpty -= 1
    }
    const insertAt = Math.max(anchorStart, lastNonEmpty + 1)
    const prevLine = lastNonEmpty >= anchorStart ? nextBodyLines[lastNonEmpty] : ''
    const isPrevImage = /^\s*(?:[-*+]\s+)?!\[/.test(prevLine)
    const toInsert = [...(isPrevImage ? [] : ['']), ...items.map(entry => entry.line)]
    nextBodyLines.splice(insertAt, 0, ...toInsert)
  }

  writeFileAtomic(filePath, frontMatter + nextBodyLines.join('\n'))
  invalidateDocumentCache(filePath)
  finishCheckedFile(layout, filePath)

  const finalText = readFileSync(filePath, 'utf8').replace(/\r/g, '')
  const docId = basename(filePath, '.md')
  const savedRefs = listSavedImages({ id: docId, path: filePath }, splitFrontMatter(finalText).body)
  const savedWithBytes = savedRefs.map(ref => ({ ref, bytes: readFileOrNothing(ref.path) }))

  const attached: AttachedScreenshotEntry[] = insertions.map(ins => {
    const matched = savedWithBytes.find(entry => entry.bytes !== undefined && entry.bytes.equals(ins.bytes))
    return {
      sourcePath: ins.sourcePath,
      savedPath: matched?.ref.path ?? ins.sourcePath,
      target: matched?.ref.target ?? ins.sourcePath,
      ...(ins.step === undefined ? {} : { step: ins.step }),
      section: ins.section,
    }
  })

  return { attached, skipped, problems }
}

export interface PlanDraftLike {
  token: string
  reserve: (idBase: string) => string
  publish: (path: string, content: string) => void
}

export interface SaveOptions {
  isCheckoutKept?: boolean
  belongsTo?: string
}

export interface SaveResult {
  problems: string[]
  warnings?: string[]
  path?: string
  project?: string
  id?: string
  replacedPath?: string
}

const folderForNew = ({
  layout,
  project,
  sections,
  owner,
  ownerName,
  replaced,
  checkout,
}: {
  layout: Layout
  project: string
  sections: ParsedSection[]
  owner: string
  ownerName: string | undefined
  replaced: StoredDocument | undefined
  checkout: { branch: string; main_folder?: string }
}): string => {
  const kinds = allKinds()

  if (ownerName !== undefined) {
    return (
      (replaced === undefined ? undefined : homeDirOfOwnerFile(replaced.path)) ??
      join(workdeskRootDir(), folderNameOf(layout), ownerName)
    )
  }
  const document = {
    kind: layout.kind,
    project,
    id: 'new',
    fields: { ...checkout, ...(owner === 'none' ? {} : { belongs_to: owner }) },
    repositories: repositoriesNamedIn(sections, layout.sections),
  }

  return dirname(createPlacer(listDocuments(), { ...kinds, [layout.kind]: { ...kinds[layout.kind], ...layout } }).pathOf(document))
}

export const saveDocument = (
  layout: Layout,
  markdown: string,
  replacedIdOrFile?: string,
  draft?: PlanDraftLike,
  { isCheckoutKept = false, belongsTo }: SaveOptions = {},
): SaveResult => {
  const rawBody = numberSteps(layout, normalizeMarkdown(markdown))
  const initialParsed = parseDocument(rawBody)
  const project = layout.filedUnder ?? resolveProjectName()
  const projectNames = knownMultiSegmentProjectNames(undefined, {
    extraNames: [project, ...repositoriesNamedIn(initialParsed.sections, layout.sections)],
  })
  const body = normalizeProjectNamesInMarkdown(layout, rawBody, projectNames).markdown
  const parsed = body === rawBody ? initialParsed : parseDocument(body)
  const replacedId = replacedIdOrFile === undefined ? undefined : basename(replacedIdOrFile, '.md')
  const replaced = replacedId === undefined ? undefined : readDocument(layout.kind, project, replacedId)
  const images = collectImages(
    body,
    [
      ...(replaced === undefined ? [] : [dirname(replaced.path)]),
      join(workdeskRootDir(), PROJECTS_FOLDER_NAME, project, folderNameOf(layout)),
      ...(allKinds()[layout.kind]?.legacyDirs() ?? []).map(legacyDir => join(legacyDir, project)),
      process.cwd(),
    ],
    undefined,
  )
  const keptFields = isCheckoutKept ? replaced?.fields : undefined
  const missingFiles = findMissingFiles(layout, parsed.sections, keptFields)
  const problems = [
    ...findLayoutProblems(layout, parsed),
    ...findBacktickedReferenceProblems(parsed.sections, project),
    ...images.problems,
    ...findCitedImageProblems(layout, parsed.sections, images.shownPictures),
    ...describeMissingFileProblems(missingFiles),
    ...findMissingNpmScripts(layout, parsed.sections),
    ...(replacedId !== undefined && replaced === undefined
      ? [`--replaces names no ${layout.kind} saved for ${project}: ${replacedId}. Give the whole id, which is the name of its file without .md`]
      : []),
  ]

  if (problems.length > 0) {
    return { problems }
  }

  const { createdAt, fileTimestamp } = describeMoment(new Date())
  const { branch = 'none', commit = 'none', cwd, repo, main_folder: mainFolder } = keptFields ?? describeCheckout(layout)
  const owner = belongsTo ?? replaced?.fields.belongs_to ?? 'none'
  storeLayout(layout, writeFileAtomic)
  const ownerName =
    layout.hasRawFolder !== true ? undefined : replaced === undefined ? chooseOwnerName(layout, parsed.title ?? '') : ownerNameOf(replaced)
  const folderDir = folderForNew({
    layout,
    project,
    sections: parsed.sections,
    owner,
    ownerName,
    replaced,
    checkout: { branch, main_folder: mainFolder },
  })
  const frontMatterFor = (id: string): string => [
    '---',
    `title: ${JSON.stringify(parsed.title)}`,
    `kind: ${layout.kind}`,
    `id: ${id}`,
    `project: ${project}`,
    `branch: ${branch}`,
    `commit: ${commit}`,
    `created: ${createdAt}`,
    ...(cwd === undefined ? [] : [`cwd: ${cwd}`]),
    ...(repo === undefined ? [] : [`repo: ${repo}`]),
    ...(mainFolder === undefined ? [] : [`main_folder: ${mainFolder}`]),
    ...(owner === 'none' ? [] : [`belongs_to: ${owner}`]),
    ...(ownerName === undefined ? [] : [`raw_folder: ${ownerName}`]),
    ...(replaced === undefined ? [] : [`replaces: ${replaced.id}`]),
    ...(draft === undefined ? [] : [`plan_draft: ${draft.token}`]),
    '---',
  ].join('\n')

  mkdirSync(folderDir, { recursive: true })
  const idBase = `${fileTimestamp}-${slugify(parsed.title ?? '', layout.kind)}`
  const fileTextFor = (id: string): string => `${frontMatterFor(id)}\n\n${images.linkFrom(id)}`
  let path: string
  if (draft === undefined) {
    path = writeToUnusedPath(join(folderDir, idBase), fileTextFor)
  } else {
    const id = draft.reserve(idBase)
    path = join(folderDir, `${id}.md`)
    draft.publish(path, fileTextFor(id))
  }
  writeImages(imagesDirOf(path), images.newImages)

  return {
    problems,
    warnings: describeUncheckedFiles(missingFiles),
    path,
    project,
    id: basename(path, '.md'),
    replacedPath: replaced?.path,
  }
}

export const knownMultiSegmentProjectNames = (
  documents: ListedDocument[] = listDocuments(),
  options: ProjectNameCollectionOptions = {},
): string[] => collectMultiSegmentProjectNames(documents, options)

export const tidyDocuments = (
  layout: Layout,
  options: { projectNames?: string[]; documents?: ListedDocument[] } = {},
): TidyResult[] =>
  tidyDocumentsWithDeps(layout, options, {
    bodyRevisionOf,
    findReferencedDocument,
    invalidateDocumentCache,
    listDocuments: () => listDocuments(),
    defaultProjectNames: documents => knownMultiSegmentProjectNames(documents as ListedDocument[]),
  })

export const documentProgress = (
  document: Pick<DocumentRecord, 'kind' | 'sections'>,
  kinds: Record<string, Layout> = allKinds(),
): Progress | undefined => {
  const checklistNames = new Set(
    (kinds[document.kind]?.sections ?? []).filter(section => section.isChecklist).map(section => section.name),
  )
  const counts = document.sections
    .filter(section => checklistNames.has(section.name) && section.body !== NOTHING_TO_RECORD)
    .map(section => progressOf(section.body))
  const done = counts.reduce((sum, item) => sum + item.done, 0)
  const total = counts.reduce((sum, item) => sum + item.total, 0)

  return total === 0 ? undefined : { done, total }
}

export const setTaskDone = (
  kind: string,
  project: string,
  id: string,
  { sectionNumber, taskNumber, isDone }: { sectionNumber: number; taskNumber: number; isDone: boolean },
): StoredDocument | undefined => {
  const document = readDocument(kind, project, id)

  if (document === undefined) {
    return undefined
  }

  const fileText = readFileSync(document.path, 'utf8')
  const lines = fileText.split('\n')
  const bodyStart = (RAW_FRONT_MATTER_PATTERN.exec(fileText)?.[0] ?? '').length
  const fences = createFenceTracker()
  let lineStart = 0
  let currentSectionNumber = -1
  let currentTaskNumber = 0

  for (const [position, line] of lines.entries()) {
    const isInBody = lineStart >= bodyStart
    lineStart += line.length + 1

    if (!isInBody) {
      continue
    }
    const { isFenceLine, isInFence } = fences.step(line.trimEnd())
    if (isFenceLine || isInFence) {
      continue
    }
    if (SECTION_LINE_PATTERN.test(line.trimEnd())) {
      currentSectionNumber += 1
      currentTaskNumber = 0
      continue
    }
    if (currentSectionNumber !== sectionNumber || !TASK_LINE_PATTERN.test(line)) {
      continue
    }
    if (currentTaskNumber === taskNumber) {
      const wantedMark = isDone ? 'x' : ' '
      const match = TASK_LINE_PATTERN.exec(line)
      const currentMark = match?.[2]

      if ((currentMark !== ' ') !== isDone) {
        lines[position] = line.replace(TASK_LINE_PATTERN, `$1${wantedMark}$3`)
        writeFileAtomic(document.path, lines.join('\n'))
        invalidateDocumentCache(document.path)
      }

      return readDocument(kind, project, id)
    }
    currentTaskNumber += 1
  }

  return undefined
}

export type SetStepsDoneResult =
  | { document: StoredDocument; changed: number[]; warnings: string[] }
  | { error: string }

export const setStepsDone = (
  kind: string,
  project: string,
  id: string,
  stepNumbers: number[],
  isDone: boolean,
  kinds: Record<string, Layout> = allKinds(),
  options: { force?: boolean } = {},
): SetStepsDoneResult => {
  const document = readDocument(kind, project, id, kinds)

  if (document === undefined) {
    return { error: `Document not found: #${kind}:${id}` }
  }

  const checklistNames = new Set(
    (kinds[kind]?.sections ?? []).filter(section => section.isChecklist).map(section => section.name),
  )

  if (checklistNames.size === 0) {
    return { error: `${kind} has no checklist section.` }
  }

  const fileText = readFileSync(document.path, 'utf8')
  const lines = fileText.split('\n')
  const bodyStart = (RAW_FRONT_MATTER_PATTERN.exec(fileText)?.[0] ?? '').length
  const fences = createFenceTracker()
  const topLevelSteps: Array<{ number: number; lineIndex: number; endIndex: number }> = []
  let lineStart = 0
  let inChecklistSection = false

  for (const [position, line] of lines.entries()) {
    const isInBody = lineStart >= bodyStart
    lineStart += line.length + 1

    if (!isInBody) {
      continue
    }
    const trimmedEnd = line.trimEnd()
    const { isFenceLine, isInFence } = fences.step(trimmedEnd)
    if (isFenceLine || isInFence) {
      continue
    }
    const sectionMatch = SECTION_LINE_PATTERN.exec(trimmedEnd)
    if (sectionMatch !== null) {
      if (topLevelSteps.length > 0 && topLevelSteps[topLevelSteps.length - 1].endIndex === -1) {
        topLevelSteps[topLevelSteps.length - 1].endIndex = position
      }
      inChecklistSection = checklistNames.has(sectionMatch[1].trim())
      continue
    }
    if (inChecklistSection && CHECKLIST_ITEM_PATTERN.test(line)) {
      if (topLevelSteps.length > 0 && topLevelSteps[topLevelSteps.length - 1].endIndex === -1) {
        topLevelSteps[topLevelSteps.length - 1].endIndex = position
      }
      topLevelSteps.push({ number: topLevelSteps.length + 1, lineIndex: position, endIndex: -1 })
    }
  }
  if (topLevelSteps.length > 0 && topLevelSteps[topLevelSteps.length - 1].endIndex === -1) {
    topLevelSteps[topLevelSteps.length - 1].endIndex = lines.length
  }

  const uniqueSteps = [...new Set(stepNumbers)]
  for (const stepNumber of uniqueSteps) {
    if (stepNumber < 1 || stepNumber > topLevelSteps.length) {
      return {
        error: `Step ${stepNumber} does not exist (this document has ${topLevelSteps.length} step${topLevelSteps.length === 1 ? '' : 's'}).`,
      }
    }
  }

  if (isDone && !options.force) {
    const stepSet = new Set(uniqueSteps)
    const checklistSections = document.sections.filter(section => checklistNames.has(section.name))
    const doneSteps = new Set<number>()
    const dependenciesByStep: Record<number, number[]> = {}
    let offset = 0
    for (const section of checklistSections) {
      const parsedSteps = stepsOf(section)
      const deps = stepDependenciesOf(section)
      for (const step of parsedSteps) {
        if (step.isDone) doneSteps.add(offset + step.number)
      }
      for (const [stepKey, needed] of Object.entries(deps)) {
        dependenciesByStep[offset + Number(stepKey)] = needed.map(n => offset + n)
      }
      offset += parsedSteps.length
    }
    for (const stepNumber of uniqueSteps) {
      const unmet = (dependenciesByStep[stepNumber] ?? []).filter(
        dep => !doneSteps.has(dep) && !stepSet.has(dep),
      )
      if (unmet.length > 0) {
        return {
          error: `Cannot tick step ${stepNumber} before prerequisite step${unmet.length === 1 ? '' : 's'} ${unmet.join(', ')} ${unmet.length === 1 ? 'is' : 'are'} ticked (use --force to override).`,
        }
      }
    }
  }

  const wantedMark = isDone ? 'x' : ' '
  const changed: number[] = []
  const warnings: string[] = []

  for (const stepNumber of uniqueSteps) {
    const step = topLevelSteps[stepNumber - 1]
    const line = lines[step.lineIndex]
    const match = TASK_LINE_PATTERN.exec(line)
    const currentMark = match?.[2]

    if (currentMark !== undefined && (currentMark !== ' ') !== isDone) {
      lines[step.lineIndex] = line.replace(TASK_LINE_PATTERN, `$1${wantedMark}$3`)
      changed.push(stepNumber)
    }

    if (isDone) {
      const subFences = createFenceTracker()
      let untickedSubtasks = 0
      for (let i = step.lineIndex + 1; i < step.endIndex; i += 1) {
        const subLine = lines[i]
        const { isFenceLine, isInFence } = subFences.step(subLine.trimEnd())
        if (isFenceLine || isInFence) {
          continue
        }
        if (/^\s+[-*+]\s+\[ \]\s/.test(subLine)) {
          untickedSubtasks += 1
        }
      }
      if (untickedSubtasks > 0) {
        warnings.push(`Step ${stepNumber} still has ${untickedSubtasks} unticked subtask${untickedSubtasks === 1 ? '' : 's'}.`)
      }
    }
  }

  if (changed.length > 0) {
    writeFileAtomic(document.path, lines.join('\n'))
    invalidateDocumentCache(document.path)
  }

  return {
    document: readDocument(kind, project, id, kinds) ?? document,
    changed,
    warnings,
  }
}

export const setFrontMatterFields = (
  path: string,
  updates: Record<string, string | undefined>,
  expectedRevision?: string,
): void => {
  requireRevision(path, expectedRevision)
  const fileText = readFileSync(path, 'utf8').replace(/\r/g, '')
  const [frontMatter, fieldLines] = FRONT_MATTER_PATTERN.exec(fileText) ?? ['']
  const keptLines = (fieldLines?.split('\n') ?? []).filter(
    line => !Object.keys(updates).some(name => line.startsWith(`${name}: `)),
  )
  const lines = [
    ...keptLines,
    ...Object.entries(updates).flatMap(([name, value]) => (value === undefined ? [] : [`${name}: ${value}`])),
  ]
  const newFrontMatter = lines.length === 0 ? '' : `${['---', ...lines, '---'].join('\n')}\n`

  writeFileAtomic(path, newFrontMatter + fileText.slice(frontMatter.length), expectedRevision)
  invalidateDocumentCache(path)
}

export const setFrontMatterField = (path: string, name: string, value: string | undefined): void =>
  setFrontMatterFields(path, { [name]: value })

export const replaceDocumentBody = (path: string, newBody: string): void => {
  const fileText = readFileSync(path, 'utf8').replace(/\r/g, '')
  const { fields, body } = splitFrontMatter(fileText)
  const frontMatter = fileText.slice(0, fileText.length - body.length)

  writeFileAtomic(
    path,
    (fields.verified_revision === bodyRevisionOf(body)
      ? frontMatter.replace(/^verified_revision: .*$/m, `verified_revision: ${bodyRevisionOf(newBody)}`)
      : frontMatter) + newBody,
  )
  invalidateDocumentCache(path)
}

export const setArchived = (
  kind: string,
  project: string,
  id: string,
  isArchived: boolean,
): StoredDocument | undefined => {
  const document = readDocument(kind, project, id)

  if (document === undefined || document.isArchived === isArchived) {
    return document
  }
  setFrontMatterField(document.path, 'archived', isArchived ? describeMoment(new Date()).createdAt : undefined)

  return readDocument(kind, project, id)
}

const readForChecking = (layout: Layout, filePath: string) => {
  const fileText = readFileSync(filePath, 'utf8').replace(/\r/g, '')
  const { fields, body: writtenBody } = splitFrontMatter(fileText)
  const numberedBody = numberSteps(layout, writtenBody)
  const repositories = repositoriesNamedIn(parseDocument(numberedBody).sections, layout.sections)
  const extraNames = [
    ...(fields.project !== undefined && isSafeName(fields.project) ? [fields.project] : []),
    ...repositories,
  ]
  const projectNames = knownMultiSegmentProjectNames(undefined, {
    extraNames,
    extraCwds: fields.cwd === undefined ? [] : [fields.cwd],
  })
  const body = normalizeProjectNamesInMarkdown(layout, numberedBody, projectNames).markdown

  return {
    fields,
    writtenBody,
    body,
    isBodyChanged: body !== writtenBody,
    frontMatter: fileText.slice(0, fileText.length - writtenBody.length),
    images: collectImages(body, [dirname(resolve(filePath))], imagesDirOf(resolve(filePath))),
  }
}

export const finishCheckedFile = (layout: Layout, filePath: string): void => {
  const { fields, writtenBody, body, frontMatter, images, isBodyChanged } = readForChecking(layout, filePath)
  const { title } = parseDocument(body)
  const isRenamed = fields.title !== undefined && fields.title !== title

  if (images.newImages.length > 0 || isBodyChanged || isRenamed) {
    const nextBody = images.linkFrom(basename(filePath, '.md'))
    const titledFrontMatter = isRenamed
      ? frontMatter.replace(/^title: .*$/m, () => `title: ${JSON.stringify(title)}`)
      : frontMatter
    const nextFrontMatter =
      images.newImages.length === 0 && fields.verified_revision === bodyRevisionOf(writtenBody)
        ? titledFrontMatter.replace(/^verified_revision: .*$/m, `verified_revision: ${bodyRevisionOf(nextBody)}`)
        : titledFrontMatter

    writeImages(imagesDirOf(filePath), images.newImages)
    writeFileSync(filePath, nextFrontMatter + nextBody)
    invalidateDocumentCache(filePath)
  }
}

const findMissingFilesInFile = (
  layout: Layout,
  { sections }: { sections: ParsedSection[] },
  fields: FrontMatterFields,
  project: string,
): MissingFile[] => (project === resolveProjectName() ? findMissingFiles(layout, sections, fields) : [])

const projectOfFile = ({ filedUnder }: Layout, filePath: string, fields: FrontMatterFields): string =>
  fields.project ?? filedUnder ?? basename(dirname(resolve(filePath)))

export const findProblemsInFile = (layout: Layout, filePath: string): string[] => {
  const { fields, body, images } = readForChecking(layout, filePath)
  const parsed = parseDocument(body)
  const project = projectOfFile(layout, filePath, fields)

  return [
    ...findLayoutProblems(layout, parsed),
    ...findBacktickedReferenceProblems(parsed.sections, project),
    ...images.problems,
    ...findCitedImageProblems(layout, parsed.sections, images.shownPictures),
    ...describeMissingFileProblems(findMissingFilesInFile(layout, parsed, fields, project)),
    ...(project === resolveProjectName() ? findMissingNpmScripts(layout, parsed.sections) : []),
  ]
}

export const findWarningsInFile = (layout: Layout, filePath: string): string[] => {
  const { fields, body } = readForChecking(layout, filePath)
  const project = projectOfFile(layout, filePath, fields)

  return describeUncheckedFiles(findMissingFilesInFile(layout, parseDocument(body), fields, project))
}

const sectionNamesOf = (layout: Layout): string[] => (layout.sections ?? []).map(section => section.name)

export const findKindByHeadings = (
  sections: ParsedSection[],
  folderKind: string | undefined,
  kinds: Record<string, RegisteredKind>,
): string | undefined => {
  const names = sections.map(section => section.name)
  const fits = (kind: string): boolean => {
    const wanted = sectionNamesOf(kinds[kind])

    return wanted.length > 0 && wanted.length === names.length && wanted.every(name => names.includes(name))
  }

  if (names.length === 0 || (folderKind !== undefined && fits(folderKind))) {
    return folderKind
  }
  const fitting = Object.keys(kinds).filter(fits)

  return fitting.length === 1 ? fitting[0] : folderKind
}

export const hasOwnDetails = ({ title, project, created, kind }: FrontMatterFields): boolean =>
  title !== undefined && isSafeName(project ?? '') && (created !== undefined || kind !== undefined)

interface ParsedFileEntry {
  mark: string
  fields: FrontMatterFields
  body: string
  parsed: ReturnType<typeof parseDocument>
  documents: Map<string, StoredDocument>
}

const parsedFiles = new Map<string, ParsedFileEntry>()

const readParsedFile = (path: string): ParsedFileEntry | undefined => {
  const stats = statSync(path, { throwIfNoEntry: false, bigint: true })

  if (stats === undefined || !stats.isFile()) {
    parsedFiles.delete(path)
    return undefined
  }
  const mark = [stats.mtimeNs, stats.ctimeNs, stats.size, stats.ino].join(' ')
  const known = parsedFiles.get(path)

  if (known?.mark === mark) {
    return known
  }
  const { fields, body } = splitFrontMatter(readFileSync(path, 'utf8').replace(/\r/g, ''))
  const file: ParsedFileEntry = { mark, fields, body, parsed: parseDocument(body), documents: new Map() }

  parsedFiles.set(path, file)

  return file
}

export const readDocumentAt = (
  file: DocumentFileEntry,
  kinds: Record<string, RegisteredKind> = allKinds(),
): StoredDocument | undefined => {
  const { path, place, folderKind, folderProject, isOwner = false } = file
  const id = basename(path, '.md')
  const read = isSafeName(id) ? readParsedFile(path) : undefined

  if (read === undefined) {
    return undefined
  }
  const { fields, body, parsed } = read
  const isDetailed = hasOwnDetails(fields)
  const kind = isKind(fields.kind, kinds) ? fields.kind : findKindByHeadings(parsed.sections, folderKind, kinds)

  if (kind === undefined || ((place === 'raw' || place === 'stray') && !isDetailed)) {
    return undefined
  }
  const { filedUnder } = kinds[kind]
  const project = filedUnder ?? (isSafeName(fields.project ?? '') ? fields.project : isOwner ? undefined : folderProject)

  if (project === undefined) {
    return undefined
  }
  const isShared = isOwner && folderKind !== undefined && isInSharedFolder(file, fields, kinds[folderKind].filedUnder)
  const location: DocumentLocation = isShared
    ? { place: 'legacy', folderKind, folderProject }
    : { place, folderKind, folderProject, homeDir: file.homeDir, isHistory: file.isHistory === true }
  const key = JSON.stringify([kind, project, location])
  const known = read.documents.get(key)

  if (known !== undefined) {
    return known
  }
  const document: StoredDocument = {
    kind,
    project,
    id,
    path,
    location,
    fields,
    body,
    bodyRevision: bodyRevisionOf(body),
    title: parsed.title ?? fields.title ?? id,
    replaces: canReplace(fields.replaces, id) ? fields.replaces : undefined,
    isArchived: fields.archived !== undefined,
    sections: parsed.sections,
  }

  read.documents.set(key, document)

  return document
}

const PLACES_IN_ORDER = ['home', 'legacy', 'stray', 'raw']
const byPlace = (one: StoredDocument, other: StoredDocument): number =>
  PLACES_IN_ORDER.indexOf(one.location.place) - PLACES_IN_ORDER.indexOf(other.location.place) ||
  Number(one.location.isHistory === true) - Number(other.location.isHistory === true) ||
  one.path.localeCompare(other.path)

const isRawSourceOf = (documents: StoredDocument[]): ((document: StoredDocument) => boolean) => {
  const sums = new Set(documents.flatMap(({ fields }) => fields.raw_sum ?? []))

  return ({ path }) => sums.has(createHash('sha256').update(readFileSync(path)).digest('hex'))
}

export interface StoreSnapshot {
  documents: StoredDocument[]
  copies: Array<{ document: StoredDocument; sameAs: StoredDocument }>
  unsorted: DocumentFileEntry[]
}

export const readStore = (kinds: Record<string, RegisteredKind> = allKinds()): StoreSnapshot => {
  const files = listDocumentFiles(kinds)
  const read = files.map(file => ({ file, document: readDocumentAt(file, kinds) }))
  const answers = readAnswers()
  const isRawSource = isRawSourceOf(read.flatMap(({ document }) => document ?? []))
  const found = read
    .flatMap(({ document }) => document ?? [])
    .filter(
      document =>
        document.location.place !== 'raw' || (!isRawAnswer(answerFor(answers, document.path)) && !isRawSource(document)),
    )
    .sort(byPlace)
  const byKey = new Map<string, StoredDocument>()
  const copies: Array<{ document: StoredDocument; sameAs: StoredDocument }> = []

  for (const document of found) {
    const key = versionKeyOf(document.kind, document.project, document.id)
    const existing = byKey.get(key)

    if (existing !== undefined) {
      copies.push({ document, sameAs: existing })
    } else {
      byKey.set(key, document)
    }
  }

  return {
    documents: [...byKey.values()],
    copies,
    unsorted: read.filter(({ file, document }) => document === undefined && file.place !== 'raw').map(({ file }) => file),
  }
}

export const invalidateDocumentCache = (path?: string): void => {
  if (path === undefined) {
    parsedFiles.clear()
  } else {
    parsedFiles.delete(path)
  }
}

const findDocumentsWithId = (kind: string, id: string, kinds: Record<string, RegisteredKind>): StoredDocument[] =>
  listDocumentFiles(kinds)
    .filter(({ path }) => basename(path, '.md') === id)
    .flatMap(file => readDocumentAt(file, kinds) ?? [])
    .filter(document => document.kind === kind)
    .sort(byPlace)

export const readDocument = (
  kind: string,
  project: string,
  id: string,
  kinds: Record<string, Layout> = allKinds(),
): StoredDocument | undefined => {
  const registered = kinds as Record<string, RegisteredKind>
  if (!isKind(kind, registered) || !isSafeName(project) || !isSafeName(id)) {
    return undefined
  }
  const isWanted = (document: StoredDocument | undefined): boolean =>
    document?.kind === kind && document.project === project

  for (const file of usualFilesOf(kind, project, id, registered)) {
    const document = existsSync(file.path) ? readDocumentAt(file, registered) : undefined

    if (isWanted(document)) {
      return document
    }
  }

  return findDocumentsWithId(kind, id, registered).find(isWanted)
}

export const findReferencedDocument = (
  kind: string,
  project: string,
  id: string,
  kinds: Record<string, Layout> = allKinds(),
): StoredDocument | undefined => {
  const registered = kinds as Record<string, RegisteredKind>
  if (!isKind(kind, registered) || !isSafeName(project) || !isSafeName(id)) {
    return undefined
  }
  const found = findDocumentsWithId(kind, id, registered)
  const inSameProject = found.find(document => document.project === project)

  return inSameProject ?? (new Set(found.map(document => document.project)).size === 1 ? found[0] : undefined)
}

const versionKeyOf = (kind: string, project: string, id: string): string => [kind, project, id].join('/')

export const isActive = ({
  replacedBy,
  isArchived,
}: {
  replacedBy?: string
  isArchived?: boolean
}): boolean => replacedBy === undefined && !isArchived

const isOfProject = (
  { project, repositories = [] }: { project: string; repositories?: string[] },
  name: string,
): boolean => project === name || repositories.includes(name)

export const splitByProject = <T extends { kind: string; id: string; path: string; project: string; repositories?: string[] }>(
  documents: T[],
  project: string,
): { ofProject: T[]; ofEveryProject: T[] } => {
  const kinds = allKinds()
  const momentOf = ({ kind, id, path }: Pick<T, 'kind' | 'id' | 'path'>): string =>
    kinds[kind].filedUnder === undefined ? id : describeMoment(statSync(path).mtime).fileTimestamp
  const newestFirst = documents
    .map(document => ({ document, moment: momentOf(document) }))
    .sort((earlier, later) => later.moment.localeCompare(earlier.moment))
    .map(({ document }) => document)

  return {
    ofProject: newestFirst.filter(document => isOfProject(document, project)),
    ofEveryProject: newestFirst.filter(document => !isOfProject(document, project)),
  }
}

const findDroppedCycleEdges = (documents: ListedDocument[]): Set<string> => {
  const byKey = new Map(documents.map(doc => [versionKeyOf(doc.kind, doc.project, doc.id), doc]))
  const visited = new Set<string>()
  const dropped = new Set<string>()

  for (const [startKey] of byKey) {
    if (visited.has(startKey)) {
      continue
    }
    const path: Array<{ key: string; doc: ListedDocument }> = []
    const pathIndex = new Map<string, number>()
    let currentKey: string | undefined = startKey

    while (currentKey !== undefined && !visited.has(currentKey)) {
      if (pathIndex.has(currentKey)) {
        const startIdx = pathIndex.get(currentKey) ?? 0
        const cycle = path.slice(startIdx)
        let maxIndex = 0

        for (let i = 1; i < cycle.length; i += 1) {
          if (cycle[i].doc.id.localeCompare(cycle[maxIndex].doc.id) > 0) {
            maxIndex = i
          }
        }

        const predIndex = (maxIndex - 1 + cycle.length) % cycle.length
        dropped.add(cycle[predIndex].key)
        break
      }

      const currentDoc = byKey.get(currentKey)

      if (currentDoc === undefined) {
        break
      }
      pathIndex.set(currentKey, path.length)
      path.push({ key: currentKey, doc: currentDoc })
      currentKey =
        currentDoc.replaces === undefined
          ? undefined
          : versionKeyOf(currentDoc.kind, currentDoc.project, currentDoc.replaces)
    }

    for (const { key } of path) {
      visited.add(key)
    }
  }

  return dropped
}

export const listDocuments = ({
  kind,
  project,
  store,
}: { kind?: string; project?: string; store?: StoreSnapshot } = {}): ListedDocument[] => {
  const kinds = allKinds()
  const isForEveryProject = (listedKind: string): boolean => kinds[listedKind].filedUnder !== undefined
  const belongsToProject = (document: { kind: string; project: string; repositories: string[] }): boolean =>
    project === undefined || isForEveryProject(document.kind) || isOfProject(document, project)
  const rawDocuments: ListedDocument[] = (store ?? readStore(kinds)).documents
    .filter(document => kind === undefined || document.kind === kind)
    .map(document => ({
      ...document,
      repositories: repositoriesNamedIn(document.sections, kinds[document.kind].sections),
      replacedBy: undefined,
    }))
    .sort((earlier, later) => later.id.localeCompare(earlier.id))
  const droppedCycleEdges = findDroppedCycleEdges(rawDocuments)
  const documents =
    droppedCycleEdges.size === 0
      ? rawDocuments
      : rawDocuments.map(document =>
          droppedCycleEdges.has(versionKeyOf(document.kind, document.project, document.id))
            ? { ...document, replaces: undefined }
            : document,
        )
  const newestReplacement = new Map(
    documents
      .slice()
      .reverse()
      .flatMap(document =>
        document.replaces === undefined
          ? []
          : [[versionKeyOf(document.kind, document.project, document.replaces), document.id] as const],
      ),
  )

  return documents.filter(belongsToProject).map(document => ({
    ...document,
    replacedBy: newestReplacement.get(versionKeyOf(document.kind, document.project, document.id)),
  }))
}

interface ProjectedStep {
  number: number
  isDone: boolean
  rawLine: string
  lines: string[]
}

const formatCompactStepSummary = (step: ProjectedStep, dependencies: Record<number, number[]>): string => {
  const mark = step.isDone ? 'x' : ' '
  const title = step.rawLine.replace(CHECKLIST_ITEM_PATTERN, '').replace(TASK_NUMBER_PATTERN, '').trim()
  const deps = dependencies[step.number] ?? []
  const hasDependsOn = /\bdepends on:/i.test(title)
  const depsSuffix =
    deps.length > 0 && !hasDependsOn
      ? ` (Depends on: ${deps.map(needed => `step ${needed}`).join(', ')})`
      : ''

  return `- [${mark}] ${step.number}. ${title}${depsSuffix}`
}

const projectChecklistSectionLines = (
  sectionRawLines: string[],
  parsedSection: Pick<ParsedSection, 'contentLines'>,
  stepNumber: number,
): { error?: string; lines?: string[] } => {
  const fences = createFenceTracker()
  const preambleLines: string[] = []
  const steps: ProjectedStep[] = []

  for (const rawLine of sectionRawLines) {
    const line = rawLine.trimEnd()
    const { isFenceLine, isInFence } = fences.step(line)

    if (!isFenceLine && !isInFence && CHECKLIST_ITEM_PATTERN.test(line)) {
      steps.push({
        number: steps.length + 1,
        isDone: !UNTICKED_ITEM_PATTERN.test(line),
        rawLine: line,
        lines: [line],
      })
    } else if (steps.length === 0) {
      preambleLines.push(line)
    } else {
      steps[steps.length - 1].lines.push(line)
    }
  }

  if (stepNumber < 1 || stepNumber > steps.length) {
    return {
      error: `Step ${stepNumber} does not exist (this section has ${steps.length} step${steps.length === 1 ? '' : 's'}).`,
    }
  }

  const dependencies = stepDependenciesOf(parsedSection)
  const includedSteps = new Set([stepNumber])
  const queue = [stepNumber]

  while (queue.length > 0) {
    const current = queue.shift()
    if (current === undefined) {
      continue
    }

    for (const needed of dependencies[current] ?? []) {
      if (!includedSteps.has(needed) && needed >= 1 && needed <= steps.length) {
        includedSteps.add(needed)
        queue.push(needed)
      }
    }
  }

  const projectedStepLines: string[] = []

  for (const step of steps) {
    if (includedSteps.has(step.number)) {
      const trimmed = [...step.lines]

      while (trimmed.length > 1 && trimmed[trimmed.length - 1] === '') {
        trimmed.pop()
      }
      projectedStepLines.push(...trimmed)
    } else {
      projectedStepLines.push(formatCompactStepSummary(step, dependencies))
    }
  }

  const hasTrailingBlank = sectionRawLines.length > 0 && sectionRawLines[sectionRawLines.length - 1].trimEnd() === ''

  return {
    lines: [...preambleLines, ...projectedStepLines, ...(hasTrailingBlank ? [''] : [])],
  }
}

export const firstUntickedStepOf = (
  document: Pick<DocumentRecord, 'sections'>,
  layout: Layout | undefined,
): number | undefined => {
  const numberedNames = new Set((layout?.sections ?? []).filter(isNumberedChecklist).map(section => section.name))
  for (const section of document.sections) {
    if (!numberedNames.has(section.name)) continue
    const first = stepsOf(section).find(step => !step.isDone)
    if (first !== undefined) return first.number
  }
  return undefined
}

export const projectDocumentStep = (
  fileText: string,
  layout: Layout | undefined,
  document: Pick<DocumentRecord, 'kind' | 'id' | 'sections'>,
  stepNumber: number,
): { error?: string; text?: string } => {
  const numberedNames = new Set((layout?.sections ?? []).filter(isNumberedChecklist).map(section => section.name))

  if (numberedNames.size === 0) {
    return { error: `${document.kind} has no numbered checklist steps.` }
  }

  const normalized = fileText.replace(/\r/g, '')
  const [frontMatter = ''] = FRONT_MATTER_PATTERN.exec(normalized) ?? ['']
  const body = normalized.slice(frontMatter.length)
  const lines = body.split('\n')
  const fences = createFenceTracker()
  const outputLines: string[] = []
  let currentSectionName: string | undefined
  let currentSectionLines: string[] = []
  let foundNumberedSection = false

  const flushSection = (): string | undefined => {
    if (currentSectionName === undefined) {
      return undefined
    }
    if (!numberedNames.has(currentSectionName)) {
      outputLines.push(...currentSectionLines)
      return undefined
    }

    foundNumberedSection = true
    const parsedSection = document.sections.find(section => section.name === currentSectionName) ?? {
      contentLines: [],
    }
    const projected = projectChecklistSectionLines(currentSectionLines, parsedSection, stepNumber)

    if (projected.error !== undefined) {
      return projected.error
    }
    outputLines.push(...(projected.lines ?? []))

    return undefined
  }

  for (const rawLine of lines) {
    const line = rawLine.trimEnd()
    const { isFenceLine, isInFence } = fences.step(line)
    const sectionName = !isFenceLine && !isInFence ? SECTION_LINE_PATTERN.exec(line)?.[1].trim() : undefined

    if (sectionName !== undefined) {
      const error = flushSection()

      if (error !== undefined) {
        return { error }
      }
      currentSectionName = sectionName
      currentSectionLines = []
      outputLines.push(line)
    } else if (currentSectionName === undefined) {
      outputLines.push(line)
    } else {
      currentSectionLines.push(line)
    }
  }

  const error = flushSection()

  if (error !== undefined) {
    return { error }
  }
  if (!foundNumberedSection) {
    return { error: `${document.kind} ${document.id} has no numbered checklist section.` }
  }

  return { text: `${frontMatter}${outputLines.join('\n')}` }
}
