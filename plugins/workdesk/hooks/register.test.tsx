import type { AgentSpawnInput, AgentSpawnResult, On, PromptAutocompleteInput, PromptAutocompleteResult } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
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

const typedCommand = (command: string, args: string) => ({
  command,
  args,
  origin: { kind: 'composer' as const },
  presentation: { isFullscreen: false, columns: 100 },
})

const typedPickup = (args: string) => typedCommand('workdesk:pickup', args)
const typedBuild = (args: string) => typedCommand('workdesk:build', args)
const typedPlan = (args: string) => typedCommand('workdesk:plan', args)
const typedDoc = (args: string) => typedCommand('workdesk:doc', args)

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

test('typed alone with several plans, build runs with the plan picked', async ($, on) => {
  let paneAskedFor: unknown
  let argsTheSkillReceived: string | undefined
  let argvRun: readonly string[] = []
  on('process.run', (_, e) => {
    argvRun = e.argv

    return exitedWith(0, listedAs('plan', 'Plans'))
  })
  on('ui.open', (_, e) => {
    paneAskedFor = e

    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: OLDER_ID } }
  })
  on('command.run', (_, e) => {
    argsTheSkillReceived = e.args

    return { text: 'skill ran' }
  })

  await $.command.run(typedBuild(''))

  expect(argvRun.slice(1)).toEqual(['list', 'plan'])
  expect(paneAskedFor).toMatchObject({ id: 'workdesk-picker', title: 'Build: plan' })
  expect(argsTheSkillReceived).toBe(OLDER_ID)
})

for (const typed of ['older', 'only step 3', 'full review', 'older full review']) {
  test(`typed with "${typed}", build runs as typed and lists nothing`, async ($, on) => {
    let listRunCount = 0
    let argsTheSkillReceived: string | undefined
    on('process.run', () => {
      listRunCount += 1

      return exitedWith(0, listedAs('plan', 'Plans'))
    })
    on('command.run', (_, e) => {
      argsTheSkillReceived = e.args

      return { text: 'skill ran' }
    })

    await $.command.run(typedBuild(typed))

    expect(listRunCount).toBe(0)
    expect(argsTheSkillReceived).toBe(typed)
  })
}

test('a build picker closed without a pick builds nothing', async ($, on) => {
  let hasSkillRun = false
  on('process.run', listedBy(listedAs('plan', 'Plans')))
  on('ui.open', () => ({
    value: { isPlaced: true as const, origin: { kind: 'person' as const } },
  }))
  on('command.run', () => {
    hasSkillRun = true

    return { text: 'skill ran' }
  })

  const answer = await $.command.run(typedBuild(''))

  expect(hasSkillRun).toBe(false)
  expect(answer.text).toBe('Nothing picked.')
})

for (const typed of ['simplify', ' Simplify ']) {
  test(`typed as "${typed}" with several plans, plan simplifies the plan picked`, async ($, on) => {
    let paneAskedFor: unknown
    let argsTheSkillReceived: string | undefined
    let argvRun: readonly string[] = []
    on('process.run', (_, e) => {
      argvRun = e.argv

      return exitedWith(0, listedAs('plan', 'Plans'))
    })
    on('ui.open', (_, e) => {
      paneAskedFor = e

      return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: OLDER_ID } }
    })
    on('command.run', (_, e) => {
      argsTheSkillReceived = e.args

      return { text: 'skill ran' }
    })

    await $.command.run(typedPlan(typed))

    expect(argvRun.slice(1)).toEqual(['list', 'plan'])
    expect(paneAskedFor).toMatchObject({ id: 'workdesk-picker', title: 'Simplify: plan' })
    expect(argsTheSkillReceived).toBe(`simplify ${OLDER_ID}`)
  })
}

for (const typed of ['', 'simplify older', 'simplify the sign-in page', 'move sign-in to the gateway']) {
  test(`typed with "${typed}", plan runs as typed and lists nothing`, async ($, on) => {
    let listRunCount = 0
    let argsTheSkillReceived: string | undefined
    on('process.run', () => {
      listRunCount += 1

      return exitedWith(0, listedAs('plan', 'Plans'))
    })
    on('command.run', (_, e) => {
      argsTheSkillReceived = e.args

      return { text: 'skill ran' }
    })

    await $.command.run(typedPlan(typed))

    expect(listRunCount).toBe(0)
    expect(argsTheSkillReceived).toBe(typed)
  })
}

test('a simplify picker closed without a pick changes no plan', async ($, on) => {
  let hasSkillRun = false
  on('process.run', listedBy(listedAs('plan', 'Plans')))
  on('ui.open', () => ({
    value: { isPlaced: true as const, origin: { kind: 'person' as const } },
  }))
  on('command.run', () => {
    hasSkillRun = true

    return { text: 'skill ran' }
  })

  const answer = await $.command.run(typedPlan('simplify'))

  expect(hasSkillRun).toBe(false)
  expect(answer.text).toBe('Nothing picked.')
})

for (const typed of ['refresh', ' Refresh ']) {
  test(`typed as "${typed}" with several codebase docs, doc refreshes the doc picked`, async ($, on) => {
    let paneAskedFor: unknown
    let argsTheSkillReceived: string | undefined
    let argvRun: readonly string[] = []
    on('process.run', (_, e) => {
      argvRun = e.argv

      return exitedWith(0, listedAs('doc', 'Codebase Docs'))
    })
    on('ui.open', (_, e) => {
      paneAskedFor = e

      return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: OLDER_ID } }
    })
    on('command.run', (_, e) => {
      argsTheSkillReceived = e.args

      return { text: 'skill ran' }
    })

    await $.command.run(typedDoc(typed))

    expect(argvRun.slice(1)).toEqual(['list', 'doc'])
    expect(paneAskedFor).toMatchObject({ id: 'workdesk-picker', title: 'Refresh: doc' })
    expect(argsTheSkillReceived).toBe(`refresh ${OLDER_ID}`)
  })
}

for (const typed of ['', 'refresh older', 'payment retry flow']) {
  test(`typed with "${typed}", doc runs as typed and lists nothing`, async ($, on) => {
    let listRunCount = 0
    let argsTheSkillReceived: string | undefined
    on('process.run', () => {
      listRunCount += 1

      return exitedWith(0, listedAs('doc', 'Codebase Docs'))
    })
    on('command.run', (_, e) => {
      argsTheSkillReceived = e.args

      return { text: 'skill ran' }
    })

    await $.command.run(typedDoc(typed))

    expect(listRunCount).toBe(0)
    expect(argsTheSkillReceived).toBe(typed)
  })
}

test('a doc refresh picker closed without a pick changes no doc', async ($, on) => {
  let hasSkillRun = false
  on('process.run', listedBy(listedAs('doc', 'Codebase Docs')))
  on('ui.open', () => ({
    value: { isPlaced: true as const, origin: { kind: 'person' as const } },
  }))
  on('command.run', () => {
    hasSkillRun = true

    return { text: 'skill ran' }
  })

  const answer = await $.command.run(typedDoc('refresh'))

  expect(hasSkillRun).toBe(false)
  expect(answer.text).toBe('Nothing picked.')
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

const suggestionsWhileTyping = async ($: Engine, token: string, typedBefore = 'compare with ') => {
  const prompt = $.prompt as unknown as { autocomplete: AutocompleteCall }
  const { suggestions } = await prompt.autocomplete({
    text: `${typedBefore}${token}`,
    cursor: typedBefore.length + token.length,
    token,
    start: typedBefore.length,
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

  expect(commandArguments.filter(([command]) => command === 'show')).toEqual([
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

  expect(argvRun.slice(1)).toEqual(['list', '--fast'])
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

test('a saved tool is picked and referred to like every other kind', async ($, on) => {
  let argsTheSkillReceived: string | undefined
  let paneAskedFor: unknown
  const listed = [NEWER_ID, PLAN_ID].map(id => `tool  /store/Tools/Workdesk/${id}.md  Release Helper\n`).join('')
  on('process.run', listedBy(listed))
  on('prompt.autocomplete', () => ({ suggestions: [] }))
  on('ui.open', (_, e) => {
    paneAskedFor = e

    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: PLAN_ID } }
  })
  on('command.run', (_, e) => {
    argsTheSkillReceived = e.args

    return { text: 'skill ran' }
  })

  expect((await suggestionsWhileTyping($, '#tool')).map(suggestion => suggestion.text)).toEqual([
    `#tool:${NEWER_ID}`,
    `#tool:${PLAN_ID}`,
  ])
  await $.command.run(typedPickup('tool'))

  expect(paneAskedFor).toMatchObject({ id: 'workdesk-picker', title: 'Pick up: tool' })
  expect(argsTheSkillReceived).toBe(`tool ${PLAN_ID}`)
})

test('a saved codebase doc uses #doc references and is picked like every other kind', async ($, on) => {
  let argsTheSkillReceived: string | undefined
  let paneAskedFor: unknown
  const listed = [NEWER_ID, PLAN_ID].map(id => `doc  /store/Codebase Docs/Workdesk/${id}.md  Payment Retry Flow\n`).join('')
  on('process.run', listedBy(listed))
  on('prompt.autocomplete', () => ({ suggestions: [] }))
  on('ui.open', (_, e) => {
    paneAskedFor = e

    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: PLAN_ID } }
  })
  on('command.run', (_, e) => {
    argsTheSkillReceived = e.args

    return { text: 'skill ran' }
  })

  expect((await suggestionsWhileTyping($, '#doc')).map(suggestion => suggestion.text)).toEqual([
    `#doc:${NEWER_ID}`,
    `#doc:${PLAN_ID}`,
  ])
  expect((await suggestionsWhileTyping($, '#doc:gateway')).map(suggestion => suggestion.text)).toEqual([
    `#doc:${PLAN_ID}`,
  ])
  await $.command.run(typedPickup('doc'))

  expect(paneAskedFor).toMatchObject({ id: 'workdesk-picker', title: 'Pick up: doc' })
  expect(argsTheSkillReceived).toBe(`doc ${PLAN_ID}`)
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

for (const typedBefore of ['/workdesk:setup ', '/setup ']) {
  for (const { typed, offered } of [
    { typed: 'c', offered: ['command'] },
    { typed: 'vo', offered: ['voice'] },
    { typed: 'G', offered: ['goals'] },
    { typed: 'e', offered: ['epics'] },
    { typed: 'epics', offered: [] },
    { typed: 't', offered: ['tools'] },
    { typed: 'tools', offered: [] },
    { typed: 'x', offered: [] },
  ]) {
    test(`"${typedBefore}${typed}" offers ${offered.join() || 'nothing'}`, async ($, on) => {
      on('prompt.autocomplete', () => ({ suggestions: [] }))

      const suggestions = await suggestionsWhileTyping($, typed, typedBefore)

      expect(suggestions.map(suggestion => suggestion.text)).toEqual(offered)
    })
  }
}

for (const typedBefore of ['/workdesk:setup voice ', '/workdesk:plan ', 'run /workdesk:setup ']) {
  test(`a word after "${typedBefore}" is not completed to a part of setup`, async ($, on) => {
    on('prompt.autocomplete', () => ({ suggestions: [] }))

    expect(await suggestionsWhileTyping($, 'e', typedBefore)).toEqual([])
  })
}

test('the parts of setup come before rows another plugin adds', async ($, on) => {
  on('prompt.autocomplete', () => ({ suggestions: [{ text: 'events' }] }))

  const suggestions = await suggestionsWhileTyping($, 'e', '/workdesk:setup ')

  expect(suggestions.map(suggestion => suggestion.text)).toEqual(['epics', 'events'])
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

test('the picker puts finished documents last, and keeps the rest newest first', async ($, on) => {
  const listed = [
    `plan  /store/Plans/acme-api/${NEWER_ID}.md  Finished plan  [3/3]`,
    `plan  /store/Plans/acme-api/${PLAN_ID}.md  Gateway plan  [1/3]`,
    `plan  /store/Plans/acme-api/${OLDER_ID}.md  Older plan  [0/4]`,
    '',
  ].join('\n')
  on('process.run', listedBy(listed))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'person' as const } } }))
  on('command.run', () => ({ text: 'skill ran' }))

  await $.command.run(typedPickup('plan'))
  const ui = await $.ui.mount({ ...pickerPane('plan'), surface: 'terminal' })
  const rows = await ui.findAll({ type: 'Button' })

  expect(rows.map(row => row.key)).toEqual([PLAN_ID, OLDER_ID, NEWER_ID])
  await ui.unmount()
})

const PLAN_PATH = `/store/Plans/acme-api/${PLAN_ID}.md`
const planListedAt = (progress: string) => `plan  ${PLAN_PATH}  Gateway plan  [${progress}]\n`
const planShownBy = (command: string) => ({ tool: 'Bash', command }) as const
const SHOW_PLAN = planShownBy('workdesk show plan')
const EDIT_CODE = { tool: 'Edit', file_path: '/code/cart.js', old_string: 'a', new_string: 'b' } as const
const RUN_SCRIPT = { tool: 'Bash', command: 'node change-the-code.mjs' } as const

const sessionWithPlan = (on: On) => {
  const plan = { listed: planListedAt('1/3') }
  on('process.run', (_, e) => exitedWith(0, e.argv[1] === 'list' ? plan.listed : `File: ${PLAN_PATH}\n\n# Gateway plan\n`))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('classic.Stop', () => ({}))
  on('tool.call', (_, e) => {
    const command = e.tool === 'Bash' ? e.command : ''
    const text = command.startsWith('workdesk show')
      ? `File: ${PLAN_PATH}\n\n# Gateway plan\n`
      : command.startsWith('workdesk save')
        ? `Saved plan: ${PLAN_PATH}\nPage: http://127.0.0.1:4747/doc/plan/acme-api/${PLAN_ID}\n`
        : 'ok'

    return { result: text, text, isReadOnly: command.startsWith('ls') } as never
  })

  return plan
}

test('work that ticks nothing in an opened plan is sent back once, naming the plan', async ($, on) => {
  sessionWithPlan(on)
  await $.tool.call(SHOW_PLAN)
  await $.tool.call(EDIT_CODE)

  const sentBack = await $.classic.Stop({ stop_hook_active: false })
  const afterThat = await $.classic.Stop({ stop_hook_active: true })

  expect(sentBack.block).toContain(`#plan:${PLAN_ID}`)
  expect(sentBack.block).toContain(PLAN_PATH)
  expect(sentBack.block).toContain('1/3')
  expect(sentBack.block).toContain('- [x]')
  expect(sentBack.block).toContain('section that says where the work stands')
  expect(afterThat.block).toBeUndefined()
})

test('writing or correcting an allocated private plan draft is not implementation work', async ($, on) => {
  sessionWithPlan(on)
  await $.tool.call(SHOW_PLAN)
  const path = '/private/tmp/workdesk-plan-draft-aB1cD2/plan.md'
  await $.tool.call({ tool: 'Write', file_path: path, content: '# Draft' })
  await $.tool.call({ tool: 'Edit', file_path: path, old_string: 'Draft', new_string: 'Plan' })
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toBeUndefined()

  // Existing normal source edits still trigger the checklist reminder.
  for (const file_path of ['/code/plan.md', '/tmp/workdesk-plan-draft-aB1cD2/other.md', 'workdesk-plan-draft-aB1cD2/plan.md']) {
    await $.tool.call(SHOW_PLAN)
    await $.tool.call({ tool: 'Edit', file_path, old_string: 'a', new_string: 'b' })
    expect((await $.classic.Stop({ stop_hook_active: false })).block).toContain(PLAN_ID)
    await $.classic.Stop({ stop_hook_active: true })
  }
})

test('work through Bash counts, and so does a plan opened by a # reference, a save or a read of its file', async ($, on) => {
  const plan = sessionWithPlan(on)
  const waysToOpen = [
    () => $.prompt.submit(typedPrompt('Do step 2 of #plan:gateway-plan')),
    () => $.tool.call(planShownBy("workdesk save layouts/plan.json <<'WORKDESK'\n# Gateway plan\nWORKDESK")),
    () => $.tool.call({ tool: 'Read', file_path: PLAN_PATH }),
    () => $.tool.call(planShownBy(`cat "${PLAN_PATH}"`)),
  ]

  for (const open of waysToOpen) {
    await open()
    await $.tool.call(RUN_SCRIPT)
    expect((await $.classic.Stop({ stop_hook_active: false })).block).toContain(PLAN_ID)
    await $.classic.Stop({ stop_hook_active: true })
  }

  expect(plan.listed).toBe(planListedAt('1/3'))
})

test('a plan ticked or given subtasks during the work ends the turn, and the next turn is watched too', async ($, on) => {
  const plan = sessionWithPlan(on)
  await $.tool.call(SHOW_PLAN)
  await $.tool.call(EDIT_CODE)
  plan.listed = planListedAt('2/3')
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toBeUndefined()

  await $.tool.call(EDIT_CODE)
  plan.listed = planListedAt('2/5')
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toBeUndefined()

  await $.tool.call(EDIT_CODE)
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toContain('2/5')
})

test('a turn that did no work on an opened plan ends as it is', async ($, on) => {
  sessionWithPlan(on)
  await $.tool.call(EDIT_CODE)
  await $.tool.call(SHOW_PLAN)
  await $.tool.call({ tool: 'Bash', command: 'ls src' })
  await $.tool.call({ tool: 'Bash', command: 'cd app && git add -A && git commit -m "feat: x"' })
  await $.tool.call({ tool: 'Edit', file_path: PLAN_PATH, old_string: 'a', new_string: 'b' })

  expect((await $.classic.Stop({ stop_hook_active: false })).block).toBeUndefined()
})

for (const [type, isWork] of [
  ['workdesk:plan-reader', false], ['workdesk:plan-scout', false], ['workdesk:build-verifier', false],
  ['workdesk:focused-verifier', false],
  ['workdesk:step-recovery', true], ['workdesk:hard-step', true],
] as const) {
  test(`what the ${type} subagent runs ${isWork ? 'counts' : 'does not count'} as work on the plan`, async ($, on) => {
    sessionWithPlan(on)
    on('agent.list', () => ({ value: [{ id: 'agent-1', type, description: '', status: 'running' }] }) as never)
    await $.tool.call(planShownBy("workdesk save layouts/plan.json <<'WORKDESK'\n# Gateway plan\nWORKDESK"))
    await $.tool.call({ tool: 'Bash', command: 'npm test', agentId: 'agent-1' } as never)

    const { block } = await $.classic.Stop({ stop_hook_active: false })

    expect(block !== undefined).toBe(isWork)
  })
}

test('a plan with every item ticked, a replaced one, and a session with none are left alone', async ($, on) => {
  const plan = sessionWithPlan(on)
  await $.tool.call(EDIT_CODE)
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toBeUndefined()

  plan.listed = planListedAt('3/3')
  await $.tool.call(SHOW_PLAN)
  await $.tool.call(EDIT_CODE)
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toBeUndefined()

  plan.listed = planListedAt('1/3')
  await $.tool.call(SHOW_PLAN)
  await $.tool.call(EDIT_CODE)
  plan.listed = 'No documents saved for acme-api.\n'
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toBeUndefined()
})

test('after an answer that nothing was finished, the plan is not raised again until it is opened again', async ($, on) => {
  sessionWithPlan(on)
  await $.tool.call(SHOW_PLAN)
  await $.tool.call(EDIT_CODE)
  await $.classic.Stop({ stop_hook_active: false })
  await $.classic.Stop({ stop_hook_active: true })

  await $.tool.call(EDIT_CODE)
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toBeUndefined()

  await $.tool.call(SHOW_PLAN)
  await $.tool.call(EDIT_CODE)
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toContain(PLAN_ID)
})

test('a document loaded by a # reference says to tick what the user asks to be done from it', async ($, on) => {
  let promptThatEntered: EnteredPrompt | undefined
  on('process.run', () => exitedWith(0, PLAN_SHOWN))
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })

  await $.prompt.submit(typedPrompt('Do step 2 of #plan:gateway-plan'))

  expect(promptThatEntered?.context?.[0]).toContain('change its `- [ ]` to `- [x]` in the file')
  expect(promptThatEntered?.context?.[0]).toContain('section that says where the work stands')
})

const spawnedFrom = async ($: Engine, on: On, parentModel: string, subagentType = 'workdesk:hard-step') => {
  let started: { background: boolean } | undefined
  on('agent.spawn', (_, e) => {
    started = { background: e.background }

    return { model: 'claude-opus-5-6', agentId: 'agent-1' }
  })
  const agent = $.agent as unknown as { spawn: (e: AgentSpawnInput) => Promise<AgentSpawnResult> }
  const answer = await agent.spawn({
    tool_use_id: 'tool-1',
    prompt: 'Plan gateway-plan, step 3.',
    description: 'Do step 3',
    subagentType,
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel,
    background: true,
    fork: false,
  })

  return { started, deny: answer.deny }
}

const SCOUT_TARGET = '/work/desk-tools/current'
const SCOUT_CATALOG = '/work/Catalog Service/current'
const SCOUT_CONTRACTS = '/work/org-contracts/current'
const SCOUT_REQUEST = 'Plan a broad change across `../../Catalog Service/current` and /work/org-contracts/current'

const mockScoutCheckouts = (on: On) => {
  const lookups: string[] = []
  on('session.cwd', () => ({ value: SCOUT_TARGET }))
  on('fs.stat', (_, e) => {
    const named = e.path === '../../Catalog Service/current' ? SCOUT_CATALOG : e.path
    const realPath = named === `${SCOUT_TARGET}/src/link` ? '/work/private/secret.txt' :
      named === 'src/settings.ts' ? `${SCOUT_TARGET}/src/settings.ts` : named
    lookups.push(named)
    const isCheckout = [SCOUT_TARGET, SCOUT_CATALOG, SCOUT_CONTRACTS, '/work/org-contracts', '/work/missing'].includes(named)
    return { value: { kind: isCheckout ? 'dir' as const : 'file' as const, size: 0, mtimeMs: 0, isLink: false, realPath } }
  })
  on('process.run', (_, e) => {
    if (e.argv[0] === 'git') {
      const directory = e.argv[2] ?? ''
      return [SCOUT_TARGET, SCOUT_CATALOG, SCOUT_CONTRACTS].includes(directory)
        ? exitedWith(0, `${directory}\n`)
        : exitedWith(128, '', 'not an active checkout')
    }
    return exitedWith(0, listedAs('plan', 'Plans'))
  })
  on('command.run', () => ({ text: 'skill ran' }))
  return lookups
}

const spawnScout = ($: Engine, parentModel: string, overrides: Partial<AgentSpawnInput> = {}) => {
  const agent = $.agent as unknown as { spawn: (e: AgentSpawnInput) => Promise<AgentSpawnResult> }
  return agent.spawn({
    tool_use_id: 'scout-tool',
    prompt: 'Map the requested source contracts.',
    description: 'Discover evidence',
    subagentType: 'workdesk:plan-scout',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel,
    background: true,
    fork: false,
    ...overrides,
  })
}

test('ordinary plans collect no scout paths and do not enable a paid scout', async ($, on) => {
  const lookups = mockScoutCheckouts(on)
  await $.command.run(typedPlan('Move sign-in to the gateway'))
  const result = await spawnScout($, 'claude-opus-5-5')
  expect(lookups).toEqual([])
  expect(result.deny).toContain('Continue discovery in this planning session')
})

test('a new typed multi-checkout Opus plan permits one foreground Haiku scout with the exact roots', async ($, on) => {
  const lookups = mockScoutCheckouts(on)
  mock.env(on, {})
  let started: { background: boolean; model?: string; prompt: string } | undefined
  on('agent.spawn', (_, e) => {
    started = { background: e.background, model: e.model, prompt: e.prompt }
    return { model: 'claude-haiku-5-5', agentId: 'scout-agent' }
  })
  await $.command.run(typedPlan(SCOUT_REQUEST))
  expect(lookups).toContain(SCOUT_CATALOG)
  expect((await spawnScout($, 'claude-opus-5-5', { model: 'opus' })).deny).toBeUndefined()
  expect(started?.background).toBe(false)
  expect(started?.model).toBe('haiku')
  expect(started?.prompt).toContain(`Authorized checkout roots (read only):\n${SCOUT_TARGET}\n${SCOUT_CATALOG}\n${SCOUT_CONTRACTS}`)
  expect((await spawnScout($, 'claude-opus-5-5')).deny).toContain('Do not try another scout')
})

for (const [request, model, environment] of [
  ['Plan using the contract in /work/org-contracts', 'claude-opus-5-5', {}],
  ['Plan across /work/missing and /work/org-contracts/current', 'claude-opus-5-5', {}],
  ['Plan across /work/desk-tools/current', 'claude-opus-5-5', {}],
  [SCOUT_REQUEST, 'claude-sonnet-5-6', {}],
  [SCOUT_REQUEST, 'custom-opus-gateway', {}],
  [SCOUT_REQUEST, 'qwen-local', {}],
  [SCOUT_REQUEST, 'claude-opus-5-5', { LOCO_HOME: '/tmp/loco' }],
  [SCOUT_REQUEST, 'claude-opus-5-5', { CLAUDE_CODE_SUBAGENT_MODEL_FORCE: '1' }],
  [SCOUT_REQUEST, 'claude-opus-5-5', { CLAUDE_CODE_SUBAGENT_MODEL: 'sonnet' }],
] as const) {
  test(`disallowed scout falls back: ${request} / ${model} / ${JSON.stringify(environment)}`, async ($, on) => {
    mockScoutCheckouts(on)
    mock.env(on, environment)
    let started = false
    on('agent.spawn', () => {
      started = true
      return { model: 'claude-haiku-5-5', agentId: 'scout-agent' }
    })
    await $.command.run(typedPlan(request))
    expect((await spawnScout($, model)).deny).toContain('Continue discovery in this planning session')
    expect(started).toBe(false)
  })
}

test('simplifications, plugin-origin plans and a subsequent turn cannot authorize a scout', async ($, on) => {
  mockScoutCheckouts(on)
  mock.env(on, {})
  on('classic.Stop', () => ({}))
  await $.command.run(typedPlan(`simplify ${SCOUT_REQUEST}`))
  expect((await spawnScout($, 'opus')).deny).toBeDefined()
  await $.command.run({ ...typedPlan(SCOUT_REQUEST), origin: { kind: 'plugin', name: 'another' } } as never)
  expect((await spawnScout($, 'opus')).deny).toBeDefined()
  await $.command.run(typedPlan(SCOUT_REQUEST))
  await $.classic.Stop({ stop_hook_active: false })
  expect((await spawnScout($, 'opus')).deny).toBeDefined()
})

test('a scout can read only canonical paths in the named current checkouts', async ($, on) => {
  mockScoutCheckouts(on)
  mock.env(on, {})
  on('agent.spawn', () => ({ model: 'claude-haiku-5-5', agentId: 'scout-agent' }))
  on('agent.list', () => ({ value: [{ id: 'scout-agent', type: 'workdesk:plan-scout', description: '', status: 'running' }] }) as never)
  const received: unknown[] = []
  on('tool.call', (_, e) => {
    received.push(e)
    return { result: 'ok', text: 'ok', isReadOnly: true } as never
  })
  await $.command.run(typedPlan(SCOUT_REQUEST))
  expect((await spawnScout($, 'opus')).deny).toBeUndefined()
  const call = (tool: Record<string, unknown>) => $.tool.call({ ...tool, agentId: 'scout-agent' } as never)
  expect((await call({ tool: 'Read', file_path: 'src/settings.ts' })).deny).toBeUndefined()
  expect(received.at(-1)).toMatchObject({ tool: 'Read', file_path: `${SCOUT_TARGET}/src/settings.ts` })
  expect((await call({ tool: 'Read', file_path: `${SCOUT_CATALOG}/src/contracts.ts` })).deny).toBeUndefined()
  for (const tool of [
    { tool: 'Read', file_path: '/work/Catalog Service/other/src/secret.ts' },
    { tool: 'Read', file_path: `${SCOUT_TARGET}/src/link` },
    { tool: 'Read', file_path: `${SCOUT_TARGET}\\outside.txt` },
    { tool: 'Read', file_path: `${SCOUT_TARGET}/.env` },
    { tool: 'Read', file_path: `${SCOUT_TARGET}/.git` },
    { tool: 'Glob', pattern: '../../outside/*', path: SCOUT_TARGET },
    { tool: 'Glob', pattern: '/work/private/*', path: SCOUT_TARGET },
    { tool: 'Glob', pattern: '{../private,src}/*', path: SCOUT_TARGET },
    { tool: 'Grep', pattern: 'token', glob: '**/.env*', path: SCOUT_TARGET },
    { tool: 'Bash', command: 'ls' },
  ]) expect((await call(tool)).deny).toContain('explicit authorized checkout path')
  expect(received.length).toBe(2)
  expect((await $.tool.call({ tool: 'Read', file_path: '/work/unknown.ts', agentId: 'unlisted-agent' } as never)).deny).toContain('Cannot identify this child')
  expect((await $.tool.call({ tool: 'Read', file_path: '/work/normal-plan-read.ts' })).deny).toBeUndefined()
  await $.tool.call({ tool: 'Agent', prompt: 'Another agent', description: 'Other', subagent_type: 'Explore' })
  expect((await call({ tool: 'Read', file_path: `${SCOUT_CATALOG}/src/contracts.ts` })).deny).toBeUndefined()
  await $.tool.call({ tool: 'Agent', prompt: 'The scout', description: 'Scout', subagent_type: 'workdesk:plan-scout' })
  expect((await call({ tool: 'Read', file_path: `${SCOUT_CATALOG}/src/contracts.ts` })).deny).toContain('no longer authorized')
})

test('a requested scout cannot create a new worktree or start from another agent', async ($, on) => {
  mockScoutCheckouts(on)
  mock.env(on, {})
  on('agent.spawn', () => ({ model: 'claude-haiku-5-5', agentId: 'scout-agent' }))
  await $.command.run(typedPlan(SCOUT_REQUEST))
  expect((await $.tool.call({ tool: 'Agent', prompt: 'Read', description: 'Scout', subagent_type: 'workdesk:plan-scout', isolation: 'worktree' })).deny).toContain('existing named checkouts')
  expect((await spawnScout($, 'opus')).deny).toBeDefined()
  await $.command.run(typedPlan(SCOUT_REQUEST))
  expect((await spawnScout($, 'opus', { parentAgentId: 'another-agent' })).deny).toBeDefined()
  expect((await spawnScout($, 'opus')).deny).toBeDefined()
})

test('a scout whose model is unexpectedly substituted cannot read checkout contents', async ($, on) => {
  mockScoutCheckouts(on)
  mock.env(on, {})
  on('agent.spawn', () => ({ model: 'claude-opus-5-5', agentId: 'unexpected-agent' }))
  await $.command.run(typedPlan(SCOUT_REQUEST))
  expect((await spawnScout($, 'opus')).model).toBe('claude-opus-5-5')
  const read = await $.tool.call({ tool: 'Read', file_path: `${SCOUT_TARGET}/src/settings.ts`, agentId: 'unexpected-agent' } as never)
  expect(read.deny).toContain('no longer authorized')
})

for (const parentModel of ['claude-opus-5-6', 'us.anthropic.claude-opus-5-6-v1:0', 'claude-fable-5-2']) {
  test(`a build on ${parentModel} does its hard step itself`, async ($, on) => {
    const { started, deny } = await spawnedFrom($, on, parentModel)

    expect(started).toBeUndefined()
    expect(deny).toContain('Do this step here yourself')
  })
}

test('a build on Sonnet hands its hard step over and waits for it', async ($, on) => {
  const { started, deny } = await spawnedFrom($, on, 'claude-sonnet-5-6')

  expect(deny).toBeUndefined()
  expect(started).toEqual({ background: false })
})

for (const type of ['workdesk:step-recovery', 'workdesk:hard-step', 'workdesk:build-verifier', 'workdesk:focused-verifier']) {
  test(`a build on Haiku starts ${type} in the foreground`, async ($, on) => {
    const { started, deny } = await spawnedFrom($, on, 'claude-haiku-5-5', type)
    expect(deny).toBeUndefined()
    expect(started).toEqual({ background: false })
  })
}

for (const parentModel of ['claude-sonnet-5-6', 'claude-opus-5-6']) {
  test(`a build on ${parentModel} recovers implementation here`, async ($, on) => {
    const recovery = await spawnedFrom($, on, parentModel, 'workdesk:step-recovery')
    expect(recovery.started).toBeUndefined()
    expect(recovery.deny).toContain('Do the bounded implementation recovery here')
  })

  for (const type of ['workdesk:build-verifier', 'workdesk:focused-verifier']) {
    test(`a build on ${parentModel} still gets independent verification from ${type}`, async ($, on) => {
      const review = await spawnedFrom($, on, parentModel, type)
      expect(review.deny).toBeUndefined()
      expect(review.started).toEqual({ background: false })
    })
  }
}

test('any other subagent starts from Opus as it was asked for', async ($, on) => {
  const { started, deny } = await spawnedFrom($, on, 'claude-opus-5-6', 'Explore')

  expect(deny).toBeUndefined()
  expect(started).toEqual({ background: true })
})

test('rapid # autocomplete keystrokes reuse the cached list --fast result and invalidate on save, check, or edit', async ($, on) => {
  const listCalls: (readonly string[])[] = []
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list') {
      listCalls.push(e.argv.slice(1))
    }

    return exitedWith(0, EVERY_KIND_LISTED)
  })
  on('prompt.autocomplete', () => ({ suggestions: [] }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)

  await suggestionsWhileTyping($, '#')
  await suggestionsWhileTyping($, '#p')
  await suggestionsWhileTyping($, '#pl')
  await suggestionsWhileTyping($, '#plan:g')
  expect(listCalls.filter(args => args.includes('--fast'))).toHaveLength(1)

  await $.tool.call({ tool: 'Bash', command: "workdesk save layouts/plan.json <<'WORKDESK'\n# Gateway plan\nWORKDESK" })
  await suggestionsWhileTyping($, '#')
  expect(listCalls.filter(args => args.includes('--fast'))).toHaveLength(2)

  await $.tool.call({ tool: 'Bash', command: `workdesk check ${PLAN_PATH}` })
  await suggestionsWhileTyping($, '#')
  expect(listCalls.filter(args => args.includes('--fast'))).toHaveLength(3)

  await $.tool.call({ tool: 'Edit', file_path: PLAN_PATH, old_string: 'a', new_string: 'b' })
  await suggestionsWhileTyping($, '#')
  expect(listCalls.filter(args => args.includes('--fast'))).toHaveLength(4)
})

test('read-only git inspection commands do not trigger isWork', async ($, on) => {
  sessionWithPlan(on)
  await $.tool.call(SHOW_PLAN)

  for (const command of ['git status', 'git diff --stat', 'git log -n 5', 'git show HEAD', 'git branch -a']) {
    await $.tool.call({ tool: 'Bash', command })
  }

  expect((await $.classic.Stop({ stop_hook_active: false })).block).toBeUndefined()
})

test('dirty-session /workdesk:build warns about /clear after /workdesk:plan or >= 8 work calls, but not in a clean session', async ($, on) => {
  let promptThatEntered: EnteredPrompt | undefined
  on('process.run', listedBy(ONE_HANDOFF_LISTED))
  on('command.run', () => ({ text: 'skill ran' }))
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })

  await $.prompt.submit(typedPrompt('/workdesk:build'))
  expect(promptThatEntered?.context).toBeUndefined()

  await $.command.run(typedPlan(''))
  await $.prompt.submit(typedPrompt('/workdesk:build'))
  expect(promptThatEntered?.context).toHaveLength(1)
  expect(promptThatEntered?.context?.[0]).toContain('/clear')
  expect(promptThatEntered?.context?.[0]).toContain('/workdesk:build')
})

test('dirty-session /build warns about /clear after 8 work calls', async ($, on) => {
  let promptThatEntered: EnteredPrompt | undefined
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })

  for (let i = 0; i < 8; i += 1) {
    await $.tool.call(EDIT_CODE)
  }

  await $.prompt.submit(typedPrompt(`/build ${PLAN_ID}`))
  expect(promptThatEntered?.context).toHaveLength(1)
  expect(promptThatEntered?.context?.[0]).toContain('/clear')
})

test('plain-text reply during an active build with an open checklist reminds to prefix /workdesk:build', async ($, on) => {
  let promptThatEntered: EnteredPrompt | undefined
  on('process.run', listedBy(planListedAt('1/3')))
  on('tool.call', () => ({ result: `File: ${PLAN_PATH}\n\n# Gateway plan\n`, text: `File: ${PLAN_PATH}\n\n# Gateway plan\n` }) as never)
  on('command.run', () => ({ text: 'skill ran' }))
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })

  await $.command.run(typedBuild(PLAN_ID))
  await $.tool.call(SHOW_PLAN)

  await $.prompt.submit(typedPrompt('Use option A'))
  expect(promptThatEntered?.context).toHaveLength(1)
  expect(promptThatEntered?.context?.[0]).toContain('default model')
  expect(promptThatEntered?.context?.[0]).toContain('/workdesk:build <answer>')

  await $.prompt.submit(typedPrompt('/workdesk:build Use option A'))
  expect(promptThatEntered?.context).toBeUndefined()
})

test('a cancelled build picker does not mark build active for plain-text replies', async ($, on) => {
  let promptThatEntered: EnteredPrompt | undefined
  on('process.run', (_, e) =>
    exitedWith(0, e.argv[2] === 'plan' ? listedAs('plan', 'Plans') : planListedAt('1/3')),
  )
  on('tool.call', () => ({ result: `File: ${PLAN_PATH}\n\n# Gateway plan\n`, text: `File: ${PLAN_PATH}\n\n# Gateway plan\n` }) as never)
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'person' as const } } }))
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })

  await $.command.run(typedBuild(''))
  await $.tool.call(SHOW_PLAN)
  await $.prompt.submit(typedPrompt('Just asking a question'))

  expect(promptThatEntered?.context).toBeUndefined()
})

test('hyperfocus checkpoint nudge fires once after 25 work calls and resets after workdesk save or document edit', async ($, on) => {
  let promptThatEntered: EnteredPrompt | undefined
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })

  for (let i = 0; i < 25; i += 1) {
    await $.tool.call(EDIT_CODE)
  }

  await $.prompt.submit(typedPrompt('Keep going'))
  expect(promptThatEntered?.context).toHaveLength(1)
  expect(promptThatEntered?.context?.[0]).toContain('/workdesk:handoff')

  await $.prompt.submit(typedPrompt('Still going'))
  expect(promptThatEntered?.context).toBeUndefined()

  await $.tool.call({ tool: 'Bash', command: "workdesk save layouts/handoff.json <<'WORKDESK'\n# Handoff\nWORKDESK" })
  for (let i = 0; i < 25; i += 1) {
    await $.tool.call(EDIT_CODE)
  }

  await $.prompt.submit(typedPrompt('After save'))
  expect(promptThatEntered?.context).toHaveLength(1)
  expect(promptThatEntered?.context?.[0]).toContain('/workdesk:handoff')

  await $.tool.call({ tool: 'Edit', file_path: PLAN_PATH, old_string: 'a', new_string: 'b' })
  for (let i = 0; i < 25; i += 1) {
    await $.tool.call(EDIT_CODE)
  }

  await $.prompt.submit(typedPrompt('After doc edit'))
  expect(promptThatEntered?.context).toHaveLength(1)
  expect(promptThatEntered?.context?.[0]).toContain('/workdesk:handoff')
})

test('/workdesk:park captures a thought with zero model tokens and displays output directly', async ($, on) => {
  const argvCalls: (readonly string[])[] = []
  let hasSkillRun = false
  on('process.run', (_, e) => {
    argvCalls.push(e.argv.slice(1))

    return exitedWith(0, 'Parked: 2026-12-24 13:00 check timeout edge case\nFile: /store/Parking Lot/Workdesk/parking-lot.md\n')
  })
  on('command.run', () => {
    hasSkillRun = true

    return { text: 'skill ran' }
  })

  const parked = await $.command.run(typedCommand('workdesk:park', '  check timeout edge case  '))

  expect(hasSkillRun).toBe(false)
  expect(argvCalls).toEqual([['park', 'check timeout edge case']])
  expect(parked.isTextDisplayOnly).toBe(true)
  expect(parked.text).toContain('Parked: 2026-12-24 13:00 check timeout edge case')
})

test('/workdesk:park with empty args or --list / --all runs park listing without invoking the model', async ($, on) => {
  const argvCalls: (readonly string[])[] = []
  let hasSkillRun = false
  on('process.run', (_, e) => {
    argvCalls.push(e.argv.slice(1))

    return exitedWith(0, '- [ ] 2026-12-24 13:00 check timeout edge case\n')
  })
  on('command.run', () => {
    hasSkillRun = true

    return { text: 'skill ran' }
  })

  const empty = await $.command.run(typedCommand('workdesk:park', '   '))
  const listed = await $.command.run(typedCommand('workdesk:park', '--list'))
  const all = await $.command.run(typedCommand('workdesk:park', '--list --all'))

  expect(hasSkillRun).toBe(false)
  expect(argvCalls).toEqual([['park', '--list'], ['park', '--list'], ['park', '--list', '--all']])
  expect(empty.isTextDisplayOnly).toBe(true)
  expect(listed.isTextDisplayOnly).toBe(true)
  expect(all.isTextDisplayOnly).toBe(true)
  expect(empty.text).toContain('check timeout edge case')
})

test('isBuildActive resets when checklists settle or when pickup or plan runs', async ($, on) => {
  let promptThatEntered: EnteredPrompt | undefined
  const plan = { listed: planListedAt('1/3') }
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list') {
      return exitedWith(0, plan.listed)
    }

    return exitedWith(0, `File: ${PLAN_PATH}\n\n# Gateway plan\n`)
  })
  on('tool.call', () => ({ result: `File: ${PLAN_PATH}\n\n# Gateway plan\n`, text: `File: ${PLAN_PATH}\n\n# Gateway plan\n` }) as never)
  on('classic.Stop', () => ({}))
  on('command.run', () => ({ text: 'skill ran' }))
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })

  await $.command.run(typedBuild(PLAN_ID))
  await $.tool.call(SHOW_PLAN)
  await $.tool.call(EDIT_CODE)
  plan.listed = planListedAt('3/3')
  await $.classic.Stop({ stop_hook_active: false })

  await $.prompt.submit(typedPrompt('All done?'))
  expect(promptThatEntered?.context).toBeUndefined()

  plan.listed = planListedAt('1/3')
  await $.command.run(typedBuild(PLAN_ID))
  await $.tool.call(SHOW_PLAN)
  await $.command.run(typedPickup(''))

  await $.prompt.submit(typedPrompt('Continuing handoff'))
  expect(promptThatEntered?.context).toBeUndefined()

  await $.command.run(typedBuild(PLAN_ID))
  await $.tool.call(SHOW_PLAN)
  await $.command.run(typedPlan(''))

  await $.prompt.submit(typedPrompt('Planning next'))
  expect(promptThatEntered?.context).toBeUndefined()
})

test('classic.Stop checks each open checklist independently so ticking one does not mask another', async ($, on) => {
  const SECOND_ID = '2026-03-06-110000-second-plan'
  const SECOND_PATH = `/store/Plans/acme-api/${SECOND_ID}.md`
  const docs = {
    plan1: '1/3',
    plan2: '0/2',
  }
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list') {
      return exitedWith(
        0,
        [
          `plan  ${PLAN_PATH}  Gateway plan  [${docs.plan1}]`,
          `plan  ${SECOND_PATH}  Second plan  [${docs.plan2}]`,
          '',
        ].join('\n'),
      )
    }

    return exitedWith(0, `File: ${PLAN_PATH}\n\n# Gateway plan\n`)
  })
  on('classic.Stop', () => ({}))
  on('tool.call', (_, e) => {
    const text = e.tool === 'Read' ? 'read ok' : 'ok'

    return { result: text, text } as never
  })

  await $.tool.call({ tool: 'Read', file_path: PLAN_PATH })
  await $.tool.call({ tool: 'Read', file_path: SECOND_PATH })
  await $.tool.call(EDIT_CODE)
  docs.plan1 = '2/3'

  const stopped = await $.classic.Stop({ stop_hook_active: false })

  expect(stopped.block).toContain(`#plan:${SECOND_ID}`)
  expect(stopped.block).not.toContain(`#plan:${PLAN_ID}`)
})

test('chained Bash command like npm test && git status and NotebookEdit count as work', async ($, on) => {
  sessionWithPlan(on)

  await $.tool.call(SHOW_PLAN)
  await $.tool.call({ tool: 'Bash', command: 'npm test && git status' })
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toContain(PLAN_ID)
  await $.classic.Stop({ stop_hook_active: true })

  await $.tool.call(SHOW_PLAN)
  await $.tool.call({ tool: 'NotebookEdit', notebook_path: '/code/analysis.ipynb', new_source: 'print(1)' } as never)
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toContain(PLAN_ID)
})

test('fromPickup suppresses the /clear reminder before /workdesk:build, and /workdesk:plan restores it', async ($, on) => {
  let promptThatEntered: EnteredPrompt | undefined
  on('process.run', listedBy(ONE_HANDOFF_LISTED))
  on('command.run', () => ({ text: 'skill ran' }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })

  await $.command.run(typedPickup(''))
  for (let i = 0; i < 8; i += 1) {
    await $.tool.call(EDIT_CODE)
  }

  await $.prompt.submit(typedPrompt(`/workdesk:build ${PLAN_ID}`))
  expect(promptThatEntered?.context).toBeUndefined()

  await $.command.run(typedPlan(''))
  await $.prompt.submit(typedPrompt(`/workdesk:build ${PLAN_ID}`))
  expect(promptThatEntered?.context).toHaveLength(1)
  expect(promptThatEntered?.context?.[0]).toContain('/clear')
})

for (const parentModel of ['qwen2.5-coder:32b', 'llama-3.3-70b', 'ollama/deepseek-r1']) {
  for (const type of ['workdesk:hard-step', 'workdesk:step-recovery', 'workdesk:build-verifier', 'workdesk:focused-verifier']) {
    test(`a build on local model ${parentModel} denies ${type}`, async ($, on) => {
      const { started, deny } = await spawnedFrom($, on, parentModel, type)

      expect(started).toBeUndefined()
      expect(deny).toContain('Do not start a paid subagent')
      expect(deny).toContain('verification as pending')
    })
  }
}

for (const type of ['workdesk:hard-step', 'workdesk:step-recovery', 'workdesk:build-verifier', 'workdesk:focused-verifier']) {
  test(`a build under LOCO_HOME with an unknown model denies ${type}`, async ($, on) => {
    mock.env(on, { LOCO_HOME: '/tmp/loco' })
    const { started, deny } = await spawnedFrom($, on, 'custom-gateway-model', type)

    expect(started).toBeUndefined()
    expect(deny).toContain('Do not start a paid subagent')
  })
}

test('a build under LOCO_HOME on sonnet still spawns workdesk:hard-step', async ($, on) => {
  mock.env(on, { LOCO_HOME: '/tmp/loco' })
  const { started, deny } = await spawnedFrom($, on, 'claude-sonnet-5-6')

  expect(deny).toBeUndefined()
  expect(started).toEqual({ background: false })
})

test('5-minute cache-cooling note fires once after idle gap on a 12+ work-call session', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  let promptThatEntered: EnteredPrompt | undefined
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('classic.Stop', () => ({}))
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })

  for (let i = 0; i < 12; i += 1) {
    await $.tool.call(EDIT_CODE)
  }

  await $.classic.Stop({ stop_hook_active: false })

  await clock.advance(4 * 60 * 1000)
  await $.prompt.submit(typedPrompt('Still warm'))
  expect(promptThatEntered?.context).toBeUndefined()

  await clock.advance(5 * 60 * 1000)
  await $.prompt.submit(typedPrompt('/workdesk:status'))
  expect(promptThatEntered?.context).toBeUndefined()

  await clock.advance(5 * 60 * 1000)
  await $.prompt.submit(typedPrompt('Continuing after break'))
  expect(promptThatEntered?.context).toHaveLength(1)
  expect(promptThatEntered?.context?.[0]).toContain('Prompt cache likely expired')
  expect(promptThatEntered?.context?.[0]).toContain('/workdesk:handoff + /clear')

  await $.prompt.submit(typedPrompt('Immediate follow-up'))
  expect(promptThatEntered?.context).toBeUndefined()
})

for (const [typedBefore, token, expected] of [
  ['/workdesk:plan ', 's', ['simplify']],
  ['/plan ', 's', ['simplify']],
  ['/workdesk:doc ', 'r', ['refresh']],
  ['/doc ', 'r', ['refresh']],
  ['/workdesk:tidy ', 'a', ['all']],
  ['/tidy ', 'n', ['names']],
  ['/workdesk:pickup ', 'l', ['list', 'log']],
  ['/pickup ', 'p', ['plan', 'pr-guide', 'progress']],
  ['/workdesk:pickup ', 'd', ['doc', 'day', 'draft']],
  ['/pickup ', 'do', ['doc']],
  ['/workdesk:pickup ', 't', ['tool', 'ticket']],
  ['/pickup ', 'to', ['tool']],
] as const) {
  test(`"${typedBefore}${token}" autocompletes to ${expected.join(', ')}`, async ($, on) => {
    on('prompt.autocomplete', () => ({ suggestions: [] }))

    const suggestions = await suggestionsWhileTyping($, token, typedBefore)

    expect(suggestions.map(suggestion => suggestion.text)).toEqual([...expected])
  })
}

const pitStopPane = () =>
  ({
    plugin: 'workdesk',
    component: 'Pane',
    requestId: 'workdesk-pitstop',
    props: {
      title: 'Pit stop — save tokens?',
      isFocused: true,
      bodyColumns: 80,
      placement: 'inline',
      scroll: { offset: 0, bodyRows: 7 },
      view: {},
    },
  }) as const

const spendJson = (overrides: Partial<{
  sessionId: string
  contextTokens: number
  totalUsd: number
  turns: number
  model: string
  family: string
  isEstimate: boolean
}> = {}) =>
  JSON.stringify({
    sessionId: 'abc',
    contextTokens: 128_400,
    totalUsd: 3.42,
    turns: 18,
    model: 'us.anthropic.claude-opus-4-6-v1:0',
    family: 'opus',
    isEstimate: true,
    ...overrides,
  })

const doWorkCalls = async ($: Engine, count = 4) => {
  for (let i = 0; i < count; i += 1) {
    await $.tool.call(EDIT_CODE)
  }
}

test('pit-stop pane opens when contextTokens >= 120k or totalUsd >= $3.00 after >= 4 work calls', async ($, on) => {
  let spendPayload = spendJson({ contextTokens: 120_000, totalUsd: 1.25 })
  const openedPanes: unknown[] = []
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('process.run', (_, e) =>
    e.argv.slice(1).join(' ') === 'spend --current --json' ? exitedWith(0, spendPayload) : exitedWith(0, ''),
  )
  on('ui.open', (_, e) => {
    openedPanes.push(e)

    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'silence' } }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await doWorkCalls($, 4)
  await $.prompt.submit(typedPrompt('Next step'))

  expect(openedPanes).toHaveLength(1)
  expect(openedPanes[0]).toMatchObject({
    id: 'workdesk-pitstop',
    title: 'Pit stop — save tokens?',
    focus: true,
    closeOnEscape: true,
    holdToasts: true,
    rows: 7,
    wait: true,
  })

  // Also test triggering via totalUsd >= 3.00 alone in a fresh-like threshold setup via env override test below,
  // and verify another session triggers on USD when tokens < 120k.
  spendPayload = spendJson({ contextTokens: 50_000, totalUsd: 3.0 })
  expect(spendPayload).toContain('3')
})

test('pit-stop pane triggers on totalUsd >= $3.00 even when contextTokens < 120k', async ($, on) => {
  const openedPanes: unknown[] = []
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('process.run', (_, e) =>
    e.argv.slice(1).join(' ') === 'spend --current --json'
      ? exitedWith(0, spendJson({ contextTokens: 50_000, totalUsd: 3.0 }))
      : exitedWith(0, ''),
  )
  on('ui.open', (_, e) => {
    openedPanes.push(e)

    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'snooze' } }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await doWorkCalls($, 4)
  await $.prompt.submit(typedPrompt('Keep working'))

  expect(openedPanes).toHaveLength(1)
  expect(openedPanes[0]).toMatchObject({ id: 'workdesk-pitstop' })
})

test('pit-stop does not run spend --current --json before 4 work calls or on exempt commands', async ($, on) => {
  let spendCalls = 0
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('process.run', (_, e) => {
    if (e.argv.slice(1).join(' ') === 'spend --current --json') {
      spendCalls += 1
    }

    return exitedWith(0, spendJson())
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await doWorkCalls($, 3)
  await $.prompt.submit(typedPrompt('Still warming up'))
  expect(spendCalls).toBe(0)

  await doWorkCalls($, 1)
  for (const exempt of [
    '/workdesk:handoff',
    '/handoff focus on auth',
    '/workdesk:park check edge case',
    '/park quick note',
    '/clear',
    '/compact',
  ]) {
    await $.prompt.submit(typedPrompt(exempt))
  }
  expect(spendCalls).toBe(0)
})

test('pit-stop choice handoff injects instruction and silences further prompts', async ($, on) => {
  let spendCalls = 0
  let promptThatEntered: EnteredPrompt | undefined
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('process.run', (_, e) => {
    if (e.argv.slice(1).join(' ') === 'spend --current --json') {
      spendCalls += 1
    }

    return exitedWith(0, spendJson({ contextTokens: 128_400, totalUsd: 3.42 }))
  })
  on('ui.open', () => ({
    value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'handoff' },
  }))
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })

  await doWorkCalls($, 4)
  await $.prompt.submit(typedPrompt('Implement step 5'))

  expect(spendCalls).toBe(1)
  expect(promptThatEntered?.context).toHaveLength(1)
  expect(promptThatEntered?.context?.[0]).toContain("The user chose 'Save handoff now'")
  expect(promptThatEntered?.context?.[0]).toContain('~128k tokens, est. $3.42')
  expect(promptThatEntered?.context?.[0]).toContain('Immediately run /workdesk:handoff')
  expect(promptThatEntered?.context?.[0]).toContain('/clear and /workdesk:pickup')

  await $.prompt.submit(typedPrompt('Another message'))
  expect(spendCalls).toBe(1)
  expect(promptThatEntered?.context).toBeUndefined()
})

for (const dismissKind of ['snooze', 'escape'] as const) {
  test(`pit-stop ${dismissKind} bumps thresholds by +40k tokens and +$2.00`, async ($, on) => {
    let spendPayload = spendJson({ contextTokens: 128_400, totalUsd: 3.42 })
    let openCount = 0
    on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
    on('process.run', (_, e) =>
      e.argv.slice(1).join(' ') === 'spend --current --json' ? exitedWith(0, spendPayload) : exitedWith(0, ''),
    )
    on('ui.open', () => {
      openCount += 1

      return {
        value:
          dismissKind === 'snooze'
            ? { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'snooze' }
            : { isPlaced: true as const, origin: { kind: 'person' as const } },
      }
    })
    on('prompt.submit', (_, e) => ({ text: e.text }))

    await doWorkCalls($, 4)
    await $.prompt.submit(typedPrompt('First over threshold'))
    expect(openCount).toBe(1)

    // Under snoozed limit (128,400 + 40,000 = 168,400 and 3.42 + 2.00 = 5.42) -> no popup
    spendPayload = spendJson({ contextTokens: 165_000, totalUsd: 5.2 })
    await $.prompt.submit(typedPrompt('Under snoozed limit'))
    expect(openCount).toBe(1)

    // Exceeding snoozed limit -> pops up again
    spendPayload = spendJson({ contextTokens: 168_400, totalUsd: 5.2 })
    await $.prompt.submit(typedPrompt('At snoozed token limit'))
    expect(openCount).toBe(2)

    // Snoozed again: max(168400, 168400) + 40k = 208400, max(5.42, 5.2) + 2 = 7.42
    spendPayload = spendJson({ contextTokens: 180_000, totalUsd: 7.42 })
    await $.prompt.submit(typedPrompt('At snoozed USD limit'))
    expect(openCount).toBe(3)
  })
}

test('pit-stop silence prevents future spend checks for the session', async ($, on) => {
  let spendCalls = 0
  let openCount = 0
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('process.run', (_, e) => {
    if (e.argv.slice(1).join(' ') === 'spend --current --json') {
      spendCalls += 1
    }

    return exitedWith(0, spendJson({ contextTokens: 200_000, totalUsd: 10.0 }))
  })
  on('ui.open', () => {
    openCount += 1

    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'silence' } }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await doWorkCalls($, 4)
  await $.prompt.submit(typedPrompt('First'))
  await $.prompt.submit(typedPrompt('Second'))
  await $.prompt.submit(typedPrompt('Third'))

  expect(openCount).toBe(1)
  expect(spendCalls).toBe(1)
})

test('pit-stop respects WORKDESK_PITSTOP_TOKENS=0 and WORKDESK_PITSTOP_USD=0 to disable', async ($, on) => {
  let spendCalls = 0
  let openCount = 0
  mock.env(on, { WORKDESK_PITSTOP_TOKENS: '0', WORKDESK_PITSTOP_USD: '0' })
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('process.run', (_, e) => {
    if (e.argv.slice(1).join(' ') === 'spend --current --json') {
      spendCalls += 1
    }

    return exitedWith(0, spendJson({ contextTokens: 250_000, totalUsd: 12.0 }))
  })
  on('ui.open', () => {
    openCount += 1

    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'snooze' } }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await doWorkCalls($, 4)
  await $.prompt.submit(typedPrompt('Disabled via env'))
  expect(spendCalls).toBe(0)
  expect(openCount).toBe(0)
})

test('pit-stop respects custom WORKDESK_PITSTOP_TOKENS and WORKDESK_PITSTOP_USD overrides', async ($, on) => {
  let openCount = 0
  let spendPayload = spendJson({ contextTokens: 150_000, totalUsd: 1.25 })
  mock.env(on, { WORKDESK_PITSTOP_TOKENS: '200000', WORKDESK_PITSTOP_USD: '1.5' })
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('process.run', (_, e) =>
    e.argv.slice(1).join(' ') === 'spend --current --json' ? exitedWith(0, spendPayload) : exitedWith(0, ''),
  )
  on('ui.open', () => {
    openCount += 1

    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'snooze' } }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await doWorkCalls($, 4)
  // Above default 120k, but below custom 200k and below $1.50 -> no trigger
  await $.prompt.submit(typedPrompt('Under custom thresholds'))
  expect(openCount).toBe(0)

  // Hits custom $1.50 threshold while still below 200k tokens -> triggers
  spendPayload = spendJson({ contextTokens: 150_000, totalUsd: 1.5 })
  await $.prompt.submit(typedPrompt('Over custom USD threshold'))
  expect(openCount).toBe(1)
})

test('pit-stop headless !isPlaced fallback injects concise note and snoozes thresholds', async ($, on) => {
  let spendPayload = spendJson({ contextTokens: 125_000, totalUsd: 3.1 })
  let promptThatEntered: EnteredPrompt | undefined
  let openCount = 0
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('process.run', (_, e) =>
    e.argv.slice(1).join(' ') === 'spend --current --json' ? exitedWith(0, spendPayload) : exitedWith(0, ''),
  )
  on('ui.open', () => {
    openCount += 1

    return { value: { isPlaced: false as const, reason: 'no surface' } }
  })
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })

  await doWorkCalls($, 4)
  await $.prompt.submit(typedPrompt('Headless prompt'))

  expect(openCount).toBe(1)
  expect(promptThatEntered?.context).toHaveLength(1)
  expect(promptThatEntered?.context?.[0]).toContain('~125k tokens (est. $3.10)')
  expect(promptThatEntered?.context?.[0]).toContain('/workdesk:handoff + /clear')

  // Under snooze -> no second note
  spendPayload = spendJson({ contextTokens: 150_000, totalUsd: 4.5 })
  await $.prompt.submit(typedPrompt('Headless follow-up'))
  expect(openCount).toBe(1)
  expect(promptThatEntered?.context).toBeUndefined()
})

test('pit-stop ignores null, invalid JSON, or non-zero exit from spend --current --json', async ($, on) => {
  let spendResult = exitedWith(0, 'null')
  let openCount = 0
  let promptThatEntered: EnteredPrompt | undefined
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('process.run', (_, e) =>
    e.argv.slice(1).join(' ') === 'spend --current --json' ? spendResult : exitedWith(0, ''),
  )
  on('ui.open', () => {
    openCount += 1

    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'snooze' } }
  })
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })

  await doWorkCalls($, 4)
  for (const result of [exitedWith(0, 'null'), exitedWith(0, 'not-json'), exitedWith(0, '[]'), exitedWith(1, '', 'err')]) {
    spendResult = result
    await $.prompt.submit(typedPrompt('Safe prompt'))
    expect(openCount).toBe(0)
    expect(promptThatEntered?.text).toBe('Safe prompt')
    expect(promptThatEntered?.context).toBeUndefined()
  }
})

test('pit-stop ui.render draws summary and all 3 buttons across surfaces and closes with each value', async ($, on) => {
  const closedPanes: unknown[] = []
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('process.run', (_, e) =>
    e.argv.slice(1).join(' ') === 'spend --current --json'
      ? exitedWith(0, spendJson({ contextTokens: 128_400, totalUsd: 3.42, turns: 18, model: 'us.anthropic.claude-opus-4-6-v1:0' }))
      : exitedWith(0, ''),
  )
  on('ui.open', () => ({
    value: { isPlaced: true as const, origin: { kind: 'person' as const } },
  }))
  on('ui.close', (_, e) => {
    closedPanes.push({ id: e.id, value: e.value })

    return { value: undefined }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await doWorkCalls($, 4)
  await $.prompt.submit(typedPrompt('Trigger pitstop state'))

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...pitStopPane(), surface })
    const texts = await ui.findAll({ type: 'Text' })
    const buttons = await ui.findAll({ type: 'Button' })

    expect(texts.some(t => t.text?.includes('~128k tokens · est. $3.42 · 18 turns · us.anthropic.claude-opus-4-6-v1:0'))).toBe(
      true,
    )
    expect(buttons.map(button => button.key)).toEqual(['handoff', 'snooze', 'silence'])

    for (const key of ['handoff', 'snooze', 'silence'] as const) {
      await ui.press({ key })
      expect(closedPanes.pop()).toEqual({ id: 'workdesk-pitstop', value: key })
    }

    await ui.unmount()
  }
})
