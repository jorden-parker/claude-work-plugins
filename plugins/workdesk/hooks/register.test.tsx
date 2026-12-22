import type { PromptAutocompleteInput, PromptAutocompleteResult } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const NEWER_ID = '2026-03-05-101500-newer-work'
const OLDER_ID = '2026-01-01-090000-older-work'
const listedAs = (kind: string, folder: string) =>
  [
    `${kind}  /store/${folder}/acme-api/${NEWER_ID}.md  Newer work`,
    `${kind}  /store/${folder}/acme-api/${OLDER_ID}.md  Older work  with two spaces`,
    '',
  ].join('\n')
const TWO_HANDOFFS_LISTED = listedAs('handoff', 'Handoffs')
const TWO_GUIDES_LISTED = listedAs('pr-guide', 'PR Guides')
const ONE_HANDOFF_LISTED = `handoff  /store/Handoffs/acme-api/${NEWER_ID}.md  Newer work\n`
const NO_HANDOFFS_LISTED = 'No documents saved for acme-api.\n'
const NOT_A_KIND_REPORTED = 'list takes one of: handoff, plan.\n'

const pickerPane = (kind: string) =>
  ({
    plugin: 'workdesk',
    component: 'Pane',
    requestId: 'workdesk-picker',
    props: {
      title: `Pick up: ${kind}`,
      isFocused: true,
      bodyColumns: 80,
      placement: 'inline',
      scroll: { offset: 0, bodyRows: 12 },
      view: {},
    },
  }) as const

const typedPickup = (args: string) => ({
  command: 'workdesk:pickup',
  args,
  origin: { kind: 'composer' as const },
  presentation: { isFullscreen: false, columns: 100 },
})

const exitedWith = (exitCode: number, stdout: string, stderr = '') => ({
  value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false },
})

const listedBy = (stdout: string) => () => exitedWith(0, stdout)

test('typed alone with several handoffs, pickup runs with the handoff picked', async ($, on) => {
  let paneAskedFor: unknown
  let argsTheSkillReceived: string | undefined
  let argvRun: readonly string[] = []
  on('process.run', (_, e) => {
    argvRun = e.argv

    return exitedWith(0, TWO_HANDOFFS_LISTED)
  })
  on('ui.open', (_, e) => {
    paneAskedFor = e

    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: OLDER_ID } }
  })
  on('command.run', (_, e) => {
    argsTheSkillReceived = e.args

    return { text: 'skill ran' }
  })

  await $.command.run(typedPickup(''))

  expect(argvRun[0]).toMatch(/\/bin\/workdesk$/)
  expect(argvRun.slice(1)).toEqual(['list', 'handoff'])
  expect(paneAskedFor).toMatchObject({
    id: 'workdesk-picker',
    title: 'Pick up: handoff',
    focus: true,
    closeOnEscape: true,
    wait: true,
  })
  expect(argsTheSkillReceived).toBe(`handoff ${OLDER_ID}`)
})

test('typed with another kind, pickup lists that kind and runs with the one picked', async ($, on) => {
  let paneAskedFor: unknown
  let argsTheSkillReceived: string | undefined
  let argvRun: readonly string[] = []
  on('process.run', (_, e) => {
    argvRun = e.argv

    return exitedWith(0, TWO_GUIDES_LISTED)
  })
  on('ui.open', (_, e) => {
    paneAskedFor = e

    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: NEWER_ID } }
  })
  on('command.run', (_, e) => {
    argsTheSkillReceived = e.args

    return { text: 'skill ran' }
  })

  await $.command.run(typedPickup(' pr-guide '))

  expect(argvRun.slice(1)).toEqual(['list', 'pr-guide'])
  expect(paneAskedFor).toMatchObject({ id: 'workdesk-picker', title: 'Pick up: pr-guide' })
  expect(argsTheSkillReceived).toBe(`pr-guide ${NEWER_ID}`)
})

test('typed with a word that is no kind, such as part of an id, pickup runs as typed', async ($, on) => {
  let openedPaneCount = 0
  let argsTheSkillReceived: string | undefined
  on('process.run', () => exitedWith(2, '', NOT_A_KIND_REPORTED))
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

test('typed with more than one word, pickup runs as typed and lists nothing', async ($, on) => {
  let listRunCount = 0
  let argsTheSkillReceived: string | undefined
  on('process.run', () => {
    listRunCount += 1

    return exitedWith(0, TWO_HANDOFFS_LISTED)
  })
  on('command.run', (_, e) => {
    argsTheSkillReceived = e.args

    return { text: 'skill ran' }
  })

  await $.command.run(typedPickup('plan older'))

  expect(listRunCount).toBe(0)
  expect(argsTheSkillReceived).toBe('plan older')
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
  expect(answer.text).toBe('Nothing picked.')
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

  await $.command.run(typedPickup('plan'))

  expect(argsTheSkillReceived).toBe('plan')
})

test('the picker draws a row for each document, and a press closes it with that id', async ($, on) => {
  const closedPanes: unknown[] = []
  on('process.run', listedBy(TWO_GUIDES_LISTED))
  on('ui.open', () => ({
    value: { isPlaced: true as const, origin: { kind: 'person' as const } },
  }))
  on('ui.close', (_, e) => {
    closedPanes.push({ id: e.id, value: e.value })

    return { value: undefined }
  })
  on('command.run', () => ({ text: 'skill ran' }))
  await $.command.run(typedPickup('pr-guide'))

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...pickerPane('pr-guide'), surface })

    const newerRow = await ui.find({ key: NEWER_ID })
    const olderRow = await ui.find({ key: OLDER_ID })
    expect(newerRow?.text).toContain('Newer work')
    expect(newerRow?.text).toContain('2026-03-05 10:15')
    expect(olderRow?.text).toContain('Older work  with two spaces')
    expect(olderRow?.text).toContain('2026-01-01 09:00')

    await ui.press({ key: OLDER_ID })
    expect(closedPanes.pop()).toEqual({ id: 'workdesk-picker', value: OLDER_ID })
    await ui.unmount()
  }
})

const PLAN_ID = '2026-02-02-120000-gateway-plan'
const EVERY_KIND_LISTED = [
  `handoff  /store/Handoffs/acme-api/${NEWER_ID}.md  Newer work`,
  `plan  /store/Plans/acme-api/${PLAN_ID}.md  Gateway plan`,
  `handoff  /store/Handoffs/acme-api/${OLDER_ID}.md  Older work`,
  '',
].join('\n')
const OLDER_HANDOFF_SHOWN = [
  `File: /store/Handoffs/acme-api/${OLDER_ID}.md`,
  '',
  '# Older work',
  '',
  '## Decisions and dead ends',
  '',
  '- Cache by tenant, chosen by the user.',
  '',
].join('\n')
const PLAN_SHOWN = `File: /store/Plans/acme-api/${PLAN_ID}.md\n\n# Gateway plan\n\n## Goal\n\nMove sign-in.\n`
const NO_MATCH_REPORTED = 'No handoff of acme-api has an id containing missing. The list command prints the files.\n'
const NOT_A_KIND_FOR_SHOW = 'show takes a kind (handoff, plan), then part of an id to pick one that is not the newest.\n'

const typedPrompt = (text: string) => ({
  text,
  wait: false,
  origin: { kind: 'composer' as const },
})

type EnteredPrompt = { text: string; context?: readonly string[] }
type AutocompleteCall = (e: PromptAutocompleteInput) => Promise<PromptAutocompleteResult>

const suggestionsWhileTyping = async ($: Engine, token: string) => {
  const prompt = $.prompt as unknown as { autocomplete: AutocompleteCall }
  const { suggestions } = await prompt.autocomplete({
    text: `compare with ${token}`,
    cursor: 'compare with '.length + token.length,
    token,
    start: 'compare with '.length,
  })

  return suggestions
}

test('a message that names saved documents carries each as reference, its text as typed', async ($, on) => {
  const commandArguments: (readonly string[])[] = []
  let promptThatEntered: EnteredPrompt | undefined
  on('process.run', (_, e) => {
    commandArguments.push(e.argv.slice(1))

    return exitedWith(0, e.argv[2] === 'plan' ? PLAN_SHOWN : OLDER_HANDOFF_SHOWN)
  })
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })
  const typed = 'What did #handoff:older decide? Does #handoff:older still fit #plan:gateway-plan?'

  await $.prompt.submit(typedPrompt(typed))

  expect(commandArguments).toEqual([
    ['show', 'handoff', 'older'],
    ['show', 'plan', 'gateway-plan'],
  ])
  expect(promptThatEntered?.text).toBe(typed)
  expect(promptThatEntered?.context).toHaveLength(2)
  expect(promptThatEntered?.context?.[0]).toContain('Cache by tenant')
  expect(promptThatEntered?.context?.[0]).toContain(`/store/Handoffs/acme-api/${OLDER_ID}.md`)
  expect(promptThatEntered?.context?.[0]).toContain('reference only')
  expect(promptThatEntered?.context?.[1]).toContain('#plan:gateway-plan')
  expect(promptThatEntered?.context?.[1]).toContain('Move sign-in.')
})

test('a message that names no document enters as typed and reads nothing', async ($, on) => {
  let commandRunCount = 0
  let promptThatEntered: EnteredPrompt | undefined
  on('process.run', () => {
    commandRunCount += 1

    return exitedWith(0, OLDER_HANDOFF_SHOWN)
  })
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })

  await $.prompt.submit(typedPrompt('Run /workdesk:pickup after the #handoff meeting, see issue #123'))

  expect(commandRunCount).toBe(0)
  expect(promptThatEntered?.context).toBeUndefined()
})

test('a named document that cannot be loaded carries what the command said', async ($, on) => {
  let promptThatEntered: EnteredPrompt | undefined
  on('process.run', () => exitedWith(1, '', NO_MATCH_REPORTED))
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })

  await $.prompt.submit(typedPrompt('See #handoff:missing'))

  expect(promptThatEntered?.context).toHaveLength(1)
  expect(promptThatEntered?.context?.[0]).toContain('#handoff:missing')
  expect(promptThatEntered?.context?.[0]).toContain('No handoff of acme-api has an id containing missing')
})

test('a # token whose first word is no kind of document stays plain text', async ($, on) => {
  let promptThatEntered: EnteredPrompt | undefined
  on('process.run', () => exitedWith(2, '', NOT_A_KIND_FOR_SHOW))
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })

  await $.prompt.submit(typedPrompt('The colour is #red:500'))

  expect(promptThatEntered?.text).toBe('The colour is #red:500')
  expect(promptThatEntered?.context).toBeUndefined()
})

test('typing # lists every saved document, narrowed by the kind and the id typed so far', async ($, on) => {
  let argvRun: readonly string[] = []
  on('process.run', (_, e) => {
    argvRun = e.argv

    return exitedWith(0, EVERY_KIND_LISTED)
  })
  on('prompt.autocomplete', () => ({ suggestions: [] }))

  const whileTypingTheMark = await suggestionsWhileTyping($, '#')
  const withPartOfAKind = await suggestionsWhileTyping($, '#pl')
  const withPartOfAnId = await suggestionsWhileTyping($, '#handoff:older')

  expect(argvRun.slice(1)).toEqual(['list'])
  expect(whileTypingTheMark).toEqual([
    { text: `#handoff:${NEWER_ID}`, label: 'Newer work', description: 'handoff 2026-03-05 10:15' },
    { text: `#plan:${PLAN_ID}`, label: 'Gateway plan', description: 'plan 2026-02-02 12:00' },
    { text: `#handoff:${OLDER_ID}`, label: 'Older work', description: 'handoff 2026-01-01 09:00' },
  ])
  expect(withPartOfAKind.map(suggestion => suggestion.text)).toEqual([`#plan:${PLAN_ID}`])
  expect(withPartOfAnId.map(suggestion => suggestion.text)).toEqual([`#handoff:${OLDER_ID}`])
})

test('a # token that cannot name a document, such as an issue number, lists nothing and runs nothing', async ($, on) => {
  let commandRunCount = 0
  on('process.run', () => {
    commandRunCount += 1

    return exitedWith(0, EVERY_KIND_LISTED)
  })
  on('prompt.autocomplete', () => ({ suggestions: [] }))

  expect(await suggestionsWhileTyping($, '#123')).toEqual([])
  expect(commandRunCount).toBe(0)
})

test('saved documents come before rows another plugin adds for #', async ($, on) => {
  const otherPluginRow = { text: '#other', label: 'Another plugin' }
  on('process.run', listedBy(EVERY_KIND_LISTED))
  on('prompt.autocomplete', () => ({ suggestions: [otherPluginRow] }))

  const suggestions = await suggestionsWhileTyping($, '#')

  expect(suggestions.map(suggestion => suggestion.text)).toEqual([
    `#handoff:${NEWER_ID}`,
    `#plan:${PLAN_ID}`,
    `#handoff:${OLDER_ID}`,
    '#other',
  ])
})

const LISTED_WITH_PROGRESS = [
  `plan  /store/Plans/acme-api/${PLAN_ID}.md  Gateway plan  [1/3]`,
  `plan  /store/Plans/acme-api/${OLDER_ID}.md  Older plan  with two spaces  [2/4]`,
  `handoff  /store/Handoffs/acme-api/${NEWER_ID}.md  Newer work`,
  '',
].join('\n')

test('listed documents with [done/total] show progress in autocomplete and picker without polluting label', async ($, on) => {
  on('process.run', listedBy(LISTED_WITH_PROGRESS))
  on('prompt.autocomplete', () => ({ suggestions: [] }))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'person' as const } } }))
  on('command.run', () => ({ text: 'skill ran' }))

  const suggestions = await suggestionsWhileTyping($, '#')

  expect(suggestions).toEqual([
    { text: `#plan:${PLAN_ID}`, label: 'Gateway plan', description: 'plan 1/3 2026-02-02 12:00' },
    { text: `#plan:${OLDER_ID}`, label: 'Older plan  with two spaces', description: 'plan 2/4 2026-01-01 09:00' },
    { text: `#handoff:${NEWER_ID}`, label: 'Newer work', description: 'handoff 2026-03-05 10:15' },
  ])

  await $.command.run(typedPickup('plan'))
  const ui = await $.ui.mount({ ...pickerPane('plan'), surface: 'terminal' })
  const planRow = await ui.find({ key: PLAN_ID })
  const olderPlanRow = await ui.find({ key: OLDER_ID })

  expect(planRow?.text).toContain('Gateway plan [1/3] 2026-02-02 12:00')
  expect(olderPlanRow?.text).toContain('Older plan  with two spaces [2/4] 2026-01-01 09:00')
  await ui.unmount()
})
