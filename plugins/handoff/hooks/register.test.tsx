import { expect, test } from 'claude-code/testing'

const NEWER_ID = '2026-03-05-101500-newer-work'
const OLDER_ID = '2026-01-01-090000-older-work'
const TWO_HANDOFFS_LISTED = [
  `${NEWER_ID}  main  Newer work`,
  `${OLDER_ID}  feature/login  Older work`,
  '',
].join('\n')
const ONE_HANDOFF_LISTED = `${NEWER_ID}  main  Newer work\n`
const NO_HANDOFFS_LISTED = 'No handoffs saved for acme-api in /store/acme-api\n'

const PICKER_PANE = {
  plugin: 'handoff',
  component: 'Pane',
  requestId: 'handoff-picker',
  props: {
    title: 'Pick up a handoff',
    isFocused: true,
    bodyColumns: 80,
    placement: 'inline',
    scroll: { offset: 0, bodyRows: 12 },
    view: {},
  },
} as const

const typedPickup = (args: string) => ({
  command: 'handoff:pickup',
  args,
  origin: { kind: 'composer' as const },
  presentation: { isFullscreen: false, columns: 100 },
})

const listedBy = (stdout: string) => () => ({
  value: {
    exitCode: 0,
    stdout,
    stderr: '',
    isStdoutTruncated: false,
    isStderrTruncated: false,
  },
})

test('typed with an id, pickup runs as typed and opens no picker', async ($, on) => {
  let openedPaneCount = 0
  let argsTheSkillReceived: string | undefined
  on('process.run', listedBy(TWO_HANDOFFS_LISTED))
  on('ui.open', () => {
    openedPaneCount += 1

    return { value: { isPlaced: true as const } }
  })
  on('command.run', (_, e) => {
    argsTheSkillReceived = e.args

    return { text: 'skill ran' }
  })

  await $.command.run(typedPickup('older'))

  expect(openedPaneCount).toBe(0)
  expect(argsTheSkillReceived).toBe('older')
})

test('typed alone with several handoffs, pickup runs with the one picked', async ($, on) => {
  let paneAskedFor: unknown
  let argsTheSkillReceived: string | undefined
  on('process.run', listedBy(TWO_HANDOFFS_LISTED))
  on('ui.open', (_, e) => {
    paneAskedFor = e

    return {
      value: {
        isPlaced: true as const,
        origin: { kind: 'plugin' as const },
        value: OLDER_ID,
      },
    }
  })
  on('command.run', (_, e) => {
    argsTheSkillReceived = e.args

    return { text: 'skill ran' }
  })

  await $.command.run(typedPickup(''))

  expect(paneAskedFor).toMatchObject({
    id: 'handoff-picker',
    focus: true,
    closeOnEscape: true,
    wait: true,
  })
  expect(argsTheSkillReceived).toBe(OLDER_ID)
})

for (const [situation, listed] of [
  ['one handoff', ONE_HANDOFF_LISTED],
  ['no handoffs', NO_HANDOFFS_LISTED],
] as const) {
  test(`with ${situation} there is nothing to pick, so pickup runs as typed`, async ($, on) => {
    let openedPaneCount = 0
    let argsTheSkillReceived: string | undefined
    on('process.run', listedBy(listed))
    on('ui.open', () => {
      openedPaneCount += 1

      return { value: { isPlaced: true as const } }
    })
    on('command.run', (_, e) => {
      argsTheSkillReceived = e.args

      return { text: 'skill ran' }
    })

    await $.command.run(typedPickup(''))

    expect(openedPaneCount).toBe(0)
    expect(argsTheSkillReceived).toBe('')
  })
}

test('a picker closed without a pick runs nothing', async ($, on) => {
  let hasSkillRun = false
  on('process.run', listedBy(TWO_HANDOFFS_LISTED))
  on('ui.open', () => ({
    value: { isPlaced: true as const, origin: { kind: 'person' as const } },
  }))
  on('command.run', () => {
    hasSkillRun = true

    return { text: 'skill ran' }
  })

  const answer = await $.command.run(typedPickup(''))

  expect(hasSkillRun).toBe(false)
  expect(answer.text).toBe('No handoff picked.')
  expect(answer.isTextDisplayOnly).toBe(true)
})

test('where no surface shows a pane, pickup runs as typed', async ($, on) => {
  let argsTheSkillReceived: string | undefined
  on('process.run', listedBy(TWO_HANDOFFS_LISTED))
  on('ui.open', () => ({
    value: { isPlaced: false as const, reason: 'no surface' },
  }))
  on('command.run', (_, e) => {
    argsTheSkillReceived = e.args

    return { text: 'skill ran' }
  })

  await $.command.run(typedPickup(''))

  expect(argsTheSkillReceived).toBe('')
})

test('when the list cannot be read, pickup runs as typed', async ($, on) => {
  let argsTheSkillReceived: string | undefined
  on('process.run', () => {
    throw new Error('cannot start')
  })
  on('command.run', (_, e) => {
    argsTheSkillReceived = e.args

    return { text: 'skill ran' }
  })

  await $.command.run(typedPickup(''))

  expect(argsTheSkillReceived).toBe('')
})

test('the picker draws a row for each handoff, and a press closes it with that id', async ($, on) => {
  const closedPanes: unknown[] = []
  on('process.run', listedBy(TWO_HANDOFFS_LISTED))
  on('ui.open', () => ({
    value: { isPlaced: true as const, origin: { kind: 'person' as const } },
  }))
  on('ui.close', (_, e) => {
    closedPanes.push({ id: e.id, value: e.value })

    return { value: undefined }
  })
  on('command.run', () => ({ text: 'skill ran' }))
  await $.command.run(typedPickup(''))

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PICKER_PANE, surface })

    const newerRow = await ui.find({ key: NEWER_ID })
    const olderRow = await ui.find({ key: OLDER_ID })
    expect(newerRow?.text).toContain('Newer work')
    expect(newerRow?.text).toContain('2026-03-05 10:15')
    expect(olderRow?.text).toContain('Older work')
    expect(olderRow?.text).toContain('feature/login')

    await ui.press({ key: OLDER_ID })
    expect(closedPanes.pop()).toEqual({ id: 'handoff-picker', value: OLDER_ID })
    await ui.unmount()
  }
})
