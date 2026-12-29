import type { FenceTracker, FrontMatterFields, ParsedSection, Progress, SplitFrontMatterResult } from './types.mjs'

export const NOTHING_TO_RECORD = 'None.'
export const MAX_TITLE_LENGTH = 100
export const MAX_SLUG_LENGTH = 50

export const TITLE_LINE_PATTERN = /^#\s+(.*)$/
export const SECTION_LINE_PATTERN = /^##(?!#)\s*(.*)$/
export const CODE_FENCE_PATTERN = /^\s*(`{3,}|~{3,})/
const CODE_FENCE_CLOSING_PATTERN = /^\s*(`{3,}|~{3,})\s*$/

export const CHECKLIST_ITEM_PATTERN = /^[-*+]\s+\[[ xX]\]\s/
export const UNTICKED_ITEM_PATTERN = /^[-*+]\s+\[ \]\s/
export const NUMBERED_STEP_PATTERN = /^[-*+]\s+\[[ xX]\]\s+(\d+)[.)]\s/
export const TASK_NUMBER_PATTERN = /^\d+[.)]\s+/
export const TOP_LEVEL_LIST_ITEM_PATTERN = /^([-*+]|\d+[.)])\s+(.*)$/
export const TASK_LINE_PATTERN = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s)/
const UNORDERED_LIST_MARKER_PATTERN = /^( *)[*+](\s+)/
export const FRONT_MATTER_PATTERN = /^---\n([\s\S]*?)\n---\n?/
export const RAW_FRONT_MATTER_PATTERN = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/
const FRONT_MATTER_FIELD_PATTERN = /^([a-z_]+): (.*)$/

const WORDS_LOWER_CASE_IN_A_TITLE = new Set(
  'a an and as at but by for from in into nor of on or per the to via vs with'.split(' '),
)
const WORD_KEPT_AS_WRITTEN_PATTERN = /[\p{Lu}\d`/_@]|\p{L}\.\p{L}/u
const DEPENDS_ON_PATTERN = /\bdepends on:\**\s*([^;.]*)/i
const NAMES_ANOTHER_DOCUMENT_PATTERN = /#[a-z]/
const STEP_NUMBERS_PATTERN = /\bsteps?\s+\d+(?:(?:\s*(?:,|and|&|to|-|–)\s*)+\d+)*/gi
const STEP_RANGE_PATTERN = /(\d+)\s*(?:to|-|–)\s*(\d+)/gi

export const createFenceTracker = (): FenceTracker => {
  let activeFence: { char: string; length: number } | undefined

  return {
    step(line: string) {
      if (activeFence === undefined) {
        const match = CODE_FENCE_PATTERN.exec(line)

        if (match !== null) {
          const fence = match[1]
          const rest = line.slice(match[0].length)

          if (fence[0] !== '`' || !rest.includes('`')) {
            activeFence = { char: fence[0], length: fence.length }
            return { isFenceLine: true, isInFence: true }
          }
        }

        return { isFenceLine: false, isInFence: false }
      }

      const closeMatch = CODE_FENCE_CLOSING_PATTERN.exec(line)

      if (closeMatch !== null && closeMatch[1][0] === activeFence.char && closeMatch[1].length >= activeFence.length) {
        activeFence = undefined
        return { isFenceLine: true, isInFence: false }
      }

      return { isFenceLine: false, isInFence: true }
    },
    isOpen() {
      return activeFence !== undefined
    },
  }
}

export interface ParsedDocumentResult {
  firstLine: string | undefined
  title: string | undefined
  strayLines: string[]
  extraTitleLines: string[]
  sections: ParsedSection[]
  isCodeFenceLeftOpen: boolean
}

export const parseDocument = (markdown: string): ParsedDocumentResult => {
  const parsed: {
    firstLine: string | undefined
    title: string | undefined
    strayLines: string[]
    extraTitleLines: string[]
    sections: Array<{ name: string; lines: string[]; contentLines: string[] }>
    isCodeFenceLeftOpen: boolean
  } = {
    firstLine: undefined,
    title: undefined,
    strayLines: [],
    extraTitleLines: [],
    sections: [],
    isCodeFenceLeftOpen: false,
  }
  const fences = createFenceTracker()
  let currentSection: { name: string; lines: string[]; contentLines: string[] } | undefined

  const noteContent = (line: string): void => {
    if (currentSection === undefined) {
      parsed.strayLines.push(line)
    } else {
      currentSection.contentLines.push(line)
    }
  }

  for (const rawLine of markdown.split('\n')) {
    const line = rawLine.trimEnd()
    const { isFenceLine, isInFence } = fences.step(line)
    const isBlank = line === ''
    const isFirstLine = parsed.firstLine === undefined && !isBlank

    if (isFirstLine) {
      parsed.firstLine = line
      parsed.title = TITLE_LINE_PATTERN.exec(line)?.[1].trim()
    }
    if (isFirstLine && parsed.title !== undefined) {
      continue
    }
    if (isFenceLine || isInFence) {
      if (isFenceLine && isInFence) {
        noteContent(line)
      }
      currentSection?.lines.push(line)
      continue
    }

    const sectionName = SECTION_LINE_PATTERN.exec(line)?.[1].trim()

    if (sectionName !== undefined) {
      currentSection = { name: sectionName, lines: [], contentLines: [] }
      parsed.sections.push(currentSection)
    } else if (TITLE_LINE_PATTERN.test(line)) {
      parsed.extraTitleLines.push(line)
    } else {
      currentSection?.lines.push(line)
      if (!isBlank) {
        noteContent(line)
      }
    }
  }

  parsed.isCodeFenceLeftOpen = fences.isOpen()

  return {
    ...parsed,
    sections: parsed.sections.map(({ name, lines, contentLines }) => ({
      name,
      contentLines,
      body: lines.join('\n').trim(),
    })),
  }
}

const stepsNamedIn = (text: string, stepCount: number): number[] => {
  const namedSteps = text.match(STEP_NUMBERS_PATTERN) ?? []
  const writtenSteps = namedSteps.flatMap(steps => (steps.match(/\d+/g) ?? []).map(Number))
  const ranges = namedSteps.flatMap(steps =>
    Array.from(steps.matchAll(STEP_RANGE_PATTERN), ([, first, last]) => [Number(first), Number(last)] as const),
  )
  const stepsInRanges = Array.from({ length: stepCount }, (_, position) => position + 1).filter(step =>
    ranges.some(([first, last]) => first <= step && step <= last),
  )

  return [...new Set([...writtenSteps, ...stepsInRanges])].sort((one, other) => one - other)
}

export const stepDependenciesOf = ({ contentLines }: Pick<ParsedSection, 'contentLines'>): Record<number, number[]> => {
  const stepCount = contentLines.filter(line => CHECKLIST_ITEM_PATTERN.test(line)).length
  const dependencies: Record<number, number[]> = {}
  let stepNumber = 0

  for (const line of contentLines) {
    if (CHECKLIST_ITEM_PATTERN.test(line)) {
      stepNumber += 1
    }
    const [, dependencyText = ''] = DEPENDS_ON_PATTERN.exec(line) ?? []
    const neededSteps = NAMES_ANOTHER_DOCUMENT_PATTERN.test(dependencyText) ? [] : stepsNamedIn(dependencyText, stepCount)

    if (stepNumber > 0 && neededSteps.length > 0) {
      dependencies[stepNumber] = [...(dependencies[stepNumber] ?? []), ...neededSteps]
    }
  }

  return dependencies
}

export interface ParsedStep {
  number: number
  isDone: boolean
  text: string
  lines: string[]
}

export const stepsOf = ({ contentLines }: Pick<ParsedSection, 'contentLines'>): ParsedStep[] =>
  contentLines.reduce<ParsedStep[]>((steps, line) => {
    if (CHECKLIST_ITEM_PATTERN.test(line)) {
      const text = line.replace(CHECKLIST_ITEM_PATTERN, '').replace(TASK_NUMBER_PATTERN, '')

      return [...steps, { number: steps.length + 1, isDone: !UNTICKED_ITEM_PATTERN.test(line), text, lines: [line] }]
    }
    steps.at(-1)?.lines.push(line)

    return steps
  }, [])

export const toTitleCase = (title: string): string => {
  const words = title.split(/((?:`[^`]*`|\S)+)/)
  const isWord = (position: number): boolean => position % 2 === 1
  const lastPosition = words.length - 2

  return words
    .map((word, position) => {
      const startsTitle = position === 1 || words[position - 2]?.endsWith(':')
      const isSmallWord = WORDS_LOWER_CASE_IN_A_TITLE.has(word) && !startsTitle && position !== lastPosition

      return !isWord(position) || isSmallWord || WORD_KEPT_AS_WRITTEN_PATTERN.test(word)
        ? word
        : word.replace(/\p{L}/u, letter => letter.toUpperCase())
    })
    .join('')
}

export const slugify = (title: string, fallback: string): string =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-/, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-$/, '') || fallback

export const describeMoment = (moment: Date): { createdAt: string; fileTimestamp: string } => {
  const twoDigits = (number: number): string => String(number).padStart(2, '0')
  const date = [moment.getFullYear(), twoDigits(moment.getMonth() + 1), twoDigits(moment.getDate())].join('-')
  const time = [moment.getHours(), moment.getMinutes(), moment.getSeconds()].map(twoDigits)
  const minutesAheadOfUtc = -moment.getTimezoneOffset()
  const offset = [Math.floor(Math.abs(minutesAheadOfUtc) / 60), Math.abs(minutesAheadOfUtc) % 60].map(twoDigits).join('')

  return {
    createdAt: `${date}T${time.join(':')}${minutesAheadOfUtc < 0 ? '-' : '+'}${offset}`,
    fileTimestamp: `${date}-${time.join('')}`,
  }
}

export const normalizeMarkdown = (markdown: string): string => {
  const stripped = markdown.replace(/\r/g, '').replace(/^(?:[ \t]*\n)+/, '')
  const fences = createFenceTracker()
  let blankRun = 0
  const lines: string[] = []

  for (const line of stripped.split('\n')) {
    const { isFenceLine, isInFence } = fences.step(line)

    if (isFenceLine) {
      blankRun = 0
      lines.push(line)
      continue
    }
    if (isInFence) {
      lines.push(line)
      continue
    }
    if (line.trim() === '') {
      blankRun += 1
      if (blankRun === 1) {
        lines.push('')
      }
      continue
    }
    blankRun = 0
    lines.push(line.replace(UNORDERED_LIST_MARKER_PATTERN, '$1-$2'))
  }

  while (lines.at(-1) === '') {
    lines.pop()
  }

  return lines.length === 0 ? '' : `${lines.join('\n')}\n`
}

export const nonFencedBody = (body: string): string => {
  const fences = createFenceTracker()

  return body
    .split('\n')
    .filter(line => {
      const { isFenceLine, isInFence } = fences.step(line)

      return !isFenceLine && !isInFence
    })
    .join('\n')
}

const unquoteFrontMatterValue = (value: string): string => {
  if (!value.startsWith('"')) {
    return value
  }
  try {
    const parsed: unknown = JSON.parse(value)
    return typeof parsed === 'string' ? parsed : value
  } catch {
    return value.slice(1, -1)
  }
}

export const splitFrontMatter = (fileText: string): SplitFrontMatterResult => {
  const [frontMatter, fieldLines = ''] = FRONT_MATTER_PATTERN.exec(fileText) ?? ['']
  const fields: FrontMatterFields = Object.fromEntries(
    fieldLines.split('\n').flatMap(line => {
      const [, name, value] = FRONT_MATTER_FIELD_PATTERN.exec(line) ?? []

      return name === undefined ? [] : [[name, unquoteFrontMatterValue(value)]]
    }),
  )

  return {
    fields,
    body: fileText.slice(frontMatter.length),
  }
}

export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export const tasksOf = (body: string): Array<{ text: string; isDone: boolean }> => {
  const fences = createFenceTracker()

  return body.split('\n').flatMap(line => {
    const { isFenceLine, isInFence } = fences.step(line.trimEnd())

    if (isFenceLine || isInFence) {
      return []
    }
    const [writtenMark, , mark] = TASK_LINE_PATTERN.exec(line) ?? []

    return mark === undefined || writtenMark === undefined
      ? []
      : [{ text: line.slice(writtenMark.length).trim(), isDone: mark !== ' ' }]
  })
}

export const withoutTaskNumber = (text: string): string => text.replace(TASK_NUMBER_PATTERN, '')

export const withoutTaskMarks = (body: string): string => {
  const fences = createFenceTracker()

  return body
    .split('\n')
    .map(line => {
      const { isFenceLine, isInFence } = fences.step(line.trimEnd())

      return isFenceLine || isInFence ? line : line.replace(TASK_LINE_PATTERN, '$1 $3')
    })
    .join('\n')
}

export const progressOf = (body: string): Progress => {
  const tasks = tasksOf(body)

  return { done: tasks.filter(task => task.isDone).length, total: tasks.length }
}
