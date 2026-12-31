import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { findLayoutProblems, isSafeName, listFolderNames, numberSteps } from './layout.mjs'
import {
  CHECKLIST_ITEM_PATTERN,
  SECTION_LINE_PATTERN,
  TITLE_LINE_PATTERN,
  TOP_LEVEL_LIST_ITEM_PATTERN,
  createFenceTracker,
  escapeRegExp,
  normalizeMarkdown,
  parseDocument,
  splitFrontMatter,
} from './markdown-parser.mjs'
import { resolveProjectDir } from './projects.mjs'
import type { DocumentRecord, Layout, SectionLayout } from './types.mjs'

// Code, a link's address, an image, a tag, a reference, an address and a path stop working when backticks go into them.
// A path may hold spaces when it ends in a file type.
const KEPT_AS_WRITTEN_IN_BODY_PATTERN =
  /(`+)[^`].*?\1(?!`)|!\[(?:\[[^\]]*\]|[^[\]])*\]\([^)]*\)|\]\((?:<[^>]*>|[^)]*)\)|\[[^\]]*\](?!\()|<[^>]+>|#[a-z][a-z0-9-]*:[a-z0-9-]+|[a-z][a-z0-9+.-]*:\/\/\S+|(?<![\p{L}\p{N}_./~])(?:~|\/[^\s/]+)\/[^`"|]*?\.[a-z][a-z0-9]{1,4}(?![\p{L}\p{N}_/-])/giu
const LINK_DEFINITION_PATTERN = /^\s*\[[^\]]+\]:/
const QUOTE_LINE_PATTERN = /^\s*(?:[-*+]\s+)?>/
const INDENTED_CODE_PATTERN = /^(?: {4}|\t)(?!\s*(?:[-*+]|\d+[.)])\s)/
export const BACKTICKED_REFERENCE_PATTERN = /(?<!`)`(#([a-z][a-z0-9-]*):([a-z0-9-]+))`(?!`)/g

const toChecklistItem = (line: string): string => {
  const itemText = TOP_LEVEL_LIST_ITEM_PATTERN.exec(line)?.[2]

  return itemText === undefined || CHECKLIST_ITEM_PATTERN.test(line) ? line : `- [ ] ${itemText}`
}

const stripBacktickedReferences = (
  line: string,
  project: string,
  findReferencedDocument: (kind: string, project: string, id: string) => unknown,
): string =>
  isSafeName(project ?? '')
    ? line.replace(BACKTICKED_REFERENCE_PATTERN, (match, reference: string, kind: string, id: string) =>
        findReferencedDocument(kind, project, id) === undefined ? match : reference,
      )
    : line

const isRepositoryDir = (folderDir: string): boolean =>
  ['.git', '.bare'].some(name => statSync(join(folderDir, name), { throwIfNoEntry: false })?.isDirectory() === true)

const repositoriesBesideThoseOf = (
  documents: Array<Pick<DocumentRecord, 'fields'>>,
  extraCwds: string[] = [],
): string[] => {
  const savedFromDirs = new Set([process.cwd(), ...extraCwds, ...documents.flatMap(({ fields }) => fields.cwd ?? [])])
  const repositoryDirs = [...savedFromDirs]
    .filter(folderDir => isAbsolute(folderDir))
    .map(folderDir => resolveProjectDir(folderDir))
    .filter(isRepositoryDir)

  return [...new Set(repositoryDirs.map(repositoryDir => dirname(repositoryDir)))].flatMap(parentDir =>
    listFolderNames(parentDir).filter(name => isRepositoryDir(join(parentDir, name))),
  )
}

export interface ProjectNameCollectionOptions {
  extraNames?: string[]
  extraCwds?: string[]
}

export const collectMultiSegmentProjectNames = (
  documents: Array<Pick<DocumentRecord, 'project' | 'fields'> & { repositories: string[] }>,
  options: ProjectNameCollectionOptions = {},
): string[] => {
  const { extraNames = [], extraCwds = [] } = options
  const canonicalByLower = new Map<string, string>()
  const add = (name: string | undefined): void => {
    if (name === undefined || name === '' || name === 'Workdesk' || !/[-_]/.test(name)) {
      return
    }
    const key = name.toLowerCase()
    if (!canonicalByLower.has(key)) {
      canonicalByLower.set(key, name)
    }
  }

  for (const name of repositoriesBesideThoseOf(documents, extraCwds)) add(name)
  for (const document of documents) add(document.project)
  for (const document of documents) {
    for (const repository of document.repositories) add(repository)
  }
  for (const name of extraNames) add(name)

  return [...canonicalByLower.values()].sort((a, b) => b.length - a.length)
}

const TITLE_INLINE_CODE_PATTERN = /(`+)[^`].*?\1(?!`)/g
const KEPT_AS_WRITTEN_IN_TITLE_PATTERN = /(`+)[^`].*?\1(?!`)|#[a-z][a-z0-9-]*:[a-z0-9-]+|[a-z][a-z0-9+.-]*:\/\/\S+/gi

const projectNamePattern = (projectNames: string[]): RegExp =>
  new RegExp(
    `(?<![\\p{L}\\p{N}_\`/\\\\.@:=$~#+-])(?:${projectNames.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}_\`/\\\\@=#+-]|[.:][\\p{L}\\p{N}_])`,
    'giu',
  )

const canonicaliseInlineCodeProjectName = (
  full: string,
  backticks: string | undefined,
  canonicalByLower: Map<string, string>,
): string => {
  if (backticks !== '`') {
    return full
  }
  const inner = full.slice(1, -1)
  const canonical = canonicalByLower.get(inner.toLowerCase())

  return canonical !== undefined && canonical !== inner ? `\`${canonical}\`` : full
}

const backtickProjectNamesInTitle = (title: string, projectNames: string[]): string => {
  if (projectNames.length === 0) {
    return title
  }
  const canonicalByLower = new Map(projectNames.map(name => [name.toLowerCase(), name]))
  const namePattern = projectNamePattern(projectNames)
  const withCanonicalCode = title.replace(TITLE_INLINE_CODE_PATTERN, (full, backticks: string) =>
    canonicaliseInlineCodeProjectName(full, backticks, canonicalByLower),
  )
  const kept = [...withCanonicalCode.matchAll(KEPT_AS_WRITTEN_IN_TITLE_PATTERN)].map(({ index, 0: text }) => [
    index,
    index + text.length,
  ] as const)

  return withCanonicalCode.replace(namePattern, (match, position: number) =>
    kept.some(([start, end]) => position >= start && position < end)
      ? match
      : `\`${canonicalByLower.get(match.toLowerCase()) ?? match}\``,
  )
}

const createBodyBackticker = (projectNames: string[]): ((line: string) => string) => {
  if (projectNames.length === 0) {
    return line => line
  }
  const canonicalByLower = new Map(projectNames.map(name => [name.toLowerCase(), name]))
  const namePattern = projectNamePattern(projectNames)

  return line => {
    const isInLongerCode = line.replace(KEPT_AS_WRITTEN_IN_BODY_PATTERN, '').includes('`')

    if (
      isInLongerCode ||
      [LINK_DEFINITION_PATTERN, QUOTE_LINE_PATTERN, INDENTED_CODE_PATTERN].some(pattern => pattern.test(line))
    ) {
      return line
    }
    const withCanonicalCode = line.replace(
      KEPT_AS_WRITTEN_IN_BODY_PATTERN,
      (full, backticks: string | undefined) => canonicaliseInlineCodeProjectName(full, backticks, canonicalByLower),
    )
    const kept = [...withCanonicalCode.matchAll(KEPT_AS_WRITTEN_IN_BODY_PATTERN)].map(({ index, 0: text }) => [
      index,
      index + text.length,
    ] as const)

    return withCanonicalCode.replace(namePattern, (match, position: number) =>
      kept.some(([start, end]) => position >= start && position < end)
        ? match
        : `\`${canonicalByLower.get(match.toLowerCase()) ?? match}\``,
    )
  }
}

const isKeptAsWritten = (section: SectionLayout): boolean =>
  section.isPlainList === true || section.isRawSource === true || section.allowed !== undefined

export const normalizeProjectNamesInMarkdown = (
  layout: Layout,
  markdown: string,
  projectNames: string[],
): { markdown: string; newTitle?: string } => {
  if (projectNames.length === 0) {
    return { markdown }
  }
  const keptSectionNames = layout.sections.filter(isKeptAsWritten).map(section => section.name)
  const backtickProjectNames = createBodyBackticker(projectNames)
  const fences = createFenceTracker()
  let isInKeptSection = false
  let hasSeenSection = false
  let hasSeenTitle = false
  let newTitle: string | undefined

  const normalizedLines = markdown.split('\n').map(line => {
    const { isFenceLine, isInFence } = fences.step(line)

    if (isFenceLine || isInFence) {
      return line
    }

    const sectionName = SECTION_LINE_PATTERN.exec(line)?.[1].trim()

    if (sectionName !== undefined) {
      hasSeenSection = true
      isInKeptSection = keptSectionNames.includes(sectionName)
      return line
    }

    if (!hasSeenSection && !hasSeenTitle) {
      const titleMatch = TITLE_LINE_PATTERN.exec(line)

      if (titleMatch !== null) {
        hasSeenTitle = true
        const rawTitle = titleMatch[1].trim()
        const rewrittenTitle = backtickProjectNamesInTitle(rawTitle, projectNames)

        if (rewrittenTitle !== rawTitle) {
          newTitle = rewrittenTitle
          return `# ${rewrittenTitle}`
        }
      }
    }

    return hasSeenSection && !isInKeptSection ? backtickProjectNames(line) : line
  })

  return {
    markdown: normalizedLines.join('\n'),
    ...(newTitle === undefined ? {} : { newTitle }),
  }
}

export interface TidyDeps {
  bodyRevisionOf: (body: string) => string
  findReferencedDocument: (kind: string, project: string, id: string) => unknown
  invalidateDocumentCache: (path?: string) => void
  listDocuments: () => Array<{ kind: string; project: string; id: string; path: string; replacedBy?: string; isArchived?: boolean }>
  defaultProjectNames: (documents: Array<{ kind: string; project: string; id: string; path: string; replacedBy?: string; isArchived?: boolean }>) => string[]
}

export interface TidyResult {
  path: string
  isChanged: boolean
  problems: string[]
}

const tidyFile = (
  layout: Layout,
  filePath: string,
  projectNames: string[],
  project: string,
  deps: Pick<TidyDeps, 'bodyRevisionOf' | 'findReferencedDocument' | 'invalidateDocumentCache'>,
): Omit<TidyResult, 'path'> => {
  const fileText = readFileSync(filePath, 'utf8').replace(/\r/g, '')
  const { fields, body } = splitFrontMatter(fileText)
  const prefix = fileText.slice(0, fileText.length - body.length)
  const checklistNames = layout.sections.filter(section => section.isChecklist).map(section => section.name)
  const fences = createFenceTracker()
  let isInChecklist = false
  const structurallyTidied = body
    .split('\n')
    .map(line => {
      const { isFenceLine, isInFence } = fences.step(line)

      if (isFenceLine || isInFence) {
        return line
      }

      const sectionName = SECTION_LINE_PATTERN.exec(line)?.[1].trim()

      if (sectionName !== undefined) {
        isInChecklist = checklistNames.includes(sectionName)
        return line
      }

      const withChecklist = isInChecklist ? toChecklistItem(line) : line

      return stripBacktickedReferences(withChecklist, project, deps.findReferencedDocument)
    })
    .join('\n')
  const { markdown: withProjectNames, newTitle } = normalizeProjectNamesInMarkdown(
    layout,
    structurallyTidied,
    projectNames,
  )
  const normalizedBody = numberSteps(layout, normalizeMarkdown(withProjectNames))
  const leadingGap = prefix === '' ? '' : prefix.endsWith('\n') ? '\n' : '\n\n'
  const tidiedBody = `${leadingGap}${normalizedBody}`
  const titledPrefix =
    newTitle !== undefined && fields.title !== undefined
      ? prefix.replace(/^title: .*$/m, () => `title: ${JSON.stringify(newTitle)}`)
      : prefix
  const nextPrefix =
    fields.verified_revision === deps.bodyRevisionOf(body)
      ? titledPrefix.replace(/^verified_revision: .*$/m, `verified_revision: ${deps.bodyRevisionOf(tidiedBody)}`)
      : titledPrefix
  const isChanged = tidiedBody !== body || nextPrefix !== prefix

  if (isChanged) {
    writeFileSync(filePath, nextPrefix + tidiedBody)
    deps.invalidateDocumentCache(filePath)
  }

  return { isChanged, problems: findLayoutProblems(layout, parseDocument(tidiedBody)) }
}

export const tidyDocumentsWithDeps = (
  layout: Layout,
  options: { projectNames?: string[]; documents?: Array<{ kind: string; project: string; id: string; path: string; replacedBy?: string; isArchived?: boolean }> },
  deps: TidyDeps,
): TidyResult[] => {
  const documents = options.documents ?? deps.listDocuments()
  const projectNames = options.projectNames ?? deps.defaultProjectNames(documents)

  return documents
    .filter(document => document.kind === layout.kind && document.replacedBy === undefined && !document.isArchived)
    .sort((earlier, later) => later.id.localeCompare(earlier.id))
    .map(({ path, project }) => ({ path, ...tidyFile(layout, path, projectNames, project, deps) }))
}
