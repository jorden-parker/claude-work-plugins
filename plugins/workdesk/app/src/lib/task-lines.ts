const CODE_FENCE_PATTERN = /^\s*(```|~~~)/
const TASK_LINE_PATTERN = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s/
const LEADING_INDENT_PATTERN = /^\S/

type TaskLine = { number: number; isDone: boolean; isTopLevel: boolean; stepNumber: number }

export type Step = { lineNumber: number; taskNumber: number; isDone: boolean; text: string }

export const readTaskLines = (text: string, stepDependencies: Record<string, number[]> = {}) => {
  const taskByLine = new Map<number, TaskLine>()
  const steps: Step[] = []
  let isInCodeFence = false

  text.split('\n').forEach((line, index) => {
    if (CODE_FENCE_PATTERN.test(line)) {
      isInCodeFence = !isInCodeFence
    } else if (!isInCodeFence) {
      const [, doneMark] = TASK_LINE_PATTERN.exec(line) ?? []
      if (doneMark !== undefined) {
        const lineNumber = index + 1
        const taskNumber = taskByLine.size
        const isDone = doneMark !== ' '
        const isTopLevel = LEADING_INDENT_PATTERN.test(line)
        if (isTopLevel) {
          steps.push({ lineNumber, taskNumber, isDone, text: line.replace(TASK_LINE_PATTERN, '') })
        }
        taskByLine.set(lineNumber, { number: taskNumber, isDone, isTopLevel, stepNumber: steps.length })
      }
    }
  })

  const nextStep = steps.find(
    ({ isDone }, position) =>
      !isDone && (stepDependencies[position + 1] ?? []).every(neededStep => steps[neededStep - 1]?.isDone !== false),
  )

  return { taskByLine, steps, nextStep, nextStepNumber: nextStep === undefined ? undefined : steps.indexOf(nextStep) + 1 }
}

export const extractStepBlock = (text: string, stepLineNumber: number): { title: string; details: string } => {
  const lines = text.split('\n')
  const startIndex = stepLineNumber - 1
  const firstLine = lines[startIndex] ?? ''
  const title = firstLine.replace(TASK_LINE_PATTERN, '').replace(/^\d+\.\s+/, '').trim()
  const detailLines: string[] = []
  let isInCodeFence = false

  for (let index = startIndex + 1; index < lines.length; index++) {
    const line = lines[index]
    if (isInCodeFence) {
      detailLines.push(line)
      if (CODE_FENCE_PATTERN.test(line)) {
        isInCodeFence = false
      }
      continue
    }
    if (line.trim() === '') {
      detailLines.push(line)
      continue
    }
    if (LEADING_INDENT_PATTERN.test(line)) {
      break
    }
    if (CODE_FENCE_PATTERN.test(line)) {
      isInCodeFence = true
    }
    detailLines.push(line)
  }

  while (detailLines.length > 0 && detailLines.at(-1)?.trim() === '') {
    detailLines.pop()
  }

  const nonBlank = detailLines.filter(line => line.trim() !== '')
  const minIndent = nonBlank.reduce((min, line) => {
    const match = /^(\s*)/.exec(line)
    return Math.min(min, match ? match[1].length : 0)
  }, Infinity)
  const dedent = Number.isFinite(minIndent) ? minIndent : 0
  const details = detailLines.map(line => (line.trim() === '' ? '' : line.slice(dedent))).join('\n')

  return { title, details }
}

export const stepAnchor = (anchor: string, stepNumber: number) => `${anchor}-step-${stepNumber}`
