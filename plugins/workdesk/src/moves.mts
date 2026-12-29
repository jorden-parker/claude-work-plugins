import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
  utimesSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import { adoptChanges, moveChanges, recordChanges } from './changes.mjs'
import {
  allKinds,
  escapeRegExp,
  imagesDirOf,
  invalidateDocumentCache,
  isLayoutStoredFor,
  listDocuments,
  readStore,
  replaceDocumentBody,
  setFrontMatterFields,
  splitFrontMatter,
  workdeskRootDir,
} from './documents.mjs'
import { createPlacer } from './places.mjs'
import type { DocumentLocation } from './places.mjs'
import type { DocumentRecord, FrontMatterFields } from './types.mjs'

const FINDER_FILE_NAME = '.DS_Store'
const LAYOUT_FILE_NAME = 'layout.json'
const DOCUMENT_FILE_PATTERN = /\.md$/

export interface MoveDocumentRef {
  kind: string
  project: string
  id: string
  fields: FrontMatterFields
  location?: DocumentLocation
}

export interface MoveEntry {
  from: string
  to: string
  fields?: FrontMatterFields
  document?: MoveDocumentRef
  isWithFolder?: boolean
}

export type MovedEntry<T extends MoveEntry = MoveEntry> = T & {
  hasFolder: boolean
}

export type FailedMoveEntry<T extends MoveEntry = MoveEntry> = T & {
  reason: string
}

export interface ApplyMovesResult<T extends MoveEntry = MoveEntry> {
  moved: Array<MovedEntry<T>>
  failed: Array<FailedMoveEntry<T>>
  corrected: string[]
}

interface PathPair {
  from: string
  to: string
}

// A path in a document may be written from the home folder, or as an address with its spaces encoded.
const waysToWrite = (path: string): string[] => {
  const home = `${homedir()}/`
  const written = path.startsWith(home) ? [path, `~/${path.slice(home.length)}`] : [path]

  return written.flatMap(way => [...new Set([way, encodeURI(way)])])
}

const keepingItsDate = (path: string, change: () => void): void => {
  const { atime, mtime } = statSync(path)

  change()
  utimesSync(path, atime, mtime)
  invalidateDocumentCache(path)
}

const createPathRewriter = (pairs: PathPair[]): ((text: string) => string) => {
  const newPathOf = new Map(
    pairs.flatMap(({ from, to }) => {
      const fromWays = waysToWrite(from)
      const newWays = waysToWrite(to)

      return fromWays.map(
        (way, position): readonly [string, string] => [
          way,
          fromWays.length === newWays.length ? (newWays[position] ?? to) : to,
        ],
      )
    }),
  )

  return text => {
    const present = [...newPathOf.keys()]
      .filter(way => text.includes(way))
      .sort((one, other) => other.length - one.length)

    return present.length === 0
      ? text
      : text.replace(
          new RegExp(`(?:${present.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}_-])(?!\\.[\\p{L}\\p{N}])`, 'gu'),
          way => newPathOf.get(way) ?? way,
        )
  }
}

/** Writes the new place of moved files in every document that names the old one. */
const correctPaths = (pairs: PathPair[]): string[] => {
  if (pairs.length === 0) {
    return []
  }
  const roots = [...waysToWrite(workdeskRootDir()), ...pairs.flatMap(({ from }) => waysToWrite(dirname(from)))]
  const startsOfPaths = [...new Set(roots)]
  const rewrite = createPathRewriter(pairs)
  const { documents, copies } = readStore()

  return [...documents, ...copies.map(({ document }) => document)].flatMap(document => {
    const fileText = readFileSync(document.path, 'utf8').replace(/\r/g, '')

    if (!startsOfPaths.some(start => fileText.includes(start))) {
      return []
    }
    const { body } = splitFrontMatter(fileText)
    const newBody = rewrite(body)

    if (newBody === body) {
      return []
    }
    recordChanges(document)
    keepingItsDate(document.path, () => replaceDocumentBody(document.path, newBody))
    adoptChanges(document)

    return [document.path]
  })
}

const isWithoutFiles = (folderDir: string): boolean => readdirSync(folderDir).every(name => name === FINDER_FILE_NAME)

/** Removes a folder that a move left empty, and those above it that are then empty too. */
const removeEmptiedFolders = (folderDir: string): void => {
  const root = workdeskRootDir()

  try {
    for (let dir = folderDir; dir !== root && dir.startsWith(`${root}/`); dir = dirname(dir)) {
      // The layout of a kind is kept in one place now, so the copy that an old folder held says nothing more.
      const names = readdirSync(dir).filter(name => name !== FINDER_FILE_NAME)
      const layoutFile = join(dir, LAYOUT_FILE_NAME)

      if (names.length === 1 && names[0] === LAYOUT_FILE_NAME && dirname(dir) === root && isLayoutStoredFor(layoutFile)) {
        rmSync(layoutFile)
      }
      if (!isWithoutFiles(dir)) {
        return
      }
      rmSync(join(dir, FINDER_FILE_NAME), { force: true })
      rmdirSync(dir)
    }
  } catch {
    return
  }
}

/**
 * Moves files, each with the folder beside it that has its name, and corrects every path to them. A move that would
 * write over a file is not made. `fields` changes the front matter of a document that moves.
 */
export const applyMoves = <T extends MoveEntry>(moves: T[]): ApplyMovesResult<T> => {
  const moved: Array<MovedEntry<T>> = []
  const failed: Array<FailedMoveEntry<T>> = []

  for (const move of moves) {
    const { from, to, fields = {}, document, isWithFolder = false } = move
    const isDocument = DOCUMENT_FILE_PATTERN.test(from) && document !== undefined
    const hasFolder = (isDocument || isWithFolder) && imagesDirOf(from) !== from && existsSync(imagesDirOf(from))

    try {
      if (from !== to) {
        if (existsSync(to) || (hasFolder && existsSync(imagesDirOf(to)))) {
          failed.push({ ...move, reason: 'there is already a file there' })
          continue
        }
        mkdirSync(dirname(to), { recursive: true })
        renameSync(from, to)
        if (hasFolder) {
          try {
            renameSync(imagesDirOf(from), imagesDirOf(to))
          } catch (failure) {
            renameSync(to, from)
            throw failure
          }
        }
        invalidateDocumentCache(from)
      }
      if (Object.keys(fields).length > 0) {
        keepingItsDate(to, () => setFrontMatterFields(to, fields))
      }
      if (isDocument && document !== undefined) {
        const { kind, id, project: oldProject, location } = document
        const project = fields.project ?? oldProject

        // The log may still be under the folder the document was in.
        ;[oldProject, location?.folderProject]
          .filter((name): name is string => name !== undefined && name !== project)
          .forEach(name => moveChanges({ kind, id, oldProject: name, project }))
      }
      moved.push({ ...move, hasFolder })
    } catch (failure) {
      failed.push({ ...move, reason: failure instanceof Error ? failure.message : String(failure) })
    }
  }

  const pairs = moved
    .filter(({ from, to }) => from !== to)
    .flatMap(({ from, to, hasFolder }) => [
      { from, to },
      ...(hasFolder ? [{ from: imagesDirOf(from), to: imagesDirOf(to) }] : []),
    ])
  const corrected = correctPaths(pairs)

  new Set(moved.map(({ from }) => dirname(from))).forEach(removeEmptiedFolders)

  return { moved, failed, corrected }
}

const locationPlaceOf = (document: DocumentRecord): string | undefined => {
  const { location } = document

  return location !== null && typeof location === 'object' && 'place' in location && typeof location.place === 'string'
    ? location.place
    : undefined
}

/**
 * Moves a document that is in the folders of a home, and its earlier versions, to where they belong now. One in the
 * folders of before stays there, because only workdesk organise moves those, after the user has seen the list.
 */
export const settleDocument = ({
  kind,
  project,
  id,
}: {
  kind: string
  project: string
  id: string
}): ApplyMovesResult<MoveEntry> => {
  const documents = listDocuments()
  const placer = createPlacer(documents, allKinds())
  const versions = documents.filter(document => {
    const newest = placer.newestOf(document)

    return newest.kind === kind && newest.project === project && newest.id === id
  })

  return applyMoves(
    versions
      .filter(document => locationPlaceOf(document) === 'home')
      .map(document => ({ document, from: document.path, to: placer.pathOf(document) }))
      .filter(({ from, to }) => from !== to),
  )
}

export const describeMovedPath = ({ from, to }: Pick<MoveEntry, 'from' | 'to'>): string =>
  `${basename(from)}: ${from} -> ${to}`
