const MAX_LIST_DEPTH = 4
const SPACES_PER_LIST_DEPTH = 2

const CODE_FENCE_PATTERN = /^(```|~~~)/
const HEADING_PATTERN = /^(#{3,6})\s+(.*)$/
const LIST_ITEM_PATTERN = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const LIST_CONTINUATION_PATTERN = /^\s+\S/
const TASK_PATTERN = /^\[([ xX])\]\s+(.*)$/
const TABLE_ROW_PATTERN = /^\s*\|.*\|\s*$/
const TABLE_DIVIDER_PATTERN = /^\s*\|[\s:|-]+\|\s*$/
const QUOTE_PATTERN = /^>\s?(.*)$/

export type Task = { isDone: boolean; number: number }
export type ListItem = { depth: number; marker: string; text: string; task?: Task }
export type Block =
  | { type: 'code'; text: string }
  | { type: 'heading'; level: 3 | 4; text: string }
  | { type: 'list'; items: ListItem[] }
  | { type: 'table'; header: string[]; rows: string[][] }
  | { type: 'quote'; text: string }
  | { type: 'paragraph'; text: string }

const startsBlock = (line: string) =>
  [CODE_FENCE_PATTERN, HEADING_PATTERN, LIST_ITEM_PATTERN, TABLE_ROW_PATTERN, QUOTE_PATTERN].some(pattern =>
    pattern.test(line),
  )

const splitRow = (line: string) =>
  line
    .trim()
    .slice(1, -1)
    .split('|')
    .map(cell => cell.trim())

export const parseBlocks = (markdown: string): Block[] => {
  const lines = markdown.split('\n')
  const blocks: Block[] = []
  let position = 0
  let taskCount = 0

  const takeLinesWhile = (isIncluded: (line: string) => boolean) => {
    const taken: string[] = []

    while (position < lines.length && isIncluded(lines[position])) {
      taken.push(lines[position])
      position += 1
    }

    return taken
  }

  const toListItems = (listLines: string[]) => {
    const items: ListItem[] = []

    for (const line of listLines) {
      const [, indent, marker, text] = LIST_ITEM_PATTERN.exec(line) ?? []

      if (marker === undefined) {
        items[items.length - 1].text += ` ${line.trim()}`
        continue
      }

      const [, doneMark, taskText] = TASK_PATTERN.exec(text) ?? []
      const task = doneMark === undefined ? undefined : { isDone: doneMark !== ' ', number: taskCount++ }

      items.push({
        depth: Math.min(Math.floor(indent.length / SPACES_PER_LIST_DEPTH), MAX_LIST_DEPTH),
        marker,
        text: taskText ?? text,
        task,
      })
    }

    return items
  }

  while (position < lines.length) {
    const line = lines[position]
    const [, headingMarks, headingText] = HEADING_PATTERN.exec(line) ?? []

    if (line.trim() === '') {
      position += 1
    } else if (CODE_FENCE_PATTERN.test(line)) {
      position += 1
      const codeLines = takeLinesWhile(codeLine => !CODE_FENCE_PATTERN.test(codeLine))
      position += 1
      blocks.push({ type: 'code', text: codeLines.join('\n') })
    } else if (headingMarks !== undefined) {
      position += 1
      blocks.push({ type: 'heading', level: headingMarks.length === 3 ? 3 : 4, text: headingText })
    } else if (LIST_ITEM_PATTERN.test(line)) {
      const listLines = takeLinesWhile(
        listLine => LIST_ITEM_PATTERN.test(listLine) || LIST_CONTINUATION_PATTERN.test(listLine),
      )
      blocks.push({ type: 'list', items: toListItems(listLines) })
    } else if (TABLE_ROW_PATTERN.test(line)) {
      const [header = [], ...rows] = takeLinesWhile(rowLine => TABLE_ROW_PATTERN.test(rowLine))
        .filter(rowLine => !TABLE_DIVIDER_PATTERN.test(rowLine))
        .map(splitRow)
      blocks.push({ type: 'table', header, rows })
    } else if (QUOTE_PATTERN.test(line)) {
      const quoted = takeLinesWhile(quoteLine => QUOTE_PATTERN.test(quoteLine))
      blocks.push({ type: 'quote', text: quoted.map(quoteLine => QUOTE_PATTERN.exec(quoteLine)?.[1] ?? '').join(' ') })
    } else {
      position += 1
      const moreLines = takeLinesWhile(nextLine => nextLine.trim() !== '' && !startsBlock(nextLine))
      blocks.push({ type: 'paragraph', text: [line, ...moreLines].join(' ') })
    }
  }

  return blocks
}
