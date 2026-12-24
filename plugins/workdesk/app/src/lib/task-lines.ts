const FENCE_OPEN_PATTERN = /^\s*(`{3,}|~{3,})(.*)$/
const FENCE_CLOSE_PATTERN = /^\s*(`{3,}|~{3,})\s*$/
const TASK_LINE_PATTERN = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s/
const LEADING_INDENT_PATTERN = /^\S/

export type CodeFence = { char: '`' | '~'; length: number }

export const nextCodeFenceState = (line: string, current?: CodeFence): CodeFence | undefined => {
  if (current !== undefined) {
    const closeMatch = FENCE_CLOSE_PATTERN.exec(line)
    if (
      closeMatch !== null &&
      closeMatch[1][0] === current.char &&
      closeMatch[1].length >= current.length
    ) {
      return undefined
    }
    return current
  }

  const openMatch = FENCE_OPEN_PATTERN.exec(line)
  if (openMatch === null) {
    return undefined
  }
  const fence = openMatch[1]
  const rest = openMatch[2] ?? ''
  const char = fence[0] as '`' | '~'
  if (char === '`' && rest.includes('`')) {
    return undefined
  }

  return { char, length: fence.length }
}

export type Subtask = { lineNumber: number; taskNumber: number; isDone: boolean; text: string }

export type TaskLine = {
  number: number
  isDone: boolean
  isTopLevel: boolean
  stepNumber: number
  parentTaskNumber?: number
  hasOpenSubtasks: boolean
}

export type Step = { lineNumber: number; taskNumber: number; isDone: boolean; text: string; subtasks: Subtask[] }

const isStepComplete = (step: Step) => step.isDone && step.subtasks.every(subtask => subtask.isDone)

export const readTaskLines = (text: string, stepDependencies: Record<string, number[]> = {}) => {
  const taskByLine = new Map<number, TaskLine>()
  const steps: Step[] = []
  let fence: CodeFence | undefined

  text.split('\n').forEach((line, index) => {
    const nextFence = nextCodeFenceState(line, fence)
    if (nextFence !== fence) {
      fence = nextFence
      return
    }
    if (fence !== undefined) {
      return
    }

    const [, doneMark] = TASK_LINE_PATTERN.exec(line) ?? []
    if (doneMark !== undefined) {
      const lineNumber = index + 1
      const taskNumber = taskByLine.size
      const isDone = doneMark !== ' '
      const isTopLevel = LEADING_INDENT_PATTERN.test(line)
      const taskText = line.replace(TASK_LINE_PATTERN, '')

      if (isTopLevel) {
        steps.push({ lineNumber, taskNumber, isDone, text: taskText, subtasks: [] })
        taskByLine.set(lineNumber, {
          number: taskNumber,
          isDone,
          isTopLevel: true,
          stepNumber: steps.length,
          hasOpenSubtasks: false,
        })
      } else {
        const parentStep = steps.at(-1)
        if (parentStep !== undefined) {
          parentStep.subtasks.push({ lineNumber, taskNumber, isDone, text: taskText })
          if (!isDone) {
            const parentTask = taskByLine.get(parentStep.lineNumber)
            if (parentTask !== undefined) {
              parentTask.hasOpenSubtasks = true
            }
          }
        }
        taskByLine.set(lineNumber, {
          number: taskNumber,
          isDone,
          isTopLevel: false,
          stepNumber: steps.length,
          parentTaskNumber: parentStep?.taskNumber,
          hasOpenSubtasks: false,
        })
      }
    }
  })

  const nextStep = steps.find(
    (step, position) =>
      !isStepComplete(step) &&
      (stepDependencies[position + 1] ?? []).every(neededStep => {
        const dependency = steps[neededStep - 1]
        return dependency !== undefined && isStepComplete(dependency)
      }),
  )
  const nextSubtask = nextStep?.subtasks.find(subtask => !subtask.isDone)

  return {
    taskByLine,
    steps,
    nextStep,
    nextStepNumber: nextStep === undefined ? undefined : steps.indexOf(nextStep) + 1,
    nextSubtask,
  }
}

export const extractStepBlock = (text: string, stepLineNumber: number): { title: string; details: string } => {
  const lines = text.split('\n')
  const startIndex = stepLineNumber - 1
  const firstLine = lines[startIndex] ?? ''
  const title = firstLine.replace(TASK_LINE_PATTERN, '').replace(/^\d+\.\s+/, '').trim()
  const detailLines: string[] = []
  let fence: CodeFence | undefined

  for (let index = startIndex + 1; index < lines.length; index++) {
    const line = lines[index]
    if (fence !== undefined) {
      detailLines.push(line)
      fence = nextCodeFenceState(line, fence)
      continue
    }
    if (line.trim() === '') {
      detailLines.push(line)
      continue
    }
    if (LEADING_INDENT_PATTERN.test(line)) {
      break
    }
    fence = nextCodeFenceState(line, fence)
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
