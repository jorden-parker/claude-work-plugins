import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'

import { recordChanges } from './changes.mjs'
import {
  NOTHING_TO_RECORD,
  SECTION_LINE_PATTERN,
  isActive,
  listDocuments,
  readDocument,
} from './documents.mjs'
import {
  copyToRawFolder,
  describeFailure,
  findSameFile,
  isDocumentFile,
  isDocumentToKeep,
  isFile,
  isHidden,
  isInWorkdesk,
  keepNamedFiles,
  layoutFinder,
  listFilesUnder,
  pathsNamedIn,
  pathsOfRawSource,
  rawDirFor,
  rawSourceNameOf,
} from './kept-files.mjs'
import type { FailedFileEntry, KeepFilesResult, KeptFileEntry } from './kept-files.mjs'
import { listRawDirs, rawRootDir } from './places.mjs'
import type { DocumentRecord, Layout } from './types.mjs'

const LOOKED_BACK_FILE_NAME = '.looked-back'
const SESSION_FILE_PATTERN = /\.jsonl$/
const SAVED_LINE_PATTERN = /^Saved [A-Za-z0-9._-]+: (.+)$/gm
const HEREDOC_PATTERN = /<<-?[ \t]*(['"]?)(\w+)\1[^\n]*\n([\s\S]*?)\n[ \t]*\2(?=\n|$)/g
const SHOWN_FILE_PATTERN = /^File: (.+)\n/
const LINE_NUMBER_PATTERN = /^\s*\d+(?:\t|→)/gm

export interface RestoreLostFilesResult extends KeepFilesResult {
  path: string
}

export interface SessionFileEntry {
  path: string
  mtimeMs: number
}

interface DocumentTextEntry {
  path: string
  text: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

export const sessionRootDirs = (): string[] => [
  ...new Set(
    [
      process.env.CLAUDE_CONFIG_DIR,
      join(homedir(), '.claude'),
      join(process.env.LOCO_HOME || join(homedir(), '.loco'), 'claude-code'),
      join(homedir(), '.config', 'loco', 'claude-code'),
    ]
      .filter((configDir): configDir is string => Boolean(configDir))
      .map(configDir => join(configDir, 'projects')),
  ),
]

export const listSessionFiles = (dir: string, since: number): SessionFileEntry[] => {
  try {
    return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
      const path = join(dir, entry.name)

      if (entry.isDirectory()) {
        return listSessionFiles(path, since)
      }
      if (!entry.isFile() || !SESSION_FILE_PATTERN.test(entry.name)) {
        return []
      }
      const { mtimeMs } = statSync(path)

      return mtimeMs >= since ? [{ path, mtimeMs }] : []
    })
  } catch {
    return []
  }
}

const readText = (path: string): string => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

const parseLine = (line: string): unknown => {
  try {
    return JSON.parse(line)
  } catch {
    return undefined
  }
}

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .map(part => (isRecord(part) && typeof part.text === 'string' ? part.text : ''))
          .join('')
      : ''

const textsWritten = ({ content, old_string: before, new_string: after, edits }: Record<string, unknown>): string[] =>
  [
    content,
    before,
    after,
    ...(Array.isArray(edits)
      ? edits.flatMap(edit => (isRecord(edit) ? [edit.old_string, edit.new_string] : []))
      : []),
  ].filter((text): text is string => typeof text === 'string')

// The texts of saved documents in one use of a tool, and nothing else that the session read, wrote or printed.
const documentTextsIn = (toolUse: Record<string, unknown>, result: string): DocumentTextEntry[] => {
  const input = isRecord(toolUse.input) ? toolUse.input : {}

  if (typeof input.command === 'string') {
    const paths = Array.from(result.matchAll(SAVED_LINE_PATTERN), ([, path]) => path)
    const written = Array.from(input.command.matchAll(HEREDOC_PATTERN), ([, , , text]) => text)
    const shownPath = SHOWN_FILE_PATTERN.exec(result)?.[1]

    return [
      ...(paths.length === written.length ? paths.map((path, position) => ({ path, text: written[position] })) : []),
      ...(shownPath === undefined ? [] : [{ path: shownPath, text: result }]),
    ]
  }

  const filePath = input.file_path

  return typeof filePath === 'string'
    ? [...textsWritten(input), result.replace(LINE_NUMBER_PATTERN, '')].map(text => ({ path: resolve(filePath), text }))
    : []
}

// A record names a document where it was at the time, and it may have moved since.
const keyOf = (path: string): string => basename(path)

const readDocumentTexts = (paths: Set<string>, since: number): Map<string, string[]> => {
  const textsOf = new Map<string, string[]>([...paths].map(path => [keyOf(path), []]))
  const ids = [...paths].map(path => basename(path, '.md'))
  const sessionFiles = sessionRootDirs()
    .flatMap(dir => listSessionFiles(dir, since))
    .sort((one, other) => one.mtimeMs - other.mtimeMs)

  for (const { path: sessionFile } of sessionFiles) {
    const session = readText(sessionFile)

    if (!ids.some(id => session.includes(id))) {
      continue
    }
    const uses = new Map<string, Record<string, unknown>>()

    for (const line of session.split('\n')) {
      const parsed = line.includes('"tool_') ? parseLine(line) : undefined
      const message = isRecord(parsed) && isRecord(parsed.message) ? parsed.message : undefined
      const content = message?.content

      for (const part of Array.isArray(content) ? content : []) {
        if (isRecord(part) && part.type === 'tool_use' && typeof part.id === 'string') {
          uses.set(part.id, part)
        }
        if (isRecord(part) && part.type === 'tool_result' && typeof part.tool_use_id === 'string') {
          const toolUse = uses.get(part.tool_use_id)

          if (toolUse !== undefined) {
            documentTextsIn(toolUse, textOf(part.content)).forEach(({ path, text }) =>
              textsOf.get(keyOf(path))?.push(text),
            )
          }
        }
      }
    }
  }

  return textsOf
}

const earlierVersionsOf = (
  document: DocumentRecord,
  documents: DocumentRecord[],
  visited = new Set<string>(),
): DocumentRecord[] => {
  const key = `${document.kind}/${document.project}/${document.id}`

  if (visited.has(key)) {
    return []
  }
  visited.add(key)

  const earlier = documents.find(
    ({ kind, project, id }) => kind === document.kind && project === document.project && id === document.replaces,
  )

  if (earlier === undefined) {
    return []
  }

  const earlierKey = `${earlier.kind}/${earlier.project}/${earlier.id}`

  return visited.has(earlierKey) ? [] : [...earlierVersionsOf(earlier, documents, visited), earlier]
}

const nameRawFile = (layout: Layout | undefined, { path: documentPath }: Pick<DocumentRecord, 'path'>, rawPath: string): void => {
  const rawSourceName = rawSourceNameOf(layout)
  const lines = readFileSync(documentPath, 'utf8').split('\n')
  const start = lines.findIndex(line => SECTION_LINE_PATTERN.exec(line)?.[1].trim() === rawSourceName)
  const nextSection = lines.findIndex((line, position) => position > start && SECTION_LINE_PATTERN.test(line))
  const end = nextSection === -1 ? lines.length : nextSection
  const written = lines.slice(start + 1, end).join('\n').trim()
  const kept = written === NOTHING_TO_RECORD || written === '' ? [] : [written, '']

  writeFileSync(
    documentPath,
    [...lines.slice(0, start + 1), '', `\`${rawPath}\``, '', ...kept, ...lines.slice(end)].join('\n'),
  )
}

const asLost = (path: string): FailedFileEntry => ({ path, reason: 'an earlier version named it, and it is no longer there' })

const restoreRawSource = (
  layout: Layout,
  document: DocumentRecord,
  texts: string[],
  rawDir: string | undefined,
): KeepFilesResult => {
  const paths = texts.flatMap(text => pathsOfRawSource(layout, text)).reverse()
  const rawPath = paths.find(path => isFile(path) && !isInWorkdesk(path))

  if (rawPath === undefined) {
    const lost = paths.find(path => extname(path) !== '' && !isInWorkdesk(path))

    return { kept: [], failed: lost === undefined ? [] : [asLost(lost)] }
  }
  recordChanges(document)
  nameRawFile(layout, document, rawPath)
  const result = keepNamedFiles(layout, document.path, { rawDir, isSavedBefore: true })
  recordChanges(readDocument(document.kind, document.project, document.id))

  return result
}

const restoreNamedFiles = ({ path: documentPath }: Pick<DocumentRecord, 'path'>, texts: string[]): KeepFilesResult => {
  const namedNow = new Set(pathsNamedIn(readFileSync(documentPath, 'utf8'), () => true))
  const named = [...new Set(texts.flatMap(text => pathsNamedIn(`## Text\n${text}`, () => true)))].filter(
    path => !namedNow.has(path) && !isInWorkdesk(path) && isDocumentFile(path) && !isHidden(path),
  )
  const rawFileNames = new Set(listRawDirs().flatMap(listFilesUnder).map(path => basename(path)))
  const kept: KeptFileEntry[] = []
  const failed: FailedFileEntry[] = named
    .filter(path => !isFile(path) && !rawFileNames.has(basename(path)))
    .map(asLost)

  for (const path of named.filter(isFile).filter(isDocumentToKeep)) {
    try {
      if (findSameFile(listRawDirs(), path) === undefined) {
        kept.push({ path, copyPath: copyToRawFolder(documentPath, path) })
      }
    } catch (failure) {
      failed.push({ path, reason: describeFailure(failure) })
    }
  }

  return { kept, failed }
}

/**
 * Finds the raw files of documents that no longer name them, because the links were taken out, and puts the files
 * back in the raw folder. An earlier version of the document names them: one that a newer one replaced, or the text
 * in Claude Code's own record of the session that wrote it. It looks once, because save and check keep every file
 * from then on.
 */
export const restoreLostFiles = (layouts: Layout[]): RestoreLostFilesResult[] => {
  const markFile = join(rawRootDir(), LOOKED_BACK_FILE_NAME)
  const layoutOf = layoutFinder(layouts)
  const everyDocument = listDocuments()
  const active = everyDocument.filter(isActive)
  const madeFromRaw = active.filter(document => {
    const layout = layoutOf(document)

    return (
      document.sections.some(({ name }) => name === rawSourceNameOf(layout)) &&
      document.fields.raw_sum === undefined &&
      !pathsOfRawSource(layout, readFileSync(document.path, 'utf8')).some(isFile)
    )
  })
  const owners = active.filter(document => layoutOf(document)?.hasRawFolder === true)
  const documents = [...madeFromRaw, ...owners]

  if (documents.length === 0 || isFile(markFile)) {
    return []
  }
  const versionsOf = new Map(documents.map(document => [document, [...earlierVersionsOf(document, everyDocument), document]]))
  const versions = [...versionsOf.values()].flat()
  const oldest = Math.min(...versions.map(({ fields }) => (fields.created === undefined ? 0 : Date.parse(fields.created) || 0)))
  const textsOf = readDocumentTexts(new Set(versions.map(({ path }) => path)), oldest)
  const earlierTexts = (document: (typeof documents)[number]): string[] =>
    (versionsOf.get(document) ?? []).flatMap(version => [
      ...(textsOf.get(keyOf(version.path)) ?? []),
      ...(version === document ? [] : [readFileSync(version.path, 'utf8')]),
    ])

  const results: RestoreLostFilesResult[] = [
    ...madeFromRaw.flatMap(document => {
      const layout = layoutOf(document)

      return layout === undefined
        ? []
        : [{
            path: document.path,
            ...restoreRawSource(layout, document, earlierTexts(document), rawDirFor(document, owners)),
          }]
    }),
    ...owners.map(document => ({ path: document.path, ...restoreNamedFiles(document, earlierTexts(document)) })),
  ]
  mkdirSync(rawRootDir(), { recursive: true })
  writeFileSync(markFile, `${new Date().toISOString()}\n`)

  return results
}
