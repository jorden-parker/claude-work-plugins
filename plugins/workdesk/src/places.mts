import { existsSync, readFileSync, readdirSync } from 'node:fs'
import type { Dirent } from 'node:fs'
import { basename, dirname, join, relative, sep } from 'node:path'

import {
  RAW_FOLDER_NAME,
  allKinds,
  canReplace,
  folderNameOf,
  imagesDirOf,
  listDocuments,
  slugify,
  splitFrontMatter,
  workdeskRootDir,
} from './documents.mjs'
import { canOwn, createOwnerLookup } from './owners.mjs'
import type { DocumentRecord, FrontMatterFields, Layout } from './types.mjs'

// Every document has one home: the folder of its epic or tool, else of its repository, else Personal.
//   Epics/<name>/<id>.md, Tools/<name>/<id>.md    the epic or tool itself
//   <home>/<Kind folder>/<id>.md                  a document of that home
//   <home>/History/<Kind folder>/<id>.md          a version that a newer one replaced
//   <home>/Raw/                                   the raw documents of an epic or a tool
// Before, a document was in <Kind folder>/<project>/<id>.md. Those files are read where they are, until the
// user has them moved with workdesk organise.
export const PROJECTS_FOLDER_NAME = 'Projects'
export const PERSONAL_FOLDER_NAME = 'Personal'
export const HISTORY_FOLDER_NAME = 'History'
export const HOME_FOLDER_NAMES = [PROJECTS_FOLDER_NAME, PERSONAL_FOLDER_NAME, HISTORY_FOLDER_NAME]
// What belongs_to says when the user put a document with the ones about themselves.
export const PERSONAL_HOME = 'personal'
const DOCUMENT_FILE_PATTERN = /\.md$/
const ID_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}-\d{6}-(?=.)/
const SAFE_FOLDER_PATTERN = /^[A-Za-z0-9._-]+$/
const ONLY_DOTS_PATTERN = /^\.+$/
const MAX_NAME_LENGTH = 50

export type DocumentPlace = 'home' | 'legacy' | 'stray' | 'raw'

export interface PlaceKind extends Layout {
  legacyDirs: () => string[]
}

export type PlaceKindsMap = Record<string, PlaceKind>

export interface DocumentLocation {
  place: DocumentPlace
  homeDir?: string
  isHistory?: boolean
  folderKind?: string
  folderProject?: string
  ownerKind?: string
  isOwner?: boolean
}

export interface DocumentFileEntry extends DocumentLocation {
  path: string
}

export interface PlacedDocument {
  kind: string
  project: string
  id: string
  path?: string
  replacedBy?: string
  fields: FrontMatterFields
  repositories?: string[]
}

export interface PlacerDocument extends PlacedDocument {
  path: string
  location: DocumentLocation
}

export interface ChooseOwnerNameOptions {
  isTaken?: (name: string) => boolean
  isInSharedFolder?: boolean
}

export interface CreatePlacerOptions {
  ownerNames?: Map<string, string>
}

export interface Placer {
  homeDirOf: (document: PlacedDocument) => string
  pathOf: (document: PlacedDocument) => string
  isInWrongPlace: (document: PlacerDocument) => boolean
  newestOf: {
    (document: DocumentRecord): DocumentRecord
    (document: PlacedDocument): PlacedDocument
  }
}

export const isSafeFolderName = (name: unknown): name is string =>
  typeof name === 'string' && SAFE_FOLDER_PATTERN.test(name) && !ONLY_DOTS_PATTERN.test(name)

const entriesOf = (folderDir: string): Dirent[] => {
  try {
    return readdirSync(folderDir, { withFileTypes: true }).filter(entry => !entry.name.startsWith('.'))
  } catch {
    return []
  }
}

const foldersIn = (entries: Dirent[]): string[] =>
  entries.filter(entry => entry.isDirectory()).map(entry => entry.name)

const documentFilesIn = (entries: Dirent[]): string[] =>
  entries.filter(entry => entry.isFile() && DOCUMENT_FILE_PATTERN.test(entry.name)).map(entry => entry.name)

const readFields = (path: string): FrontMatterFields => {
  try {
    return splitFrontMatter(readFileSync(path, 'utf8').replace(/\r/g, '')).fields
  } catch {
    return {}
  }
}

const readKindFolders = (kinds: PlaceKindsMap): Map<string, string> => {
  const root = workdeskRootDir()
  const kindOfFolder = new Map<string, string>()

  for (const [kind, details] of Object.entries(kinds)) {
    kindOfFolder.set(folderNameOf({ ...details, kind }), kind)
    for (const legacyDir of details.legacyDirs()) {
      if (dirname(legacyDir) === root) {
        kindOfFolder.set(basename(legacyDir), kind)
      }
    }
  }

  return kindOfFolder
}

/**
 * Every markdown file in Workdesk that may be a document, with what its folder says about it. A place is `home`,
 * `legacy`, `stray` for a folder that no document belongs in, or `raw`. The folder is only a clue: what the file
 * itself says decides, in readDocumentAt.
 */
export const listDocumentFiles = (kinds: PlaceKindsMap = allKinds()): DocumentFileEntry[] => {
  const root = workdeskRootDir()
  const kindOfFolder = readKindFolders(kinds)
  const files: DocumentFileEntry[] = []
  const add = (folderDir: string, entries: Dirent[], details: DocumentLocation): void => {
    documentFilesIn(entries).forEach(name => files.push({ path: join(folderDir, name), ...details }))
  }

  // The folder beside a document, with its screenshots and files, holds no documents.
  const foldersOfDocumentsIn = (entries: Dirent[]): Set<string> =>
    new Set(documentFilesIn(entries).map(name => imagesDirOf(name)))
  const foldersToSearch = (entries: Dirent[]): string[] => {
    const ownFolders = foldersOfDocumentsIn(entries)

    return foldersIn(entries).filter(name => !ownFolders.has(name))
  }

  const addAllUnder = (folderDir: string, details: DocumentLocation): void => {
    const entries = entriesOf(folderDir)

    add(folderDir, entries, details)
    foldersToSearch(entries).forEach(name => addAllUnder(join(folderDir, name), details))
  }

  const addKindFolder = (folderDir: string, details: DocumentLocation): void => {
    const entries = entriesOf(folderDir)

    add(folderDir, entries, details)
    foldersToSearch(entries).forEach(name => addAllUnder(join(folderDir, name), { ...details, place: 'stray' }))
  }

  const addHome = (homeDir: string, details: Omit<DocumentLocation, 'place'>, isHistory = false): void => {
    const entries = entriesOf(homeDir)

    if (details.ownerKind === undefined || isHistory) {
      add(homeDir, entries, { ...details, place: 'stray' })
    }
    for (const name of foldersToSearch(entries)) {
      const folderDir = join(homeDir, name)

      if (name === HISTORY_FOLDER_NAME && !isHistory) {
        addHome(folderDir, details, true)
      } else if (name === RAW_FOLDER_NAME) {
        addAllUnder(folderDir, { place: 'raw' })
      } else if (kindOfFolder.has(name)) {
        addKindFolder(folderDir, { ...details, place: 'home', isHistory, folderKind: kindOfFolder.get(name) })
      } else {
        addAllUnder(folderDir, { ...details, place: 'stray' })
      }
    }
  }

  const addLegacyKindFolder = (kindDir: string, folderKind: string): void => {
    const entries = entriesOf(kindDir)

    add(kindDir, entries, { place: 'stray', folderKind })
    for (const name of foldersToSearch(entries)) {
      const folderDir = join(kindDir, name)

      if (!isSafeFolderName(name)) {
        addAllUnder(folderDir, { place: 'stray', folderKind })
      } else if (canOwn(folderKind, kinds)) {
        // Its own folder holds an epic or a tool. Before, all of them shared one, which readDocumentAt tells apart.
        add(folderDir, entriesOf(folderDir), {
          place: 'home',
          homeDir: folderDir,
          isHistory: false,
          folderKind,
          folderProject: name,
          isOwner: true,
        })
        addHome(folderDir, { homeDir: folderDir, ownerKind: folderKind })
      } else {
        addKindFolder(folderDir, { place: 'legacy', folderKind, folderProject: name })
      }
    }
  }

  const rootEntries = entriesOf(root)
  const legacyDirs = new Map(
    Object.entries(kinds).flatMap(([kind, details]) =>
      details.legacyDirs().map(legacyDir => [legacyDir, kind] as const),
    ),
  )

  add(root, rootEntries, { place: 'stray' })
  for (const name of foldersToSearch(rootEntries)) {
    const folderDir = join(root, name)

    // With CLAUDE_HANDOFFS_DIR set, the handoffs are there and nowhere else.
    if (legacyDirs.has(folderDir) || isKeptElsewhere(kindOfFolder.get(name))) {
      continue
    }
    if (name === PROJECTS_FOLDER_NAME) {
      const entries = entriesOf(folderDir)

      add(folderDir, entries, { place: 'stray' })
      foldersToSearch(entries).forEach(project =>
        addHome(join(folderDir, project), {
          homeDir: join(folderDir, project),
          ...(isSafeFolderName(project) ? { folderProject: project } : {}),
        }),
      )
    } else if (name === PERSONAL_FOLDER_NAME) {
      addHome(folderDir, { homeDir: folderDir })
    } else if (name === RAW_FOLDER_NAME) {
      addAllUnder(folderDir, { place: 'raw' })
    } else {
      addAllUnder(folderDir, { place: 'stray' })
    }
  }
  for (const [legacyDir, kind] of legacyDirs) {
    addLegacyKindFolder(legacyDir, kind)
  }

  return files
}

/** The names of the folders in every home, which are kinds of documents. */
export const listFolderNamesInHomes = (ownerFolderNames: string[]): Set<string> => {
  const root = workdeskRootDir()
  const homeDirs = [
    join(root, PERSONAL_FOLDER_NAME),
    ...[PROJECTS_FOLDER_NAME, ...ownerFolderNames].flatMap(name =>
      foldersIn(entriesOf(join(root, name))).map(home => join(root, name, home)),
    ),
  ]

  return new Set(
    homeDirs.flatMap(homeDir => [homeDir, join(homeDir, HISTORY_FOLDER_NAME)]).flatMap(dir => foldersIn(entriesOf(dir))),
  )
}

// Files where a document usually is, so that finding one by its kind, project and id needs no search.
export const usualFilesOf = (
  kind: string,
  project: string,
  id: string,
  kinds: PlaceKindsMap,
): DocumentFileEntry[] => {
  const folderName = folderNameOf({ ...kinds[kind], kind })
  const homes: Array<{ homeDir: string; folderProject?: string }> = [
    { homeDir: join(workdeskRootDir(), PROJECTS_FOLDER_NAME, project), folderProject: project },
    { homeDir: join(workdeskRootDir(), PERSONAL_FOLDER_NAME) },
  ]

  return [
    ...homes.map(
      (home): DocumentFileEntry => ({
        path: join(home.homeDir, folderName, `${id}.md`),
        place: 'home',
        isHistory: false,
        folderKind: kind,
        ...home,
      }),
    ),
    ...(canOwn(kind, kinds)
      ? []
      : kinds[kind].legacyDirs().map(
          (legacyDir): DocumentFileEntry => ({
            path: join(legacyDir, project, `${id}.md`),
            place: 'legacy',
            folderKind: kind,
            folderProject: project,
          }),
        )),
  ]
}

/** An epic or a tool was saved in a folder that it shared, before each had its own. */
export const isInSharedFolder = (
  { folderProject }: { folderProject?: string },
  fields: FrontMatterFields,
  filedUnder?: string,
): boolean => fields.raw_folder === undefined || folderProject === filedUnder || folderProject === fields.project

const stepsBelowRoot = (path: string): string[] => relative(workdeskRootDir(), path).split(sep)

/** The folder of an epic or a tool, or undefined while its file is still in a shared folder. */
export const homeDirOfOwnerFile = (documentPath: string): string | undefined => {
  const kinds: PlaceKindsMap = allKinds()
  const steps = stepsBelowRoot(documentPath)
  const kindFolder = steps[0]
  const ownerFolder = steps[1]
  const kind = kindFolder === undefined ? undefined : readKindFolders(kinds).get(kindFolder)
  const isOwnFile = steps.length === 3 || (steps.length === 5 && steps[2] === HISTORY_FOLDER_NAME)

  if (kind === undefined || kindFolder === undefined || ownerFolder === undefined || !canOwn(kind, kinds) || !isOwnFile) {
    return undefined
  }

  return isInSharedFolder({ folderProject: ownerFolder }, readFields(documentPath), kinds[kind].filedUnder)
    ? undefined
    : join(workdeskRootDir(), kindFolder, ownerFolder)
}

const earlierFileOf = (documentPath: string, earlierId: string): string | undefined => {
  const folderDir = dirname(documentPath)
  const homeDir = homeDirOfOwnerFile(documentPath)
  const folderName = homeDir === undefined ? undefined : stepsBelowRoot(documentPath)[0]

  return [
    join(folderDir, `${earlierId}.md`),
    ...(homeDir === undefined || folderName === undefined
      ? []
      : [join(homeDir, HISTORY_FOLDER_NAME, folderName, `${earlierId}.md`)]),
  ].find(path => existsSync(path))
}

/** The name an epic or a tool has among the folders. A version that replaces an earlier one keeps it. */
export const rawFolderNameOf = (documentPath: string, visited = new Set<string>()): string => {
  const id = basename(documentPath, '.md')
  const fields = existsSync(documentPath) ? readFields(documentPath) : {}

  if (isSafeFolderName(fields.raw_folder)) {
    return fields.raw_folder
  }
  if (visited.has(documentPath)) {
    return id.replace(ID_TIMESTAMP_PATTERN, '')
  }
  visited.add(documentPath)

  const { replaces } = fields
  const earlierPath =
    replaces !== undefined && canReplace(replaces, id) ? earlierFileOf(documentPath, replaces) : undefined

  return earlierPath === undefined ? id.replace(ID_TIMESTAMP_PATTERN, '') : rawFolderNameOf(earlierPath, visited)
}

export const rawRootDir = (): string => join(workdeskRootDir(), RAW_FOLDER_NAME)
export const sharedRawDirNamed = (name?: string): string =>
  name === undefined ? rawRootDir() : join(rawRootDir(), slugify(name, ''))

/** Where the raw documents of an epic or a tool are kept. */
export const rawDirOfOwner = (documentPath: string): string => {
  const homeDir = homeDirOfOwnerFile(documentPath)

  return homeDir === undefined ? sharedRawDirNamed(rawFolderNameOf(documentPath)) : join(homeDir, RAW_FOLDER_NAME)
}

/** Every folder that holds raw documents: the shared one, and the one of each epic and tool. */
export const listRawDirs = (): string[] => {
  const kinds: PlaceKindsMap = allKinds()
  const ownerDirs = [...readKindFolders(kinds)]
    .filter(([, kind]) => canOwn(kind, kinds))
    .flatMap(([folderName]) => {
      const kindDir = join(workdeskRootDir(), folderName)

      return foldersIn(entriesOf(kindDir)).map(name => join(kindDir, name, RAW_FOLDER_NAME))
    })

  return [rawRootDir(), ...ownerDirs.filter(folderDir => existsSync(folderDir))]
}

/** A folder name that no other epic or tool has, in any letter case. */
export const chooseOwnerName = (
  layout: Pick<Layout, 'kind' | 'filedUnder'>,
  title: string,
  { isTaken, isInSharedFolder: isShared = false }: ChooseOwnerNameOptions = {},
): string => {
  const kinds: PlaceKindsMap = allKinds()
  const ownerFolderNames = [...readKindFolders(kinds)]
    .filter(([, kind]) => canOwn(kind, kinds))
    .map(([name]) => name)
  const isUsed =
    isTaken ??
    (() => {
      const used = new Set(
        [
          ...listDocuments()
            .filter(document => canOwn(document.kind, kinds))
            .map(document => slugify(rawFolderNameOf(document.path), '')),
          ...[rawRootDir(), ...ownerFolderNames.map(name => join(workdeskRootDir(), name))].flatMap(folderDir =>
            foldersIn(entriesOf(folderDir)),
          ),
        ].map(name => name.toLowerCase()),
      )

      return (name: string) => used.has(name)
    })()
  const base = slugify(title, layout.kind)
  // The shared folder of before is called Workdesk, and a Mac does not tell the two names apart.
  const wanted = !isShared && base === layout.filedUnder?.toLowerCase() ? `${base}-${layout.kind}` : base

  if (!isUsed(wanted)) {
    return wanted
  }
  for (let number = 2; ; number += 1) {
    const name = `${wanted.slice(0, MAX_NAME_LENGTH - `-${number}`.length).replace(/-+$/, '')}-${number}`

    if (!isUsed(name)) {
      return name
    }
  }
}

/** The folder name an epic or tool that is still in a shared folder gets when it moves to its own. */
export const ownerNameOf = (document: Pick<DocumentRecord, 'kind' | 'path'>): string => {
  const name = rawFolderNameOf(document.path)
  const { filedUnder } = allKinds()[document.kind]

  return name.toLowerCase() === filedUnder?.toLowerCase() ? `${name}-${document.kind}` : name
}

export const isKeptElsewhere = (kind: string | undefined): boolean =>
  kind === 'handoff' && Boolean(process.env.CLAUDE_HANDOFFS_DIR)

const newestVersionLookup = (documents: DocumentRecord[]) => {
  const keyOf = ({ kind, project }: Pick<PlacedDocument, 'kind' | 'project'>, id: string): string =>
    `${kind}/${project}/${id}`
  const byVersion = new Map(documents.map(document => [keyOf(document, document.id), document]))

  function newestOf(document: DocumentRecord): DocumentRecord
  function newestOf(document: PlacedDocument): PlacedDocument
  function newestOf(document: PlacedDocument): PlacedDocument {
    const seen = new Set<string>()
    let newest = document

    while (newest.replacedBy !== undefined && !seen.has(newest.id)) {
      seen.add(newest.id)
      const next = byVersion.get(keyOf(newest, newest.replacedBy))

      if (next === undefined) {
        break
      }
      newest = next
    }

    return newest
  }

  return newestOf
}

// A folder without git is no repository, so what was saved there has no project to go with.
const isSavedOutsideRepository = ({ branch, main_folder: mainFolder }: FrontMatterFields): boolean =>
  branch === 'none' && mainFolder === undefined

/** Works out the folder a document belongs in, from what the document says and never from where it is. */
export const createPlacer = (
  documents: DocumentRecord[] = listDocuments(),
  kinds: PlaceKindsMap = allKinds(),
  { ownerNames = new Map<string, string>() }: CreatePlacerOptions = {},
): Placer => {
  const root = workdeskRootDir()
  const { ownerOf } = createOwnerLookup(documents)
  const newestOf = newestVersionLookup(documents)
  const homeDirOfOwner = (owner: PlacedDocument): string => {
    const ownerPath = owner.path

    return (
      (ownerPath === undefined ? undefined : homeDirOfOwnerFile(ownerPath)) ??
      join(
        root,
        folderNameOf({ ...kinds[owner.kind], kind: owner.kind }),
        (ownerPath === undefined ? undefined : ownerNames.get(ownerPath)) ??
          ownerNameOf({ kind: owner.kind, path: ownerPath ?? '' }),
      )
    )
  }

  const homeDirOf = (document: PlacedDocument): string => {
    const newest = newestOf(document)
    const { kind, project, repositories = [] } = newest
    const layout = kinds[kind]

    if (canOwn(kind, kinds)) {
      return homeDirOfOwner(newest)
    }
    const owner = ownerOf(newest)

    if (owner !== undefined && layout.isPersonal !== true) {
      return homeDirOfOwner(owner)
    }
    if (newest.fields.belongs_to === PERSONAL_HOME) {
      return join(root, PERSONAL_FOLDER_NAME)
    }
    if (layout.filedUnder === undefined) {
      return isSavedOutsideRepository(newest.fields)
        ? join(root, PERSONAL_FOLDER_NAME)
        : join(root, PROJECTS_FOLDER_NAME, project)
    }

    return repositories.length === 1 && isSafeFolderName(repositories[0])
      ? join(root, PROJECTS_FOLDER_NAME, repositories[0])
      : join(root, PERSONAL_FOLDER_NAME)
  }

  const pathOf = (document: PlacedDocument): string => {
    const { kind, id, replacedBy } = document

    if (isKeptElsewhere(kind)) {
      return join(kinds[kind].legacyDirs()[0], document.project, `${id}.md`)
    }
    const homeDir = homeDirOf(document)
    const folderName = folderNameOf({ ...kinds[kind], kind })

    return replacedBy !== undefined
      ? join(homeDir, HISTORY_FOLDER_NAME, folderName, `${id}.md`)
      : canOwn(kind, kinds)
        ? join(homeDir, `${id}.md`)
        : join(homeDir, folderName, `${id}.md`)
  }

  // A file in the folders of before is not in the wrong place, as long as that folder is the right one of them.
  const isInWrongPlace = (document: PlacerDocument): boolean => {
    const { kind, project, fields, location } = document
    const isInFolderOfItsKind = location.folderKind === kind

    if (location.place === 'legacy') {
      // An epic or a tool written by hand has a folder of its own, but no details that say so.
      if (isInFolderOfItsKind && canOwn(kind, kinds) && fields.project === undefined) {
        return false
      }

      return !isInFolderOfItsKind || ![project, fields.project].includes(location.folderProject)
    }

    return location.place !== 'home' || !isInFolderOfItsKind || location.homeDir !== homeDirOf(document)
  }

  return { homeDirOf, pathOf, isInWrongPlace, newestOf }
}
