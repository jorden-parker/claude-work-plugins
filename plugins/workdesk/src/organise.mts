import { constants, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'

import { answerFor, inStore, isInStore, isRawAnswer, readAnswers, writeAnswers } from './answers.mjs'
import { changesFolderDir } from './changes.mjs'
import {
  allKinds,
  describeMoment,
  findKindByHeadings,
  folderNameOf,
  hasOwnDetails,
  imagesDirOf,
  isKind,
  listDocuments,
  parseDocument,
  readStore,
  slugify,
  splitFrontMatter,
  workdeskRootDir,
  writeFileAtomic,
} from './documents.mjs'
import { isFile, isInWorkdesk, listFilesUnder, pathsNamedIn, pathsOfRawSource } from './kept-files.mjs'
import { listSessionFiles, sessionRootDirs } from './lost-files.mjs'
import { applyMoves } from './moves.mjs'
import type { FailedMoveEntry, MoveEntry, MovedEntry } from './moves.mjs'
import { canBelong, canOwn, createOwnerLookup, findOwner } from './owners.mjs'
import {
  PERSONAL_HOME,
  createPlacer,
  homeDirOfOwnerFile,
  isKeptElsewhere,
  isSafeFolderName,
  ownerNameOf,
  rawFolderNameOf,
  rawRootDir,
  sharedRawDirNamed,
} from './places.mjs'
import type { DocumentFileEntry, DocumentLocation, PlaceKindsMap, Placer, PlacerDocument } from './places.mjs'
import { resolveProjectName } from './projects.mjs'
import type { DocumentRecord, FrontMatterFields, Layout, ParsedSection } from './types.mjs'

const BACKUPS_FOLDER_NAME = '.backups'
const STORE_FOLDER_NAME = 'Workdesk'
const HANDOFFS_FOLDER_NAME = 'Handoffs elsewhere'
const UNDONE_FOLDER_NAME = 'Undone copies'
const MANIFEST_FILE_NAME = 'moves.json'
const DATED_ID_PATTERN = /^\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+$/
const PAGE_IN_SESSION_PATTERN = /\/doc\/([a-z0-9-]+)\/([A-Za-z0-9._-]+)\/(\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+)/g
const NAMED_REFERENCE_PATTERN = /(?<![\w/])#([a-z][a-z0-9-]*):([a-z0-9-]+)/g
const FOLDERS_NOT_SEARCHED = new Set(['node_modules', 'Library'])
const MAX_SEARCH_DEPTH = 8
const PLACES_THAT_STAY = ['leave', 'ignore']
const PERSONAL_CHECKOUT_DEFAULTS: ReadonlyArray<readonly [string, string | undefined]> = [
  ['branch', 'none'],
  ['commit', 'none'],
  ['cwd', undefined],
  ['repo', undefined],
  ['main_folder', undefined],
]

export interface StoreDocument extends DocumentRecord {
  location: DocumentLocation
  bodyRevision: string
  replaces: string | undefined
  repositories?: string[]
}

export interface StoreCopy {
  document: StoreDocument
  sameAs: StoreDocument
}

export interface StoreSnapshot {
  documents: StoreDocument[]
  copies: StoreCopy[]
  unsorted: DocumentFileEntry[]
}

export interface MisplacedCheck {
  pathOf: Placer['pathOf']
  isMisplaced: (document: PlacerDocument) => boolean
}

export type RememberAskedResult =
  | { owner: DocumentRecord; problem?: undefined }
  | { owner?: undefined; problem: string }

export interface RememberPlacesOptions {
  kind?: string
  isRaw?: boolean
}

export type RememberPlacesResult =
  | { place: string; paths: string[]; problem?: undefined }
  | { place?: undefined; paths?: undefined; problem: string }

export interface PlannedMove extends MoveEntry {
  kind: string
  reason: string
  isCopy?: boolean
  copiedFrom?: string
}

export interface FileQuestion {
  path: string
  kind?: string
  reason: string
  owner?: undefined
}

export interface OwnerQuestion {
  owner: DocumentRecord
  project: string
  paths: string[]
}

export type OrganiseQuestion = FileQuestion | OwnerQuestion

export interface LeftAloneEntry {
  path: string
  reason: string
}

export interface PlanOrganisingOptions {
  kind?: string
  folder?: string
}

export interface OrganisePlan {
  certain: PlannedMove[]
  assumed: PlannedMove[]
  questions: OrganiseQuestion[]
  leftAlone: LeftAloneEntry[]
  revision: string
  root: string
}

export interface OrganiseOptions {
  kind?: string
  folder?: string
  revision: string
  isOnlyCertain?: boolean
}

export type OrganiseResult =
  | {
      problem: string
      moved?: undefined
      failed?: undefined
      corrected?: undefined
      broken?: undefined
      backupDir?: undefined
    }
  | {
      problem?: undefined
      moved: Array<MovedEntry<PlannedMove>>
      failed: Array<FailedMoveEntry<PlannedMove>>
      corrected?: string[]
      broken: string[]
      backupDir?: string
    }

export type UndoOrganisingResult =
  | { problem: string; moved?: undefined; failed?: undefined; backupDir?: undefined }
  | {
      problem?: undefined
      moved: Array<MovedEntry<MoveEntry>>
      failed: Array<FailedMoveEntry<MoveEntry>>
      backupDir: string
    }

interface Clue {
  kind: string
  project: string
  source: string
}

interface ClueSummary {
  kind: string | undefined
  project: string | undefined
  sources: string[]
  isConflicting: boolean
}

interface LooseFile {
  path: string
  id: string
  fields: FrontMatterFields
  sections: ParsedSection[]
  title: string
}

interface Decision {
  document: StoreDocument
  stays?: string
  question?: string
  rawOwner?: string
  sureness?: 'certain' | 'assumed'
  reason?: string
  isOwnerChanged?: boolean
  isOwnerUnclear?: DocumentRecord[]
  hasNoOwner?: boolean
}

interface ManifestMove {
  kind: string
  from: string
  to: string
  fields?: Record<string, string | null>
  hasFolder?: boolean
  copiedFrom?: string
}

interface Manifest {
  moves: ManifestMove[]
  undone?: boolean
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** The files that do not say what they are, without those the user said are no Workdesk documents. */
export const listUnsorted = (store: StoreSnapshot = readStore()): DocumentFileEntry[] => {
  const answers = readAnswers()

  return store.unsorted.filter(({ path }) => answerFor(answers, path)?.place !== 'ignore')
}

/** Says which documents are where they do not belong, without those the user said to leave there. */
export const createMisplacedCheck = (
  documents: DocumentRecord[],
  kinds: PlaceKindsMap = allKinds(),
): MisplacedCheck => {
  const answers = readAnswers()
  const { isInWrongPlace, pathOf } = createPlacer(documents, kinds)

  return {
    pathOf,
    isMisplaced: document => {
      const place = answerFor(answers, document.path)?.place

      return (place === undefined || !PLACES_THAT_STAY.includes(place)) && isInWrongPlace(document)
    },
  }
}

const askedKeyOf = (owner: Pick<DocumentRecord, 'kind' | 'id'>, project: string): string =>
  `${owner.kind}:${owner.id} ${project}`

/** Remembers that the documents of a repository do not all belong to an epic or a tool that lists it. */
export const rememberAsked = (written: string, project: string): RememberAskedResult => {
  const { owner, problem } = findOwner(written)

  if (owner === undefined) {
    return { problem }
  }
  const answers = readAnswers()

  writeAnswers({ ...answers, asked: [...new Set([...answers.asked, askedKeyOf(owner, project)])] })

  return { owner }
}

const findFile = (written: string): string | undefined => {
  const path = resolve(written.replace(/^~(?=\/)/, homedir()))
  const candidates = [path, join(workdeskRootDir(), written)].filter(isFile)

  if (candidates.length > 0) {
    return candidates[0]
  }
  const id = written.replace(/^#[a-z0-9-]+:/, '')
  const matching = listDocuments().filter(document => document.id === id)

  return matching.length === 1 ? matching[0].path : undefined
}

const readPlace = (written: string): { place: string; problem?: undefined } | { place?: undefined; problem: string } => {
  if ([...PLACES_THAT_STAY, 'raw', 'personal'].includes(written)) {
    return { place: written }
  }
  if (written.startsWith('project:') && isSafeFolderName(written.slice('project:'.length))) {
    return { place: written }
  }
  const { owner, problem } = findOwner(written)

  return owner === undefined ? { problem } : { place: `${owner.kind}:${owner.id}` }
}

/** Remembers where the user said that files belong. It moves nothing. */
export const rememberPlaces = (
  writtenFiles: string[],
  writtenPlace: string,
  { kind, isRaw = false }: RememberPlacesOptions = {},
): RememberPlacesResult => {
  const { place, problem } = readPlace(writtenPlace)

  if (problem !== undefined) {
    return { problem }
  }
  if (kind !== undefined && !isKind(kind)) {
    return { problem: `There is no kind ${kind}. workdesk kinds prints them.` }
  }
  const resolved: Array<{ written: string; path: string }> = []
  const missing: string[] = []

  for (const written of writtenFiles) {
    const path = findFile(written)

    if (path === undefined) {
      missing.push(written)
    } else {
      resolved.push({ written, path })
    }
  }
  if (missing.length > 0) {
    return { problem: `Not a file or the whole id of one saved document: ${missing.join(', ')}` }
  }
  const answers = readAnswers()
  const answer = { place, ...(kind === undefined ? {} : { kind }), ...(isRaw ? { isRaw } : {}) }

  writeAnswers({
    ...answers,
    files: { ...answers.files, ...Object.fromEntries(resolved.map(({ path }) => [inStore(path), answer])) },
  })

  return { place, paths: resolved.map(({ path }) => path) }
}

// Claude Code's session records hold the address that a save printed, which names the kind and the project.
const readSessionClues = (ids: Set<string>): Map<string, Clue[]> => {
  const clues = new Map<string, Clue[]>()

  if (ids.size === 0) {
    return clues
  }
  for (const { path } of sessionRootDirs().flatMap(dir => listSessionFiles(dir, 0))) {
    let text = ''

    try {
      text = readFileSync(path, 'utf8')
    } catch {
      continue
    }
    for (const [, kind, project, id] of text.matchAll(PAGE_IN_SESSION_PATTERN)) {
      if (ids.has(id)) {
        clues.set(id, [...(clues.get(id) ?? []), { kind, project, source: 'the session that saved it' }])
      }
    }
  }

  return clues
}

const readLogClues = (ids: Set<string>): Map<string, Clue[]> => {
  const clues = new Map<string, Clue[]>()
  const foldersIn = (dir: string): string[] => {
    try {
      return readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name)
    } catch {
      return []
    }
  }

  for (const kind of ids.size === 0 ? [] : foldersIn(changesFolderDir())) {
    for (const project of foldersIn(join(changesFolderDir(), kind))) {
      for (const id of ids) {
        if (existsSync(join(changesFolderDir(), kind, project, `${id}.json`))) {
          clues.set(id, [...(clues.get(id) ?? []), { kind, project, source: 'its change log' }])
        }
      }
    }
  }

  return clues
}

const readLinkClues = (ids: Set<string>, documents: DocumentRecord[]): Map<string, Clue[]> => {
  const clues = new Map<string, Clue[]>()

  for (const document of ids.size === 0 ? [] : documents) {
    for (const { body } of document.sections) {
      for (const [, kind, id] of body.matchAll(NAMED_REFERENCE_PATTERN)) {
        if (ids.has(id) && document.id !== id) {
          clues.set(id, [
            ...(clues.get(id) ?? []),
            { kind, project: document.project, source: `${document.title}, which names it` },
          ])
        }
      }
    }
  }

  return clues
}

const onlyOne = (values: string[]): string | undefined => {
  const different = [...new Set(values)]

  return different.length === 1 ? different[0] : undefined
}

/** What is known about files that do not say it themselves. Only clues that agree count. */
const createClueReader = (
  paths: string[],
  documents: DocumentRecord[],
  kinds: PlaceKindsMap,
): ((id: string) => ClueSummary) => {
  const ids = new Set(paths.map(path => basename(path, '.md')).filter(id => DATED_ID_PATTERN.test(id)))
  const sources = [readLogClues(ids), readSessionClues(ids), readLinkClues(ids, documents)]

  return id => {
    const found = sources.flatMap(source => source.get(id) ?? []).filter(({ kind }) => isKind(kind, kinds))
    const kind = onlyOne(found.map(clue => clue.kind))
    const project = kind === undefined ? undefined : (kinds[kind].filedUnder ?? onlyOne(found.map(clue => clue.project)))

    return {
      kind,
      project,
      sources: [...new Set(found.map(({ source }) => source))],
      isConflicting: found.length > 0 && project === undefined,
    }
  }
}

const isSameText = (one: string, other: string): boolean => {
  try {
    return readFileSync(one).equals(readFileSync(other))
  } catch {
    return false
  }
}

const mentions = (document: Pick<DocumentRecord, 'sections'>, { kind, id }: Pick<DocumentRecord, 'kind' | 'id'>): boolean =>
  document.sections.some(({ body }) => new RegExp(`(?<![\\w/])#${kind}:${id}(?![a-z0-9-])`).test(body))

// A repository that was renamed has documents under both names. A second clone that is still there keeps its own.
const findRenamedProjects = (documents: DocumentRecord[]): Map<string, string> => {
  const byRepo = new Map<string, DocumentRecord[]>()

  for (const document of documents) {
    const { repo } = document.fields

    if (repo !== undefined && !repo.startsWith('local:') && document.fields.project === document.project) {
      byRepo.set(repo, [...(byRepo.get(repo) ?? []), document])
    }
  }
  const isStillThere = (document: DocumentRecord, name: string): boolean =>
    [document.fields.main_folder, document.fields.cwd].some(
      dir => typeof dir === 'string' && isAbsolute(dir) && existsSync(dir) && resolveProjectName(dir) === name,
    )

  return new Map(
    [...byRepo].flatMap(([repo, ofRepo]) => {
      const newest = ofRepo.reduce((latest, document) => (document.id > latest.id ? document : latest))
      const oldNames = [...new Set(ofRepo.map(({ project }) => project))].filter(
        name =>
          name !== newest.project &&
          !ofRepo.some(document => document.project === name && isStillThere(document, name)),
      )

      return oldNames.map(name => [`${repo} ${name}`, newest.project] as const)
    }),
  )
}

const detailsToAdd = (
  { kind, id, project, fields }: Pick<DocumentRecord, 'kind' | 'id' | 'project' | 'fields'>,
  layout: Pick<Layout, 'filedUnder'>,
): FrontMatterFields => ({
  ...(fields.kind === kind ? {} : { kind }),
  ...(fields.id === id ? {} : { id }),
  ...(fields.project === project ? {} : { project }),
  ...(layout.filedUnder === undefined
    ? {}
    : Object.fromEntries(
        PERSONAL_CHECKOUT_DEFAULTS.filter(([name, value]) => fields[name] !== undefined && fields[name] !== value),
      )),
})

// Epics and tools that shared a folder may have the same name.
const chooseOwnerNames = (documents: DocumentRecord[], kinds: PlaceKindsMap): Map<string, string> => {
  const owners = documents.filter(document => canOwn(document.kind, kinds) && document.replacedBy === undefined)
  const used = new Set(
    owners.flatMap(({ path }) => homeDirOfOwnerFile(path) ?? []).map(dir => basename(dir).toLowerCase()),
  )
  const names = new Map<string, string>()

  for (const owner of owners
    .filter(({ path }) => homeDirOfOwnerFile(path) === undefined)
    .sort((a, b) => a.id.localeCompare(b.id))) {
    const wanted = ownerNameOf(owner)
    let name = wanted

    for (let number = 2; used.has(name.toLowerCase()); number += 1) {
      name = `${wanted}-${number}`
    }
    used.add(name.toLowerCase())
    names.set(owner.path, name)
  }

  return names
}

const searchFolder = (folderDir: string, depth = 0): string[] => {
  let entries: Array<{ name: string; isDirectory: () => boolean; isFile: () => boolean }> = []

  try {
    entries = readdirSync(folderDir, { withFileTypes: true }).filter(({ name }) => !name.startsWith('.'))
  } catch {
    return []
  }
  const ids = new Set(
    entries.filter(entry => entry.isFile() && entry.name.endsWith('.md')).map(({ name }) => basename(name, '.md')),
  )

  return entries.flatMap(entry => {
    const path = join(folderDir, entry.name)

    if (entry.isDirectory()) {
      return FOLDERS_NOT_SEARCHED.has(entry.name) ||
        ids.has(entry.name) ||
        depth >= MAX_SEARCH_DEPTH ||
        path === workdeskRootDir()
        ? []
        : searchFolder(path, depth + 1)
    }

    return entry.isFile() && entry.name.endsWith('.md') ? [path] : []
  })
}

const readLooseFile = (path: string): LooseFile => {
  const fileText = readFileSync(path, 'utf8').replace(/\r/g, '')
  const { fields, body } = splitFrontMatter(fileText)
  const parsed = parseDocument(body)

  return {
    path,
    id: basename(path, '.md'),
    fields,
    sections: parsed.sections,
    title: parsed.title ?? fields.title ?? basename(path, '.md'),
  }
}

const createdAtOf = ({ path, fields }: Pick<LooseFile, 'path' | 'fields'>): string =>
  fields.created ?? describeMoment(statSync(path).mtime).createdAt

/**
 * Works out what is out of place and where it belongs. Entries are `certain` when the document itself says so,
 * `assumed` when clues agree, and `questions` when only the user can tell. Nothing is moved.
 */
export const planOrganising = ({ kind: wantedKind, folder }: PlanOrganisingOptions = {}): OrganisePlan => {
  const kinds: PlaceKindsMap = allKinds()
  const store: StoreSnapshot = readStore(kinds)
  const documents = listDocuments({ store }) as StoreDocument[]
  const answers = readAnswers()
  const root = workdeskRootDir()
  const certain: PlannedMove[] = []
  const assumed: PlannedMove[] = []
  const questions: OrganiseQuestion[] = []
  const leftAlone: LeftAloneEntry[] = []
  const ownerNames = chooseOwnerNames(documents, kinds)
  const { owners, ownerOf, newestOf: newestOwnerOf } = createOwnerLookup(documents)
  const activeOwners = owners.filter(owner => owner.replacedBy === undefined && !owner.isArchived)
  const renamedProjects = findRenamedProjects(documents)
  const looseFiles = (
    folder === undefined ? listUnsorted(store).map(({ path }) => path) : searchFolder(folder)
  ).map(readLooseFile)
  const undetailed = documents.filter(
    ({ kind, fields }) => fields.project === undefined && kinds[kind].filedUnder === undefined,
  )
  const cluesFor = createClueReader([...looseFiles, ...undetailed].map(({ path }) => path), documents, kinds)
  const ownerFieldOf = (place: string): string | undefined =>
    /^[a-z0-9-]+:/.test(place) && !place.startsWith('project:') ? place : undefined

  // Decides one document that is in Workdesk. The result says what changes, how sure that is, and why.
  const decide = (document: StoreDocument): Decision => {
    const { kind, id, project, fields, location, path } = document
    const layout = kinds[kind]
    const answer = answerFor(answers, path)

    if (answer !== undefined && PLACES_THAT_STAY.includes(answer.place)) {
      return { document, stays: 'you said to leave it' }
    }
    if (answer !== undefined && isRawAnswer(answer)) {
      return {
        document,
        rawOwner: ownerFieldOf(answer.place),
        sureness: 'certain',
        reason: 'you said it is a raw document',
      }
    }
    if (answer !== undefined) {
      const newKind = answer.kind ?? kind
      const newProject =
        kinds[newKind].filedUnder ?? (answer.place.startsWith('project:') ? answer.place.slice(8) : project)
      const belongsTo = answer.place === 'personal' ? PERSONAL_HOME : ownerFieldOf(answer.place)

      return {
        document: { ...document, kind: newKind, project: newProject, fields: { ...fields, belongs_to: belongsTo } },
        isOwnerChanged: fields.belongs_to !== belongsTo,
        sureness: 'certain',
        reason: 'you said where it belongs',
      }
    }
    let decided: Decision = { document, sureness: 'certain', reason: 'its own details say so' }

    if (fields.project === undefined && layout.filedUnder === undefined) {
      const clues = cluesFor(id)

      if (clues.project === undefined) {
        return {
          document,
          question: `${clues.isConflicting ? 'its clues disagree' : 'it does not say which project it belongs to'}. Its folder suggests project:${project}`,
        }
      }
      decided = {
        document: { ...document, project: clues.project },
        sureness: 'assumed',
        reason: `from ${clues.sources.join(' and ')}`,
      }
    }
    const newName = renamedProjects.get(`${fields.repo} ${project}`)

    if (newName !== undefined && fields.project === project) {
      decided = {
        document: { ...document, project: newName },
        sureness: 'assumed',
        reason: `its repository is now called ${newName}`,
      }
    }
    if (location.place === 'raw') {
      decided = { ...decided, sureness: 'assumed', reason: 'it is a saved document among the raw ones' }
    }
    if (!canBelong(layout) || fields.belongs_to !== undefined || document.replacedBy !== undefined) {
      return decided
    }
    const naming = [
      ...new Set(
        activeOwners
          .filter(owner => mentions(owner, document) || mentions(document, owner))
          .map(owner => newestOwnerOf(owner)),
      ),
    ]

    if (naming.length > 1) {
      return { ...decided, isOwnerUnclear: naming }
    }

    return naming.length === 0
      ? { ...decided, hasNoOwner: true }
      : {
          document: { ...decided.document, fields: { ...fields, belongs_to: `${naming[0].kind}:${naming[0].id}` } },
          isOwnerChanged: true,
          sureness: 'assumed',
          reason: `it and ${naming[0].title} name each other, or one names the other`,
        }
  }

  const decisions = documents.map(decide)
  // Each document as it will be, so that the versions of one, and what belongs to an epic, end up together.
  const placer = createPlacer(
    decisions.map(({ document }) => document),
    kinds,
    { ownerNames },
  )
  const originals = new Map(documents.map(document => [document.path, document]))
  const isWanted = (kind: string): boolean => wantedKind === undefined || kind === wantedKind
  const add = (sureness: 'certain' | 'assumed', entry: PlannedMove): void => {
    ;(sureness === 'certain' ? certain : assumed).push(entry)
  }
  const rawDirOf = (reference: string | undefined): string => {
    const owner = reference === undefined ? undefined : ownerOf({ fields: { belongs_to: reference } })

    return owner === undefined ? rawRootDir() : join(placer.homeDirOf(owner), 'Raw')
  }
  const surenessOf = new Map(decisions.map(decision => [decision.document.path, decision]))
  const withoutOwner: StoreDocument[] = []

  for (const decision of folder === undefined ? decisions : []) {
    const { document, stays, question, rawOwner, reason, isOwnerChanged, isOwnerUnclear, hasNoOwner } = decision
    const { path, kind } = document
    const original = originals.get(path)

    if (original === undefined || (!isWanted(kind) && !isWanted(original.kind))) {
      continue
    }
    if (stays !== undefined) {
      leftAlone.push({ path, reason: stays })
      continue
    }
    if (question !== undefined) {
      questions.push({ path, kind, reason: question })
      continue
    }
    if (decision.rawOwner !== undefined || reason === 'you said it is a raw document') {
      const rawPath = join(rawDirOf(rawOwner), basename(path))

      if (rawPath !== path) {
        certain.push({
          kind: 'raw',
          isWithFolder: true,
          from: path,
          to: rawPath,
          reason: reason ?? 'you said it is a raw document',
        })
      }
      continue
    }
    if (isOwnerUnclear !== undefined) {
      questions.push({
        path,
        kind,
        reason: `it and more than one epic or tool name each other: ${isOwnerUnclear.map(owner => `#${owner.kind}:${owner.id}`).join(', ')}`,
      })
    }
    if (hasNoOwner) {
      withoutOwner.push(document)
    }
    const to = placer.pathOf(document)
    const layout = kinds[kind]
    const newOwnerName = canOwn(kind, kinds) ? basename(placer.homeDirOf(document)) : undefined
    const fields: FrontMatterFields = {
      ...detailsToAdd(document, layout),
      ...(isOwnerChanged ? { belongs_to: document.fields.belongs_to } : {}),
      ...(newOwnerName === undefined || original.fields.raw_folder === newOwnerName
        ? {}
        : { raw_folder: newOwnerName }),
    }

    // A document that is where it belongs is left as it is, whatever its details lack.
    if (to === path && !isOwnerChanged) {
      continue
    }
    // An earlier version goes with its newest one, so it is no surer than that one is.
    const newest = surenessOf.get(placer.newestOf(document).path)

    if (newest?.question !== undefined || newest?.stays !== undefined) {
      leftAlone.push({ path, reason: 'it goes with its newest version, which stays for now' })
      continue
    }
    const resolvedSureness = (decision.sureness === 'assumed' ? decision : (newest ?? decision)).sureness ?? 'certain'
    const isOldVersion = document.replacedBy !== undefined

    add(resolvedSureness, {
      kind,
      from: path,
      to,
      fields,
      document: original,
      reason: isOldVersion ? 'a newer version replaced it' : (reason ?? 'its own details say so'),
    })
  }

  // Files that do not say what they are, in Workdesk or in the folder that was asked for.
  for (const file of looseFiles) {
    const { path, id, fields, sections, title } = file
    const isOutside = folder !== undefined
    const answer = answerFor(answers, path)
    const clues = cluesFor(id)
    const byHeadings = findKindByHeadings(sections, undefined, kinds)
    const isDetailed = hasOwnDetails(fields)

    if (answer !== undefined && PLACES_THAT_STAY.includes(answer.place)) {
      continue
    }
    if (answer !== undefined && isRawAnswer(answer)) {
      certain.push({
        kind: 'raw',
        isWithFolder: true,
        isCopy: isOutside,
        from: path,
        to: join(rawDirOf(ownerFieldOf(answer.place)), basename(path)),
        reason: 'you said it is a raw document',
      })
      continue
    }
    const kind = answer?.kind ?? (isKind(fields.kind, kinds) ? fields.kind : (byHeadings ?? clues.kind))

    // Most files in a folder such as Downloads have nothing to do with Workdesk.
    if (isOutside && answer === undefined && !isDetailed && !(DATED_ID_PATTERN.test(id) && kind !== undefined)) {
      continue
    }
    if (kind !== undefined && !isWanted(kind)) {
      continue
    }
    const answeredProject = answer?.place.startsWith('project:') ? answer.place.slice(8) : undefined
    const belongsTo =
      answer?.place === 'personal' ? PERSONAL_HOME : answer === undefined ? fields.belongs_to : ownerFieldOf(answer.place)
    const ownDetail = isDetailed && isSafeFolderName(fields.project) ? fields.project : undefined
    const project =
      kind === undefined
        ? undefined
        : (kinds[kind].filedUnder ??
          answeredProject ??
          ownDetail ??
          clues.project ??
          (answer === undefined ? undefined : STORE_FOLDER_NAME))
    const isAgreed = byHeadings === undefined || clues.kind === undefined || byHeadings === clues.kind

    if (kind === undefined || project === undefined || (!isAgreed && answer === undefined && !isDetailed)) {
      const suggestions = [
        ...(kind === undefined ? [] : [`it looks like ${kind}`]),
        ...(clues.project === undefined ? [] : [`project:${clues.project}, from ${clues.sources.join(' and ')}`]),
      ]
      questions.push({
        path,
        kind,
        reason: `it does not say what it is or where it belongs${suggestions.length === 0 ? '' : ` (${suggestions.join('; ')})`}`,
      })
      continue
    }
    const newId = DATED_ID_PATTERN.test(id)
      ? id
      : `${describeMoment(statSync(path).mtime).fileTimestamp}-${slugify(title, kind)}`
    const document = {
      kind,
      project,
      id: newId,
      path,
      fields: { ...fields, belongs_to: belongsTo },
      repositories: [],
      location: { place: 'stray' as const },
    }
    const same = documents.find(other => other.kind === kind && other.id === newId)

    if (same !== undefined) {
      leftAlone.push({
        path,
        reason: `${isSameText(path, same.path) ? 'the same document is' : 'another text with the same id is'} saved: ${same.path}`,
      })
      continue
    }
    const reason =
      answer !== undefined
        ? 'you said where it belongs'
        : isDetailed
          ? 'its own details say so'
          : `from its headings${clues.sources.length === 0 ? '' : ` and ${clues.sources.join(' and ')}`}`

    add(answer !== undefined || isDetailed ? 'certain' : 'assumed', {
      kind,
      isCopy: isOutside,
      from: path,
      to: placer.pathOf(document),
      fields: {
        ...(fields.title === undefined ? { title: JSON.stringify(title) } : {}),
        ...(fields.created === undefined ? { created: createdAtOf(file) } : {}),
        ...detailsToAdd(document, kinds[kind]),
        ...(belongsTo === fields.belongs_to ? {} : { belongs_to: belongsTo }),
      },
      document,
      reason,
    })
  }

  if (folder === undefined) {
    const movedRaw = new Set<string>()
    const addRaw = (from: string, to: string, title: string): void => {
      if (from !== to && !movedRaw.has(from)) {
        movedRaw.add(from)
        certain.push({ kind: 'raw', from, to, reason: `a raw document of ${title}` })
      }
    }

    // What was dropped in the raw folder of an epic or a tool goes with it.
    if (wantedKind === undefined || canOwn(wantedKind, kinds)) {
      for (const owner of owners.filter(({ kind, replacedBy }) => replacedBy === undefined && isWanted(kind))) {
        const versions = documents.filter(document => placer.newestOf(document).path === owner.path)

        for (const oldDir of new Set(versions.map(({ path }) => sharedRawDirNamed(rawFolderNameOf(path))))) {
          for (const path of oldDir === rawRootDir() ? [] : listFilesUnder(oldDir)) {
            addRaw(path, join(placer.homeDirOf(owner), 'Raw', relative(oldDir, path)), owner.title)
          }
        }
      }
    }
    for (const { document } of decisions) {
      const owner = document.replacedBy === undefined && isWanted(document.kind) ? ownerOf(document) : undefined
      const layout = kinds[document.kind]

      if (owner !== undefined && layout.sections !== undefined) {
        pathsOfRawSource(layout, readFileSync(document.path, 'utf8'))
          .filter(path => dirname(path) === rawRootDir() && isFile(path))
          .forEach(path => addRaw(path, join(placer.homeDirOf(owner), 'Raw', basename(path)), owner.title))
      }
    }

    for (const { document, sameAs } of store.copies) {
      if (isWanted(document.kind)) {
        leftAlone.push({
          path: document.path,
          reason: `${isSameText(document.path, sameAs.path) ? 'a second copy of' : 'another text with the same id as'} ${sameAs.path}`,
        })
      }
    }

    // A repository on an epic is only a hint, so the user says which of its documents are part of the epic.
    for (const owner of activeOwners) {
      for (const project of (owner.repositories ?? []) as string[]) {
        const paths = withoutOwner
          .filter(document => document.project === project && !document.isArchived)
          .map(({ path }) => path)

        if (paths.length > 0 && !answers.asked.includes(askedKeyOf(owner, project))) {
          questions.push({ owner, project, paths })
        }
      }
    }
  }

  // Nothing is ever written over: two files for one place, or one that is there already, are for the user.
  const targets = new Set<string>()
  const leaving = new Set([...certain, ...assumed].map(({ from }) => from))
  const isFree = (entry: PlannedMove): boolean => {
    const isTaken =
      targets.has(entry.to.toLowerCase()) ||
      (entry.from !== entry.to && existsSync(entry.to) && !leaving.has(entry.to))

    if (isTaken) {
      leftAlone.push({ path: entry.from, reason: `there is already a file at ${entry.to}` })
    }
    targets.add(entry.to.toLowerCase())

    return !isTaken
  }
  const plan = { certain: certain.filter(isFree), assumed: assumed.filter(isFree), questions, leftAlone }
  const revision = createHash('sha256')
    .update(JSON.stringify([...plan.certain, ...plan.assumed].map(({ from, to, fields }) => [from, to, fields])))
    .digest('hex')
    .slice(0, 16)

  return { ...plan, revision, root }
}

// Files in Workdesk that a document names and that are not there.
const findBrokenPaths = (): Set<string> =>
  new Set(
    listDocuments().flatMap(document =>
      document.sections
        .flatMap(({ body }) => pathsNamedIn(`## Text\n${body}`, () => true))
        .filter(path => extname(path) !== '' && isInWorkdesk(path) && !existsSync(path))
        .map(path => `#${document.kind}:${document.id} names ${path}`),
    ),
  )

const backUp = (): string => {
  const root = workdeskRootDir()
  const backupDir = join(root, BACKUPS_FOLDER_NAME, describeMoment(new Date()).fileTimestamp)
  const isKept = (path: string): boolean => path !== join(root, BACKUPS_FOLDER_NAME)
  // On a Mac this takes no space for a file until one of the two copies changes.
  const copy = (from: string, to: string): void =>
    cpSync(from, to, { recursive: true, preserveTimestamps: true, mode: constants.COPYFILE_FICLONE, filter: isKept })

  // Node refuses to copy a folder into itself, so each entry is copied on its own.
  mkdirSync(join(backupDir, STORE_FOLDER_NAME), { recursive: true })
  readdirSync(root)
    .filter(name => name !== BACKUPS_FOLDER_NAME)
    .forEach(name => copy(join(root, name), join(backupDir, STORE_FOLDER_NAME, name)))

  if (isKeptElsewhere('handoff')) {
    const kinds: PlaceKindsMap = allKinds()
    const [handoffsDir] = kinds.handoff.legacyDirs()

    if (handoffsDir !== undefined && existsSync(handoffsDir) && !isInStore(handoffsDir)) {
      copy(handoffsDir, join(backupDir, HANDOFFS_FOLDER_NAME))
    }
  }

  return backupDir
}

const copyIn = (entry: PlannedMove): PlannedMove & { failure?: string } => {
  const { from, to } = entry
  const folderBeside = imagesDirOf(from)

  try {
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(from, to, constants.COPYFILE_EXCL)
    if (from !== folderBeside && existsSync(folderBeside) && statSync(folderBeside).isDirectory()) {
      cpSync(folderBeside, imagesDirOf(to), { recursive: true, errorOnExist: true, force: false })
    }

    return { ...entry, from: to, copiedFrom: from }
  } catch (failure) {
    return { ...entry, failure: failure instanceof Error ? failure.message : String(failure) }
  }
}

const fieldsBefore = ({
  document,
  fields = {},
}: Pick<PlannedMove, 'document' | 'fields'>): Record<string, string | null> =>
  Object.fromEntries(
    Object.keys(fields).map(name => {
      const value = document?.fields[name]

      return [name, value === undefined ? null : name === 'title' ? JSON.stringify(value) : value]
    }),
  )

/** Moves what a plan lists, after a copy of the whole folder is made. */
export const organise = ({ kind, folder, revision, isOnlyCertain = false }: OrganiseOptions): OrganiseResult => {
  const plan = planOrganising({ kind, folder })

  if (plan.revision !== revision) {
    return {
      problem:
        'Something changed since that list was made, so nothing was moved. Run workdesk organise again and show the user the new list.',
    }
  }
  const entries = isOnlyCertain ? plan.certain : [...plan.certain, ...plan.assumed]

  if (entries.length === 0) {
    return { moved: [], failed: [], broken: [] }
  }
  const brokenBefore = findBrokenPaths()
  const backupDir = backUp()
  const copied = entries.filter(({ isCopy }) => isCopy).map(copyIn)
  const { moved, failed, corrected } = applyMoves([
    ...entries.filter(({ isCopy }) => !isCopy),
    ...copied.filter(({ failure }) => failure === undefined),
  ])

  writeFileAtomic(
    join(backupDir, MANIFEST_FILE_NAME),
    `${JSON.stringify(
      {
        moves: moved.map(entry => ({
          kind: entry.kind,
          from: entry.from,
          to: entry.to,
          fields: fieldsBefore(entry),
          ...(entry.hasFolder ? { hasFolder: true } : {}),
          ...(entry.copiedFrom === undefined ? {} : { copiedFrom: entry.copiedFrom }),
        })),
      },
      null,
      2,
    )}\n`,
  )
  const answers = readAnswers()
  const settled = new Set(moved.map(({ from, copiedFrom }) => inStore(copiedFrom ?? from)))
  // A saved document that the user called raw still says what it is, so the answer goes with it.
  const calledRaw = moved
    .filter(({ kind: movedKind }) => movedKind === 'raw')
    .flatMap(({ from, copiedFrom, to }) => {
      const answer = answerFor(answers, copiedFrom ?? from)

      return answer !== undefined && isRawAnswer(answer) ? [{ answer, to }] : []
    })

  if (Object.keys(answers.files).some(path => settled.has(path))) {
    writeAnswers({
      ...answers,
      files: {
        ...Object.fromEntries(Object.entries(answers.files).filter(([path]) => !settled.has(path))),
        ...Object.fromEntries(calledRaw.map(({ answer, to }) => [inStore(to), answer])),
      },
    })
  }

  return {
    moved,
    corrected,
    failed: [
      ...failed,
      ...copied.flatMap(entry => (entry.failure === undefined ? [] : [{ ...entry, reason: entry.failure }])),
    ],
    broken: [...findBrokenPaths()].filter(line => !brokenBefore.has(line)),
    backupDir,
  }
}

const isManifestMove = (value: unknown): value is ManifestMove =>
  isRecord(value) && typeof value.from === 'string' && typeof value.to === 'string'

const readManifest = (backupDir: string): Manifest | undefined => {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(backupDir, MANIFEST_FILE_NAME), 'utf8'))

    if (!isRecord(parsed) || !Array.isArray(parsed.moves) || parsed.undone === true) {
      return undefined
    }

    return parsed.moves.every(isManifestMove)
      ? { moves: parsed.moves, undone: typeof parsed.undone === 'boolean' ? parsed.undone : undefined }
      : undefined
  } catch {
    return undefined
  }
}

/** Puts back what the last organise moved. What was written in the documents since stays in them. */
export const undoOrganising = (): UndoOrganisingResult => {
  const backupsDir = join(workdeskRootDir(), BACKUPS_FOLDER_NAME)
  const found = (existsSync(backupsDir) ? readdirSync(backupsDir).sort().reverse() : [])
    .map(name => ({ backupDir: join(backupsDir, name), manifest: readManifest(join(backupsDir, name)) }))
    .find((entry): entry is { backupDir: string; manifest: Manifest } => entry.manifest !== undefined)

  if (found === undefined) {
    return { problem: 'There is no organise to undo.' }
  }
  const { backupDir, manifest } = found
  const documentAt = new Map(readStore().documents.map(document => [document.path, document]))
  const { moved, failed } = applyMoves(
    [...manifest.moves].reverse().map(({ from, to, fields, copiedFrom, hasFolder }) => ({
      from: to,
      isWithFolder: hasFolder,
      // A copy that came from another folder is put with the backup, and never deleted.
      to: copiedFrom === undefined ? from : join(backupDir, UNDONE_FOLDER_NAME, basename(to)),
      fields: Object.fromEntries(Object.entries(fields ?? {}).map(([name, value]) => [name, value ?? undefined])),
      document: documentAt.get(to),
    })),
  )

  writeFileAtomic(join(backupDir, MANIFEST_FILE_NAME), `${JSON.stringify({ ...manifest, undone: true }, null, 2)}\n`)

  return { moved, failed, backupDir }
}

export const kindNamed = (written: string): string | undefined => {
  const kinds = allKinds()
  const wanted = written.toLowerCase().replaceAll(' ', '-')

  return Object.keys(kinds).find(
    kind => kind === wanted || folderNameOf({ ...kinds[kind], kind }).toLowerCase().replaceAll(' ', '-') === wanted,
  )
}
