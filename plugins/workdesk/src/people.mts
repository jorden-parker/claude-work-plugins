import { readFileSync } from 'node:fs'

import { recordChanges, rewriteChanges } from './changes.mjs'
import {
  NOTHING_TO_RECORD,
  createFenceTracker,
  invalidateDocumentCache,
  listDocuments,
  readDocument,
  splitFrontMatter,
  toTitleCase,
  writeFileAtomic,
} from './documents.mjs'
import type { DocumentRecord, Layout } from './types.mjs'

const SECTION_LINE_PATTERN = /^##(?!#)\s*(.*)$/
const TITLE_LINE_PATTERN = /^#\s+(.*)$/
const HEADING_PATTERN = /^#{1,6}\s/
// Code, the address of a link, a path and a reference to a document stop working when a name in them changes.
const KEPT_AS_WRITTEN_PATTERN =
  /(`+)[^`].*?\1|\]\([^)]*\)|https?:\/\/\S+|(?<![\p{L}\p{N}_`])~?(?:\/[^\s/`"'()<>]+){2,}|#[a-z][a-z0-9-]*:[a-z0-9-]+/gu
const HIDDEN_CHARACTER = '`'
const WORD_PATTERN = /\p{L}[\p{L}\p{M}]*(?:['’-]\p{L}[\p{L}\p{M}]*)*/gu
const POSSESSIVE_PATTERN = /['’]s$/
const CAPITALISED_WORD_PATTERN = /^(?!I['’])\p{Lu}.*\p{Ll}/u
const CONTACT_PATTERN = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?<![\w./@-])@[A-Za-z0-9](?:[\w-]*\w)?(?![\w-]*\/)/g
const REMOTE_USER_PATTERN = /^git@/
const LINE_START_PATTERN = /^[\s>]*(?:#{1,6}\s+)?(?:[-*+]\s+)?(?:\[[ xX]\]\s+)?(?:\d+[.)]\s+)?/
const OPENING_MARKS_PATTERN = /[\s*_"'“”‘’([]+$/
const ENDS_A_SENTENCE_PATTERN = /(^|[.!?|])$/
const ENDS_A_CLAUSE_PATTERN = /(^|[.!?|:;])$/
const REGEXP_CHARACTERS_PATTERN = /[.*+?^${}()|[\]\\]/g

export interface PossibleName {
  name: string
  count: number
  line: string
}

export interface NamePlace {
  path: string
  lineNumber: number
  line: string
}

export interface ReplaceNameResult {
  changed: NamePlace[]
  left: NamePlace[]
  namedInFileName: string[]
}

interface OpenedDocument {
  document: DocumentRecord
  body: string
  frontMatter: string
  isTitleCased: boolean
  sectionsWithNames: string[]
}

interface DocumentLine {
  document: DocumentRecord
  line: string
  prose: string
  lineNumber: number
}

interface ReplaceChange {
  pattern: RegExp
  replacement: string
  isOrdinaryWord: boolean
}

const hideWhatIsKept = (line: string): string =>
  line.replace(KEPT_AS_WRITTEN_PATTERN, kept => HIDDEN_CHARACTER.repeat(kept.length))

const textBefore = (prose: string, position: number): string =>
  prose.slice(0, position).replace(LINE_START_PATTERN, '').replace(OPENING_MARKS_PATTERN, '')

const withoutPossessive = (word: string): string => word.replace(POSSESSIVE_PATTERN, '')

const isHeading = (line: string): boolean => HEADING_PATTERN.test(line)

// A capital letter says nothing in a heading or at the start of a sentence.
const hasCapitalOfItsOwn = (line: string, prose: string, position: number): boolean =>
  !isHeading(line) && !ENDS_A_CLAUSE_PATTERN.test(textBefore(prose, position))

const mapProse = (
  body: string,
  sectionsWithNames: string[],
  changeLine: (line: string, index: number) => string,
): string => {
  const fences = createFenceTracker()
  let isAmongNames = false

  return body
    .split('\n')
    .map((line, index) => {
      const { isFenceLine, isInFence } = fences.step(line)

      if (isFenceLine || isInFence) {
        return line
      }

      const sectionName = SECTION_LINE_PATTERN.exec(line)?.[1].trim()

      if (sectionName !== undefined) {
        isAmongNames = sectionsWithNames.includes(sectionName)
        return line
      }

      return isAmongNames ? line : changeLine(line, index)
    })
    .join('\n')
}

const openDocuments = (layouts: Layout[]): OpenedDocument[] => {
  const layoutOfKind = new Map(layouts.map(layout => [layout.kind, layout]))

  return listDocuments().map(document => {
    const fileText = readFileSync(document.path, 'utf8').replace(/\r/g, '')
    const { body } = splitFrontMatter(fileText)
    const layout = layoutOfKind.get(document.kind)

    return {
      document,
      body,
      frontMatter: fileText.slice(0, fileText.length - body.length),
      isTitleCased: layout?.isTitleCased === true,
      sectionsWithNames: (layout?.sections ?? []).filter(section => section.holdsNames).map(section => section.name),
    }
  })
}

const linesOf = ({ document, body, frontMatter, sectionsWithNames }: OpenedDocument): DocumentLine[] => {
  const lines: DocumentLine[] = []
  const firstLineNumber = frontMatter.split('\n').length

  mapProse(body, sectionsWithNames, (line, index) => {
    lines.push({ document, line, prose: hideWhatIsKept(line), lineNumber: firstLineNumber + index })
    return line
  })

  return lines
}

const ordinaryWordsIn = (lines: DocumentLine[]): Set<string> =>
  new Set(
    lines
      .flatMap(({ prose }) => prose.replace(CONTACT_PATTERN, '').match(WORD_PATTERN) ?? [])
      .map(withoutPossessive)
      .filter(word => word === word.toLowerCase()),
  )

const possibleNamesIn = ({ line, prose }: DocumentLine, ordinaryWords: Set<string>): string[] => {
  if (line.trim() === NOTHING_TO_RECORD) {
    return []
  }

  const words = [...prose.matchAll(WORD_PATTERN)]
    .map(({ 0: word, index }) => ({ text: withoutPossessive(word), start: index }))
    .filter(
      ({ text, start }) =>
        CAPITALISED_WORD_PATTERN.test(text) &&
        (!ordinaryWords.has(text.toLowerCase()) || hasCapitalOfItsOwn(line, prose, start)),
    )
  const names: { text: string; end: number }[] = []

  for (const { text, start } of words) {
    const previous = names.at(-1)

    if (previous !== undefined && previous.end + 1 === start && prose[previous.end] === ' ') {
      previous.text += ` ${text}`
      previous.end = start + text.length
    } else {
      names.push({ text, end: start + text.length })
    }
  }

  return [
    ...names.map(({ text }) => text),
    ...(line.replace(/`[^`]*`/g, '').match(CONTACT_PATTERN) ?? []).filter(contact => !REMOTE_USER_PATTERN.test(contact)),
  ]
}

const patternOf = (name: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}_])${name.replace(REGEXP_CHARACTERS_PATTERN, '\\$&')}(?![\\p{L}\\p{N}_@])`, 'gu')

const capitalise = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

const replaceInLine = (line: string, { pattern, replacement, isOrdinaryWord }: ReplaceChange): { text: string; hasLeftOne: boolean } => {
  const prose = hideWhatIsKept(line)
  let hasLeftOne = false
  const text = line.replace(pattern, (name: string, position: number): string => {
    const isKept = prose.slice(position, position + name.length) !== name

    if (isKept || (isOrdinaryWord && !hasCapitalOfItsOwn(line, prose, position))) {
      hasLeftOne = true
      return name
    }

    return ENDS_A_SENTENCE_PATTERN.test(textBefore(prose, position)) ? capitalise(replacement) : replacement
  })

  return { text, hasLeftOne }
}

export const findPossibleNames = (layouts: Layout[]): PossibleName[] => {
  const lines = openDocuments(layouts).flatMap(linesOf)
  const ordinaryWords = ordinaryWordsIn(lines)
  const found = new Map<string, { count: number; line: string }>()

  for (const place of lines) {
    for (const name of possibleNamesIn(place, ordinaryWords)) {
      const { count, line } = found.get(name) ?? { count: 0, line: place.line }
      found.set(name, { count: count + 1, line })
    }
  }

  return [...found]
    .map(([name, { count, line }]) => ({ name, count, line }))
    .sort((one, other) => one.name.localeCompare(other.name))
}

export const findName = (layouts: Layout[], name: string): NamePlace[] => {
  const pattern = patternOf(name)

  return openDocuments(layouts)
    .flatMap(linesOf)
    .filter(({ line }) => line.search(pattern) !== -1)
    .map(({ document, line, lineNumber }) => ({ path: document.path, lineNumber, line }))
}

export const replaceName = (layouts: Layout[], name: string, replacement: string): ReplaceNameResult => {
  const opened = openDocuments(layouts)
  const change: ReplaceChange = {
    pattern: patternOf(name),
    replacement,
    isOrdinaryWord: ordinaryWordsIn(opened.flatMap(linesOf)).has(name.toLowerCase()),
  }
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const changed: NamePlace[] = []
  const left: NamePlace[] = []

  for (const { document, body, frontMatter, isTitleCased, sectionsWithNames } of opened) {
    const { kind, project, id, path, fields } = document
    const firstLineNumber = frontMatter.split('\n').length
    let newFrontMatter = frontMatter
    const newBody = mapProse(body, sectionsWithNames, (line, index) => {
      const { text, hasLeftOne } = replaceInLine(line, change)
      const title = text === line ? undefined : TITLE_LINE_PATTERN.exec(text)?.[1].trim()
      const newTitle = title !== undefined && isTitleCased ? toTitleCase(title) : title
      const newLine = newTitle === undefined ? text : `# ${newTitle}`
      const place: NamePlace = { path, lineNumber: firstLineNumber + index, line: newLine }

      if (newTitle !== undefined && fields.title !== undefined) {
        newFrontMatter = frontMatter.replace(/^title: .*$/m, () => `title: ${JSON.stringify(newTitle)}`)
      }
      if (newLine !== line) {
        changed.push(place)
      }
      if (hasLeftOne) {
        left.push(place)
      }

      return newLine
    })

    const isDocumentChanged = newBody !== body || newFrontMatter !== frontMatter

    if (isDocumentChanged) {
      writeFileAtomic(path, newFrontMatter + newBody)
      invalidateDocumentCache(path)
    }

    const isChangesRewritten = rewriteChanges(document, text => replaceInLine(text, change).text)

    if (isDocumentChanged || isChangesRewritten) {
      recordChanges(readDocument(kind, project, id))
    }
  }

  return {
    changed,
    left,
    namedInFileName:
      slug === ''
        ? []
        : opened
            .map(({ document }) => document)
            .filter(({ id }) => `${id}-`.includes(`-${slug}-`))
            .map(({ path }) => path),
  }
}
