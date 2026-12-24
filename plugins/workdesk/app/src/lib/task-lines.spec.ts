import { extractStepBlock, readTaskLines } from '@/lib/task-lines'

test('readTaskLines skips tasks inside indented and nested code fences per CommonMark rules', () => {
  const markdown = [
    '- [ ] 1. Real first task',
    '  ```md',
    '  - [ ] Fenced indented example',
    '  ```',
    '````markdown',
    '```ts',
    '- [ ] Inside shorter backtick fence',
    '```',
    '~~~md',
    '- [ ] Inside tilde fence',
    '~~~',
    '````extra-text-does-not-close',
    '- [ ] Still inside 4-backtick fence',
    '````   ',
    '~~~',
    '- [ ] Inside 3-tilde fence',
    '```',
    '- [ ] Backticks do not close tilde fence',
    '~~~',
    'Inline ```span``` on one line does not open a fence',
    '- [ ] 2. Real second task',
  ].join('\n')

  const { taskByLine, steps, nextStep, nextStepNumber } = readTaskLines(markdown)

  expect(steps.map(step => [step.taskNumber, step.text])).toEqual([
    [0, '1. Real first task'],
    [1, '2. Real second task'],
  ])
  expect([...taskByLine.keys()]).toEqual([1, 21])
  expect(taskByLine.get(1)?.number).toBe(0)
  expect(taskByLine.get(21)?.number).toBe(1)
  expect(nextStep?.taskNumber).toBe(0)
  expect(nextStepNumber).toBe(1)
})

test('readTaskLines tracks parent-child hierarchy, open subtasks, and step dependencies', () => {
  const markdown = [
    '- [x] 1. Prepare auth',
    '  - [x] Add route',
    '  - [ ] Add rate limit',
    '- [ ] 2. Deploy gateway',
    '  - [ ] Verify healthcheck',
  ].join('\n')

  const parsed = readTaskLines(markdown, { 2: [1] })

  expect(parsed.steps).toEqual([
    {
      lineNumber: 1,
      taskNumber: 0,
      isDone: true,
      text: '1. Prepare auth',
      subtasks: [
        { lineNumber: 2, taskNumber: 1, isDone: true, text: 'Add route' },
        { lineNumber: 3, taskNumber: 2, isDone: false, text: 'Add rate limit' },
      ],
    },
    {
      lineNumber: 4,
      taskNumber: 3,
      isDone: false,
      text: '2. Deploy gateway',
      subtasks: [{ lineNumber: 5, taskNumber: 4, isDone: false, text: 'Verify healthcheck' }],
    },
  ])

  expect(parsed.taskByLine.get(1)?.hasOpenSubtasks).toBe(true)
  expect(parsed.taskByLine.get(3)?.parentTaskNumber).toBe(0)
  expect(parsed.taskByLine.get(4)?.hasOpenSubtasks).toBe(true)
  expect(parsed.taskByLine.get(5)?.parentTaskNumber).toBe(3)

  expect(parsed.nextStep?.taskNumber).toBe(0)
  expect(parsed.nextStepNumber).toBe(1)
  expect(parsed.nextSubtask).toEqual({ lineNumber: 3, taskNumber: 2, isDone: false, text: 'Add rate limit' })

  // Step 2 stays blocked until Step 1's subtasks are all done, even if Step 1 itself is ticked
  const withSubtaskDone = markdown.replace('  - [ ] Add rate limit', '  - [x] Add rate limit')
  const afterSubtaskDone = readTaskLines(withSubtaskDone, { 2: [1] })

  expect(afterSubtaskDone.taskByLine.get(1)?.hasOpenSubtasks).toBe(false)
  expect(afterSubtaskDone.nextStep?.taskNumber).toBe(3)
  expect(afterSubtaskDone.nextStepNumber).toBe(2)
  expect(afterSubtaskDone.nextSubtask).toEqual({
    lineNumber: 5,
    taskNumber: 4,
    isDone: false,
    text: 'Verify healthcheck',
  })
})

test('extractStepBlock keeps nested fences intact inside step details', () => {
  const markdown = [
    '- [ ] 1. Run check',
    '  ````md',
    '  ```sh',
    '  echo hi',
    '  ```',
    '  ````',
    '- [ ] 2. Next step',
  ].join('\n')

  expect(extractStepBlock(markdown, 1)).toEqual({
    title: 'Run check',
    details: '````md\n```sh\necho hi\n```\n````',
  })
})
