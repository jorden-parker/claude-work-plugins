const CODE_FENCE_PATTERN = /^\s*(```|~~~)/
const TASK_LINE_PATTERN = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s/
const LEADING_INDENT_PATTERN = /^\S/

type TaskLine = { number: number; isDone: boolean; isTopLevel: boolean; stepNumber: number }

export type Step = { lineNumber: number; isDone: boolean; text: string }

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
        const isDone = doneMark !== ' '
        const isTopLevel = LEADING_INDENT_PATTERN.test(line)
        if (isTopLevel) {
          steps.push({ lineNumber, isDone, text: line.replace(TASK_LINE_PATTERN, '') })
        }
        taskByLine.set(lineNumber, { number: taskByLine.size, isDone, isTopLevel, stepNumber: steps.length })
      }
    }
  })

  const nextStep = steps.find(
    ({ isDone }, position) =>
      !isDone && (stepDependencies[position + 1] ?? []).every(neededStep => steps[neededStep - 1]?.isDone !== false),
  )

  return { taskByLine, steps, nextStep, nextStepNumber: nextStep === undefined ? undefined : steps.indexOf(nextStep) + 1 }
}

export const stepAnchor = (anchor: string, stepNumber: number) => `${anchor}-step-${stepNumber}`
