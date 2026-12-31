import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import type { Stats } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { recordChanges } from './changes.mjs'
import {
  SECTION_LINE_PATTERN,
  allKinds,
  canReplace,
  createFenceTracker,
  imagesDirOf,
  invalidateDocumentCache,
  isActive,
  listDocuments,
  splitByProject,
  readDocument,
  setFrontMatterField,
  splitFrontMatter,
  workdeskRootDir,
} from './documents.mjs'
import { createOwnerLookup } from './owners.mjs'
import {
  chooseOwnerName,
  isSafeFolderName,
  listRawDirs,
  rawDirOfOwner,
  rawFolderNameOf,
  rawRootDir,
  sharedRawDirNamed,
} from './places.mjs'
import type { DocumentRecord, FrontMatterFields, Layout, SectionLayout } from './types.mjs'

export { rawFolderNameOf }

// Files that are read, and never settings, keys or code. A picture has its own rule: it is shown in the document.
const DOCUMENT_FILE_TYPES = new Set(
  '.csv .doc .docx .eml .htm .html .markdown .md .msg .numbers .odp .ods .odt .pages .pdf .ppt .pptx .rtf .srt .tsv .txt .vtt .xls .xlsx'.split(
    ' ',
  ),
)
const NAMED_FILE_PATTERN =
  /(`+)([^\n]*?)\1|!\[(?:\[[^\]\n]*\]|[^[\]\n])*\]\([^)\n]*\)|\]\((<[^>\n]+>|[^)\n]+)\)|(?<![\w`~/:.\])-])~?\/(?=[^\s/])[^`[\]|<>"\n]+/g
const FILE_ADDRESS_PATTERN = /^file:\/\//
const HOME_PATTERN = /^~(?=\/)/
const NEEDS_ANGLE_BRACKETS_PATTERN = /[\s()]/
const FIRST_WORD_PATTERN = /^\S+?(?=[.,;:!?)'*_]*(?:\s|$))/
// Files that Finder and Word make beside the real ones.
const NOT_A_DROPPED_FILE_PATTERN = /^(\.|~\$)/
const READ_SIZE_BYTES = 1024 * 1024
const MAX_COPYABLE_FILE_BYTES = 25 * 1024 * 1024
const CHANGED_SINCE = 'none'

export interface KeptFileEntry {
  path: string
  copyPath: string
}

export interface FailedFileEntry {
  path: string
  reason: string
}

export interface KeepFilesResult {
  kept: KeptFileEntry[]
  failed: FailedFileEntry[]
}

export interface KeepSavedDocumentResult extends KeepFilesResult {
  path: string
}

export interface KeepNamedFilesOptions {
  rawDir?: string
  isSavedBefore?: boolean
}

export interface RawFileDescription {
  path: string
  state: 'saved' | 'changed' | 'waiting'
  documents: DocumentRecord[]
}

export interface RawFolderDescription {
  folderDir: string
  owner?: DocumentRecord
  files: RawFileDescription[]
}

export interface MissingRawFile {
  path: string
  document: DocumentRecord
}

export interface DescribeRawFoldersResult {
  folders: RawFolderDescription[]
  missing: MissingRawFile[]
}

type KindWithLegacyDirs = Layout & { legacyDirs: () => string[] }

const hasLegacyDirs = (layout: Layout | undefined): layout is KindWithLegacyDirs =>
  layout !== undefined && typeof layout.legacyDirs === 'function'

const errorCodeOf = (error: unknown): string | undefined =>
  error !== null && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined

const sectionsOf = (layout: Pick<Layout, 'sections'> | undefined): SectionLayout[] => layout?.sections ?? []
export const rawSourceNameOf = (layout: Pick<Layout, 'sections'> | undefined): string | undefined =>
  sectionsOf(layout).find(section => section.isRawSource)?.name

const statOf = (path: string): Stats | undefined => {
  try {
    return statSync(path)
  } catch {
    return undefined
  }
}

export const isFile = (path: string): boolean => statOf(path)?.isFile() === true

const realPathOf = (path: string): string => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

const isUnder = (folderDir: string, path: string): boolean => {
  const steps = relative(folderDir, path)

  return steps !== '' && steps !== '..' && !steps.startsWith(`..${sep}`) && !isAbsolute(steps)
}

const isInFolder = (folderDir: string, path: string): boolean =>
  isUnder(folderDir, path) || isUnder(realPathOf(folderDir), realPathOf(path))

export const isInWorkdesk = (path: string): boolean =>
  [
    workdeskRootDir(),
    ...Object.values(allKinds()).flatMap(details => (hasLegacyDirs(details) ? details.legacyDirs() : [])),
  ].some(folderDir => isInFolder(folderDir, path))

const isInRepository = (path: string): boolean =>
  spawnSync('git', ['-C', dirname(realPathOf(path)), 'rev-parse', '--is-inside-work-tree'], {
    encoding: 'utf8',
  }).stdout?.trim() === 'true'

export const isHidden = (path: string): boolean => path.split(sep).some(step => step.startsWith('.'))

export const isDocumentFile = (path: string): boolean => DOCUMENT_FILE_TYPES.has(extname(path).toLowerCase())

export const isDocumentToKeep = (path: string): boolean =>
  isDocumentFile(path) && !isHidden(path) && !isHidden(realPathOf(path)) && !isInRepository(path)

const absolutePathOf = (written: string): string | undefined => {
  const path = written.trim().replace(HOME_PATTERN, homedir())

  return isAbsolute(path) ? path : undefined
}

const pathOfLink = (target: string): string | undefined => {
  const written = target.replace(/^<(.*)>$/, '$1')

  try {
    return FILE_ADDRESS_PATTERN.test(written) ? fileURLToPath(written) : absolutePathOf(decodeURI(written))
  } catch {
    return absolutePathOf(written)
  }
}

const findFileAtStart = (text: string): string | undefined => {
  for (let end = text.length; end > 1; end -= 1) {
    const written = text.slice(0, end)

    if (written === written.trimEnd() && isFile(absolutePathOf(written) ?? '')) {
      return written
    }
  }

  return undefined
}

// Calls rewriteFile with each path a line names, and writes what it returns in the place of the path.
const rewritePathsInLine = (line: string, rewriteFile: (path: string) => string | undefined): string =>
  line.replace(
    NAMED_FILE_PATTERN,
    (written: string, backticks: string | undefined, code: string | undefined, linkTarget: string | undefined): string => {
      if (backticks !== undefined && code !== undefined) {
        const path = absolutePathOf(code)
        const newPath = path === undefined ? undefined : rewriteFile(path)

        return newPath === undefined ? written : `${backticks}${newPath}${backticks}`
      }
      if (linkTarget !== undefined) {
        const path = pathOfLink(linkTarget)
        const newPath = path === undefined ? undefined : rewriteFile(path)

        return newPath === undefined ? written : `](${NEEDS_ANGLE_BRACKETS_PATTERN.test(newPath) ? `<${newPath}>` : newPath})`
      }
      if (written.startsWith('!')) {
        return written
      }

      const named = findFileAtStart(written) ?? FIRST_WORD_PATTERN.exec(written)?.[0] ?? written
      const absoluteNamed = absolutePathOf(named)

      return (
        ((absoluteNamed === undefined ? undefined : rewriteFile(absoluteNamed)) ?? named) +
        rewritePathsInLine(written.slice(named.length), rewriteFile)
      )
    },
  )

const rewritePaths = (
  markdown: string,
  isWantedSection: (sectionName: string) => boolean,
  rewriteFile: (path: string, sectionName: string) => string | undefined,
): string => {
  const fences = createFenceTracker()
  let sectionName: string | undefined

  return markdown
    .split('\n')
    .map(line => {
      const { isFenceLine, isInFence } = fences.step(line)

      if (isFenceLine || isInFence) {
        return line
      }
      const startedSection = SECTION_LINE_PATTERN.exec(line)?.[1].trim()

      if (startedSection !== undefined) {
        sectionName = startedSection
        return line
      }

      const currentSection = sectionName

      return currentSection !== undefined && isWantedSection(currentSection)
        ? rewritePathsInLine(line, path => rewriteFile(path, currentSection))
        : line
    })
    .join('\n')
}

export const pathsNamedIn = (markdown: string, isWantedSection: (sectionName: string) => boolean): string[] => {
  const paths: string[] = []

  rewritePaths(markdown, isWantedSection, path => {
    paths.push(path)

    return undefined
  })

  return paths
}

export const pathsOfRawSource = (layout: Layout | undefined, markdown: string): string[] => {
  const rawSourceName = rawSourceNameOf(layout)

  return rawSourceName === undefined ? [] : pathsNamedIn(markdown, name => name === rawSourceName)
}

// The files that a raw folder should hold and that are no longer where the document says.
const findMissingFiles = (layout: Layout | undefined, markdown: string): string[] => {
  if (rawSourceNameOf(layout) !== undefined) {
    const paths = pathsOfRawSource(layout, markdown)

    return paths.some(isFile) ? [] : paths.filter(path => extname(path) !== '').slice(0, 1)
  }

  return layout?.hasRawFolder
    ? [...new Set(pathsNamedIn(markdown, () => true))].filter(
        path => isDocumentFile(path) && !isHidden(path) && !isFile(path),
      )
    : []
}

const sumOf = (path: string): string | undefined => {
  const hash = createHash('sha256')
  const chunk = Buffer.alloc(READ_SIZE_BYTES)
  let file: number | undefined

  try {
    file = openSync(path, 'r')
    for (let size = readSync(file, chunk); size > 0; size = readSync(file, chunk)) {
      hash.update(chunk.subarray(0, size))
    }

    return hash.digest('hex')
  } catch {
    return undefined
  } finally {
    if (file !== undefined) {
      closeSync(file)
    }
  }
}

export const listFilesUnder = (folderDir: string): string[] => {
  try {
    return readdirSync(folderDir, { withFileTypes: true })
      .filter(entry => !NOT_A_DROPPED_FILE_PATTERN.test(entry.name))
      .sort((one, other) => one.name.localeCompare(other.name))
      .flatMap(entry => {
        const path = join(folderDir, entry.name)

        return entry.isDirectory() ? listFilesUnder(path) : entry.isFile() ? [path] : []
      })
  } catch {
    return []
  }
}

const copyInto = (folderDir: string, path: string): string => {
  const size = statOf(path)?.size
  if (size !== undefined && size > MAX_COPYABLE_FILE_BYTES) {
    throw new Error(`file exceeds the ${MAX_COPYABLE_FILE_BYTES / (1024 * 1024)} MB limit`)
  }
  const extension = extname(path)
  const stem = basename(path, extension).replaceAll('`', "'")

  mkdirSync(folderDir, { recursive: true })
  for (let copyNumber = 1; ; copyNumber += 1) {
    const copyPath = join(folderDir, `${stem}${copyNumber === 1 ? '' : `-${copyNumber}`}${extension}`)

    try {
      copyFileSync(path, copyPath, constants.COPYFILE_EXCL)

      return copyPath
    } catch (failure) {
      if (errorCodeOf(failure) !== 'EEXIST') {
        throw failure
      }
    }
  }
}

export const findSameFile = (folderDirs: string[], path: string): string | undefined => {
  const size = statOf(path)?.size
  const candidates = folderDirs.flatMap(listFilesUnder).filter(candidate => statOf(candidate)?.size === size)
  const sum = candidates.length === 0 ? undefined : sumOf(path)

  return sum === undefined ? undefined : candidates.find(candidate => sumOf(candidate) === sum)
}

export const copyToRawFolder = (documentPath: string, path: string): string =>
  copyInto(rawDirOfOwner(documentPath), path)

export const describeFailure = (failure: unknown): string => {
  const code = errorCodeOf(failure)

  if (code === 'EPERM' || code === 'EACCES') {
    return 'this program is not allowed to read it'
  }

  return failure instanceof Error ? failure.message : String(failure)
}

// A raw document is kept with the epic or tool that the document made from it belongs to.
const rawDirOfOwnerOf = (fields: FrontMatterFields): string | undefined => {
  const owner = fields.belongs_to === undefined ? undefined : createOwnerLookup().ownerOf({ fields })

  return owner === undefined ? undefined : rawDirOfOwner(owner.path)
}

/**
 * Copies the documents a saved file names in another place, such as the Downloads folder, into Workdesk, and
 * changes each path to the copy. A raw document goes to the raw folder, and so do the files an epic or a tool names. Any
 * other file goes to the document's own folder, beside its screenshots.
 */
export const keepNamedFiles = (
  layout: Layout,
  filePath: string,
  { rawDir, isSavedBefore = false }: KeepNamedFilesOptions = {},
): KeepFilesResult => {
  if (layout.hasRawFolder === true && !isSavedBefore) {
    makeRawFolder(layout, filePath)
  }
  const rawSourceName = rawSourceNameOf(layout)
  const ownDir = layout.hasRawFolder ? rawDirOfOwner(filePath) : imagesDirOf(filePath)
  const fileText = readFileSync(filePath, 'utf8').replace(/\r/g, '')
  const { fields, body } = splitFrontMatter(fileText)
  const folderDir = rawSourceName === undefined ? ownDir : (rawDir ?? rawDirOfOwnerOf(fields) ?? rawRootDir())
  const searchedDirs = rawSourceName === undefined ? [ownDir] : listRawDirs()
  const isWantedSection = (name: string): boolean => rawSourceName === undefined || name === rawSourceName
  const rawPath = pathsOfRawSource(layout, body).find(isFile)
  const copies = new Map<string, string | undefined>()
  const kept: KeptFileEntry[] = []
  const failed: FailedFileEntry[] = isSavedBefore
    ? []
    : findMissingFiles(layout, body).map(path => ({ path, reason: 'there is no file there' }))

  const keep = (path: string): string | undefined => {
    try {
      const copyPath = findSameFile(searchedDirs, path) ?? copyInto(folderDir, path)
      kept.push({ path, copyPath })

      return copyPath
    } catch (failure) {
      failed.push({ path, reason: describeFailure(failure) })

      return undefined
    }
  }
  const newBody = rewritePaths(body, isWantedSection, path => {
    if (!copies.has(path)) {
      const isToKeep =
        isFile(path) &&
        !isInWorkdesk(path) &&
        !isHidden(path) &&
        !isHidden(realPathOf(path)) &&
        (path === rawPath || isDocumentToKeep(path))
      copies.set(path, isToKeep ? keep(path) : undefined)
    }

    return copies.get(path)
  })

  if (newBody !== body) {
    writeFileSync(filePath, fileText.slice(0, fileText.length - body.length) + newBody)
    invalidateDocumentCache(filePath)
  }

  const copiedRawPath = rawPath === undefined ? undefined : copies.get(rawPath)
  const keptRawPath = copiedRawPath ?? rawPath
  const isNewlyKept = copiedRawPath !== undefined

  if (
    keptRawPath !== undefined &&
    listRawDirs().some(folder => isInFolder(folder, keptRawPath)) &&
    (isNewlyKept || fields.raw_sum === undefined)
  ) {
    const rawStats = rawPath === undefined ? undefined : statOf(rawPath)
    const createdMs = fields.created === undefined ? Number.NaN : Date.parse(fields.created)
    const isChangedSince = isSavedBefore && rawStats !== undefined && rawStats.mtimeMs > createdMs
    setFrontMatterField(filePath, 'raw_sum', isChangedSince ? CHANGED_SINCE : (sumOf(keptRawPath) ?? CHANGED_SINCE))
  }

  return { kept, failed }
}

const isNamedIn = ({ kind, id }: Pick<DocumentRecord, 'kind' | 'id'>, document: Pick<DocumentRecord, 'sections'>): boolean => {
  const reference = new RegExp(`#${kind}:${id}(?![a-z0-9-])`)

  return document.sections.some(section => reference.test(section.body))
}

export const rawDirFor = (
  document: Pick<DocumentRecord, 'kind' | 'id' | 'fields'>,
  owners: DocumentRecord[],
): string | undefined => {
  const owner = createOwnerLookup().ownerOf(document) ?? owners.find(candidate => isNamedIn(document, candidate))

  return owner === undefined ? undefined : rawDirOfOwner(owner.path)
}

/** The folder a name on the command line means: the one of an epic or tool, or another in the shared folder. */
export const rawDirNamed = (name?: string): string => {
  const owner = name === undefined ? undefined : findRawFolderOwner(name)

  return owner === undefined ? sharedRawDirNamed(name) : rawDirOfOwner(owner.path)
}

/** The document with a raw folder that has this title, such as an epic or a tool. */
export const findRawFolderOwner = (title: string): DocumentRecord | undefined => {
  const kinds = allKinds()

  return listDocuments()
    .filter(isActive)
    .find(document => kinds[document.kind]?.hasRawFolder === true && document.title.toLowerCase() === title.trim().toLowerCase())
}

export const layoutFinder = (layouts: Layout[]): ((document: Pick<DocumentRecord, 'kind'>) => Layout | undefined) => {
  const kinds = allKinds()
  const layoutOfKind = new Map(layouts.map(layout => [layout.kind, layout]))

  return ({ kind }) => layoutOfKind.get(kind) ?? kinds[kind]
}

// The paths of a document's earlier and newer versions, and its own.
const replacementChainPathsOf = (documentPath: string, allDocs: DocumentRecord[]): Set<string> => {
  const document = allDocs.find(({ path }) => realPathOf(path) === realPathOf(documentPath))
  const chain = new Set([realPathOf(documentPath)])

  function addAround({ kind, id, replaces }: Pick<DocumentRecord, 'kind' | 'id' | 'replaces'>): void {
    const ofKind = allDocs.filter(other => other.kind === kind)

    add(ofKind.find(other => other.id === replaces))
    ofKind.filter(other => other.replaces === id).forEach(add)
  }

  function add(found: DocumentRecord | undefined): void {
    if (found === undefined || chain.has(realPathOf(found.path))) {
      return
    }
    chain.add(realPathOf(found.path))
    addAround(found)
  }

  if (document !== undefined) {
    addAround(document)
  }

  return chain
}

export const makeRawFolder = (layout: Layout | undefined, documentPath: string): string | undefined => {
  if (layout?.hasRawFolder !== true) {
    return undefined
  }

  if (isFile(documentPath)) {
    const id = basename(documentPath, '.md')
    const { fields } = splitFrontMatter(readFileSync(documentPath, 'utf8'))
    const earlierPath = fields.replaces === undefined ? undefined : join(dirname(documentPath), `${fields.replaces}.md`)
    const replacesEarlier = earlierPath !== undefined && canReplace(fields.replaces, id) && isFile(earlierPath)

    if (!isSafeFolderName(fields.raw_folder) && !replacesEarlier) {
      const kinds = allKinds()
      const allDocs = listDocuments()
      const chainPaths = replacementChainPathsOf(documentPath, allDocs)
      const otherOwners = allDocs.filter(
        doc =>
          (doc.kind === layout.kind || kinds[doc.kind]?.hasRawFolder === true) &&
          !chainPaths.has(realPathOf(doc.path)),
      )
      const chainFolderSlugs = new Set(
        allDocs
          .filter(doc => chainPaths.has(realPathOf(doc.path)) && realPathOf(doc.path) !== realPathOf(documentPath))
          .map(doc => rawFolderNameOf(doc.path).toLowerCase())
          .filter(Boolean),
      )
      const diskSlugs = existsSync(rawRootDir())
        ? readdirSync(rawRootDir(), { withFileTypes: true })
            .filter(entry => entry.isDirectory())
            .map(entry => entry.name.toLowerCase())
            .filter(slug => slug !== '' && !chainFolderSlugs.has(slug))
        : []
      const usedSlugs = new Set([...otherOwners.map(doc => rawFolderNameOf(doc.path).toLowerCase()), ...diskSlugs])
      const chosen = chooseOwnerName(layout, rawFolderNameOf(documentPath), {
        isTaken: name => usedSlugs.has(name),
        isInSharedFolder: true,
      })

      setFrontMatterField(documentPath, 'raw_folder', chosen)
    }
  }

  const folderDir = rawDirOfOwner(documentPath)
  mkdirSync(folderDir, { recursive: true })

  return folderDir
}

/** Does for the documents that are already saved what save and check do now. */
export const keepFilesOfSavedDocuments = (layouts: Layout[]): KeepSavedDocumentResult[] => {
  const layoutOf = layoutFinder(layouts)
  const documents = listDocuments().filter(isActive)
  const owners = documents.filter(document => layoutOf(document)?.hasRawFolder === true)

  return documents
    .filter(document => sectionsOf(layoutOf(document)).length > 0)
    .map(document => {
      const { kind, project, id, path } = document
      const layout = layoutOf(document)
      const isNamingFiles = pathsNamedIn(readFileSync(path, 'utf8'), () => true).some(isFile)

      if (layout === undefined || !isNamingFiles) {
        return { path, kept: [], failed: [] }
      }
      recordChanges(document)
      const result = keepNamedFiles(layout, path, { rawDir: rawDirFor(document, owners), isSavedBefore: true })
      recordChanges(readDocument(kind, project, id))

      return { path, ...result }
    })
}

/** Says for every file in the raw folders whether a document was made from it. The epics and tools of this project come first. */
export const describeRawFolders = (layouts: Layout[], project: string): DescribeRawFoldersResult => {
  const layoutOf = layoutFinder(layouts)
  const everyDocument = listDocuments()
  const active = everyDocument.filter(isActive)
  const { ofProject, ofEveryProject } = splitByProject(active, project)
  const owners = [...ofProject, ...ofEveryProject].filter(document => layoutOf(document)?.hasRawFolder === true)
  const folderOf = (owner: DocumentRecord): string => rawDirOfOwner(owner.path)
  // The raw folder that an epic or a tool had before it got a folder of its own may still hold files.
  const foldersOf = (owner: DocumentRecord): string[] => {
    const versions = [...replacementChainPathsOf(owner.path, everyDocument)].filter(isFile)

    return [...new Set([folderOf(owner), ...versions.map(path => sharedRawDirNamed(rawFolderNameOf(path)))])]
  }
  const shownDirs = owners.flatMap(foldersOf)
  const archivedDirs = everyDocument
    .filter(document => layoutOf(document)?.hasRawFolder === true)
    .flatMap(foldersOf)
    .filter(folderDir => !shownDirs.includes(folderDir))
  const madeFromRaw = everyDocument
    .filter(document => rawSourceNameOf(layoutOf(document)) !== undefined)
    .map(document => ({
      document,
      sum: document.fields.raw_sum,
      paths: pathsOfRawSource(layoutOf(document), readFileSync(document.path, 'utf8')),
    }))
  const newestOf = (made: Array<{ document: DocumentRecord }>): DocumentRecord[] => {
    const activeMade = made.filter(({ document }) => isActive(document))

    return (activeMade.length > 0 ? activeMade : made.slice(0, 1)).map(({ document }) => document)
  }
  const describeFile = (path: string): RawFileDescription => {
    const sum = sumOf(path)
    const same = madeFromRaw.filter(made => sum !== undefined && made.sum === sum)
    const earlier = madeFromRaw.filter(made => made.paths.includes(path))
    const state: RawFileDescription['state'] = same.length > 0 ? 'saved' : earlier.length > 0 ? 'changed' : 'waiting'

    return {
      path,
      state,
      documents: newestOf(same.length > 0 ? same : earlier),
    }
  }
  for (const folderDir of [rawRootDir(), ...owners.map(folderOf)]) {
    mkdirSync(folderDir, { recursive: true })
  }
  const everyFile = listRawDirs().flatMap(listFilesUnder)

  return {
    folders: [
      ...owners.map(owner => ({
        folderDir: folderOf(owner),
        owner,
        files: everyFile.filter(path => foldersOf(owner).some(folderDir => isUnder(folderDir, path))).map(describeFile),
      })),
      {
        folderDir: rawRootDir(),
        files: everyFile
          .filter(path => ![...shownDirs, ...archivedDirs].some(folderDir => isUnder(folderDir, path)))
          .map(describeFile),
      },
    ],
    missing: active.flatMap(document =>
      findMissingFiles(layoutOf(document), readFileSync(document.path, 'utf8')).map(path => ({ path, document })),
    ),
  }
}
