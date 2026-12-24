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
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  RAW_FOLDER_NAME,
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
  slugify,
  splitFrontMatter,
  workdeskRootDir,
} from './documents.mjs'
import { recordChanges } from './changes.mjs'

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
const ID_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}-\d{6}-(?=.)/
const SAFE_RAW_FOLDER_PATTERN = /^[A-Za-z0-9._-]+$/
const ONLY_DOTS_PATTERN = /^\.+$/
// Files that Finder and Word make beside the real ones.
const NOT_A_DROPPED_FILE_PATTERN = /^(\.|~\$)/
const READ_SIZE_BYTES = 1024 * 1024
const CHANGED_SINCE = 'none'

const isSafeRawFolderName = name =>
  typeof name === 'string' && name.length > 0 && SAFE_RAW_FOLDER_PATTERN.test(name) && !ONLY_DOTS_PATTERN.test(name)

export const rawRootDir = () => join(workdeskRootDir(), RAW_FOLDER_NAME)

// A version that replaces an earlier one keeps its raw folder, also under another title.
export const rawFolderNameOf = (documentPath, visited = new Set()) => {
  const id = basename(documentPath, '.md')
  const key = realPathOf(documentPath)

  if (visited.has(key)) {
    return id.replace(ID_TIMESTAMP_PATTERN, '')
  }
  visited.add(key)

  const fields = isFile(documentPath) ? splitFrontMatter(readFileSync(documentPath, 'utf8')).fields : {}

  if (isSafeRawFolderName(fields.raw_folder)) {
    return fields.raw_folder
  }

  const { replaces } = fields
  const earlierPath = replaces === undefined ? undefined : join(dirname(documentPath), `${replaces}.md`)

  return earlierPath !== undefined && canReplace(replaces, id) && isFile(earlierPath)
    ? rawFolderNameOf(earlierPath, visited)
    : id.replace(ID_TIMESTAMP_PATTERN, '')
}
const rawFolderNamed = name => (name === undefined ? rawRootDir() : join(rawRootDir(), slugify(name, '')))
const sectionsOf = layout => layout?.sections ?? []
export const rawSourceNameOf = layout => sectionsOf(layout).find(section => section.isRawSource)?.name

const statOf = path => {
  try {
    return statSync(path)
  } catch {
    return undefined
  }
}

export const isFile = path => statOf(path)?.isFile() === true

const realPathOf = path => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

const isUnder = (folderDir, path) => {
  const steps = relative(folderDir, path)

  return steps !== '' && steps !== '..' && !steps.startsWith(`..${sep}`) && !isAbsolute(steps)
}

const isInFolder = (folderDir, path) => isUnder(folderDir, path) || isUnder(realPathOf(folderDir), realPathOf(path))

export const isInWorkdesk = path =>
  [workdeskRootDir(), ...Object.values(allKinds()).map(details => details.rootDir())].some(rootDir =>
    isInFolder(rootDir, path),
  )

const isInRepository = path =>
  spawnSync('git', ['-C', dirname(path), 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' }).stdout?.trim() ===
  'true'

export const isHidden = path => path.split(sep).some(step => step.startsWith('.'))

export const isDocumentFile = path => DOCUMENT_FILE_TYPES.has(extname(path).toLowerCase())

export const isDocumentToKeep = path =>
  isDocumentFile(path) && !isHidden(realPathOf(path)) && !isInRepository(path)

const absolutePathOf = written => {
  const path = written.trim().replace(HOME_PATTERN, homedir())

  return isAbsolute(path) ? path : undefined
}

const pathOfLink = target => {
  const written = target.replace(/^<(.*)>$/, '$1')

  try {
    return FILE_ADDRESS_PATTERN.test(written) ? fileURLToPath(written) : absolutePathOf(decodeURI(written))
  } catch {
    return absolutePathOf(written)
  }
}

const findFileAtStart = text => {
  for (let end = text.length; end > 1; end -= 1) {
    const written = text.slice(0, end)

    if (written === written.trimEnd() && isFile(absolutePathOf(written) ?? '')) {
      return written
    }
  }

  return undefined
}

// Calls rewriteFile with each path a line names, and writes what it returns in the place of the path.
const rewritePathsInLine = (line, rewriteFile) =>
  line.replace(NAMED_FILE_PATTERN, (written, backticks, code, linkTarget) => {
    if (backticks !== undefined) {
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

    return (rewriteFile(absolutePathOf(named)) ?? named) + rewritePathsInLine(written.slice(named.length), rewriteFile)
  })

const rewritePaths = (markdown, isWantedSection, rewriteFile) => {
  const fences = createFenceTracker()
  let sectionName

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

      return sectionName !== undefined && isWantedSection(sectionName)
        ? rewritePathsInLine(line, path => rewriteFile(path, sectionName))
        : line
    })
    .join('\n')
}

export const pathsNamedIn = (markdown, isWantedSection) => {
  const paths = []

  rewritePaths(markdown, isWantedSection, path => {
    paths.push(path)

    return undefined
  })

  return paths
}

export const pathsOfRawSource = (layout, markdown) => {
  const rawSourceName = rawSourceNameOf(layout)

  return rawSourceName === undefined ? [] : pathsNamedIn(markdown, name => name === rawSourceName)
}

// The files that a raw folder should hold and that are no longer where the document says.
const findMissingFiles = (layout, markdown) => {
  if (rawSourceNameOf(layout) !== undefined) {
    const paths = pathsOfRawSource(layout, markdown)

    return paths.some(isFile) ? [] : paths.filter(path => extname(path) !== '').slice(0, 1)
  }

  return layout.hasRawFolder
    ? [...new Set(pathsNamedIn(markdown, () => true))].filter(
        path => isDocumentFile(path) && !isHidden(path) && !isFile(path),
      )
    : []
}

const sumOf = path => {
  const hash = createHash('sha256')
  const chunk = Buffer.alloc(READ_SIZE_BYTES)
  let file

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

export const listFilesUnder = folderDir => {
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

const copyInto = (folderDir, path) => {
  const extension = extname(path)
  const stem = basename(path, extension).replaceAll('`', "'")

  mkdirSync(folderDir, { recursive: true })
  for (let copyNumber = 1; ; copyNumber += 1) {
    const copyPath = join(folderDir, `${stem}${copyNumber === 1 ? '' : `-${copyNumber}`}${extension}`)

    try {
      copyFileSync(path, copyPath, constants.COPYFILE_EXCL)

      return copyPath
    } catch (failure) {
      if (failure.code !== 'EEXIST') {
        throw failure
      }
    }
  }
}

export const findSameFile = (folderDir, path) => {
  const size = statOf(path)?.size
  const candidates = listFilesUnder(folderDir).filter(candidate => statOf(candidate)?.size === size)
  const sum = candidates.length === 0 ? undefined : sumOf(path)

  return sum === undefined ? undefined : candidates.find(candidate => sumOf(candidate) === sum)
}

export const copyToRawFolder = (documentPath, path) =>
  copyInto(rawFolderNamed(rawFolderNameOf(documentPath)), path)

export const describeFailure = failure =>
  failure.code === 'EPERM' || failure.code === 'EACCES' ? 'this program is not allowed to read it' : failure.message

/**
 * Copies the documents a saved file names in another place, such as the Downloads folder, into Workdesk, and
 * changes each path to the copy. A raw document goes to the raw folder, and so do the files an epic or a tool names. Any
 * other file goes to the document's own folder, beside its screenshots.
 */
export const keepNamedFiles = (layout, filePath, { rawFolderName, isSavedBefore = false } = {}) => {
  if (layout.hasRawFolder === true && !isSavedBefore) {
    makeRawFolder(layout, filePath)
  }
  const rawSourceName = rawSourceNameOf(layout)
  const ownDir = layout.hasRawFolder ? rawFolderNamed(rawFolderNameOf(filePath)) : imagesDirOf(filePath)
  const folderDir = rawSourceName === undefined ? ownDir : rawFolderNamed(rawFolderName)
  const searchedDir = rawSourceName === undefined ? ownDir : rawRootDir()
  const fileText = readFileSync(filePath, 'utf8').replace(/\r/g, '')
  const { fields, body } = splitFrontMatter(fileText)
  const isWantedSection = name => rawSourceName === undefined || name === rawSourceName
  const rawPath = pathsOfRawSource(layout, body).find(isFile)
  const copies = new Map()
  const kept = []
  const failed = isSavedBefore
    ? []
    : findMissingFiles(layout, body).map(path => ({ path, reason: 'there is no file there' }))

  const keep = path => {
    try {
      const copyPath = findSameFile(searchedDir, path) ?? copyInto(folderDir, path)
      kept.push({ path, copyPath })

      return copyPath
    } catch (failure) {
      failed.push({ path, reason: describeFailure(failure) })

      return undefined
    }
  }
  const newBody = rewritePaths(body, isWantedSection, path => {
    if (!copies.has(path)) {
      const isToKeep = isFile(path) && !isInWorkdesk(path) && (path === rawPath || isDocumentToKeep(path))
      copies.set(path, isToKeep ? keep(path) : undefined)
    }

    return copies.get(path)
  })

  if (newBody !== body) {
    writeFileSync(filePath, fileText.slice(0, fileText.length - body.length) + newBody)
    invalidateDocumentCache(filePath)
  }

  const keptRawPath = copies.get(rawPath) ?? rawPath
  const isNewlyKept = copies.get(rawPath) !== undefined

  if (keptRawPath !== undefined && isInFolder(rawRootDir(), keptRawPath) && (isNewlyKept || fields.raw_sum === undefined)) {
    const isChangedSince = isSavedBefore && statOf(rawPath).mtimeMs > Date.parse(fields.created)
    setFrontMatterField(filePath, 'raw_sum', isChangedSince ? CHANGED_SINCE : (sumOf(keptRawPath) ?? CHANGED_SINCE))
  }

  return { kept, failed }
}

const isNamedIn = ({ kind, id }, document) => {
  const reference = new RegExp(`#${kind}:${id}(?![a-z0-9-])`)

  return document.sections.some(section => reference.test(section.body))
}

export const rawFolderNameFor = (document, owners) => {
  const owner = owners.find(candidate => isNamedIn(document, candidate))

  return owner === undefined ? undefined : rawFolderNameOf(owner.path)
}

/** The document with a raw folder that has this title, such as an epic or a tool. */
export const findRawFolderOwner = title => {
  const kinds = allKinds()

  return listDocuments()
    .filter(isActive)
    .find(document => kinds[document.kind].hasRawFolder && document.title.toLowerCase() === title.trim().toLowerCase())
}

export const layoutFinder = layouts => {
  const kinds = allKinds()
  const layoutOfKind = new Map(layouts.map(layout => [layout.kind, layout]))

  return ({ kind }) => layoutOfKind.get(kind) ?? kinds[kind]
}

const replacementChainPathsOf = (documentPath, allDocs) => {
  const chain = new Set()
  let currentPath = documentPath

  while (currentPath !== undefined) {
    const key = realPathOf(currentPath)

    if (chain.has(key)) {
      break
    }
    chain.add(key)

    if (!isFile(currentPath)) {
      break
    }

    const id = basename(currentPath, '.md')
    const { replaces } = splitFrontMatter(readFileSync(currentPath, 'utf8')).fields
    const earlierPath = replaces === undefined ? undefined : join(dirname(currentPath), `${replaces}.md`)

    currentPath = earlierPath !== undefined && canReplace(replaces, id) && isFile(earlierPath) ? earlierPath : undefined
  }

  for (const doc of allDocs) {
    if (doc.replaces !== undefined && chain.has(realPathOf(join(dirname(doc.path), `${doc.replaces}.md`)))) {
      chain.add(realPathOf(doc.path))
    }
  }

  return chain
}

export const makeRawFolder = (layout, documentPath) => {
  if (layout?.hasRawFolder !== true) {
    return undefined
  }

  if (isFile(documentPath)) {
    const id = basename(documentPath, '.md')
    const fields = splitFrontMatter(readFileSync(documentPath, 'utf8')).fields
    const earlierPath = fields.replaces === undefined ? undefined : join(dirname(documentPath), `${fields.replaces}.md`)
    const replacesEarlier = earlierPath !== undefined && canReplace(fields.replaces, id) && isFile(earlierPath)

    if (!isSafeRawFolderName(fields.raw_folder) && !replacesEarlier) {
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
          .map(doc => slugify(rawFolderNameOf(doc.path), ''))
          .filter(Boolean),
      )
      const diskSlugs = existsSync(rawRootDir())
        ? readdirSync(rawRootDir(), { withFileTypes: true })
            .filter(entry => entry.isDirectory())
            .map(entry => slugify(entry.name, ''))
            .filter(slug => slug !== '' && !chainFolderSlugs.has(slug))
        : []
      const usedSlugs = new Set([...otherOwners.map(doc => slugify(rawFolderNameOf(doc.path), '')), ...diskSlugs])
      const baseSlug = slugify(rawFolderNameOf(documentPath), '')

      if (baseSlug !== '') {
        let chosen = baseSlug

        if (usedSlugs.has(baseSlug)) {
          const maxSlugLength = 50
          let suffix = 2

          while (true) {
            const suffixPart = `-${suffix}`
            const trimmedBase = baseSlug.slice(0, Math.max(1, maxSlugLength - suffixPart.length)).replace(/-+$/, '')
            chosen = `${trimmedBase}${suffixPart}`
            if (!usedSlugs.has(slugify(chosen, ''))) {
              break
            }
            suffix += 1
          }
        }

        if (chosen !== fields.raw_folder) {
          setFrontMatterField(documentPath, 'raw_folder', chosen)
        }
      }
    }
  }

  const folderDir = rawFolderNamed(rawFolderNameOf(documentPath))
  mkdirSync(folderDir, { recursive: true })

  return folderDir
}

/** Does for the documents that are already saved what save and check do now. */
export const keepFilesOfSavedDocuments = layouts => {
  const layoutOf = layoutFinder(layouts)
  const documents = listDocuments().filter(isActive)
  const owners = documents.filter(document => layoutOf(document).hasRawFolder)

  return documents
    .filter(document => sectionsOf(layoutOf(document)).length > 0)
    .map(document => {
      const { kind, project, id, path } = document
      const layout = layoutOf(document)
      const isNamingFiles = pathsNamedIn(readFileSync(path, 'utf8'), () => true).some(isFile)

      if (!isNamingFiles) {
        return { path, kept: [], failed: [] }
      }
      recordChanges(document)
      const result = keepNamedFiles(layout, path, { rawFolderName: rawFolderNameFor(document, owners), isSavedBefore: true })
      recordChanges(readDocument(kind, project, id))

      return { path, ...result }
    })
}

/** Says for every file in the raw folders whether a document was made from it. The epics and tools of this project come first. */
export const describeRawFolders = (layouts, project) => {
  const layoutOf = layoutFinder(layouts)
  const everyDocument = listDocuments()
  const active = everyDocument.filter(isActive)
  const { ofProject, ofEveryProject } = splitByProject(active, project)
  const owners = [...ofProject, ...ofEveryProject].filter(document => layoutOf(document).hasRawFolder)
  const folderOf = owner => rawFolderNamed(rawFolderNameOf(owner.path))
  const shownDirs = owners.map(folderOf)
  const archivedDirs = everyDocument
    .filter(document => layoutOf(document).hasRawFolder)
    .map(folderOf)
    .filter(folderDir => !shownDirs.includes(folderDir))
  const madeFromRaw = everyDocument
    .filter(document => rawSourceNameOf(layoutOf(document)) !== undefined)
    .map(document => ({
      document,
      sum: document.fields.raw_sum,
      paths: pathsOfRawSource(layoutOf(document), readFileSync(document.path, 'utf8')),
    }))
  const newestOf = made => {
    const active = made.filter(({ document }) => isActive(document))

    return (active.length > 0 ? active : made.slice(0, 1)).map(({ document }) => document)
  }
  const describeFile = path => {
    const sum = sumOf(path)
    const same = madeFromRaw.filter(made => sum !== undefined && made.sum === sum)
    const earlier = madeFromRaw.filter(made => made.paths.includes(path))

    return {
      path,
      state: same.length > 0 ? 'saved' : earlier.length > 0 ? 'changed' : 'waiting',
      documents: newestOf(same.length > 0 ? same : earlier),
    }
  }
  for (const folderDir of [rawRootDir(), ...shownDirs]) {
    mkdirSync(folderDir, { recursive: true })
  }
  const everyFile = listFilesUnder(rawRootDir())

  return {
    folders: [
      ...owners.map(owner => ({
        folderDir: folderOf(owner),
        owner,
        files: everyFile.filter(path => isUnder(folderOf(owner), path)).map(describeFile),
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
