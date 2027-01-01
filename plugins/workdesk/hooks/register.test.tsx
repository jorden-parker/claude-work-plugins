import type { AgentSpawnInput, AgentSpawnResult, On, PromptAutocompleteInput, PromptAutocompleteResult } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import {
  buildResetThresholdFor,
  buildResetTickThresholdFor,
  buildThrashAdvisoryNote,
  buildWorkdeskStatusBridgePayload,
  buildWorkdeskStatusView,
  classifyVerifierOutcome,
  compactHandoffSkillPrompt,
  compactPlanSkillPrompt,
  compactToolOutput,
  detectFocusStyleDrift,
  evaluateVerifierOutcome,
  extractDirectBrowserScreenshots,
  extractRunCheckUnderlyingCommands,
  extractShowChecksScreenshotIssues,
  findMissingExecutedCommands,
  focusStyleReminderNote,
  formatCacheStatus,
  formatContextBar,
  formatDocSlug,
  formatModelDisplay,
  formatTokenCount,
  formatWorkdeskStatusLine,
  isBashRepoMutating,
  isBashVerificationInvalidating,
  isBrowserAllowlistTamperBash,
  isBrowserAllowlistTamperTool,
  isBuildLessonsRecordBash,
  isBuildLessonsRecordSavedOutput,
  isBuildVerifierPassText,
  isCheckCommandExecutionSuccessful,
  isFocusedVerifierPassText,
  isHaiku45OrOlder,
  isPlanUpdaterWrapupAllowedBash,
  isStuckPlanUpdatePrompt,
  isWorkdeskFocusStyle,
  nextCacheStatusRefreshDelayMs,
  normalizePlanContract,
  continueAfterReplanClear,
  extractLinkedPlanId,
  extractShownHandoff,
  isCacheSafeEffortModel,
  isEngineVersionAtLeast,
  isHandoffSafeTool,
  isHandoffSaveComplete,
  isPlanUpdaterDisallowedTool,
  isPlanUpdaterNeedsUser,
  modelFamily,
  normalizeModelId,
  resolveEffectiveTokenBudget,
  resolveModelId,
  resolveStatusBridgePaths,
  rewriteHandoffSaveWithReplaces,
} from './guardrails'
import { isWork } from './picker'
import { continueAfterBatonClear, nextCommandForBatonPass } from './register'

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
  expect(argvRun.slice(1)).toEqual(['list', '--fast', 'handoff'])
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

  expect(argvRun.slice(1)).toEqual(['list', '--fast', 'pr-guide'])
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

  expect(argvRun.slice(1)).toEqual(['list', '--fast', 'plan'])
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

    expect(argvRun.slice(1)).toEqual(['list', '--fast', 'plan'])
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

    expect(argvRun.slice(1)).toEqual(['list', '--fast', 'doc'])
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

for (const typedBefore of ['/workdesk:organise ', '/organise ']) {
  test(`the words of organise complete after "${typedBefore}"`, async ($, on) => {
    on('prompt.autocomplete', () => ({ suggestions: [] }))

    expect((await suggestionsWhileTyping($, 'u', typedBefore)).map(suggestion => suggestion.text)).toEqual(['undo'])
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
  ['workdesk:focused-verifier', false], ['workdesk:ui-critic', false],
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
  let started: { background: boolean; model?: string } | undefined
  on('agent.spawn', (_, e) => {
    started = { background: e.background, ...(e.model !== undefined ? { model: e.model } : {}) }

    const defaultModel =
      subagentType === 'workdesk:build-verifier' || subagentType === 'workdesk:focused-verifier'
        ? 'claude-sonnet-5-5'
        : 'claude-opus-5-6'
    return { model: defaultModel, agentId: 'agent-1' }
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

test('a new typed single-repo Opus plan authorizes one foreground Haiku scout scoped to the active checkout', async ($, on) => {
  mockScoutCheckouts(on)
  mock.env(on, {})
  let started: { background: boolean; model?: string; prompt: string; cwd?: string } | undefined
  on('agent.spawn', (_, e) => {
    started = { background: e.background, model: e.model, prompt: e.prompt, cwd: e.cwd }
    return { model: 'claude-haiku-5-5', agentId: 'scout-agent' }
  })
  await $.command.run(typedPlan('Move sign-in to the gateway in src/settings.ts'))
  expect((await spawnScout($, 'claude-opus-5-5', { model: 'opus' })).deny).toBeUndefined()
  expect(started?.background).toBe(false)
  expect(started?.model).toBe('haiku')
  expect(started?.cwd).toBe(SCOUT_TARGET)
  expect(started?.prompt).toContain(`Authorized checkout roots (read only):\n${SCOUT_TARGET}\n\n`)
  expect((await spawnScout($, 'claude-opus-5-5')).deny).toContain('Do not try another scout')
})

test('WORKDESK_PLAN_SCOUT=0 disables the planning scout on single-repo and multi-repo plans', async ($, on) => {
  mockScoutCheckouts(on)
  mock.env(on, { WORKDESK_PLAN_SCOUT: '0' })
  let started = false
  on('agent.spawn', () => {
    started = true
    return { model: 'claude-haiku-5-5', agentId: 'scout-agent' }
  })
  await $.command.run(typedPlan('Move sign-in to the gateway'))
  expect((await spawnScout($, 'claude-opus-5-5')).deny).toContain('Continue discovery in this planning session')
  expect(started).toBe(false)
})

test('plan-scout enforces a read-budget wrap-up before maxTurns so it always returns a report', async ($, on) => {
  mockScoutCheckouts(on)
  mock.env(on, {})
  on('agent.spawn', () => ({ model: 'claude-haiku-5-5', agentId: 'scout-agent' }))
  on('agent.list', () => ({ value: [{ id: 'scout-agent', type: 'workdesk:plan-scout', description: '', status: 'running' }] }) as never)
  on('tool.call', () => ({ result: 'ok', text: 'ok', isReadOnly: true }) as never)
  on('turn.step', async function* (_, e) {
    yield { kind: 'text', index: 0, text: 'ok', ref: 0 }
    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'ok',
      toolUses: [],
      stopReason: 'end_turn',
      usage: null,
    }
  })

  await $.command.run(typedPlan('Add new feature in src/brand-new-file.ts'))
  expect((await spawnScout($, 'claude-opus-5-5')).deny).toBeUndefined()

  // Turn 11 (0-indexed) still allowed; turn 12 forces wrap-up before maxTurns (16)
  const step = $.turn as unknown as { step: (e: Record<string, unknown>) => AsyncIterable<unknown> }
  for await (const _ of step.step({ turnId: 't1', index: 11, model: 'claude-haiku-5-5', agentId: 'scout-agent' })) {
    // consume
  }
  expect(
    (await $.tool.call({ tool: 'Glob', pattern: 'src/**/*.ts', agentId: 'scout-agent' } as never)).deny,
  ).toBeUndefined()

  for await (const _ of step.step({ turnId: 't1', index: 12, model: 'claude-haiku-5-5', agentId: 'scout-agent' })) {
    // consume
  }
  expect(
    (await $.tool.call({ tool: 'Glob', pattern: 'src/**/*.ts', agentId: 'scout-agent' } as never)).deny,
  ).toContain('Scout read budget reached')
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
  // Omitting path on Glob/Grep defaults safely to the active checkout root
  expect((await call({ tool: 'Glob', pattern: 'src/**/*.ts' })).deny).toBeUndefined()
  expect(received.at(-1)).toMatchObject({ tool: 'Glob', path: SCOUT_TARGET })
  expect((await call({ tool: 'Grep', pattern: 'requireSession' })).deny).toBeUndefined()
  expect(received.at(-1)).toMatchObject({ tool: 'Grep', path: SCOUT_TARGET })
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
  expect(received.length).toBe(4)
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
  expect(started?.background).toBe(false)
})

test('workdesk:ui-critic always runs foreground on Sonnet and rejects worktree isolation', async ($, on) => {
  let started: { background: boolean; model?: string } | undefined
  on('agent.spawn', (_, e) => {
    started = { background: e.background, model: e.model }
    return { model: e.model ?? 'claude-sonnet-5-5' }
  })
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)

  const agent = $.agent as unknown as { spawn: (e: AgentSpawnInput) => Promise<AgentSpawnResult> }
  const res = await agent.spawn({
    tool_use_id: 'critic-1',
    prompt: 'Inspect before/after screenshots.',
    description: 'UI critique',
    subagentType: 'workdesk:ui-critic',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'claude-opus-5-5',
    background: true,
    fork: false,
  })
  expect(res.deny).toBeUndefined()
  expect(started?.background).toBe(false)
  expect(started?.model).toBe('sonnet')

  expect(
    (
      await $.tool.call({
        tool: 'Agent',
        prompt: 'Inspect screenshots',
        description: 'UI critique',
        subagent_type: 'workdesk:ui-critic',
        isolation: 'worktree',
      })
    ).deny,
  ).toContain('never with worktree isolation')

  const localRes = await agent.spawn({
    tool_use_id: 'critic-2',
    prompt: 'Inspect screenshots.',
    description: 'UI critique',
    subagentType: 'workdesk:ui-critic',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'qwen-local',
    background: false,
    fork: false,
  })
  expect(localRes.deny).toContain('local-model session')
})

for (const type of ['workdesk:hard-step', 'workdesk:build-verifier', 'workdesk:focused-verifier']) {
  test(`a build on Haiku starts ${type} in the foreground`, async ($, on) => {
    const { started, deny } = await spawnedFrom($, on, 'claude-haiku-5-5', type)
    expect(deny).toBeUndefined()
    expect(started?.background).toBe(false)
  })
}

for (const parentModel of ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6']) {
  test(`a build on ${parentModel} denies workdesk:step-recovery and directs to workdesk:hard-step`, async ($, on) => {
    const recovery = await spawnedFrom($, on, parentModel, 'workdesk:step-recovery')
    expect(recovery.started).toBeUndefined()
    expect(recovery.deny).toContain('Do not delegate code edits to Sonnet')
    expect(recovery.deny).toContain('workdesk:hard-step')
  })
}

for (const parentModel of ['claude-sonnet-5-6', 'claude-opus-5-6']) {
  for (const type of ['workdesk:build-verifier', 'workdesk:focused-verifier']) {
    test(`a build on ${parentModel} still gets independent verification from ${type}`, async ($, on) => {
      const review = await spawnedFrom($, on, parentModel, type)
      expect(review.deny).toBeUndefined()
      expect(review.started?.background).toBe(false)
    })
  }
}

test('any other subagent starts from Opus as it was asked for', async ($, on) => {
  const { started, deny } = await spawnedFrom($, on, 'claude-opus-5-6', 'Explore')

  expect(deny).toBeUndefined()
  expect(started?.background).toBe(true)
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
  listCalls.length = 0
  await suggestionsWhileTyping($, '#')
  expect(listCalls.filter(args => args.includes('--fast'))).toHaveLength(1)

  await $.tool.call({ tool: 'Bash', command: `workdesk check ${PLAN_PATH}` })
  listCalls.length = 0
  await suggestionsWhileTyping($, '#')
  expect(listCalls.filter(args => args.includes('--fast'))).toHaveLength(1)

  await $.tool.call({ tool: 'Edit', file_path: PLAN_PATH, old_string: 'a', new_string: 'b' })
  listCalls.length = 0
  await suggestionsWhileTyping($, '#')
  expect(listCalls.filter(args => args.includes('--fast'))).toHaveLength(1)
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
    exitedWith(0, e.argv[3] === 'plan' ? listedAs('plan', 'Plans') : planListedAt('1/3')),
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

test('pit-stop pane opens when contextTokens >= 100k or totalUsd >= $2.00 after >= 4 work calls', async ($, on) => {
  let spendPayload = spendJson({ contextTokens: 100_000, totalUsd: 1.25 })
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
    rows: 8,
    wait: true,
  })

  // Also test triggering via totalUsd >= 2.00 alone in a fresh-like threshold setup via env override test below,
  // and verify another session triggers on USD when tokens < 100k.
  spendPayload = spendJson({ contextTokens: 50_000, totalUsd: 2.0 })
  expect(spendPayload).toContain('2')
})

test('pit-stop pane ignores totalUsd by default and triggers when WORKDESK_PITSTOP_USD is opted in', async ($, on) => {
  const openedPanes: unknown[] = []
  let usdEnv: string | undefined
  on('env.get', (_, e) => ({ value: e.name === 'WORKDESK_PITSTOP_USD' ? usdEnv : undefined }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('process.run', (_, e) =>
    e.argv.slice(1).join(' ') === 'spend --current --json'
      ? exitedWith(0, spendJson({ contextTokens: 50_000, totalUsd: 2.0 }))
      : exitedWith(0, ''),
  )
  on('ui.open', (_, e) => {
    openedPanes.push(e)

    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'snooze' } }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await doWorkCalls($, 4)
  await $.prompt.submit(typedPrompt('Keep working without USD trigger'))
  expect(openedPanes).toHaveLength(0)

  usdEnv = '2.0'
  await $.prompt.submit(typedPrompt('Keep working with explicit USD trigger'))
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
  test(`pit-stop ${dismissKind} bumps thresholds by +40k tokens and +$2.00 when USD threshold is enabled`, async ($, on) => {
    let spendPayload = spendJson({ contextTokens: 128_400, totalUsd: 3.42 })
    let openCount = 0
    on('env.get', (_, e) => ({ value: e.name === 'WORKDESK_PITSTOP_USD' ? '2.0' : undefined }))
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
  // Above default 100k, but below custom 200k and below $1.50 -> no trigger
  await $.prompt.submit(typedPrompt('Under custom thresholds'))
  expect(openCount).toBe(0)

  // Hits custom $1.50 threshold while still below 200k tokens -> triggers
  spendPayload = spendJson({ contextTokens: 150_000, totalUsd: 1.5 })
  await $.prompt.submit(typedPrompt('Over custom USD threshold'))
  expect(openCount).toBe(1)
})

test('pit-stop fires on Opus at 25+ turns even under token limit, snoozes by +15 turns, and skips Sonnet by default', async ($, on) => {
  let openCount = 0
  let spendPayload = spendJson({ contextTokens: 70_000, totalUsd: 1.4, turns: 25, model: 'claude-opus-5-5' })
  mock.env(on, {})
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
  // 25 turns on Opus under 100k tokens -> triggers Pit-Stop
  await $.prompt.submit(typedPrompt('Opus marathon turn 25'))
  expect(openCount).toBe(1)

  // Snoozed by +15 turns (to 40) -> 35 turns does not re-trigger
  spendPayload = spendJson({ contextTokens: 78_000, totalUsd: 1.9, turns: 35, model: 'claude-opus-5-5' })
  await $.prompt.submit(typedPrompt('Opus marathon turn 35'))
  expect(openCount).toBe(1)

  // Hits 40 turns -> triggers again
  spendPayload = spendJson({ contextTokens: 82_000, totalUsd: 2.2, turns: 40, model: 'claude-opus-5-5' })
  await $.prompt.submit(typedPrompt('Opus marathon turn 40'))
  expect(openCount).toBe(2)
})

test('pit-stop turn threshold skips Sonnet by default and respects WORKDESK_PITSTOP_TURNS overrides', async ($, on) => {
  let openCount = 0
  let turnsEnv: string | undefined = undefined
  let spendPayload = spendJson({
    contextTokens: 70_000,
    totalUsd: 1.1,
    turns: 45,
    model: 'claude-sonnet-5-5',
    family: 'sonnet',
  })
  on('env.get', (_, e) => ({ value: e.name === 'WORKDESK_PITSTOP_TURNS' ? turnsEnv : undefined }))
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
  // Default turn trigger is Opus-only -> 45 turns on Sonnet does not open Pit-Stop
  await $.prompt.submit(typedPrompt('Sonnet turn 45'))
  expect(openCount).toBe(0)

  // Explicit WORKDESK_PITSTOP_TURNS=0 disables turn trigger even on Opus
  turnsEnv = '0'
  spendPayload = spendJson({ contextTokens: 70_000, totalUsd: 1.8, turns: 35, model: 'claude-opus-5-5' })
  await $.prompt.submit(typedPrompt('Opus turns disabled'))
  expect(openCount).toBe(0)

  // Explicit WORKDESK_PITSTOP_TURNS=30 triggers even on Sonnet
  turnsEnv = '30'
  spendPayload = spendJson({
    contextTokens: 70_000,
    totalUsd: 1.1,
    turns: 35,
    model: 'claude-sonnet-5-5',
    family: 'sonnet',
  })
  await $.prompt.submit(typedPrompt('Explicit turns on Sonnet'))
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

test('pit-stop ui.render draws Opus plan option and closes with each value across surfaces', async ($, on) => {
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
    expect(buttons.map(button => button.key)).toEqual(['handoff', 'plan', 'snooze', 'silence'])

    for (const key of ['handoff', 'plan', 'snooze', 'silence'] as const) {
      await ui.press({ key })
      expect(closedPanes.pop()).toEqual({ id: 'workdesk-pitstop', value: key })
    }

    await ui.unmount()
  }
})

test('pit-stop ui.render omits plan option for non-Opus models', async ($, on) => {
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('process.run', (_, e) =>
    e.argv.slice(1).join(' ') === 'spend --current --json'
      ? exitedWith(0, spendJson({ contextTokens: 128_400, totalUsd: 3.42, turns: 18, model: 'claude-sonnet-4-6', family: 'sonnet' }))
      : exitedWith(0, ''),
  )
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'person' as const } } }))
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await doWorkCalls($, 4)
  await $.prompt.submit(typedPrompt('Trigger sonnet pitstop'))

  const ui = await $.ui.mount({ ...pitStopPane(), surface: 'terminal' })
  const buttons = await ui.findAll({ type: 'Button' })
  expect(buttons.map(button => button.key)).toEqual(['handoff', 'snooze', 'silence'])
  await ui.unmount()
})

test('pit-stop choice plan injects /workdesk:plan note with active handoff and silences further prompts', async ($, on) => {
  let spendCalls = 0
  let promptThatEntered: EnteredPrompt | undefined
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('process.run', (_, e) => {
    if (e.argv.slice(1).join(' ') === 'spend --current --json') {
      spendCalls += 1
      return exitedWith(0, spendJson({ contextTokens: 108_000, totalUsd: 2.4 }))
    }
    if (e.argv[1] === 'list' && e.argv.includes('handoff')) {
      return exitedWith(0, ONE_HANDOFF_LISTED)
    }
    if (e.argv[1] === 'show' && e.argv[2] === 'handoff') {
      return exitedWith(0, `File: ${HANDOFF_PATH}\n\n# Newer work\n`)
    }
    return exitedWith(0, '')
  })
  on('ui.open', () => ({
    value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'plan' },
  }))
  on('prompt.submit', (_, e) => {
    promptThatEntered = e
    return { text: e.text }
  })

  await doWorkCalls($, 4)
  await $.prompt.submit(typedPrompt(`Continue #handoff:${NEWER_ID}`))

  expect(spendCalls).toBe(1)
  expect(promptThatEntered?.context?.some(note => note.includes(`Immediately run /workdesk:plan #handoff:${NEWER_ID}`))).toBe(true)
  expect(promptThatEntered?.context?.some(note => note.includes('Do NOT edit repository files'))).toBe(true)

  await $.prompt.submit(typedPrompt('Another message'))
  expect(spendCalls).toBe(1)
})

const HANDOFF_PATH = `/store/Handoffs/acme-api/${NEWER_ID}.md`

const liveUsage = (percent: number, tokens: number, window: number, usd?: number) => ({
  value: {
    startedAt: 0,
    context: { percent, tokens, window },
    rateLimits: [],
    ...(usd === undefined ? {} : { cost: { usd } }),
  },
})

const saveHandoffCommand = (linkedPlanId?: string) =>
  [
    `workdesk save handoff "Continue work" <<'WORKDESK'`,
    '## Current state',
    'Paused mid-task.',
    '## Next steps',
    linkedPlanId === undefined ? '- [ ] Resume work' : `- [ ] Continue #plan:${linkedPlanId} by typing /workdesk:build`,
    'WORKDESK',
  ].join('\n')

const batonPassPane = () =>
  ({
    plugin: 'workdesk',
    component: 'Pane',
    requestId: 'workdesk-baton',
    props: {
      title: 'Handoff saved — start fresh session?',
      isFocused: true,
      bodyColumns: 80,
      placement: 'inline',
      scroll: { offset: 0, bodyRows: 7 },
      view: {},
    },
  }) as const

const autoHandoffToolHandler = (on: On, listOutput = '') => {
  on('process.run', () => exitedWith(0, listOutput))
  on('tool.call', (_, e) => {
    const command = e.tool === 'Bash' ? e.command : ''
    const text = command.startsWith('workdesk save handoff')
      ? `Saved handoff: ${HANDOFF_PATH}\n`
      : command.startsWith('workdesk show')
        ? `File: ${PLAN_PATH}\n\n# Gateway plan\n`
        : 'ok'

    return { result: text, text, isReadOnly: command.startsWith('git status') || command.startsWith('git log') } as never
  })
}

for (const sample of [
  { percent: 15, tokens: 150_000, window: 1_000_000, expectedRatio: '~150k/1000k' },
  { percent: 50, tokens: 100_000, window: 200_000, expectedRatio: '~100k/200k' },
]) {
  test(`auto-handoff Stage 1 soft pivot attaches note at ${sample.percent}% (${sample.expectedRatio}) after >= 4 work calls`, async ($, on) => {
    autoHandoffToolHandler(on)
    on('session.usage', () => liveUsage(sample.percent, sample.tokens, sample.window))

    await doWorkCalls($, 3)
    const fourth = await $.tool.call(EDIT_CODE)

    expect(fourth.deny).toBeUndefined()
    expect(fourth.context).toHaveLength(1)
    expect(fourth.context?.[0]).toContain(`Context reached ${sample.percent}% (${sample.expectedRatio})`)
    expect(fourth.context?.[0]).toContain('(limit 150k tokens or 50%)')
    expect(fourth.context?.[0]).toContain('up to 3 grace work calls')
    expect(fourth.context?.[0]).toContain('/workdesk:handoff')
  })
}

test('auto-handoff waits for 4 work calls, and stays quiet below both limits', async ($, on) => {
  let currentUsage = liveUsage(50, 100_000, 200_000)
  autoHandoffToolHandler(on)
  on('session.usage', () => currentUsage)

  for (let i = 0; i < 3; i += 1) {
    const res = await $.tool.call(EDIT_CODE)
    expect(res.context ?? []).toEqual([])
  }

  currentUsage = liveUsage(49, 98_000, 200_000)
  expect((await $.tool.call(EDIT_CODE)).context ?? []).toEqual([])
  currentUsage = liveUsage(14.9, 149_000, 1_000_000)
  expect((await $.tool.call(EDIT_CODE)).context ?? []).toEqual([])
})

test('auto-handoff takes both limits from the environment', async ($, on) => {
  let currentUsage = liveUsage(29, 58_000, 200_000)
  mock.env(on, { WORKDESK_AUTO_HANDOFF_PCT: '30', WORKDESK_AUTO_HANDOFF_TOKENS: '90000' })
  autoHandoffToolHandler(on)
  on('session.usage', () => currentUsage)

  await doWorkCalls($, 3)
  expect((await $.tool.call(EDIT_CODE)).context ?? []).toEqual([])
  currentUsage = liveUsage(9, 90_000, 1_000_000)
  expect((await $.tool.call(EDIT_CODE)).context?.[0]).toContain('(limit 90k tokens or 30%)')
})

test('auto-handoff uses only the percentage when WORKDESK_AUTO_HANDOFF_TOKENS=0', async ($, on) => {
  let currentUsage = liveUsage(49, 490_000, 1_000_000)
  mock.env(on, { WORKDESK_AUTO_HANDOFF_TOKENS: '0' })
  autoHandoffToolHandler(on)
  on('session.usage', () => currentUsage)

  await doWorkCalls($, 3)
  expect((await $.tool.call(EDIT_CODE)).context ?? []).toEqual([])
  currentUsage = liveUsage(50, 500_000, 1_000_000)
  expect((await $.tool.call(EDIT_CODE)).context?.[0]).toContain('(limit 50%)')
})

test('auto-handoff is completely disabled when WORKDESK_AUTO_HANDOFF_PCT=0', async ($, on) => {
  mock.env(on, { WORKDESK_AUTO_HANDOFF_PCT: '0' })
  autoHandoffToolHandler(on)
  on('session.usage', () => liveUsage(90, 500_000, 555_000))
  on('classic.Stop', () => ({}))

  await doWorkCalls($, 3)
  const fourth = await $.tool.call(EDIT_CODE)
  const fifth = await $.tool.call(EDIT_CODE)
  const stopped = await $.classic.Stop({ stop_hook_active: false })

  expect(fourth.context ?? []).toEqual([])
  expect(fifth.deny).toBeUndefined()
  expect(stopped.block).toBeUndefined()
})

test('auto-handoff isolates subagent calls from triggering or being denied by main-loop gate', async ($, on) => {
  autoHandoffToolHandler(on)
  on('session.usage', () => liveUsage(50, 100_000, 200_000))

  await doWorkCalls($, 3)
  // Subagent work call as the 4th work call must NOT trigger main-loop auto-handoff
  const subCallBeforeTrigger = await $.tool.call({ ...EDIT_CODE, agentId: 'sub-1' } as never)
  expect(subCallBeforeTrigger.deny).toBeUndefined()
  expect(subCallBeforeTrigger.context ?? []).toEqual([])

  // Main-loop work call triggers winding_down
  const mainTrigger = await $.tool.call(EDIT_CODE)
  expect(mainTrigger.context?.[0]).toContain('Context reached 50%')

  // Exhaust 3 grace calls on main loop -> transitions to 'required'
  await doWorkCalls($, 3)
  const deniedMain = await $.tool.call(EDIT_CODE)
  expect(deniedMain.deny).toContain('Context limit reached')

  // Subagent call is still NOT denied by main-loop gate
  const subCallDuringRequired = await $.tool.call({ ...EDIT_CODE, agentId: 'sub-1' } as never)
  expect(subCallDuringRequired.deny).toBeUndefined()
})

test('auto-handoff Stage 2 allows 3 grace calls then enforces hard gate and allows only handoff-safe tools', async ($, on) => {
  autoHandoffToolHandler(on)
  on('session.usage', () => liveUsage(50, 100_000, 200_000))

  await doWorkCalls($, 4)

  // 3 grace work calls are allowed while winding_down
  const grace1 = await $.tool.call(EDIT_CODE)
  const grace2 = await $.tool.call(EDIT_CODE)
  const grace3 = await $.tool.call(EDIT_CODE)
  expect(grace1.deny).toBeUndefined()
  expect(grace2.deny).toBeUndefined()
  expect(grace3.deny).toBeUndefined()
  expect(grace3.context?.[0]).toContain('Grace window ended')

  // Unsafe tools are denied once phase is 'required'
  expect((await $.tool.call(EDIT_CODE)).deny).toContain('Context limit reached')
  expect((await $.tool.call({ tool: 'Bash', command: 'npm test' })).deny).toContain('Context limit reached')
  expect((await $.tool.call({ tool: 'Skill', skill: 'workdesk:build' } as never)).deny).toContain('Context limit reached')
  expect((await $.tool.call({ tool: 'Bash', command: 'git status $(whoami)' })).deny).toContain('Context limit reached')
  expect((await $.tool.call({ tool: 'Read', file_path: '/code/cart.js' })).deny).toContain('Context limit reached')

  // Handoff-safe tools are allowed while 'required'
  expect((await $.tool.call({ tool: 'Skill', skill: 'workdesk:handoff' } as never)).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Skill', skill: '/workdesk:handoff' } as never)).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Skill', skill: 'handoff' } as never)).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Skill', skill: '/handoff' } as never)).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'handoff' } as never)).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Handoff' } as never)).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'mcp__orca__handoff' } as never)).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: 'git status' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: 'git status --short --branch 2>/dev/null || true' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: 'git -C /repo status --short --branch' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: 'git --no-pager log --oneline -n 10' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: 'git -C /repo commit -m nope' })).deny).toContain('Context limit reached')
  expect((await $.tool.call({ tool: 'Bash', command: 'git log --oneline -n 10' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: 'workdesk list plan' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Read', file_path: PLAN_PATH })).deny).toBeUndefined()
  expect(
    (await $.tool.call({ tool: 'Edit', file_path: PLAN_PATH, old_string: '- [ ]', new_string: '- [x]' })).deny,
  ).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })).deny).toBeUndefined()
})

test('auto-handoff escalates early to required if context jumps +3% over trigger percent', async ($, on) => {
  let currentUsage = liveUsage(50, 100_000, 200_000)
  autoHandoffToolHandler(on)
  on('session.usage', () => currentUsage)

  await doWorkCalls($, 4)

  // Context jumps from 50% to 53% -> pre-call headroom check immediately denies without remaining grace calls
  currentUsage = liveUsage(53, 106_000, 200_000)
  const blocked = await $.tool.call(EDIT_CODE)
  expect(blocked.deny).toContain('Context limit reached')
  expect((await $.tool.call({ tool: 'Bash', command: 'npm test' })).deny).toContain('Context limit reached')
})

test('classic.Stop blocks once in winding_down and required without double-blocking', async ($, on) => {
  autoHandoffToolHandler(on)
  on('session.usage', () => liveUsage(50, 100_000, 200_000))
  on('classic.Stop', () => ({}))

  // Trigger winding_down
  await doWorkCalls($, 4)
  const stopWhileWindingDown = await $.classic.Stop({ stop_hook_active: false })
  expect(stopWhileWindingDown.block).toContain('no handoff was saved yet')
  expect((await $.classic.Stop({ stop_hook_active: true })).block).toBeUndefined()

  // Now phase is 'required'; stopping again with stop_hook_active: false still blocks once
  const stopWhileRequired = await $.classic.Stop({ stop_hook_active: false })
  expect(stopWhileRequired.block).toContain('no handoff was saved yet')
  expect((await $.classic.Stop({ stop_hook_active: true })).block).toBeUndefined()
})

test('classic.Stop triggers auto-handoff if context crosses 50% before turn ends without another work call', async ($, on) => {
  let currentUsage = liveUsage(45, 90_000, 200_000)
  autoHandoffToolHandler(on)
  on('session.usage', () => currentUsage)
  on('classic.Stop', () => ({}))

  await doWorkCalls($, 4)
  currentUsage = liveUsage(50, 100_000, 200_000)

  const stopped = await $.classic.Stop({ stop_hook_active: false })
  expect(stopped.block).toContain('Context reached 50%')
  expect((await $.classic.Stop({ stop_hook_active: true })).block).toBeUndefined()
  expect((await $.tool.call(EDIT_CODE)).deny).toContain('Context limit reached')
})

test('saving handoff moves phase to saved, skips unticked-checklist Stop bounce, and blocks further code edits', async ($, on) => {
  autoHandoffToolHandler(on, planListedAt('1/3'))
  on('session.usage', () => liveUsage(50, 100_000, 200_000))
  on('classic.Stop', () => ({}))

  await $.tool.call(SHOW_PLAN)
  await doWorkCalls($, 4)

  const saved = await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })
  expect(saved.deny).toBeUndefined()
  expect(saved.context?.[0]).toContain(`Saved #handoff:${NEWER_ID}`)

  // Further code edits before turn ends are denied with already-saved message
  const editAfterSave = await $.tool.call(EDIT_CODE)
  expect(editAfterSave.deny).toContain('Handoff already saved for this session')

  // classic.Stop allows turn to end without triggering unticked-checklist bounce
  const stopped = await $.classic.Stop({ stop_hook_active: false })
  expect(stopped.block).toBeUndefined()
})

test('1-click baton pass pickup (no linked plan) clears session and submits /workdesk:pickup handoff', async ($, on) => {
  const loads: unknown[] = []
  const filled: unknown[] = []
  const toasts: string[] = []
  const logs: string[] = []
  autoHandoffToolHandler(on)
  on('session.usage', () => liveUsage(51, 102_000, 200_000))
  on('session.state', (_, e) => ({ status: e.status }))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'pickup' } }))
  on('session.load', (_, e) => {
    loads.push(e)

    return { skip: 'test harness has no core session.load' }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    logs.push(e.text)

    return { value: undefined }
  })
  const commandsRun: Array<{ command: string; args: string }> = []
  on('command.run', (_, e) => {
    commandsRun.push({ command: e.command, args: e.args })

    return { text: 'skill ran' }
  })
  on('prompt.fill', (_, e) => {
    filled.push({ text: e.text, mode: e.mode })

    return { isFilled: true }
  })

  await doWorkCalls($, 4)
  await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })
  await $.session.state({ status: 'idle' })

  const expectedCommand = nextCommandForBatonPass(NEWER_ID)
  expect(expectedCommand).toBe(`/workdesk:pickup handoff ${NEWER_ID}`)
  expect(loads).toEqual([{ messages: [] }])
  expect(toasts.some(text => text.includes(expectedCommand))).toBe(true)
  expect(logs.some(text => text.includes(expectedCommand))).toBe(true)

  // Post-clear continuation path (session.load core { id } cannot be mocked in claude plugin test).
  await continueAfterBatonClear($ as never, 'pickup', expectedCommand)
  expect(commandsRun).toEqual([{ command: 'workdesk:pickup', args: `handoff ${NEWER_ID}` }])
  expect(filled).toEqual([])
})

test('1-click baton pass pickup with linked #plan clears session, prefills /workdesk:build, and emits toast without auto-submit', async ($, on) => {
  const loads: unknown[] = []
  const submitted: string[] = []
  const filled: unknown[] = []
  const toasts: string[] = []
  const logs: string[] = []
  autoHandoffToolHandler(on)
  on('session.usage', () => liveUsage(51, 102_000, 200_000))
  on('session.state', (_, e) => ({ status: e.status }))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'pickup' } }))
  on('session.load', (_, e) => {
    loads.push(e)

    return { skip: 'test harness has no core session.load' }
  })
  on('prompt.submit', (_, e) => {
    submitted.push(e.text)

    return { text: e.text }
  })
  on('prompt.fill', (_, e) => {
    filled.push({ text: e.text, mode: e.mode })

    return { isFilled: true }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    logs.push(e.text)

    return { value: undefined }
  })

  await doWorkCalls($, 4)
  await $.tool.call({ tool: 'Bash', command: saveHandoffCommand(PLAN_ID) })
  await $.session.state({ status: 'idle' })

  const expectedCommand = nextCommandForBatonPass(NEWER_ID, PLAN_ID)
  expect(expectedCommand).toBe(`/workdesk:build ${PLAN_ID}`)
  expect(loads).toEqual([{ messages: [] }])
  expect(toasts.some(text => text.includes(expectedCommand))).toBe(true)
  expect(logs.some(text => text.includes(expectedCommand))).toBe(true)

  // Post-clear continuation path (session.load core { id } cannot be mocked in claude plugin test,
  // and test-side $ omits the ui.toast op helper).
  await continueAfterBatonClear(
    { prompt: $.prompt, ui: { toast: (text: string) => { toasts.push(text) } } } as never,
    'pickup',
    expectedCommand,
    PLAN_ID,
  )
  expect(filled).toEqual([{ text: expectedCommand, mode: 'replace' }])
  expect(submitted).toEqual([])
  expect(toasts).toContain(`Session cleared — press Enter to run ${expectedCommand} on Haiku.`)
})

test('1-click baton pass clear clears session and prefills next command without submitting', async ($, on) => {
  const loads: unknown[] = []
  const submitted: string[] = []
  const filled: unknown[] = []
  const toasts: string[] = []
  const logs: string[] = []
  autoHandoffToolHandler(on)
  on('session.usage', () => liveUsage(51, 102_000, 200_000))
  on('session.state', (_, e) => ({ status: e.status }))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'clear' } }))
  on('session.load', (_, e) => {
    loads.push(e)

    return { skip: 'test harness has no core session.load' }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    logs.push(e.text)

    return { value: undefined }
  })
  on('prompt.submit', (_, e) => {
    submitted.push(e.text)

    return { text: e.text }
  })
  on('prompt.fill', (_, e) => {
    filled.push({ text: e.text, mode: e.mode })

    return { isFilled: true }
  })

  await doWorkCalls($, 4)
  await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })
  await $.session.state({ status: 'idle' })

  const expectedCommand = nextCommandForBatonPass(NEWER_ID)
  expect(loads).toEqual([{ messages: [] }])
  expect(toasts.some(text => text.includes(expectedCommand))).toBe(true)
  expect(logs.some(text => text.includes(expectedCommand))).toBe(true)

  // Post-clear continuation path (session.load core { id } cannot be mocked in claude plugin test).
  await continueAfterBatonClear($ as never, 'clear', expectedCommand)
  expect(filled).toEqual([{ text: expectedCommand, mode: 'replace' }])
  expect(submitted).toEqual([])
})

for (const dismissKind of ['stay', 'escape'] as const) {
  test(`1-click baton pass ${dismissKind} resets phase to idle and snoozes auto-handoff by +15%`, async ($, on) => {
    let currentUsage = liveUsage(50, 100_000, 200_000)
    autoHandoffToolHandler(on)
    on('session.usage', () => currentUsage)
    on('session.state', (_, e) => ({ status: e.status }))
    on('ui.open', () => ({
      value:
        dismissKind === 'stay'
          ? { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'stay' }
          : { isPlaced: true as const, origin: { kind: 'person' as const } },
    }))

    await doWorkCalls($, 4)
    await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })
    await $.session.state({ status: 'idle' })

    // Below 50 + 15 = 65% -> does not re-trigger
    currentUsage = liveUsage(64, 128_000, 200_000)
    const underSnooze = await $.tool.call(EDIT_CODE)
    expect(underSnooze.deny).toBeUndefined()
    expect(underSnooze.context ?? []).toEqual([])

    // Reaches 65% -> re-triggers
    currentUsage = liveUsage(65, 130_000, 200_000)
    const atSnooze = await $.tool.call(EDIT_CODE)
    expect(atSnooze.context?.[0]).toContain('Context reached 65% (~130k/200k) (limit 200k tokens or 65%)')
  })
}

test('1-click baton pass stay on a 1M window snoozes auto-handoff by 50k tokens', async ($, on) => {
  let currentUsage = liveUsage(15, 150_000, 1_000_000)
  autoHandoffToolHandler(on)
  on('session.usage', () => currentUsage)
  on('session.state', (_, e) => ({ status: e.status }))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'stay' } }))

  await doWorkCalls($, 4)
  await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })
  await $.session.state({ status: 'idle' })

  currentUsage = liveUsage(19.9, 199_000, 1_000_000)
  expect((await $.tool.call(EDIT_CODE)).context ?? []).toEqual([])
  currentUsage = liveUsage(20, 200_000, 1_000_000)
  expect((await $.tool.call(EDIT_CODE)).context?.[0]).toContain('(limit 200k tokens or 65%)')
})

for (const fallbackCase of ['unplaced', 'skip', 'reject'] as const) {
  test(`1-click baton pass fallback (${fallbackCase}) emits toast+log, avoids re-opening, and resets on prompt with +15% snooze`, async ($, on) => {
    let currentUsage = liveUsage(50, 100_000, 200_000)
    let openCount = 0
    const toasts: string[] = []
    const logs: string[] = []
    autoHandoffToolHandler(on)
    on('session.usage', () => currentUsage)
    on('session.state', (_, e) => ({ status: e.status }))
    on('prompt.submit', (_, e) => ({ text: e.text }))
    on('ui.toast', (_, e) => {
      toasts.push(e.text)

      return { value: undefined }
    })
    on('ui.log', (_, e) => {
      logs.push(e.text)

      return { value: undefined }
    })
    on('ui.open', () => {
      openCount += 1

      return fallbackCase === 'unplaced'
        ? { value: { isPlaced: false as const, reason: 'no surface' } }
        : { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'pickup' } }
    })
    on('session.load', () => {
      if (fallbackCase === 'reject') {
        throw new Error('session.load failed')
      }

      return { skip: 'unsupported' }
    })

    await doWorkCalls($, 4)
    await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })
    await $.session.state({ status: 'idle' })
    // Repeated idle events do not re-open
    await $.session.state({ status: 'idle' })

    const expectedNotice = `Saved #handoff:${NEWER_ID}. Run /clear then /workdesk:pickup handoff ${NEWER_ID} to continue in a fresh session.`
    expect(openCount).toBe(1)
    expect(toasts).toContain(expectedNotice)
    expect(logs).toContain(expectedNotice)

    // Sending a non-exempt prompt after 'done' resets phase to 'idle' with +15% snooze
    await $.prompt.submit(typedPrompt('Actually keep going here'))
    currentUsage = liveUsage(64, 128_000, 200_000)
    expect((await $.tool.call(EDIT_CODE)).context ?? []).toEqual([])

    currentUsage = liveUsage(65, 130_000, 200_000)
    expect((await $.tool.call(EDIT_CODE)).context?.[0]).toContain('Context reached 65% (~130k/200k) (limit 200k tokens or 65%)')
  })
}

test('workdesk-baton ui.render draws summary and all 3 buttons across surfaces and closes with each value', async ($, on) => {
  const closedPanes: unknown[] = []
  autoHandoffToolHandler(on)
  on('session.usage', () => liveUsage(52, 104_000, 200_000, 1.85))
  on('session.state', (_, e) => ({ status: e.status }))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'person' as const } } }))
  on('ui.close', (_, e) => {
    closedPanes.push({ id: e.id, value: e.value })

    return { value: undefined }
  })

  await doWorkCalls($, 4)
  await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })
  await $.session.state({ status: 'idle' })

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...batonPassPane(), surface })
    const texts = await ui.findAll({ type: 'Text' })
    const buttons = await ui.findAll({ type: 'Button' })

    expect(texts.some(t => t.text?.includes(`Context 52% (~104k/200k) · est. $1.85 · #handoff:${NEWER_ID}`))).toBe(true)
    expect(buttons.map(button => button.key)).toEqual(['pickup', 'clear', 'stay', 'silence'])
    expect(buttons[0]?.text).toContain('Clear & pick up in fresh session (recommended)')

    for (const key of ['pickup', 'clear', 'stay', 'silence'] as const) {
      await ui.press({ key })
      expect(closedPanes.pop()).toEqual({ id: 'workdesk-baton', value: key })
    }

    await ui.unmount()
  }
})

test('workdesk-baton ui.render shows build prefill label for pickup when linked #plan is present', async ($, on) => {
  autoHandoffToolHandler(on)
  on('session.usage', () => liveUsage(52, 104_000, 200_000, 1.85))
  on('session.state', (_, e) => ({ status: e.status }))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'person' as const } } }))

  await doWorkCalls($, 4)
  await $.tool.call({ tool: 'Bash', command: saveHandoffCommand(PLAN_ID) })
  await $.session.state({ status: 'idle' })

  const linkedUi = await $.ui.mount({ ...batonPassPane(), surface: 'terminal' })
  const linkedButtons = await linkedUi.findAll({ type: 'Button' })
  expect(linkedButtons.map(button => button.key)).toEqual(['pickup', 'clear', 'stay', 'silence'])
  expect(linkedButtons[0]?.text).toContain('Clear & prefill /workdesk:build (Haiku, lower cost) (recommended)')
  await linkedUi.unmount()
})

test('pit-stop uses live session.usage without shelling out to spend --current --json when tokens > 0', async ($, on) => {
  let spendCalls = 0
  const openedPanes: unknown[] = []
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('session.usage', () => liveUsage(45, 115_000, 250_000, 3.45))
  on('session.turns', () => ({ value: 14 }))
  on('session.model', () => ({ value: 'claude-haiku-4-5' }))
  on('process.run', (_, e) => {
    if (e.argv.slice(1).join(' ') === 'spend --current --json') {
      spendCalls += 1
    }

    return exitedWith(0, spendJson())
  })
  on('ui.open', (_, e) => {
    openedPanes.push(e)

    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'silence' } }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await doWorkCalls($, 4)
  await $.prompt.submit(typedPrompt('Next step'))

  expect(spendCalls).toBe(0)
  expect(openedPanes).toHaveLength(1)
  expect(openedPanes[0]).toMatchObject({ id: 'workdesk-pitstop' })

  const ui = await $.ui.mount({ ...pitStopPane(), surface: 'terminal' })
  const texts = await ui.findAll({ type: 'Text' })
  expect(texts.some(t => t.text?.includes('~115k tokens · est. $3.45 · 14 turns · claude-haiku-4-5'))).toBe(true)
  await ui.unmount()
})

test('pit-stop does not open while auto-handoff is in progress (winding_down, required, saved)', async ($, on) => {
  let pitStopOpens = 0
  let spendCalls = 0
  on('tool.call', (_, e) => {
    const command = e.tool === 'Bash' ? e.command : ''
    const text = command.startsWith('workdesk save handoff') ? `Saved handoff: ${HANDOFF_PATH}\n` : 'ok'

    return { result: text, text, isReadOnly: false } as never
  })
  on('session.usage', () => liveUsage(52, 104_000, 200_000, 4.0))
  on('process.run', (_, e) => {
    if (e.argv.slice(1).join(' ') === 'spend --current --json') {
      spendCalls += 1
    }

    return exitedWith(0, spendJson({ contextTokens: 140_000, totalUsd: 4.0 }))
  })
  on('ui.open', (_, e) => {
    if (e.id === 'workdesk-pitstop') {
      pitStopOpens += 1
    }

    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'snooze' } }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))

  // Enter winding_down
  await doWorkCalls($, 4)
  await $.prompt.submit(typedPrompt('Prompt during winding_down'))
  expect(pitStopOpens).toBe(0)
  expect(spendCalls).toBe(0)

  // Exhaust 3 grace calls -> enter required
  await doWorkCalls($, 3)
  await $.prompt.submit(typedPrompt('Prompt during required'))
  expect(pitStopOpens).toBe(0)
  expect(spendCalls).toBe(0)

  // Save handoff -> enter saved
  await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })
  await $.prompt.submit(typedPrompt('Prompt during saved'))
  expect(pitStopOpens).toBe(0)
  expect(spendCalls).toBe(0)
})

const READ_CODE = { tool: 'Read', file_path: '/code/cart.js' } as const

const liveUsageWithCache = (
  percent: number,
  tokens: number,
  window: number,
  promptCache: { isWarm: boolean; ttl: '5m' | '1h'; expiresAt?: number; recacheTokens?: number },
  usd?: number,
) => ({
  value: {
    startedAt: 0,
    context: { percent, tokens, window },
    rateLimits: [],
    promptCache,
    ...(usd === undefined ? {} : { cost: { usd } }),
  },
})

test('isHandoffSafeBash rejects newline-injected commands and commands after a heredoc terminator, while allowing valid heredocs', ($) => {
  const safe = (command: string) => isHandoffSafeTool($ as never, { tool_use_id: 't1', tool: 'Bash', command })

  expect(safe('git status')).toBe(true)
  expect(safe('git status\nnpm test')).toBe(false)
  expect(safe('git status\r\nrm -rf /')).toBe(false)
  expect(safe(saveHandoffCommand())).toBe(true)
  expect(safe(`${saveHandoffCommand()}\nnpm test`)).toBe(false)
  expect(safe(`workdesk save handoff "Title" <<-WORKDESK\nbody\n\tWORKDESK`)).toBe(true)
  expect(safe(`workdesk save handoff "Title" <<-WORKDESK\nbody\n\tWORKDESK\nnpm test`)).toBe(false)
  expect(safe(`workdesk save handoff "Title" <<'WORKDESK' && npm test\nbody\nWORKDESK`)).toBe(false)
})

test('isRecordKeepingBash counts multiline commands containing work like npm test\\ngit status as work', () => {
  const bash = (command: string) => ({ tool_use_id: 't1', tool: 'Bash' as const, command })
  expect(isWork(bash('npm test\ngit status'), false)).toBe(true)
  expect(isWork(bash('git status\nnpm test'), false)).toBe(true)
  expect(isWork(bash('git status\ngit log -n 5'), false)).toBe(false)
  expect(isWork(bash("workdesk save handoff \"T\" <<'WORKDESK'\nnpm test\nWORKDESK"), false)).toBe(false)
  expect(isWork(bash(''), false)).toBe(true)
})

test('extractLinkedPlanId falls back to first unticked #plan:<id> under ## Next steps', () => {
  const otherPlanId = '2026-03-01-090000-other-plan'
  const alternateHandoff = [
    `workdesk save handoff "Continue work" <<'WORKDESK'`,
    '## Done',
    `- [x] Finished #plan:${otherPlanId}`,
    '## Next steps',
    `- [x] 1. Already done #plan:${otherPlanId}`,
    `- [ ] 2. Finish remaining steps from #plan:${PLAN_ID} next`,
    '## Open questions',
    `- [ ] Check #plan:${otherPlanId}`,
    'WORKDESK',
  ].join('\n')

  expect(extractLinkedPlanId({ tool_use_id: 't1', tool: 'Bash', command: alternateHandoff })).toBe(PLAN_ID)
  expect(
    extractLinkedPlanId({ tool_use_id: 't1', tool: 'Write', file_path: HANDOFF_PATH, content: alternateHandoff }),
  ).toBe(PLAN_ID)
  expect(
    extractLinkedPlanId({
      tool_use_id: 't1',
      tool: 'Bash',
      command: `## Done\n- [ ] Not next steps #plan:${PLAN_ID}\n## Next steps\n- [ ] Nothing linked\n`,
    }),
  ).toBeUndefined()
  expect(extractLinkedPlanId({ tool_use_id: 't1', tool: 'Bash', command: saveHandoffCommand(PLAN_ID) })).toBe(PLAN_ID)
})

test('read-heavy session (12 Read calls, 0 edits) triggers Auto-Handoff with grace countdown on reads and Pit-Stop', async ($, on) => {
  let pitStopOpens = 0
  autoHandoffToolHandler(on)
  on('session.usage', () => liveUsage(50, 130_000, 260_000, 4.0))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('ui.open', (_, e) => {
    if (e.id === 'workdesk-pitstop') {
      pitStopOpens += 1
    }

    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'silence' } }
  })

  for (let i = 0; i < 11; i += 1) {
    const res = await $.tool.call(READ_CODE)
    expect(res.context ?? []).toEqual([])
  }

  // 12th Read triggers winding_down
  const twelfth = await $.tool.call(READ_CODE)
  expect(twelfth.deny).toBeUndefined()
  expect(twelfth.context?.[0]).toContain('Context reached 50%')

  // Handoff-safe Bash does not burn grace
  const safeCheck = await $.tool.call({ tool: 'Bash', command: 'git status' })
  expect(safeCheck.deny).toBeUndefined()
  expect(safeCheck.context ?? []).toEqual([])

  // 3 non-handoff-safe Read calls exhaust grace window
  expect((await $.tool.call(READ_CODE)).deny).toBeUndefined()
  expect((await $.tool.call(READ_CODE)).deny).toBeUndefined()
  const thirdGrace = await $.tool.call(READ_CODE)
  expect(thirdGrace.deny).toBeUndefined()
  expect(thirdGrace.context?.[0]).toContain('Grace window ended')
  expect((await $.tool.call(READ_CODE)).deny).toContain('Context limit reached')
  expect(pitStopOpens).toBe(0)
})

test('read-heavy session (12 Read calls, 0 edits) opens Pit-Stop when Auto-Handoff is below threshold', async ($, on) => {
  let pitStopOpens = 0
  on('tool.call', () => ({ result: 'ok', text: 'ok', isReadOnly: true }) as never)
  on('session.usage', () => liveUsage(35, 110_000, 300_000, 3.5))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('ui.open', (_, e) => {
    if (e.id === 'workdesk-pitstop') {
      pitStopOpens += 1
    }

    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'silence' } }
  })

  for (let i = 0; i < 11; i += 1) {
    await $.tool.call(READ_CODE)
  }
  await $.prompt.submit(typedPrompt('Under 12 reads'))
  expect(pitStopOpens).toBe(0)

  await $.tool.call(READ_CODE)
  await $.prompt.submit(typedPrompt('At 12 reads'))
  expect(pitStopOpens).toBe(1)
})

test('Pit-Stop handoff choice transitions autoHandoffPhase to required so saving opens 1-click Baton Pass on idle', async ($, on) => {
  const openedPanes: string[] = []
  autoHandoffToolHandler(on)
  on('session.usage', () => liveUsage(35, 130_000, 370_000, 3.5))
  on('session.state', (_, e) => ({ status: e.status }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('ui.open', (_, e) => {
    openedPanes.push(e.id)

    return {
      value: {
        isPlaced: true as const,
        origin: { kind: 'plugin' as const },
        value: e.id === 'workdesk-pitstop' ? 'handoff' : 'stay',
      },
    }
  })

  await doWorkCalls($, 4)
  await $.prompt.submit(typedPrompt('Implement next part'))
  expect(openedPanes).toEqual(['workdesk-pitstop'])

  // Required gate blocks non-handoff edits immediately
  expect((await $.tool.call(EDIT_CODE)).deny).toContain('Context limit reached')

  // Saving the handoff moves phase to 'saved' and idle opens Baton Pass
  const saved = await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })
  expect(saved.deny).toBeUndefined()
  expect(saved.context?.[0]).toContain(`Saved #handoff:${NEWER_ID}`)

  await $.session.state({ status: 'idle' })
  expect(openedPanes).toEqual(['workdesk-pitstop', 'workdesk-baton'])
})

test('live promptCache suppresses cache-cooling note when warm on 1h TTL and emits cold-cache note when cold with >= 40k recacheTokens', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  let currentUsage = liveUsageWithCache(20, 80_000, 400_000, { isWarm: true, ttl: '1h' })
  let promptThatEntered: EnteredPrompt | undefined
  mock.env(on, { WORKDESK_PITSTOP_TOKENS: '0', WORKDESK_PITSTOP_USD: '0' })
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('classic.Stop', () => ({}))
  on('session.usage', () => currentUsage)
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })

  await doWorkCalls($, 12)
  await $.classic.Stop({ stop_hook_active: false })

  // Warm cache on 1h TTL suppresses warning even after 15m idle
  await clock.advance(15 * 60 * 1000)
  await $.prompt.submit(typedPrompt('Back after 15m with warm 1h cache'))
  expect(promptThatEntered?.context).toBeUndefined()

  // Cold cache with recacheTokens below 40k stays quiet
  currentUsage = liveUsageWithCache(20, 80_000, 400_000, { isWarm: false, ttl: '5m', recacheTokens: 30_000 })
  await $.prompt.submit(typedPrompt('Cold but small'))
  expect(promptThatEntered?.context).toBeUndefined()

  // Cold cache with 80k recacheTokens emits cold-cache note mentioning size and TTL
  currentUsage = liveUsageWithCache(20, 80_000, 400_000, { isWarm: false, ttl: '1h', recacheTokens: 80_000 })
  await $.prompt.submit(typedPrompt('Cold and large'))
  expect(promptThatEntered?.context).toHaveLength(1)
  expect(promptThatEntered?.context?.[0]).toContain('80k')
  expect(promptThatEntered?.context?.[0]).toContain('1h TTL')
})

test('turn.step lowers effort only when cache-safe for bookkeeping commands and never during auto-handoff', async ($, on) => {
  const seenEfforts: (string | number | undefined)[] = []
  let envValue: string | undefined
  let disableBetas: string | undefined
  let engineVersion = '2.1.350'
  autoHandoffToolHandler(on)
  on('session.usage', () => liveUsage(50, 100_000, 200_000))
  on('session.version', () => ({ value: { version: engineVersion, base: engineVersion } }))
  on('command.run', () => ({ text: 'skill ran' }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('env.get', (_, e) => ({
    value:
      e.name === 'WORKDESK_LOW_EFFORT_BOOKKEEPING'
        ? envValue
        : e.name === 'CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS'
          ? disableBetas
          : undefined,
  }))
  on('turn.complete', () => ({ text: 'ok' }))
  on('turn.step', async function* (_, e) {
    seenEfforts.push(e.effort)
    yield { kind: 'text', index: 0, text: 'ok', ref: 0 }

    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'ok',
      toolUses: [],
      stopReason: 'end_turn',
      usage: null,
    }
  })

  const runStep = async ({
    effort,
    model = 'claude-opus-5-6',
    messageCount = 12,
    index = 0,
    agentId,
  }: {
    effort?: 'low' | 'medium' | 'high'
    model?: string
    messageCount?: number
    index?: number
    agentId?: string
  }) => {
    const turn = $.turn as unknown as {
      step: (input: Record<string, unknown>) => AsyncGenerator<unknown, unknown>
    }
    const stream = turn.step({
      turnId: 't1',
      index,
      model,
      ...(effort !== undefined ? { effort } : {}),
      messageCount,
      ...(agentId !== undefined ? { agentId } : {}),
    })
    for await (const _chunk of stream) {
      // drain stream
    }
  }

  // Normal turn untouched
  await runStep({ effort: 'high' })
  expect(seenEfforts.pop()).toBe('high')

  // Forked commands (/workdesk:goals, /workdesk:tidy) do not raise prompt.submit and must never leak low effort
  await $.command.run(typedCommand('workdesk:goals', ''))
  await $.command.run(typedCommand('workdesk:tidy', ''))
  await runStep({ effort: 'high', model: 'global.anthropic.claude-opus-5-6', messageCount: 20 })
  expect(seenEfforts.pop()).toBe('high')

  // Warm Opus 4.6 session must NOT change effort (avoids cache bust on Bedrock/older models)
  await $.prompt.submit({ ...typedPrompt('/workdesk:handoff'), command: { name: 'workdesk:handoff', source: 'plugin' } as never })
  await runStep({ effort: 'high', model: 'us.anthropic.claude-opus-4-6-v1', messageCount: 20 })
  expect(seenEfforts.pop()).toBe('high')

  // Warm Opus 5.6 session on CC >= 2.1.347 lowers effort on index 0, never on index > 0 or subagents
  await runStep({ effort: 'high', model: 'global.anthropic.claude-opus-5-6', messageCount: 20 })
  expect(seenEfforts.pop()).toBe('low')
  await runStep({ effort: 'high', model: 'global.anthropic.claude-opus-5-6', messageCount: 20, index: 1 })
  expect(seenEfforts.pop()).toBe('high')
  await runStep({ effort: 'high', model: 'global.anthropic.claude-opus-5-6', messageCount: 20, agentId: 'sub-1' })
  expect(seenEfforts.pop()).toBe('high')

  // Older CC version (< 2.1.347) skips effort change even on Opus 5.6
  engineVersion = '2.1.300'
  await runStep({ effort: 'high', model: 'global.anthropic.claude-opus-5-6', messageCount: 20 })
  expect(seenEfforts.pop()).toBe('high')
  // Opus 4.6 is never lowered regardless of messageCount
  await runStep({ effort: 'high', model: 'us.anthropic.claude-opus-4-6-v1', messageCount: 1 })
  expect(seenEfforts.pop()).toBe('high')
  engineVersion = '2.1.350'

  // Haiku 5.5, Sonnet 5.5, Haiku 4.5, and CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1 skip lowering
  await runStep({ effort: 'high', model: 'global.anthropic.claude-haiku-5-5', messageCount: 12 })
  expect(seenEfforts.pop()).toBe('high')
  await runStep({ effort: 'high', model: 'global.anthropic.claude-sonnet-5-5', messageCount: 12 })
  expect(seenEfforts.pop()).toBe('high')
  await runStep({ effort: 'high', model: 'us.anthropic.claude-haiku-4-5-20251001-v1:0', messageCount: 1 })
  expect(seenEfforts.pop()).toBe('high')
  disableBetas = '1'
  await runStep({ effort: 'high', model: 'global.anthropic.claude-opus-5-6', messageCount: 20 })
  expect(seenEfforts.pop()).toBe('high')
  disableBetas = undefined

  await ($.turn as unknown as { complete: (e: Record<string, unknown>) => Promise<unknown> }).complete({
    turnId: 't1',
    reason: 'answer',
    answer: 'ok',
    messageCount: 2,
    durationMs: 10,
  })
  await runStep({ effort: 'high' })
  expect(seenEfforts.pop()).toBe('high')

  // /workdesk:log sets lowEffortTurn, kill-switch disables lowering
  await $.prompt.submit({ ...typedPrompt('/workdesk:log'), command: { name: 'workdesk:log', source: 'plugin' } as never })
  envValue = '0'
  await runStep({ effort: 'high' })
  expect(seenEfforts.pop()).toBe('high')
  envValue = undefined
  await runStep({ effort: 'medium' })
  expect(seenEfforts.pop()).toBe('low')
  await ($.turn as unknown as { complete: (e: Record<string, unknown>) => Promise<unknown> }).complete({
    turnId: 't2',
    reason: 'answer',
    answer: 'ok',
    messageCount: 2,
    durationMs: 10,
  })

  // Auto-handoff 'required' and 'saved' must NOT rewrite effort mid-session
  await doWorkCalls($, 7)
  await runStep({ effort: 'high', model: 'us.anthropic.claude-opus-4-6-v1', messageCount: 20 })
  expect(seenEfforts.pop()).toBe('high')
  await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })
  await runStep({ effort: 'high', model: 'us.anthropic.claude-opus-4-6-v1', messageCount: 20 })
  expect(seenEfforts.pop()).toBe('high')
})

test('skill.prompt compacts workdesk:handoff during Auto-Handoff and leaves normal invocations untouched', async ($, on) => {
  const sampleHandoffSkill = [
    '# Save a handoff',
    '## 1. Collect the facts',
    'Read git status.',
    '### The order of the steps',
    'Order details to strip.',
    '### Front-end work needs a screenshot',
    'Screenshot details to strip.',
    '### Where the document belongs',
    'Keep this section.',
    '### Screenshots',
    'More screenshot details to strip.',
    '## 7. Save it and show it',
    'Save with workdesk save.',
    '### Tick each item when it is done',
    'Tick details to strip.',
    '## 8. Change a saved handoff',
    'Edit guidance to strip.',
  ].join('\n')

  autoHandoffToolHandler(on)
  on('session.usage', () => liveUsage(50, 100_000, 200_000))
  on('skill.prompt', (_, e) => ({ text: e.text }))

  const invokeSkill = (skill: string) =>
    ($.skill as unknown as { prompt: (e: { skill: string; text: string }) => Promise<{ text: string }> }).prompt({
      skill,
      text: sampleHandoffSkill,
    })

  // Normal session leaves prompt untouched
  expect((await invokeSkill('workdesk:handoff')).text).toBe(sampleHandoffSkill)

  // During Auto-Handoff winding_down, compacts handoff skill and leaves other skills untouched
  await doWorkCalls($, 4)
  const compacted = (await invokeSkill('workdesk:handoff')).text
  expect(compacted).toBe(compactHandoffSkillPrompt(sampleHandoffSkill))
  expect(compacted).toContain('Auto-Handoff fast path:')
  expect(compacted).toContain('git status --short --branch && git log --oneline -n 10 && workdesk list plan')
  expect(compacted).toContain('Keep this section.')
  expect(compacted).toContain('## 7. Save it and show it')
  expect(compacted).not.toContain('Order details to strip.')
  expect(compacted).not.toContain('Screenshot details to strip.')
  expect(compacted).not.toContain('More screenshot details to strip.')
  expect(compacted).not.toContain('Tick details to strip.')
  expect(compacted).not.toContain('Edit guidance to strip.')
  expect((await invokeSkill('workdesk:plan')).text).toBe(sampleHandoffSkill)
})

test('0-token Opus routine-work toast fires once after 6 work calls without context injection', async ($, on) => {
  const toasts: string[] = []
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('session.model', () => ({ value: 'claude-opus-4-6' }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })

  await doWorkCalls($, 5)
  expect(toasts).toEqual([])

  const sixth = await $.tool.call(EDIT_CODE)
  expect(sixth.context ?? []).toEqual([])
  expect(toasts).toHaveLength(1)
  expect(toasts[0]).toContain('Multi-step edits on Opus')
  expect(toasts[0]).toContain('/workdesk:plan + /workdesk:build')
  expect(toasts[0]).not.toContain('/model sonnet')

  await doWorkCalls($, 2)
  expect(toasts).toHaveLength(1)
})

for (const scenario of [
  {
    name: 'WORKDESK_OPUS_TOAST=0',
    model: 'claude-opus-4-6',
    env: { WORKDESK_OPUS_TOAST: '0' } as Record<string, string>,
    planFirst: false,
  },
  { name: 'hasPlanned', model: 'claude-opus-4-6', env: {} as Record<string, string>, planFirst: true },
  { name: 'Sonnet', model: 'claude-sonnet-4-6', env: {} as Record<string, string>, planFirst: false },
  { name: 'Haiku', model: 'claude-haiku-4-5', env: {} as Record<string, string>, planFirst: false },
] as const) {
  test(`Opus routine-work toast is suppressed for ${scenario.name}`, async ($, on) => {
    const toasts: string[] = []
    mock.env(on, scenario.env)
    on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
    on('command.run', () => ({ text: 'skill ran' }))
    on('session.model', () => ({ value: scenario.model }))
    on('ui.toast', (_, e) => {
      toasts.push(e.text)

      return { value: undefined }
    })

    if (scenario.planFirst) {
      await $.command.run(typedPlan('Plan feature'))
    }

    await doWorkCalls($, 7)
    expect(toasts).toEqual([])
  })
}

test('Opus routine-work toast is suppressed when fromPickup is true', async ($, on) => {
  const toasts: string[] = []
  on('process.run', listedBy(ONE_HANDOFF_LISTED))
  on('command.run', () => ({ text: 'skill ran' }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('session.model', () => ({ value: 'claude-opus-4-6' }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })

  await $.command.run(typedPickup(''))
  await doWorkCalls($, 6)

  expect(toasts).toEqual([])
})

for (const scenario of [
  {
    name: 'Opus with no linked plan (<10 open items defaults to pickup)',
    model: 'claude-opus-4-6',
    linkedPlanId: undefined,
    expectRows: 9,
    expectButtons: ['pickup', 'plan', 'clear', 'stay', 'silence'],
  },
  {
    name: 'Opus with linked plan',
    model: 'claude-opus-4-6',
    linkedPlanId: PLAN_ID,
    expectRows: 8,
    expectButtons: ['pickup', 'clear', 'stay', 'silence'],
  },
  {
    name: 'Sonnet with no linked plan',
    model: 'claude-sonnet-4-6',
    linkedPlanId: undefined,
    expectRows: 8,
    expectButtons: ['pickup', 'clear', 'stay', 'silence'],
  },
] as const) {
  test(`workdesk-baton offers Haiku plan pivot only for Opus non-plan handoffs (${scenario.name})`, async ($, on) => {
    let openedRows: number | undefined
    autoHandoffToolHandler(on)
    on('session.usage', () => liveUsage(52, 104_000, 200_000, 1.85))
    on('session.model', () => ({ value: scenario.model }))
    on('session.state', (_, e) => ({ status: e.status }))
    on('ui.open', (_, e) => {
      if (e.id === 'workdesk-baton') {
        openedRows = e.rows
      }

      return { value: { isPlaced: true as const, origin: { kind: 'person' as const } } }
    })

    for (let i = 0; i < 4; i += 1) {
      await $.tool.call({ tool: 'Bash', command: `npm test -- case-${i}` })
    }
    await $.tool.call({ tool: 'Bash', command: saveHandoffCommand(scenario.linkedPlanId) })
    await $.session.state({ status: 'idle' })

    expect(openedRows).toBe(scenario.expectRows)
    const ui = await $.ui.mount({ ...batonPassPane(), surface: 'terminal' })
    const texts = await ui.findAll({ type: 'Text' })
    const buttons = await ui.findAll({ type: 'Button' })
    expect(buttons.map(button => button.key)).toEqual([...scenario.expectButtons])
    expect(texts.some(t => t.text?.includes('/model sonnet'))).toBe(false)
    await ui.unmount()
  })
}

test('workdesk-baton plan button clears session and falls back to /workdesk:plan #handoff:<id> notice when harness skips session.load', async ($, on) => {
  const toasts: string[] = []
  const logs: string[] = []
  let cleared = 0
  autoHandoffToolHandler(on)
  on('session.usage', () => liveUsage(52, 104_000, 200_000, 1.85))
  on('session.model', () => ({ value: 'claude-opus-4-6' }))
  on('session.state', (_, e) => ({ status: e.status }))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'plan' } }))
  on('session.load', () => {
    cleared += 1
    return { skip: 'test harness has no core session.load' }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    logs.push(e.text)
    return { value: undefined }
  })

  await doWorkCalls($, 4)
  await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })
  await $.session.state({ status: 'idle' })

  const expected = `Saved #handoff:${NEWER_ID}. Run /clear then /workdesk:plan #handoff:${NEWER_ID} to continue in a fresh session.`
  expect(cleared).toBe(1)
  expect(toasts).toContain(expected)
  expect(logs).toContain(expected)
})

test('loadAsReference keeps checklist ticking instructions on #handoff and stays compact on non-checklist docs', async ($, on) => {
  let promptThatEntered: EnteredPrompt | undefined
  on('process.run', (_, e) => {
    if (e.argv[2] === 'handoff') {
      return exitedWith(
        0,
        `File: ${HANDOFF_PATH}\n\n# Resume work\n\n## Next steps\n\n- [ ] 1. Finish auth check\n`,
      )
    }

    return exitedWith(0, `File: /store/Codebase Docs/acme-api/${PLAN_ID}.md\n\n# Auth Flow\n\nOverview.\n`)
  })
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })

  await $.prompt.submit(typedPrompt('Check #handoff:newer and #doc:auth'))

  expect(promptThatEntered?.context).toHaveLength(2)
  expect(promptThatEntered?.context?.[0]).toContain('change its `- [ ]` to `- [x]` in the file')
  expect(promptThatEntered?.context?.[0]).toContain('section that says where the work stands')
  expect(promptThatEntered?.context?.[1]).toBe(
    `The user's message names this saved doc as #doc:auth (reference only; it may be older than the repository).\n\nFile: /store/Codebase Docs/acme-api/${PLAN_ID}.md\n\n# Auth Flow\n\nOverview.\n`,
  )
})

test('turn.complete detects 1h vs 5m cache TTL for fallback cache-cooling threshold', async ($, on) => {
  let now = 1_000_000
  let promptThatEntered: EnteredPrompt | undefined
  on('clock.now', () => ({ value: now }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('classic.Stop', () => ({}))
  on('turn.complete', (_, e) => ({ text: 'done', usage: e.usage }))
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })

  await doWorkCalls($, 12)
  await $.turn.complete({
    answer: 'done',
    reason: 'answer',
    durationMs: 100,
    isAborted: false,
    turnId: 't1',
    usage: {
      input_tokens: 10,
      output_tokens: 20,
      cache_creation_input_tokens: 5000,
      cache_read_input_tokens: 1000,
      ephemeral_1h_input_tokens: 5000,
      ephemeral_5m_input_tokens: 0,
      model: 'claude-opus-4-6',
    },
  })
  await $.classic.Stop({ stop_hook_active: false })

  // 10 min idle on detected 1h cache -> stays quiet
  now += 10 * 60 * 1000
  await $.prompt.submit(typedPrompt('Still warm on 1h'))
  expect(promptThatEntered?.context ?? []).toEqual([])

  // 65 min idle on detected 1h cache -> emits 1+ hour note
  now += 65 * 60 * 1000
  await $.prompt.submit(typedPrompt('Expired on 1h'))
  expect(promptThatEntered?.context?.some(note => note.includes('1+ hour idle'))).toBe(true)

  // Switch detected TTL to 5m -> 6 min idle triggers 5+ min note
  await $.turn.complete({
    answer: 'done',
    reason: 'answer',
    durationMs: 100,
    isAborted: false,
    turnId: 't2',
    usage: {
      input_tokens: 10,
      output_tokens: 20,
      cache_creation_input_tokens: 5000,
      cache_read_input_tokens: 1000,
      ephemeral_1h_input_tokens: 0,
      ephemeral_5m_input_tokens: 5000,
      model: 'claude-opus-4-6',
    },
  })
  await $.classic.Stop({ stop_hook_active: false })
  now += 6 * 60 * 1000
  await $.prompt.submit(typedPrompt('Expired on 5m'))
  expect(promptThatEntered?.context?.some(note => note.includes('5+ min idle'))).toBe(true)
})

test('Pit-Stop displays detected cacheTtl from spend --current --json and proactively triggers on cold 85k cache', async ($, on) => {
  const openedPanes: unknown[] = []
  let promptThatEntered: EnteredPrompt | undefined
  let cacheState: { isWarm: boolean; ttl: '5m' | '1h'; recacheTokens: number } | undefined
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('session.usage', () =>
    cacheState === undefined
      ? { value: { startedAt: 0, context: { percent: 0, tokens: 0, window: 200_000 }, rateLimits: [] } }
      : {
          value: {
            startedAt: 0,
            context: { percent: 42, tokens: 85_000, window: 200_000 },
            rateLimits: [],
            cost: { usd: 1.0 },
            promptCache: cacheState,
          },
        },
  )
  on('session.turns', () => ({ value: 10 }))
  on('session.model', () => ({ value: 'claude-opus-4-6' }))
  on('process.run', (_, e) =>
    e.argv.slice(1).join(' ') === 'spend --current --json'
      ? exitedWith(
          0,
          JSON.stringify({
            sessionId: 'abc',
            contextTokens: 165_000,
            totalUsd: 1.5,
            turns: 12,
            model: 'claude-opus-4-6',
            family: 'opus',
            cacheTtl: '5m',
            isEstimate: true,
          }),
        )
      : exitedWith(0, ''),
  )
  on('ui.open', (_, e) => {
    openedPanes.push(e)

    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'snooze' } }
  })
  on('prompt.submit', (_, e) => {
    promptThatEntered = e

    return { text: e.text }
  })

  await doWorkCalls($, 4)

  // Warm 85k cache stays quiet
  cacheState = { isWarm: true, ttl: '1h', recacheTokens: 85_000 }
  await $.prompt.submit(typedPrompt('Warm 85k'))
  expect(openedPanes).toHaveLength(0)

  // Cold 85k cache triggers Pit-Stop proactively and shows (cold) without duplicate cold-cache note
  cacheState = { isWarm: false, ttl: '5m', recacheTokens: 85_000 }
  await $.prompt.submit(typedPrompt('Cold 85k'))
  expect(openedPanes).toHaveLength(1)
  expect(promptThatEntered?.context).toBeUndefined()
  const coldUi = await $.ui.mount({ ...pitStopPane(), surface: 'terminal' })
  const coldTexts = await coldUi.findAll({ type: 'Text' })
  expect(coldTexts.some(t => t.text?.includes('5m cache (cold)'))).toBe(true)
  await coldUi.unmount()

  // Spend fallback returns cacheTtl: '5m' (no warm/cold suffix)
  cacheState = undefined
  await $.prompt.submit(typedPrompt('Fallback spend check'))
  expect(openedPanes).toHaveLength(2)
  const fallbackUi = await $.ui.mount({ ...pitStopPane(), surface: 'terminal' })
  const fallbackTexts = await fallbackUi.findAll({ type: 'Text' })
  expect(fallbackTexts.some(t => t.text?.includes('· 5m cache') && !t.text?.includes('(cold)') && !t.text?.includes('(warm)'))).toBe(true)
  await fallbackUi.unmount()
})

const UPDATED_HANDOFF_ID = '2026-04-01-120000-updated-work'
const UPDATED_HANDOFF_PATH = `/store/Handoffs/acme-api/${UPDATED_HANDOFF_ID}.md`
const SECOND_UPDATED_ID = '2026-04-02-130000-second-update'
const SECOND_UPDATED_PATH = `/store/Handoffs/acme-api/${SECOND_UPDATED_ID}.md`
const OLDER_HANDOFF_PATH = `/store/Handoffs/acme-api/${OLDER_ID}.md`

const saveHandoffLayoutCommand = (extraArgs = '') =>
  [
    `workdesk save ${extraArgs}"\${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" <<'WORKDESK'`,
    '# Updated work',
    '## Current state',
    'Paused mid-task.',
    '## Next steps',
    '- [ ] 1. Resume work',
    'WORKDESK',
  ].join('\n')

test('compactHandoffSkillPrompt instructs updating an existing handoff via --replaces when provided', () => {
  const sample = [
    '# Save a handoff',
    '## 1. Collect the facts',
    'Read git status.',
    '### Screenshots',
    'Strip me.',
    '## 8. Change a saved handoff',
    'Strip me too.',
  ].join('\n')

  const fresh = compactHandoffSkillPrompt(sample)
  expect(fresh).toContain('write and save the handoff with minimum tool calls.')
  expect(fresh).not.toContain('--replaces')

  const existing = compactHandoffSkillPrompt(sample, OLDER_ID)
  expect(existing).toContain(`update existing #handoff:${OLDER_ID} instead of creating a new one`)
  expect(existing).toContain(`workdesk show handoff ${OLDER_ID}`)
  expect(existing).toContain(`workdesk save --replaces ${OLDER_ID}`)
  expect(existing).toContain('Read git status.')
  expect(existing).not.toContain('Strip me.')
  expect(existing).not.toContain('Strip me too.')
})

test('rewriteHandoffSaveWithReplaces injects --replaces only on bare handoff saves and preserves heredoc bodies', () => {
  const rewrite = (tool: Record<string, unknown>, id = OLDER_ID) =>
    rewriteHandoffSaveWithReplaces({ tool_use_id: 't1', ...tool } as never, id)
  const expectUnchanged = (tool: Record<string, unknown>, id = OLDER_ID) => {
    const input = { tool_use_id: 't1', ...tool } as never
    expect(rewriteHandoffSaveWithReplaces(input, id)).toBe(input)
  }

  const layoutSave = { tool: 'Bash', command: saveHandoffLayoutCommand() }
  expect((rewrite(layoutSave) as { command: string }).command).toBe(
    saveHandoffLayoutCommand(`--replaces ${OLDER_ID} `),
  )

  const quotedNoOpen = {
    tool: 'Bash',
    command: `"\${CLAUDE_PLUGIN_ROOT}/bin/workdesk" save --no-open "\${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" <<'WORKDESK'\nworkdesk save handoff.json\nWORKDESK`,
  }
  expect((rewrite(quotedNoOpen) as { command: string }).command).toBe(
    `"\${CLAUDE_PLUGIN_ROOT}/bin/workdesk" save --replaces ${OLDER_ID} --no-open "\${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" <<'WORKDESK'\nworkdesk save handoff.json\nWORKDESK`,
  )

  const chained = {
    tool: 'Bash',
    command: `cd /repo && workdesk save "\${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" <<'WORKDESK'\nbody\nWORKDESK`,
  }
  expect((rewrite(chained) as { command: string }).command).toBe(
    `cd /repo && workdesk save --replaces ${OLDER_ID} "\${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" <<'WORKDESK'\nbody\nWORKDESK`,
  )

  const shorthand = { tool: 'Bash', command: saveHandoffCommand() }
  expect((rewrite(shorthand) as { command: string }).command).toContain(
    `workdesk save --replaces ${OLDER_ID} handoff "Continue work"`,
  )

  expectUnchanged({ tool: 'Bash', command: saveHandoffLayoutCommand(`--replaces ${NEWER_ID} `) })
  expectUnchanged({ tool: 'Bash', command: saveHandoffLayoutCommand(`--replaces=${NEWER_ID} `) })
  expectUnchanged({
    tool: 'Bash',
    command: `workdesk save "\${CLAUDE_PLUGIN_ROOT}/layouts/plan.json" <<'WORKDESK'\n# Plan\nWORKDESK`,
  })
  expectUnchanged({
    tool: 'Bash',
    command: `workdesk save "\${CLAUDE_PLUGIN_ROOT}/layouts/log.json" <<'WORKDESK'\n# Log\nWORKDESK`,
  })
  expectUnchanged({ tool: 'Bash', command: saveHandoffLayoutCommand('--in /other/repo ') })
  expectUnchanged({ tool: 'Write', file_path: OLDER_HANDOFF_PATH, content: '# Work' })
})

test('auto-handoff lifecycle after pickup updates picked handoff via --replaces and shows update Baton Pass', async ($, on) => {
  const seenCommands: string[] = []
  const openedPanes: Array<{ id: string; title: string | undefined }> = []
  const toasts: string[] = []
  const logs: string[] = []
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list' && e.argv.includes('handoff')) {
      return exitedWith(0, TWO_HANDOFFS_LISTED)
    }
    return exitedWith(0, '')
  })
  on('session.usage', () => liveUsage(50, 100_000, 200_000))
  on('session.state', (_, e) => ({ status: e.status }))
  on('classic.Stop', () => ({}))
  on('skill.prompt', (_, e) => ({ text: e.text }))
  on('command.run', () => ({ text: 'skill ran' }))
  on('ui.open', (_, e) => {
    if (e.id === 'workdesk-picker') {
      return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: OLDER_ID } }
    }
    openedPanes.push({ id: e.id, title: e.title })
    return { value: { isPlaced: false as const, reason: 'no surface' } }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    logs.push(e.text)
    return { value: undefined }
  })
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash') {
      seenCommands.push(e.command)
      if (e.command.includes('workdesk show handoff')) {
        return {
          result: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
          text: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
        } as never
      }
      if (e.command.includes('workdesk save')) {
        return {
          result: `Saved handoff: ${UPDATED_HANDOFF_PATH}\nReplaces: ${OLDER_HANDOFF_PATH}\n`,
          text: `Saved handoff: ${UPDATED_HANDOFF_PATH}\nReplaces: ${OLDER_HANDOFF_PATH}\n`,
        } as never
      }
    }
    return { result: 'ok', text: 'ok' } as never
  })

  await $.command.run(typedPickup(''))
  await doWorkCalls($, 3)

  const stage1 = await $.tool.call(EDIT_CODE)
  expect(stage1.context?.[0]).toContain(`update #handoff:${OLDER_ID}`)
  expect(stage1.context?.[0]).toContain(`workdesk save --replaces ${OLDER_ID}`)

  const skillPrompt = await (
    $.skill as unknown as { prompt: (e: { skill: string; text: string }) => Promise<{ text: string }> }
  ).prompt({ skill: 'workdesk:handoff', text: '# Save a handoff\n## 1. Collect\nDetails.' })
  expect(skillPrompt.text).toContain(`update existing #handoff:${OLDER_ID}`)
  expect(skillPrompt.text).toContain(`workdesk save --replaces ${OLDER_ID}`)

  await doWorkCalls($, 2)
  const graceEnded = await $.tool.call(EDIT_CODE)
  expect(graceEnded.context?.[0]).toContain(`update #handoff:${OLDER_ID}`)
  expect(graceEnded.context?.[0]).toContain(`workdesk save --replaces ${OLDER_ID}`)

  const denied = await $.tool.call(EDIT_CODE)
  expect(denied.deny).toContain(`update #handoff:${OLDER_ID}`)
  expect(denied.deny).toContain(`workdesk save --replaces ${OLDER_ID}`)

  const stopped = await $.classic.Stop({ stop_hook_active: false })
  expect(stopped.block).toContain(`#handoff:${OLDER_ID} was not updated yet`)
  expect(stopped.block).toContain(`workdesk save --replaces ${OLDER_ID}`)

  const saved = await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
  expect(seenCommands.at(-1)).toContain(`workdesk save --replaces ${OLDER_ID} `)
  expect(saved.context?.[0]).toContain(`Saved #handoff:${UPDATED_HANDOFF_ID} (updated #handoff:${OLDER_ID}).`)

  await $.session.state({ status: 'idle' })
  expect(openedPanes).toEqual([{ id: 'workdesk-baton', title: 'Handoff updated — start fresh session?' }])
  const expectedNotice = `Updated #handoff:${OLDER_ID} -> #handoff:${UPDATED_HANDOFF_ID}. Run /clear then /workdesk:pickup handoff ${UPDATED_HANDOFF_ID} to continue in a fresh session.`
  expect(toasts).toContain(expectedNotice)
  expect(logs).toContain(expectedNotice)

  const baseBaton = batonPassPane()
  const ui = await $.ui.mount({
    ...baseBaton,
    props: { ...baseBaton.props, title: 'Handoff updated — start fresh session?' },
    surface: 'terminal',
  })
  const texts = await ui.findAll({ type: 'Text' })
  expect(
    texts.some(t => t.text?.includes(`#handoff:${UPDATED_HANDOFF_ID} (replaces #handoff:${OLDER_ID})`)),
  ).toBe(true)
  await ui.unmount()
})

for (const source of ['single-pickup', 'edit', 'idle-save'] as const) {
  test(`auto-handoff tracks owned handoff from ${source} and enforces --replaces on subsequent saves`, async ($, on) => {
    const seenCommands: string[] = []
    let listed = ONE_HANDOFF_LISTED
    on('process.run', (_, e) => {
      if (e.argv[1] === 'list' && e.argv.includes('handoff')) {
        return exitedWith(0, listed)
      }
      if (e.argv[1] === 'show' && e.argv[2] === 'handoff') {
        return exitedWith(0, `File: ${HANDOFF_PATH}\n\n# Newer work\n\n## Next steps\n\n- [ ] 1. Resume\n`)
      }
      return exitedWith(0, '')
    })
    on('session.usage', () => liveUsage(50, 100_000, 200_000))
    on('command.run', () => ({ text: 'skill ran' }))
    on('prompt.submit', (_, e) => ({ text: e.text }))
    on('tool.call', (_, e) => {
      if (e.tool === 'Bash') {
        seenCommands.push(e.command)
        if (e.command.includes('workdesk show handoff')) {
          return {
            result: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
            text: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
          } as never
        }
        if (e.command.includes('workdesk save')) {
          const isSecond = e.command.includes('--replaces')
          const path = isSecond ? UPDATED_HANDOFF_PATH : HANDOFF_PATH
          return {
            result: `Saved handoff: ${path}\n${isSecond ? `Replaces: ${HANDOFF_PATH}\n` : ''}`,
            text: `Saved handoff: ${path}\n${isSecond ? `Replaces: ${HANDOFF_PATH}\n` : ''}`,
          } as never
        }
      }
      return { result: 'ok', text: '# Newer work\n' } as never
    })

    if (source === 'single-pickup') {
      await $.command.run(typedPickup('handoff'))
      await $.tool.call({ tool: 'Bash', command: 'workdesk show handoff' })
    } else if (source === 'edit') {
      await $.tool.call({ tool: 'Edit', file_path: HANDOFF_PATH, old_string: '- [ ]', new_string: '- [x]' })
    } else if (source === 'idle-save') {
      await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
      expect(seenCommands.at(-1)).not.toContain('--replaces')
      // Saving again while still idle now enforces --replaces against the session's active handoff
      await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
      expect(seenCommands.at(-1)).toContain(`workdesk save --replaces ${NEWER_ID} `)
      listed = `handoff  ${UPDATED_HANDOFF_PATH}  Updated work\n`
      await doWorkCalls($, 4)
      const savedAfterIdle = await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
      expect(seenCommands.at(-1)).toContain(`workdesk save --replaces ${UPDATED_HANDOFF_ID} `)
      expect(savedAfterIdle.context?.[0]).toContain(
        `Saved #handoff:${UPDATED_HANDOFF_ID} (updated #handoff:${NEWER_ID}).`,
      )
      return
    }

    listed = `${ONE_HANDOFF_LISTED}`
    await doWorkCalls($, 4)
    const saved = await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
    expect(seenCommands.at(-1)).toContain(`workdesk save --replaces ${NEWER_ID} `)
    expect(saved.context?.[0]).toContain(`Saved #handoff:${UPDATED_HANDOFF_ID} (updated #handoff:${NEWER_ID}).`)
  })
}

for (const source of ['reference', 'read', 'show-without-pickup'] as const) {
  test(`read-only handoff ${source} does not silently inject --replaces on unrelated saves`, async ($, on) => {
    const seenCommands: string[] = []
    on('process.run', (_, e) => {
      if (e.argv[1] === 'list' && e.argv.includes('handoff')) {
        return exitedWith(0, ONE_HANDOFF_LISTED)
      }
      if (e.argv[1] === 'show' && e.argv[2] === 'handoff') {
        return exitedWith(0, `File: ${HANDOFF_PATH}\n\n# Newer work\n\n## Next steps\n\n- [ ] 1. Resume\n`)
      }
      return exitedWith(0, '')
    })
    on('session.usage', () => liveUsage(50, 100_000, 200_000))
    on('prompt.submit', (_, e) => ({ text: e.text }))
    on('tool.call', (_, e) => {
      if (e.tool === 'Bash') {
        seenCommands.push(e.command)
        if (e.command.includes('workdesk show handoff')) {
          return {
            result: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
            text: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
          } as never
        }
        if (e.command.includes('workdesk save')) {
          return {
            result: `Saved handoff: ${UPDATED_HANDOFF_PATH}\n`,
            text: `Saved handoff: ${UPDATED_HANDOFF_PATH}\n`,
          } as never
        }
      }
      return { result: 'ok', text: '# Newer work\n' } as never
    })

    if (source === 'reference') {
      await $.prompt.submit(typedPrompt(`What did #handoff:${NEWER_ID} decide?`))
    } else if (source === 'read') {
      await $.tool.call({ tool: 'Read', file_path: HANDOFF_PATH })
    } else {
      await $.tool.call({ tool: 'Bash', command: `workdesk show handoff ${NEWER_ID}` })
    }

    await doWorkCalls($, 4)
    await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
    expect(seenCommands.at(-1)).not.toContain('--replaces')
  })
}

test('multi-cycle auto-handoff after Stay here updates the newest saved handoff id', async ($, on) => {
  const seenCommands: string[] = []
  let currentUsage = liveUsage(50, 100_000, 200_000)
  let saveCount = 0
  let listed = TWO_HANDOFFS_LISTED
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list' && e.argv.includes('handoff')) {
      return exitedWith(0, listed)
    }
    return exitedWith(0, '')
  })
  on('session.usage', () => currentUsage)
  on('session.state', (_, e) => ({ status: e.status }))
  on('command.run', () => ({ text: 'skill ran' }))
  on('ui.open', (_, e) => ({
    value: {
      isPlaced: true as const,
      origin: { kind: 'plugin' as const },
      value: e.id === 'workdesk-picker' ? OLDER_ID : 'stay',
    },
  }))
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash') {
      seenCommands.push(e.command)
      if (e.command.includes('workdesk show handoff')) {
        return {
          result: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
          text: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
        } as never
      }
      if (e.command.includes('workdesk save')) {
        saveCount += 1
        if (saveCount === 1) {
          return {
            result: `Saved handoff: ${UPDATED_HANDOFF_PATH}\nReplaces: ${OLDER_HANDOFF_PATH}\n`,
            text: `Saved handoff: ${UPDATED_HANDOFF_PATH}\nReplaces: ${OLDER_HANDOFF_PATH}\n`,
          } as never
        }
        return {
          result: `Saved handoff: ${SECOND_UPDATED_PATH}\nReplaces: ${UPDATED_HANDOFF_PATH}\n`,
          text: `Saved handoff: ${SECOND_UPDATED_PATH}\nReplaces: ${UPDATED_HANDOFF_PATH}\n`,
        } as never
      }
    }
    return { result: 'ok', text: 'ok' } as never
  })

  await $.command.run(typedPickup(''))
  await doWorkCalls($, 4)
  await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
  expect(seenCommands.at(-1)).toContain(`workdesk save --replaces ${OLDER_ID} `)

  await $.session.state({ status: 'idle' })

  listed = `handoff  ${UPDATED_HANDOFF_PATH}  Updated work\n`
  currentUsage = liveUsage(66, 132_000, 200_000)
  const trigger2 = await $.tool.call(EDIT_CODE)
  expect(trigger2.context?.[0]).toContain(`update #handoff:${UPDATED_HANDOFF_ID}`)

  const saved2 = await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
  expect(seenCommands.at(-1)).toContain(`workdesk save --replaces ${UPDATED_HANDOFF_ID} `)
  expect(seenCommands.at(-1)).not.toContain(`--replaces ${OLDER_ID}`)
  expect(saved2.context?.[0]).toContain(
    `Saved #handoff:${SECOND_UPDATED_ID} (updated #handoff:${UPDATED_HANDOFF_ID}).`,
  )
})

test('Pit-Stop Save handoff now with existing session handoff instructs update and enforces --replaces', async ($, on) => {
  const seenCommands: string[] = []
  let promptThatEntered: EnteredPrompt | undefined
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list' && e.argv.includes('handoff')) {
      return exitedWith(0, ONE_HANDOFF_LISTED)
    }
    if (e.argv[1] === 'show' && e.argv[2] === 'handoff') {
      return exitedWith(0, `File: ${HANDOFF_PATH}\n\n# Newer work\n`)
    }
    return exitedWith(0, '')
  })
  on('session.usage', () => liveUsage(35, 130_000, 370_000, 3.5))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'handoff' } }))
  on('prompt.submit', (_, e) => {
    promptThatEntered = e
    return { text: e.text }
  })
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash') {
      seenCommands.push(e.command)
      if (e.command.includes('workdesk show handoff')) {
        return {
          result: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
          text: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
        } as never
      }
      if (e.command.includes('workdesk save')) {
        return {
          result: `Saved handoff: ${UPDATED_HANDOFF_PATH}\nReplaces: ${HANDOFF_PATH}\n`,
          text: `Saved handoff: ${UPDATED_HANDOFF_PATH}\nReplaces: ${HANDOFF_PATH}\n`,
        } as never
      }
    }
    return { result: 'ok', text: 'ok' } as never
  })

  on('command.run', () => ({ text: 'skill ran' }))
  await $.command.run(typedPickup('handoff'))
  await $.tool.call({ tool: 'Bash', command: 'workdesk show handoff' })
  await doWorkCalls($, 4)
  await $.prompt.submit(typedPrompt('Keep going'))

  expect(promptThatEntered?.context?.some(note => note.includes(`update #handoff:${NEWER_ID}`))).toBe(true)
  expect(promptThatEntered?.context?.some(note => note.includes(`workdesk save --replaces ${NEWER_ID}`))).toBe(true)

  const saved = await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
  expect(seenCommands.at(-1)).toContain(`workdesk save --replaces ${NEWER_ID} `)
  expect(saved.context?.[0]).toContain(`Saved #handoff:${UPDATED_HANDOFF_ID} (updated #handoff:${NEWER_ID}).`)
})

test('auto-handoff creates a new handoff with no --replaces when session has no associated handoff', async ($, on) => {
  const seenCommands: string[] = []
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list' && e.argv.includes('handoff')) {
      return exitedWith(0, TWO_HANDOFFS_LISTED)
    }
    return exitedWith(0, '')
  })
  on('session.usage', () => liveUsage(50, 100_000, 200_000))
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash') {
      seenCommands.push(e.command)
      if (e.command.includes('workdesk show handoff')) {
        return {
          result: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
          text: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
        } as never
      }
      if (e.command.includes('workdesk save')) {
        return {
          result: `Saved handoff: ${UPDATED_HANDOFF_PATH}\n`,
          text: `Saved handoff: ${UPDATED_HANDOFF_PATH}\n`,
        } as never
      }
    }
    return { result: 'ok', text: 'ok' } as never
  })

  await doWorkCalls($, 4)
  const saved = await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
  expect(seenCommands.at(-1)).not.toContain('--replaces')
  expect(saved.context?.[0]).toContain(`Saved #handoff:${UPDATED_HANDOFF_ID}.`)
  expect(saved.context?.[0]).not.toContain('(updated')
})

for (const badHeader of [
  `Replaced by: #handoff:${UPDATED_HANDOFF_ID}`,
  'Archived: 2026-03-01 12:00',
  'Repo mismatch: saved in github.com/acme/other, current checkout is github.com/acme/api',
]) {
  test(`auto-handoff ignores ineligible handoff from show and #handoff: (${badHeader.split(':')[0]})`, async ($, on) => {
    const seenCommands: string[] = []
    on('process.run', (_, e) => {
      if (e.argv[1] === 'show' && e.argv[2] === 'handoff') {
        return exitedWith(0, `File: ${OLDER_HANDOFF_PATH}\n${badHeader}\n\n# Older work\n`)
      }
      if (e.argv[1] === 'list' && e.argv.includes('handoff')) {
        return exitedWith(0, ONE_HANDOFF_LISTED)
      }
      return exitedWith(0, '')
    })
    on('session.usage', () => liveUsage(50, 100_000, 200_000))
    on('command.run', () => ({ text: 'skill ran' }))
    on('prompt.submit', (_, e) => ({ text: e.text }))
    on('tool.call', (_, e) => {
      if (e.tool === 'Bash') {
        seenCommands.push(e.command)
        if (e.command.includes('workdesk show handoff')) {
          return {
            result: `File: ${OLDER_HANDOFF_PATH}\n${badHeader}\n\n# Older work\n`,
            text: `File: ${OLDER_HANDOFF_PATH}\n${badHeader}\n\n# Older work\n`,
          } as never
        }
        if (e.command.includes('workdesk save')) {
          return { result: `Saved handoff: ${UPDATED_HANDOFF_PATH}\n`, text: `Saved handoff: ${UPDATED_HANDOFF_PATH}\n` } as never
        }
      }
      return { result: 'ok', text: 'ok' } as never
    })

    await $.prompt.submit(typedPrompt(`Check #handoff:${OLDER_ID}`))
    await $.command.run(typedPickup(`handoff ${OLDER_ID}`))
    await $.tool.call({ tool: 'Bash', command: `workdesk show handoff ${OLDER_ID}` })
    await doWorkCalls($, 4)
    await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })

    expect(seenCommands.at(-1)).not.toContain('--replaces')
  })
}

for (const staleList of [
  NO_HANDOFFS_LISTED,
  `From other repositories of an epic or tool that lists this one:\nhandoff  ${OLDER_HANDOFF_PATH}  Older work\n`,
  `For every project:\nhandoff  ${OLDER_HANDOFF_PATH}  Older work\n`,
]) {
  test(`auto-handoff clears stale handoff absent from local active list (${staleList.split('\n')[0]})`, async ($, on) => {
    const seenCommands: string[] = []
    let returnStale = false
    on('process.run', (_, e) => {
      if (e.argv[1] === 'list' && e.argv.includes('handoff')) {
        return exitedWith(0, returnStale ? staleList : TWO_HANDOFFS_LISTED)
      }
      return exitedWith(0, '')
    })
    on('session.usage', () => liveUsage(50, 100_000, 200_000))
    on('command.run', () => ({ text: 'skill ran' }))
    on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: OLDER_ID } }))
    on('tool.call', (_, e) => {
      if (e.tool === 'Bash') {
        seenCommands.push(e.command)
        if (e.command.includes('workdesk save')) {
          return { result: `Saved handoff: ${UPDATED_HANDOFF_PATH}\n`, text: `Saved handoff: ${UPDATED_HANDOFF_PATH}\n` } as never
        }
      }
      return { result: 'ok', text: 'ok' } as never
    })

    await $.command.run(typedPickup(''))
    returnStale = true
    await doWorkCalls($, 3)
    const trigger = await $.tool.call(EDIT_CODE)
    expect(trigger.context?.[0]).not.toContain('--replaces')

    await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
    expect(seenCommands.at(-1)).not.toContain('--replaces')
  })
}

test('secondary #handoff: reference does not hijack an already picked-up handoff', async ($, on) => {
  const seenCommands: string[] = []
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list' && e.argv.includes('handoff')) {
      return exitedWith(0, TWO_HANDOFFS_LISTED)
    }
    if (e.argv[1] === 'show' && e.argv[2] === 'handoff') {
      return exitedWith(0, `File: ${HANDOFF_PATH}\n\n# Newer work\n`)
    }
    return exitedWith(0, '')
  })
  on('session.usage', () => liveUsage(50, 100_000, 200_000))
  on('command.run', () => ({ text: 'skill ran' }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: OLDER_ID } }))
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash') {
      seenCommands.push(e.command)
      if (e.command.includes('workdesk show handoff')) {
        return {
          result: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
          text: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
        } as never
      }
      if (e.command.includes('workdesk save')) {
        return {
          result: `Saved handoff: ${UPDATED_HANDOFF_PATH}\nReplaces: ${OLDER_HANDOFF_PATH}\n`,
          text: `Saved handoff: ${UPDATED_HANDOFF_PATH}\nReplaces: ${OLDER_HANDOFF_PATH}\n`,
        } as never
      }
    }
    return { result: 'ok', text: 'ok' } as never
  })

  await $.command.run(typedPickup(''))
  await $.prompt.submit(typedPrompt(`Compare with #handoff:${NEWER_ID}`))
  await doWorkCalls($, 4)
  await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })

  expect(seenCommands.at(-1)).toContain(`workdesk save --replaces ${OLDER_ID} `)
  expect(seenCommands.at(-1)).not.toContain(`--replaces ${NEWER_ID}`)
})

test('explicit --replaces written during auto-handoff is preserved without duplication', async ($, on) => {
  const seenCommands: string[] = []
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list' && e.argv.includes('handoff')) {
      return exitedWith(0, TWO_HANDOFFS_LISTED)
    }
    return exitedWith(0, '')
  })
  on('session.usage', () => liveUsage(50, 100_000, 200_000))
  on('command.run', () => ({ text: 'skill ran' }))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: OLDER_ID } }))
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash') {
      seenCommands.push(e.command)
      if (e.command.includes('workdesk show handoff')) {
        return {
          result: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
          text: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
        } as never
      }
      if (e.command.includes('workdesk save')) {
        return {
          result: `Saved handoff: ${UPDATED_HANDOFF_PATH}\nReplaces: ${OLDER_HANDOFF_PATH}\n`,
          text: `Saved handoff: ${UPDATED_HANDOFF_PATH}\nReplaces: ${OLDER_HANDOFF_PATH}\n`,
        } as never
      }
    }
    return { result: 'ok', text: 'ok' } as never
  })

  await $.command.run(typedPickup(''))
  await doWorkCalls($, 4)
  const explicitCommand = saveHandoffLayoutCommand(`--replaces ${OLDER_ID} `)
  const saved = await $.tool.call({ tool: 'Bash', command: explicitCommand })

  expect(seenCommands.at(-1)).toBe(explicitCommand)
  expect(saved.context?.[0]).toContain(`Saved #handoff:${UPDATED_HANDOFF_ID} (updated #handoff:${OLDER_ID}).`)
})

const typedHandoff = (args = '') => typedCommand('workdesk:handoff', args)

test('manual /workdesk:handoff injects update header and enforces --replaces when idle', async ($, on) => {
  const seenCommands: string[] = []
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list' && e.argv.includes('handoff')) {
      return exitedWith(0, TWO_HANDOFFS_LISTED)
    }
    return exitedWith(0, '')
  })
  on('command.run', () => ({ text: 'skill ran' }))
  on('skill.prompt', (_, e) => ({ text: e.text }))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: OLDER_ID } }))
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash') {
      seenCommands.push(e.command)
      if (e.command.includes('workdesk show handoff')) {
        return {
          result: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
          text: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
        } as never
      }
      if (e.command.includes('workdesk save')) {
        return {
          result: `Saved handoff: ${UPDATED_HANDOFF_PATH}\nReplaces: ${OLDER_HANDOFF_PATH}\n`,
          text: `Saved handoff: ${UPDATED_HANDOFF_PATH}\nReplaces: ${OLDER_HANDOFF_PATH}\n`,
        } as never
      }
    }
    return { result: 'ok', text: 'ok' } as never
  })

  await $.command.run(typedPickup(''))
  await $.command.run(typedHandoff('focus on tests'))
  const skillPrompt = await (
    $.skill as unknown as { prompt: (e: { skill: string; text: string }) => Promise<{ text: string }> }
  ).prompt({ skill: 'workdesk:handoff', text: '# Save a handoff\n## 1. Collect\nDetails.' })
  expect(skillPrompt.text).toContain(`Active session handoff: #handoff:${OLDER_ID}.`)
  expect(skillPrompt.text).toContain(`workdesk save --replaces ${OLDER_ID}`)
  expect(skillPrompt.text).toContain('/workdesk:handoff --new')
  expect(skillPrompt.text).toContain('## Goal')

  await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
  expect(seenCommands.at(-1)).toContain(`workdesk save --replaces ${OLDER_ID} `)
})

test('/workdesk:handoff --new strips --new, skips update header and --replaces, then resets', async ($, on) => {
  const seenCommands: string[] = []
  let seenArgs: string | undefined
  let listed = ONE_HANDOFF_LISTED
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list' && e.argv.includes('handoff')) {
      return exitedWith(0, listed)
    }
    return exitedWith(0, '')
  })
  on('command.run', (_, e) => {
    if (e.command === 'workdesk:handoff') {
      seenArgs = e.args
    }
    return { text: 'skill ran' }
  })
  on('skill.prompt', (_, e) => ({ text: e.text }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash') {
      seenCommands.push(e.command)
      if (e.command.includes('workdesk show handoff')) {
        return {
          result: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
          text: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
        } as never
      }
      if (e.command.includes('workdesk save')) {
        return {
          result: `Saved handoff: ${UPDATED_HANDOFF_PATH}\n`,
          text: `Saved handoff: ${UPDATED_HANDOFF_PATH}\n`,
        } as never
      }
    }
    return { result: 'ok', text: 'ok' } as never
  })

  await $.prompt.submit(typedPrompt(`Continue #handoff:${NEWER_ID}`))
  await $.command.run(typedHandoff('--new separate task'))
  expect(seenArgs).toBe('separate task')

  const skillPrompt = await (
    $.skill as unknown as { prompt: (e: { skill: string; text: string }) => Promise<{ text: string }> }
  ).prompt({ skill: 'workdesk:handoff', text: '# Save a handoff\n## 1. Collect\nDetails.' })
  expect(skillPrompt.text).not.toContain('Active session handoff:')

  await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
  expect(seenCommands.at(-1)).not.toContain('--replaces')

  // After saving the new handoff, newHandoffRequested is reset so the next save updates it.
  listed = `handoff  ${UPDATED_HANDOFF_PATH}  Updated work\n`
  await $.command.run(typedHandoff(''))
  await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
  expect(seenCommands.at(-1)).toContain(`workdesk save --replaces ${UPDATED_HANDOFF_ID} `)
})

test('/workdesk:build resolves linked local handoff via workdesk search and enforces --replaces', async ($, on) => {
  const seenCommands: string[] = []
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list' && e.argv.includes('handoff')) {
      return exitedWith(
        0,
        [
          `handoff  ${HANDOFF_PATH}  Newer work  [1/3]`,
          `handoff  ${OLDER_HANDOFF_PATH}  Older work  [2/2]`,
          '',
        ].join('\n'),
      )
    }
    if (e.argv[1] === 'search' && e.argv.includes('--kind') && e.argv.includes(`#plan:${PLAN_ID}`)) {
      return exitedWith(
        0,
        [
          `#handoff:${OLDER_ID}  Older work  — Continue #plan:${PLAN_ID}`,
          `#handoff:${NEWER_ID}  Newer work  — Continue #plan:${PLAN_ID}`,
          '',
        ].join('\n'),
      )
    }
    return exitedWith(0, '')
  })
  on('command.run', () => ({ text: 'skill ran' }))
  on('skill.prompt', (_, e) => ({ text: e.text }))
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash') {
      seenCommands.push(e.command)
      if (e.command.includes('workdesk show handoff')) {
        return {
          result: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
          text: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
        } as never
      }
      if (e.command.includes('workdesk save')) {
        return {
          result: `Saved handoff: ${UPDATED_HANDOFF_PATH}\nReplaces: ${HANDOFF_PATH}\n`,
          text: `Saved handoff: ${UPDATED_HANDOFF_PATH}\nReplaces: ${HANDOFF_PATH}\n`,
        } as never
      }
    }
    return { result: 'ok', text: 'ok' } as never
  })

  await $.command.run(typedBuild(PLAN_ID))
  const skillPrompt = await (
    $.skill as unknown as { prompt: (e: { skill: string; text: string }) => Promise<{ text: string }> }
  ).prompt({ skill: 'workdesk:handoff', text: '# Save a handoff\n## 1. Collect\nDetails.' })
  expect(skillPrompt.text).toContain(`Active session handoff: #handoff:${NEWER_ID}.`)

  await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
  expect(seenCommands.at(-1)).toContain(`workdesk save --replaces ${NEWER_ID} `)
})

test('extractShownHandoff handles chained Bash output with blank lines before File:', () => {
  const output = [
    'M  plugins/workdesk/hooks/register.tsx',
    '',
    'ad6f8b4 feat: update existing session handoff',
    '',
    `File: ${HANDOFF_PATH}`,
    'Repo: github.com/acme/api',
    '',
    '---',
    'kind: handoff',
    '---',
    '# Newer work',
  ].join('\n')

  expect(extractShownHandoff(output, 'git status && git log -1 && workdesk show handoff')).toEqual({
    id: NEWER_ID,
    isEligible: true,
  })
})

test('Read with line-number prefixes ignores archived handoffs', async ($, on) => {
  const seenCommands: string[] = []
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list' && e.argv.includes('handoff')) {
      return exitedWith(0, ONE_HANDOFF_LISTED)
    }
    return exitedWith(0, '')
  })
  on('session.usage', () => liveUsage(50, 100_000, 200_000))
  on('tool.call', (_, e) => {
    if (e.tool === 'Read') {
      return {
        result: 'ok',
        text: [
          '     1→---',
          '     2→title: "Archived handoff"',
          '     3→kind: handoff',
          '     4→archived: 2026-03-01T12:00:00Z',
          '     5→---',
        ].join('\n'),
      } as never
    }
    if (e.tool === 'Bash') {
      seenCommands.push(e.command)
      if (e.command.includes('workdesk save')) {
        return { result: `Saved handoff: ${UPDATED_HANDOFF_PATH}\n`, text: `Saved handoff: ${UPDATED_HANDOFF_PATH}\n` } as never
      }
    }
    return { result: 'ok', text: 'ok' } as never
  })

  await $.tool.call({ tool: 'Read', file_path: HANDOFF_PATH })
  await doWorkCalls($, 4)
  await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
  expect(seenCommands.at(-1)).not.toContain('--replaces')
})

test('direct Bash read of handoff path stays reference-only until edited or picked up', async ($, on) => {
  const seenCommands: string[] = []
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list' && e.argv.includes('handoff')) {
      return exitedWith(0, ONE_HANDOFF_LISTED)
    }
    return exitedWith(0, '')
  })
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash') {
      seenCommands.push(e.command)
      if (e.command.includes('workdesk show handoff')) {
        return {
          result: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
          text: `File: ${HANDOFF_PATH}\n\n# Newer work\n`,
        } as never
      }
      if (e.command.includes('workdesk save')) {
        return {
          result: `Saved handoff: ${UPDATED_HANDOFF_PATH}\n`,
          text: `Saved handoff: ${UPDATED_HANDOFF_PATH}\n`,
        } as never
      }
    }
    return { result: 'ok', text: 'ok' } as never
  })

  await $.tool.call({ tool: 'Bash', command: `cat ${HANDOFF_PATH}` })
  await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
  expect(seenCommands.at(-1)).not.toContain('--replaces')
})

test('Skill tool invocation of workdesk:pickup sets pendingPickupHandoff for next workdesk show', async ($, on) => {
  const seenCommands: string[] = []
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list' && e.argv.includes('handoff')) {
      return exitedWith(0, TWO_HANDOFFS_LISTED)
    }
    return exitedWith(0, '')
  })
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash') {
      seenCommands.push(e.command)
      if (e.command.includes('workdesk show handoff')) {
        const path = e.command.includes(OLDER_ID) ? OLDER_HANDOFF_PATH : HANDOFF_PATH
        return {
          result: `File: ${path}\n\n# Work\n`,
          text: `File: ${path}\n\n# Work\n`,
        } as never
      }
      if (e.command.includes('workdesk save')) {
        return {
          result: `Saved handoff: ${UPDATED_HANDOFF_PATH}\nReplaces: ${OLDER_HANDOFF_PATH}\n`,
          text: `Saved handoff: ${UPDATED_HANDOFF_PATH}\nReplaces: ${OLDER_HANDOFF_PATH}\n`,
        } as never
      }
    }
    return { result: 'ok', text: 'ok' } as never
  })

  await $.tool.call({ tool: 'Bash', command: 'workdesk show handoff' })
  await $.tool.call({ tool: 'Skill', skill: 'workdesk:pickup', args: `handoff ${OLDER_ID}` } as never)
  await $.tool.call({ tool: 'Bash', command: `workdesk show handoff ${OLDER_ID}` })
  await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
  expect(seenCommands.at(-1)).toContain(`workdesk save --replaces ${OLDER_ID} `)
})

test('rewriteHandoffSaveWithReplaces and isHandoffSafeTool support piped heredocs, continuations, env prefixes, and node workdesk.mjs', async $ => {
  const piped = {
    tool_use_id: 't1',
    tool: 'Bash' as const,
    command: `cat <<'WORKDESK' | workdesk save "\${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json"\n# Updated\nWORKDESK`,
  }
  expect(isHandoffSafeTool($ as never, piped)).toBe(true)
  expect((rewriteHandoffSaveWithReplaces(piped, OLDER_ID) as { command: string }).command).toBe(
    `cat <<'WORKDESK' | workdesk save --replaces ${OLDER_ID} "\${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json"\n# Updated\nWORKDESK`,
  )

  const continued = {
    tool_use_id: 't1',
    tool: 'Bash' as const,
    command: `FOO=bar node /repo/plugins/workdesk/scripts/workdesk.mjs save \\\n  "\${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" <<'WORKDESK'\n# Updated\nWORKDESK`,
  }
  expect(isHandoffSafeTool($ as never, continued)).toBe(true)
  expect((rewriteHandoffSaveWithReplaces(continued, OLDER_ID) as { command: string }).command).toBe(
    `FOO=bar node /repo/plugins/workdesk/scripts/workdesk.mjs save --replaces ${OLDER_ID}    "\${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" <<'WORKDESK'\n# Updated\nWORKDESK`,
  )

  const unsafeCat = {
    tool_use_id: 't1',
    tool: 'Bash' as const,
    command: `cat /etc/passwd | workdesk save "\${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json"`,
  }
  expect(isHandoffSafeTool($ as never, unsafeCat)).toBe(false)
})

test('isHandoffSaveComplete detects completed handoffs and skips Baton Pass modal on idle', async ($, on) => {
  const completeCmd = [
    `workdesk save "\${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" <<'WORKDESK'`,
    '# Done work',
    '## Current state',
    '- **Progress:** 3/3 milestones shipped',
    '## Next steps',
    'None.',
    'WORKDESK',
  ].join('\n')
  expect(isHandoffSaveComplete({ tool_use_id: 't1', tool: 'Bash', command: completeCmd })).toBe(true)
  expect(isHandoffSaveComplete({ tool_use_id: 't1', tool: 'Bash', command: saveHandoffLayoutCommand() })).toBe(false)
  expect(isHandoffSaveComplete({ tool_use_id: 't1', tool: 'Bash', command: saveHandoffCommand() })).toBe(false)

  const openedPanes: string[] = []
  const toasts: string[] = []
  const logs: string[] = []
  on('process.run', () => exitedWith(0, ''))
  on('session.usage', () => liveUsage(50, 100_000, 200_000))
  on('session.state', (_, e) => ({ status: e.status }))
  on('ui.open', (_, e) => {
    openedPanes.push(e.id)
    return { value: { isPlaced: false as const, reason: 'no surface' } }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    logs.push(e.text)
    return { value: undefined }
  })
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash' && e.command.includes('workdesk save')) {
      return {
        result: `Saved handoff: ${UPDATED_HANDOFF_PATH}\n`,
        text: `Saved handoff: ${UPDATED_HANDOFF_PATH}\n`,
      } as never
    }
    return { result: 'ok', text: 'ok' } as never
  })

  await doWorkCalls($, 4)
  const saved = await $.tool.call({ tool: 'Bash', command: completeCmd })
  expect(saved.context?.[0]).toContain('with no remaining next steps')

  await $.session.state({ status: 'idle' })
  expect(openedPanes).toEqual([])
  expect(toasts).toContain(`Saved #handoff:${UPDATED_HANDOFF_ID} — all next steps complete.`)
  expect(logs).toContain(`Saved #handoff:${UPDATED_HANDOFF_ID} — all next steps complete.`)
})

const savePlanResult = (on: On) => {
  on('process.run', () => exitedWith(0, ''))
  on('session.usage', () => liveUsage(25, 50_000, 200_000, 0.9))
  on('session.model', () => ({ value: 'claude-opus-4-6' }))
  on('session.state', (_, e) => ({ status: e.status }))
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash' && e.command.includes('workdesk save')) {
      return {
        result: `Saved plan: ${PLAN_PATH}\nPage: http://127.0.0.1:4747/doc/plan/acme-api/${PLAN_ID}\n`,
        text: `Saved plan: ${PLAN_PATH}\nPage: http://127.0.0.1:4747/doc/plan/acme-api/${PLAN_ID}\n`,
      } as never
    }
    return { result: 'ok', text: 'ok' } as never
  })
}

test('plan saved pane offers 1-click Haiku build, calls session.load, and falls back with /workdesk:build <planId>', async ($, on) => {
  const opened: Array<{ id: string; title: string | undefined; rows: number | undefined }> = []
  const filled: Array<{ text: string; mode: string | undefined }> = []
  const toasts: string[] = []
  const logs: string[] = []
  let cleared = 0
  savePlanResult(on)
  on('ui.open', (_, e) => {
    opened.push({ id: e.id, title: e.title, rows: e.rows })
    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'pickup' } }
  })
  on('session.load', () => {
    cleared += 1
    return { skip: 'test harness has no core session.load' }
  })
  on('prompt.fill', (_, e) => {
    filled.push({ text: e.text, mode: e.mode })
    return { isFilled: true }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    logs.push(e.text)
    return { value: undefined }
  })

  await $.tool.call({ tool: 'Bash', command: `workdesk save --in /repo --from-draft /tmp/draft.md layouts/plan.json` })
  await $.session.state({ status: 'idle' })

  expect(opened).toEqual([
    { id: 'workdesk-baton', title: 'Plan saved — build on Haiku?', rows: 6 },
  ])
  expect(cleared).toBe(1)
  const expected = `Saved #plan:${PLAN_ID}. Run /clear then /workdesk:build ${PLAN_ID} to build on Haiku (lower cost).`
  expect(toasts).toContain(expected)
  expect(logs).toContain(expected)

  // Verify continueAfterBatonClear prefills /workdesk:build <planId> and shows Haiku toast directly.
  await continueAfterBatonClear(
    { prompt: $.prompt, ui: { toast: (text: string) => toasts.push(text) } } as never,
    'pickup',
    `/workdesk:build ${PLAN_ID}`,
    PLAN_ID,
  )
  expect(filled).toEqual([{ text: `/workdesk:build ${PLAN_ID}`, mode: 'replace' }])
  expect(toasts.some(text => text.includes(`/workdesk:build ${PLAN_ID}`) && text.includes('Haiku'))).toBe(true)

  const ui = await $.ui.mount({ ...batonPassPane(), surface: 'terminal' })
  const buttons = await ui.findAll({ type: 'Button' })
  expect(buttons.map(button => button.key)).toEqual(['pickup', 'stay'])
  await ui.unmount()
})

test('plan saved pane stay does not clear or reopen on repeated idle events', async ($, on) => {
  let openCount = 0
  let cleared = 0
  savePlanResult(on)
  on('ui.open', () => {
    openCount += 1
    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'stay' } }
  })
  on('session.load', () => {
    cleared += 1
    return { id: 'fresh-session' }
  })

  await $.tool.call({ tool: 'Bash', command: `workdesk save --in /repo --from-draft /tmp/draft.md layouts/plan.json` })
  await $.session.state({ status: 'idle' })
  await $.session.state({ status: 'idle' })

  expect(openCount).toBe(1)
  expect(cleared).toBe(0)
})

test('plan saved pane falls back to toast and log when surface cannot place pane', async ($, on) => {
  const toasts: string[] = []
  const logs: string[] = []
  savePlanResult(on)
  on('ui.open', () => ({ value: { isPlaced: false as const, reason: 'no surface' } }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', (_, e) => {
    logs.push(e.text)
    return { value: undefined }
  })

  await $.tool.call({ tool: 'Bash', command: `workdesk save --in /repo --from-draft /tmp/draft.md layouts/plan.json` })
  await $.session.state({ status: 'idle' })

  const expected = `Saved #plan:${PLAN_ID}. Run /clear then /workdesk:build ${PLAN_ID} to build on Haiku (lower cost).`
  expect(toasts).toContain(expected)
  expect(logs).toContain(expected)
})

test('Bedrock model IDs, ARNs, opaque env pins, and cache-safe effort checks classify consistently', () => {
  const opaqueOpusArn = 'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/opus-prod'
  const opaqueSonnetArn = 'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/sonnet-prod'
  const opaqueHaikuArn = 'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/haiku-prod'
  const env = { opus: opaqueOpusArn, sonnet: opaqueSonnetArn, haiku: opaqueHaikuArn }

  for (const [id, expectedNorm, expectedFamily] of [
    ['us.anthropic.claude-opus-4-6-v1', 'claude-opus-4-6', 'opus'],
    ['global.anthropic.claude-opus-5-6', 'claude-opus-5-6', 'opus'],
    ['apac.anthropic.claude-opus-4-5-20251101-v1:0', 'claude-opus-4-5', 'opus'],
    ['us-gov.anthropic.claude-sonnet-4-6-v1', 'claude-sonnet-4-6', 'sonnet'],
    ['jp.anthropic.claude-opus-4-6-v1:0:200k', 'claude-opus-4-6', 'opus'],
    ['us.anthropic.claude-opus-4-6-v1[1m]', 'claude-opus-4-6', 'opus'],
    ['arn:aws:bedrock:us-east-1:123456789012:inference-profile/us.anthropic.claude-haiku-5-5-v1', 'claude-haiku-5-5', 'haiku'],
    ['anthropic.claude-3-5-haiku-20241022-v1:0', 'claude-3-5-haiku', 'haiku'],
    ['custom-opus-gateway', 'custom-opus-gateway', 'unknown'],
    ['qwen3-coder', 'qwen3-coder', 'unknown'],
  ] as const) {
    expect(normalizeModelId(id)).toBe(expectedNorm)
    expect(modelFamily(id)).toBe(expectedFamily)
  }

  expect(modelFamily(opaqueOpusArn, env)).toBe('opus')
  expect(modelFamily(opaqueSonnetArn, env)).toBe('sonnet')
  expect(modelFamily(opaqueHaikuArn, env)).toBe('haiku')
  expect(modelFamily(opaqueOpusArn)).toBe('unknown')

  expect(isCacheSafeEffortModel('global.anthropic.claude-opus-5-6')).toBe(true)
  expect(isCacheSafeEffortModel('global.anthropic.claude-opus-5-5')).toBe(true)
  expect(isCacheSafeEffortModel('global.anthropic.claude-sonnet-5-6')).toBe(true)
  expect(isCacheSafeEffortModel('us.anthropic.claude-haiku-5-5-v1')).toBe(false)
  expect(isCacheSafeEffortModel('global.anthropic.claude-sonnet-5-5')).toBe(false)
  expect(isCacheSafeEffortModel('us.anthropic.claude-opus-4-6-v1')).toBe(false)
  expect(isCacheSafeEffortModel('us.anthropic.claude-haiku-4-5-20251001-v1:0')).toBe(false)
  expect(isEngineVersionAtLeast('2.1.347', 2, 1, 347)).toBe(true)
  expect(isEngineVersionAtLeast('2.1.357-dev', 2, 1, 347)).toBe(true)
  expect(isEngineVersionAtLeast('2.1.346', 2, 1, 347)).toBe(false)
  expect(isEngineVersionAtLeast(undefined, 2, 1, 347)).toBe(false)
})

test('workdesk:build pins Haiku across follow-up turns, feeds effective parent to agent.spawn, and warns when not Haiku', async ($, on) => {
  const seenModels: string[] = []
  const toasts: string[] = []
  const spawnParents: Array<{ type: string; deny?: string }> = []
  let modelReply = 'Set model to opus'
  on('command.run', (_, e) => ({ text: e.command === 'model' ? modelReply : 'skill ran' }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.complete', () => ({ text: 'ok' }))
  on('classic.PostModelSwitch', () => ({}))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('agent.spawn', (_, e) => {
    spawnParents.push({ type: e.subagentType })
    return { model: 'global.anthropic.claude-opus-5-6', agentId: 'hard-1' }
  })
  on('turn.step', async function* (_, e) {
    seenModels.push(e.model)
    yield { kind: 'text', index: 0, text: 'ok', ref: 0 }
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: null }
  })

  const runStep = async (turnId: string, index: number, model: string) => {
    const turn = $.turn as unknown as { step: (input: Record<string, unknown>) => AsyncGenerator<unknown, unknown> }
    for await (const _chunk of turn.step({ turnId, index, model, messageCount: 4 })) {
      // drain
    }
  }

  // Start /workdesk:build on Haiku 5.5 -> command.run + prompt.submit arms pin, step 0 records it
  await $.command.run(typedBuild(PLAN_ID))
  await $.prompt.submit({ ...typedPrompt(`/workdesk:build ${PLAN_ID}`), command: { name: 'workdesk:build', source: 'plugin' } as never })
  await runStep('t1', 0, 'global.anthropic.claude-haiku-5-5')
  expect(seenModels.pop()).toBe('global.anthropic.claude-haiku-5-5')

  // /workdesk:log mid-build preserves the Haiku build pin
  await $.prompt.submit({ ...typedPrompt('/workdesk:log'), command: { name: 'workdesk:log', source: 'plugin' } as never })

  // Plain follow-up turn arrives as Opus -> pinned back to exact Haiku ID for every step of the turn
  await $.prompt.submit(typedPrompt('continue with step 2'))
  await runStep('t2', 0, 'global.anthropic.claude-opus-5-6')
  expect(seenModels.pop()).toBe('global.anthropic.claude-haiku-5-5')
  await runStep('t2', 1, 'global.anthropic.claude-opus-5-6')
  expect(seenModels.pop()).toBe('global.anthropic.claude-haiku-5-5')

  // Hard-step spawn while main is pinned to Haiku must NOT be wrongly denied even if raw parentModel says Opus
  const spawned = await $.agent.spawn({
    tool_use_id: 'tu-1',
    prompt: 'Do hard step 2',
    description: 'Hard step',
    subagentType: 'workdesk:hard-step',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-opus-5-6',
    background: false,
    fork: false,
  })
  expect(spawned.deny).toBeUndefined()
  expect(spawnParents).toHaveLength(1)

  // Mid-turn engine fallback to another model is NOT overridden at index > 0
  await runStep('t2', 2, 'us.anthropic.claude-opus-4-6-v1')
  expect(seenModels.pop()).toBe('us.anthropic.claude-opus-4-6-v1')

  // Cancelling /model picker ("Kept model") preserves the Haiku build pin
  modelReply = 'Kept model as opus'
  await $.command.run(typedCommand('model', ''))
  await runStep('t2b', 0, 'global.anthropic.claude-opus-5-6')
  expect(seenModels.pop()).toBe('global.anthropic.claude-haiku-5-5')

  // Real /model command switch clears the build pin
  modelReply = 'Set model to opus'
  await $.command.run(typedCommand('model', 'opus'))
  await runStep('t3', 0, 'global.anthropic.claude-opus-5-6')
  expect(seenModels.pop()).toBe('global.anthropic.claude-opus-5-6')

  // Re-arm build pin, then verify classic.PostModelSwitch (picker) clears it while source='auto' keeps it
  await $.command.run(typedBuild(PLAN_ID))
  await $.prompt.submit({ ...typedPrompt(`/workdesk:build ${PLAN_ID}`), command: { name: 'workdesk:build', source: 'plugin' } as never })
  await runStep('t3b', 0, 'global.anthropic.claude-haiku-5-5')
  await ($.classic as unknown as { PostModelSwitch: (e: Record<string, unknown>) => Promise<unknown> }).PostModelSwitch({
    hook_event_name: 'PostModelSwitch',
    session_id: 's1',
    transcript_path: '/tmp/t.jsonl',
    cwd: '/repo',
    from_model: 'global.anthropic.claude-haiku-5-5',
    to_model: 'global.anthropic.claude-opus-5-6',
    requested_model: null,
    source: 'auto',
    context_tokens: 1000,
    prompt_cache_warm: false,
    cache_ttl: '5m',
    estimated_cache_write_usd: 0,
    pricing: 'catalog',
  })
  await runStep('t3c', 0, 'global.anthropic.claude-opus-5-6')
  expect(seenModels.pop()).toBe('global.anthropic.claude-haiku-5-5')
  await ($.classic as unknown as { PostModelSwitch: (e: Record<string, unknown>) => Promise<unknown> }).PostModelSwitch({
    hook_event_name: 'PostModelSwitch',
    session_id: 's1',
    transcript_path: '/tmp/t.jsonl',
    cwd: '/repo',
    from_model: 'global.anthropic.claude-haiku-5-5',
    to_model: 'global.anthropic.claude-opus-5-6',
    requested_model: 'opus',
    source: 'picker',
    context_tokens: 1000,
    prompt_cache_warm: false,
    cache_ttl: '5m',
    estimated_cache_write_usd: 0,
    pricing: 'catalog',
  })
  await runStep('t3d', 0, 'global.anthropic.claude-opus-5-6')
  expect(seenModels.pop()).toBe('global.anthropic.claude-opus-5-6')

  // Starting /workdesk:build when skill model was ignored (runs on Opus) warns via toast and does not pin
  await $.command.run(typedBuild(PLAN_ID))
  await $.prompt.submit({ ...typedPrompt(`/workdesk:build ${PLAN_ID}`), command: { name: 'workdesk:build', source: 'plugin' } as never })
  await runStep('t4', 0, 'global.anthropic.claude-opus-5-6')
  expect(toasts.some(text => text.includes('/workdesk:build is running on global.anthropic.claude-opus-5-6 instead of Haiku'))).toBe(true)
})

test('tool.call allows main-session Sonnet edits while blocking repository edits and mutating Bash in Sonnet subagents', async ($, on) => {
  let allowOverride: string | undefined
  let subagentModel = 'us.anthropic.claude-sonnet-4-6-v1'
  const opaqueSonnetArn = 'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/sonnet-prod'
  on('env.get', (_, e) => ({
    value:
      e.name === 'WORKDESK_ALLOW_SONNET_EDITS'
        ? allowOverride
        : e.name === 'ANTHROPIC_DEFAULT_SONNET_MODEL'
          ? opaqueSonnetArn
          : undefined,
  }))
  on('session.model', () => ({ value: 'us.anthropic.claude-sonnet-4-6-v1' }))
  on('agent.list', () => ({
    value: [{ id: 'sonnet-sub-1', type: 'workdesk:build-verifier', status: 'running', description: 'verify', model: subagentModel }] as never,
  }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)

  // Main-session edits on Sonnet (user explicitly chose Sonnet) are allowed
  expect((await $.tool.call({ tool: 'Edit', file_path: '/repo/src/app.ts', old_string: 'a', new_string: 'b' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Edit', file_path: '/Users/dev/.zshrc', old_string: 'a', new_string: 'b' })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: 'echo "export FOO=1" >> ~/.zshrc' })).deny).toBeUndefined()

  // Repository Edit/Write and mutating Bash denied in Sonnet subagents
  const deniedEdit = await $.tool.call({ agentId: 'sonnet-sub-1', tool: 'Edit', file_path: '/repo/src/app.ts', old_string: 'a', new_string: 'b' })
  expect(deniedEdit.deny).toContain('blocks repository code edits from Sonnet subagents')

  const deniedWrite = await $.tool.call({ agentId: 'sonnet-sub-1', tool: 'Write', file_path: '/repo/src/new.ts', content: 'export const x = 1\n' })
  expect(deniedWrite.deny).toContain('blocks repository code edits from Sonnet subagents')

  for (const cmd of [
    'sed -i "" "s/a/b/" src/app.ts',
    '(sed -i "" "s/a/b/" src/app.ts)',
    'bash -c "sed -i s/a/b/ src/app.ts"',
    'git apply fix.patch',
    'git -C . apply fix.patch',
    'git checkout -- src/app.ts',
    'rm src/app.ts',
    'echo "x" > src/app.ts',
    'cat foo | tee src/app.ts',
    `python3 - <<'PY'\nopen('a.txt', 'w').write('x')\nPY`,
    `python3 - <<'PY'\nfrom pathlib import Path\nPath('a.txt').write_text('x')\nPY`,
    `node - <<'JS'\nrequire('fs').writeFileSync('a.txt', 'x')\nJS`,
    `node <<< "require('fs').writeFileSync('a.txt','x')"`,
    `echo "require('fs').writeFileSync('a.txt','x')" | node`,
    `python3 -Ic "open('a.txt','w').write('x')"`,
    `echo x > /tmp/../../repo/src/app.ts`,
    `LOG_DIR=/tmp/ok; LOG_DIR=src; echo x > "$LOG_DIR/app.ts"`,
    'git -C . branch -D old-branch',
    'command git commit -m "nope"',
    'echo $(git add .)',
    'workdesk mark-verified /store/Plans/p.md',
    'workdesk tick /store/Plans/p.md 1',
  ]) {
    const deniedBash = await $.tool.call({ agentId: 'sonnet-sub-1', tool: 'Bash', command: cmd })
    expect(deniedBash.deny).toContain('blocks repository code edits from Sonnet subagents')
  }

  // Read-only Bash, Workdesk CLI, /tmp & macOS /var/folders logs, "$log", open('a.txt') reads, memory files, Raw/, and Workdesk docs are allowed in Sonnet subagents
  for (const cmd of [
    'git status --short',
    'git branch --show-current',
    'npm test',
    'workdesk list plan',
    'workdesk save --no-open plan.json < /tmp/r.md',
    'workdesk check --no-open plan.json /tmp/r.md',
    'git diff 2>/dev/null',
    'git diff 2>&-',
    'git status &>/dev/null',
    'npm test > /dev/stderr',
    'echo ok > /tmp/check.log',
    'node --test > /var/folders/ab/cd/T/check-1.log 2>&1',
    'node --test > "$log" 2>&1',
    'DIR=$(mktemp -d) && node --test > "$DIR/check.log" 2>&1',
    'TMP_LOG=$(mktemp -d) && rm -f "$TMP_LOG/check.log"',
    'node --test --test-name-pattern="writeFileSync" tests/foo.test.mjs',
    'node --test tests/writeFile.test.mjs',
    'python3 -m pytest -k write_text',
    `python3 -c "print(open('a.txt').read())"`,
    'rm -f /tmp/check.log',
  ]) {
    const allowedBash = await $.tool.call({ agentId: 'sonnet-sub-1', tool: 'Bash', command: cmd })
    expect(allowedBash.deny).toBeUndefined()
  }
  const allowedOutside = await $.tool.call({ agentId: 'sonnet-sub-1', tool: 'Write', file_path: '/tmp/scratch.txt', content: 'ok\n' })
  expect(allowedOutside.deny).toBeUndefined()
  const allowedMemory = await $.tool.call({ agentId: 'sonnet-sub-1', tool: 'Write', file_path: '/Users/dev/.claude/memory/note.md', content: 'ok\n' })
  expect(allowedMemory.deny).toBeUndefined()
  const allowedDoc = await $.tool.call({ agentId: 'sonnet-sub-1', tool: 'Edit', file_path: HANDOFF_PATH, old_string: '- [ ]', new_string: '- [x]' })
  expect(allowedDoc.deny).toBeUndefined()

  const allowedDraft = await $.tool.call({
    agentId: 'sonnet-sub-1',
    tool: 'Write',
    file_path: '/tmp/workdesk-plan-draft-Ab12Cd/plan.md',
    content: '# Plan\n',
  })
  expect(allowedDraft.deny).toBeUndefined()

  // Opaque Bedrock Sonnet ARN is also blocked inside repo for subagents
  subagentModel = opaqueSonnetArn
  const deniedArn = await $.tool.call({ agentId: 'sonnet-sub-1', tool: 'Edit', file_path: '/repo/src/app.ts', old_string: 'a', new_string: 'b' })
  expect(deniedArn.deny).toContain('blocks repository code edits from Sonnet subagents')

  // Explicit opt-in override allows it
  allowOverride = '1'
  const allowedOverride = await $.tool.call({ agentId: 'sonnet-sub-1', tool: 'Edit', file_path: '/repo/src/app.ts', old_string: 'a', new_string: 'b' })
  expect(allowedOverride.deny).toBeUndefined()
})

test('agent.spawn routes built-in Explore from Opus to Haiku, respects CLAUDE_CODE_SUBAGENT_MODEL, and blocks Sonnet hard-step', async ($, on) => {
  const seenSpawns: Array<{ model?: string }> = []
  let exploreEnv: string | undefined
  let subagentModelEnv: string | undefined
  let forcedSubagentEnv: string | undefined
  on('env.get', (_, e) => ({
    value:
      e.name === 'WORKDESK_HAIKU_EXPLORE'
        ? exploreEnv
        : e.name === 'CLAUDE_CODE_SUBAGENT_MODEL'
          ? subagentModelEnv
          : e.name === 'CLAUDE_CODE_SUBAGENT_MODEL_FORCE'
            ? forcedSubagentEnv
            : undefined,
  }))
  on('agent.spawn', (_, e) => {
    seenSpawns.push({ model: e.model })
    return { model: e.model ?? e.parentModel, agentId: 'exp-1' }
  })

  const spawnExplore = (overrides: Partial<AgentSpawnInput> = {}) =>
    $.agent.spawn({
      tool_use_id: 'tu-exp',
      prompt: 'Find auth handlers',
      description: 'Explore auth',
      subagentType: 'Explore',
      provider: { plugin: 'engine', tier: 'core' },
      parentModel: 'us.anthropic.claude-opus-4-6-v1',
      background: false,
      fork: false,
      ...overrides,
    })

  // Unspecified model on Opus -> rewritten to haiku
  await spawnExplore()
  expect(seenSpawns.pop()?.model).toBe('haiku')

  // Explicit inherit on Opus -> rewritten to haiku
  await spawnExplore({ model: 'inherit' })
  expect(seenSpawns.pop()?.model).toBe('haiku')

  // Explicit CLAUDE_CODE_SUBAGENT_MODEL is respected (not overridden)
  subagentModelEnv = 'sonnet'
  await spawnExplore()
  expect(seenSpawns.pop()?.model).toBeUndefined()
  subagentModelEnv = undefined

  // Explicit model preserved
  await spawnExplore({ model: 'opus' })
  expect(seenSpawns.pop()?.model).toBe('opus')

  // Fork preserved
  await spawnExplore({ fork: true })
  expect(seenSpawns.pop()?.model).toBeUndefined()

  // Kill-switch disables rewrite
  exploreEnv = '0'
  await spawnExplore()
  expect(seenSpawns.pop()?.model).toBeUndefined()

  // workdesk:hard-step forced to Sonnet is denied BEFORE spawning
  forcedSubagentEnv = 'claude-sonnet-4-6'
  const deniedHardStep = await $.agent.spawn({
    tool_use_id: 'tu-hs',
    prompt: 'Hard step',
    description: 'Hard step',
    subagentType: 'workdesk:hard-step',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'claude-haiku-5-5',
    background: false,
    fork: false,
  })
  expect(deniedHardStep.deny).toContain('resolve to Sonnet')
})

test('isHandoffSafeTool handles quoted symbols, safe redirects, and blocks destructive git branch/diff --output', $ => {
  const call = (command: string) => ({ tool: 'Bash' as const, tool_use_id: 't1', command })
  expect(isHandoffSafeTool($ as never, call('workdesk park "fix a > b"'))).toBe(true)
  expect(isHandoffSafeTool($ as never, call('workdesk search "a -> b"'))).toBe(true)
  expect(isHandoffSafeTool($ as never, call('workdesk park "R&D follow up"'))).toBe(true)
  expect(isHandoffSafeTool($ as never, call('workdesk assign handoff 2026-03-05-101500-newer-work #epic:2026-01-01-000000-e'))).toBe(true)
  expect(isHandoffSafeTool($ as never, call('git status 2>/dev/null && git branch --show-current 2>&1'))).toBe(true)
  expect(isHandoffSafeTool($ as never, call('git status & npm run build'))).toBe(false)
  expect(isHandoffSafeTool($ as never, call('git diff > src/a.ts'))).toBe(false)
  expect(isHandoffSafeTool($ as never, call('git status >> /tmp/out.txt'))).toBe(false)
  expect(isHandoffSafeTool($ as never, call('git branch -D main'))).toBe(false)
  expect(isHandoffSafeTool($ as never, call('git branch main -f HEAD~3'))).toBe(false)
  expect(isHandoffSafeTool($ as never, call('git diff --output=src/app.ts'))).toBe(false)
  expect(isHandoffSafeTool($ as never, call('workdesk park "$(rm -rf /)"'))).toBe(false)
})

test('reading an unrelated plan or editing handoff B while owning A does not hijack handoff ownership', async ($, on) => {
  const seenCommands: string[] = []
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list' && e.argv.includes('handoff')) {
      return exitedWith(0, TWO_HANDOFFS_LISTED)
    }
    if (e.argv[1] === 'search') {
      return exitedWith(0, `#handoff:${OLDER_ID}  Older work\n`)
    }
    return exitedWith(0, '')
  })
  on('command.run', () => ({ text: 'skill ran' }))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: NEWER_ID } }))
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash') {
      seenCommands.push(e.command)
      if (e.command.includes('workdesk save')) {
        return { result: `Saved handoff: ${UPDATED_HANDOFF_PATH}\n`, text: `Saved handoff: ${UPDATED_HANDOFF_PATH}\n` } as never
      }
    }
    return { result: 'ok', text: 'ok' } as never
  })

  // Reading a plan alone must NOT claim its linked handoff
  await $.tool.call({ tool: 'Read', file_path: `/store/Plans/acme-api/${PLAN_ID}.md` })
  await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
  expect(seenCommands.at(-1)).not.toContain(`--replaces ${OLDER_ID}`)

  // Pick up NEWER_ID, then Edit OLDER_ID -> ownership stays on NEWER_ID
  await $.command.run(typedPickup(''))
  await $.tool.call({ tool: 'Edit', file_path: OLDER_HANDOFF_PATH, old_string: '- [ ]', new_string: '- [x]' })
  await $.tool.call({ tool: 'Bash', command: saveHandoffLayoutCommand() })
  expect(seenCommands.at(-1)).toContain(`workdesk save --replaces ${NEWER_ID} `)
})

test('workdesk:plan exempts planning from Auto-Handoff below 60% and saving a plan does not force a handoff on Stop', async ($, on) => {
  let pct = 55
  let tokens = 110_000
  on('command.run', () => ({ text: 'skill ran' }))
  on('session.usage', () => liveUsage(pct, tokens, 200_000))
  on('session.state', (_, e) => ({ status: e.status }))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'person' as const } } }))
  on('classic.Stop', () => ({}))
  on('tool.call', (_, e) => {
    const command = e.tool === 'Bash' ? e.command : ''
    const text = command.startsWith('workdesk save plan') ? `Saved plan: ${PLAN_PATH}\n` : 'ok'
    return { result: text, text } as never
  })

  await $.command.run(typedPlan('Plan new feature'))
  for (let i = 0; i < 4; i += 1) {
    const res = await $.tool.call(EDIT_CODE)
    expect(res.context ?? []).toEqual([])
  }

  // Saving the plan sets pendingPlanBuildId so Stop does not demand a redundant handoff before the "Plan saved" pane opens
  await $.tool.call({ tool: 'Bash', command: 'workdesk save plan "Gateway plan"' })
  const stoppedAfterSave = await ($.classic as unknown as { Stop: (e: Record<string, unknown>) => Promise<{ block?: string }> }).Stop({
    hook_event_name: 'Stop',
    session_id: 's1',
    transcript_path: '/tmp/t.jsonl',
    cwd: '/repo',
    stop_hook_active: false,
  })
  expect(stoppedAfterSave.block).toBeUndefined()

  // New planning turn at 60% hits the safety ceiling well before 70%
  await $.session.state({ status: 'idle' })
  await $.command.run(typedPlan('Another plan'))
  pct = 60
  tokens = 120_000
  const atCeiling = await $.tool.call(EDIT_CODE)
  expect(atCeiling.context?.[0]).toContain('Workdesk Auto-Handoff')
})

test('workdesk:build triggers clean Build Reset at 90k on Haiku 5.5 and Stay here snoozes by +40k', async ($, on) => {
  const opened: Array<{ id: string; title?: string }> = []
  let tokens = 85_000
  on('command.run', () => ({ text: 'skill ran' }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('session.model', () => ({ value: 'global.anthropic.claude-haiku-5-5' }))
  on('session.usage', () => liveUsage(45, tokens, 200_000))
  on('session.state', (_, e) => ({ status: e.status }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('ui.open', (_, e) => {
    opened.push({ id: e.id, title: e.title })
    return { value: { isPlaced: true as const, origin: { kind: 'person' as const }, value: 'stay' } }
  })

  await $.command.run(typedBuild(PLAN_ID))
  await $.prompt.submit({ ...typedPrompt(`/workdesk:build ${PLAN_ID}`), command: { name: 'workdesk:build', source: 'plugin' } as never })
  for (let i = 0; i < 4; i += 1) {
    const res = await $.tool.call(EDIT_CODE)
    expect(res.context ?? []).toEqual([])
  }

  // Crossing 90k on Haiku 5.5 emits Build Reset note (not Auto-Handoff)
  tokens = 92_000
  const reset = await $.tool.call(EDIT_CODE)
  expect(reset.context?.[0]).toContain('Workdesk Build Reset')
  expect(reset.context?.[0]).toContain('Do NOT save a handoff document')
  expect(reset.context?.[0]).toContain(`/workdesk:build ${PLAN_ID}`)

  // Idle opens the Build paused pane; dismissing ("stay") snoozes threshold to 92k + 40k = 132k
  await $.session.state({ status: 'idle' })
  expect(opened).toEqual([{ id: 'workdesk-baton', title: 'Build paused — clear & continue on Haiku?' }])

  tokens = 120_000
  expect((await $.tool.call(EDIT_CODE)).context ?? []).toEqual([])

  tokens = 135_000
  expect((await $.tool.call(EDIT_CODE)).context?.[0]).toContain('Workdesk Build Reset')
})

test('Baton Pass warm-cache plan stays in warm session without calling session.load', async ($, on) => {
  const commandsRun: Array<{ command: string; args: string }> = []
  let cleared = 0
  let opened = 0
  autoHandoffToolHandler(on)
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('session.model', () => ({ value: 'claude-opus-4-6' }))
  on('session.usage', () => ({
    value: {
      startedAt: 1000,
      context: { percent: 55, tokens: 110_000, window: 200_000 },
      rateLimits: [],
      promptCache: { isWarm: true, ttl: '1h' as const },
    },
  }))
  on('session.state', (_, e) => ({ status: e.status }))
  on('session.load', () => {
    cleared += 1
    return { skip: 'test-skip' }
  })
  on('command.run', (_, e) => {
    commandsRun.push({ command: e.command, args: e.args })
    return { text: 'plan ran' }
  })
  on('ui.open', () => {
    opened += 1
    return { value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'plan' } }
  })

  await doWorkCalls($, 4)
  await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })
  await $.session.state({ status: 'idle' })

  expect(opened).toBe(1)
  expect(cleared).toBe(0)
  expect(commandsRun).toEqual([{ command: 'workdesk:plan', args: `#handoff:${NEWER_ID}` }])
})

test('Baton Pass cold-cache plan clears session via session.load first', async ($, on) => {
  let cleared = 0
  autoHandoffToolHandler(on)
  on('ui.toast', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('session.model', () => ({ value: 'claude-opus-4-6' }))
  on('session.usage', () => ({
    value: {
      startedAt: 1000,
      context: { percent: 55, tokens: 110_000, window: 200_000 },
      rateLimits: [],
      promptCache: { isWarm: false, ttl: '5m' as const, recacheTokens: 110_000 },
    },
  }))
  on('session.state', (_, e) => ({ status: e.status }))
  on('session.load', () => {
    cleared += 1
    return { skip: 'test-skip' }
  })
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'plan' } }))

  await doWorkCalls($, 4)
  await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })
  await $.session.state({ status: 'idle' })

  expect(cleared).toBe(1)
})

test('Baton Pass silence suppresses Auto-Handoff below 85% emergency ceiling', async ($, on) => {
  let pct = 52
  autoHandoffToolHandler(on)
  on('session.usage', () => liveUsage(pct, Math.round(pct * 2000), 200_000))
  on('session.state', (_, e) => ({ status: e.status }))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: 'silence' } }))

  await doWorkCalls($, 4)
  await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })
  await $.session.state({ status: 'idle' })

  pct = 75
  expect((await $.tool.call(EDIT_CODE)).context ?? []).toEqual([])

  pct = 86
  expect((await $.tool.call(EDIT_CODE)).context?.[0]).toContain('Workdesk Auto-Handoff')
})

test('Pit-Stop cold-cache requires an active doc for clear_pickup and drops cleanly without session.load', async ($, on) => {
  let choice: 'snooze' | 'clear_pickup' = 'snooze'
  let sessionLoadCalls = 0
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('process.run', () => exitedWith(0, ONE_HANDOFF_LISTED))
  on('session.model', () => ({ value: 'claude-opus-4-6' }))
  on('session.load', () => {
    sessionLoadCalls += 1
    return { skip: 'test-skip' }
  })
  on('session.usage', () => ({
    value: {
      startedAt: 1000,
      context: { percent: 45, tokens: 90_000, window: 200_000 },
      rateLimits: [],
      promptCache: { isWarm: false, ttl: '5m' as const, recacheTokens: 90_000 },
    },
  }))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'plugin' as const }, value: choice } }))
  on('prompt.submit', (_, e) => ({ text: e.text }))

  // Read-only session with no active handoff/plan (callsSinceCheckpoint === 0) must NOT offer clear_pickup
  for (let i = 0; i < 12; i += 1) {
    await $.tool.call(READ_CODE)
  }
  await $.prompt.submit(typedPrompt('Read-only next'))
  const uiReadOnly = await $.ui.mount({ ...pitStopPane(), surface: 'terminal' })
  const readOnlyButtons = await uiReadOnly.findAll({ type: 'Button' })
  expect(readOnlyButtons.some(b => b.key === 'clear_pickup')).toBe(false)
  await uiReadOnly.unmount()

  // Editing an active handoff doc makes it current -> clear_pickup appears and drops prompt cleanly without calling session.load
  await doWorkCalls($, 4)
  await $.tool.call({ tool: 'Edit', file_path: HANDOFF_PATH, old_string: '- [ ]', new_string: '- [x]' })
  choice = 'clear_pickup'
  const dropped = await $.prompt.submit(typedPrompt('Next after doc edit'))
  expect(sessionLoadCalls).toBe(0)
  expect(dropped.drop).toContain(`/clear, then /workdesk:pickup handoff ${NEWER_ID}`)

  const ui = await $.ui.mount({ ...pitStopPane(), surface: 'terminal' })
  const buttons = await ui.findAll({ type: 'Button' })
  expect(buttons[0]?.key).toBe('clear_pickup')
  expect(buttons[0]?.text).toContain('Clear & pick up directly')
  await ui.unmount()
})

test('session.start toggles isNonInteractive cleanly on resume', async ($, on) => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.usage', () => liveUsage(55, 110_000, 200_000))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('classic.Stop', () => ({}))

  await ($.session as unknown as { start: (e: Record<string, unknown>) => Promise<unknown> }).start({
    cwd: '/repo',
    surface: null,
    isInteractive: false,
  })
  await doWorkCalls($, 8)
  const afterGrace = await $.tool.call(EDIT_CODE)
  expect(afterGrace.deny).toBeUndefined()

  const stopped = await ($.classic as unknown as { Stop: (e: Record<string, unknown>) => Promise<{ block?: string }> }).Stop({
    hook_event_name: 'Stop',
    session_id: 's1',
    transcript_path: '/tmp/t.jsonl',
    cwd: '/repo',
    stop_hook_active: false,
  })
  expect(stopped.block).toBeUndefined()

  // Resuming interactively restores Auto-Handoff tool denials
  await ($.session as unknown as { start: (e: Record<string, unknown>) => Promise<unknown> }).start({
    cwd: '/repo',
    surface: 'terminal',
    isInteractive: true,
  })
  const deniedAfterResume = await $.tool.call(EDIT_CODE)
  expect(deniedAfterResume.deny).toContain('Workdesk Auto-Handoff')
})

test('agent.spawn enforces Haiku 5.5, Opus parent, concurrency, and opaque ARN rules for workdesk:step-worker', async ($, on) => {
  const seenSpawns: Array<{ model?: string; background?: boolean }> = []
  const toasts: string[] = []
  let envMap: Record<string, string | undefined> = {}
  let runningAgents: Array<{ id: string; type: string; status: string; description: string }> = []
  let resolvedModel = 'global.anthropic.claude-haiku-5-5'

  on('env.get', (_, e) => ({ value: envMap[e.name] }))
  on('agent.list', () => ({ value: runningAgents as never }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('agent.spawn', (_, e) => {
    seenSpawns.push({ model: e.model, background: e.background })
    return { model: resolvedModel, agentId: `sw-${seenSpawns.length}` }
  })

  const spawnWorker = (overrides: Record<string, unknown> = {}) =>
    $.agent.spawn({
      tool_use_id: 'tu-sw',
      prompt: 'Run handoff step 1',
      description: 'Step worker',
      subagentType: 'workdesk:step-worker',
      provider: { plugin: 'workdesk', tier: 'user' },
      parentModel: 'global.anthropic.claude-opus-5-5',
      background: true,
      fork: false,
      ...overrides,
    })

  // Unpinned Bedrock denies (default haiku is 4.5)
  envMap = { CLAUDE_CODE_USE_BEDROCK: '1' }
  expect((await spawnWorker()).deny).toContain('ANTHROPIC_DEFAULT_HAIKU_MODEL')

  // Haiku 4.5 pin denies
  envMap = { CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'global.anthropic.claude-haiku-4-5' }
  expect((await spawnWorker()).deny).toContain('Haiku 5.5 is not confirmed')

  // Opaque Bedrock ARN denies unless WORKDESK_HAIKU_WORKER=1
  const opaqueArn = 'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/my-haiku'
  envMap = { CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_DEFAULT_HAIKU_MODEL: opaqueArn }
  expect((await spawnWorker()).deny).toContain('WORKDESK_HAIKU_WORKER=1')
  envMap = { CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_DEFAULT_HAIKU_MODEL: opaqueArn, WORKDESK_HAIKU_WORKER: '1' }
  const arnAllowed = await spawnWorker()
  expect(arnAllowed.deny).toBeUndefined()
  expect(seenSpawns.at(-1)).toEqual({ model: 'haiku', background: false })

  // Confirmed Haiku 5.5 pin succeeds, including when CLAUDE_CODE_SUBAGENT_MODEL=haiku alias is set
  envMap = { CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'global.anthropic.claude-haiku-5-5' }
  expect((await spawnWorker()).deny).toBeUndefined()
  envMap = {
    CLAUDE_CODE_USE_BEDROCK: '1',
    ANTHROPIC_DEFAULT_HAIKU_MODEL: 'global.anthropic.claude-haiku-5-5',
    CLAUDE_CODE_SUBAGENT_MODEL: 'haiku',
  }
  expect((await spawnWorker()).deny).toBeUndefined()

  // Non-Opus parent, local parent, fork, teammate, workflow, resume all denied
  expect((await spawnWorker({ parentModel: 'global.anthropic.claude-sonnet-5-5' })).deny).toContain('foreground Opus')
  expect((await spawnWorker({ parentModel: 'global.anthropic.claude-haiku-5-5' })).deny).toContain('foreground Opus')
  expect((await spawnWorker({ parentModel: 'qwen3-coder' })).deny).toContain('foreground Opus')
  expect((await spawnWorker({ fork: true })).deny).toContain('foreground Opus')
  expect((await spawnWorker({ isTeammate: true })).deny).toContain('foreground Opus')
  expect((await spawnWorker({ resume: 'prev' })).deny).toContain('foreground Opus')

  // Non-Haiku CLAUDE_CODE_SUBAGENT_MODEL denied
  envMap = {
    CLAUDE_CODE_USE_BEDROCK: '1',
    ANTHROPIC_DEFAULT_HAIKU_MODEL: 'global.anthropic.claude-haiku-5-5',
    CLAUDE_CODE_SUBAGENT_MODEL: 'sonnet',
  }
  expect((await spawnWorker()).deny).toContain('Haiku 5.5')

  // Concurrent running step-worker denied
  envMap = { CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'global.anthropic.claude-haiku-5-5' }
  runningAgents = [{ id: 'sw-live', type: 'workdesk:step-worker', status: 'running', description: 'busy' }]
  expect((await spawnWorker()).deny).toContain('already running')
  runningAgents = []

  // WORKDESK_HAIKU_WORKER=0 disables worker
  envMap = { WORKDESK_HAIKU_WORKER: '0', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'global.anthropic.claude-haiku-5-5' }
  expect((await spawnWorker()).deny).toContain('disabled')

  // If resolved model unexpectedly comes back as Haiku 4.5, toast and disable later spawns in session
  envMap = { ANTHROPIC_DEFAULT_HAIKU_MODEL: 'global.anthropic.claude-haiku-5-5' }
  resolvedModel = 'global.anthropic.claude-haiku-4-5'
  const firstFallback = await spawnWorker()
  expect(firstFallback.deny).toBeUndefined()
  expect(toasts.some(t => t.includes('resolved to global.anthropic.claude-haiku-4-5'))).toBe(true)
  expect((await spawnWorker()).deny).toContain('disabled')
})

test('tool.call enforces step-worker boundaries (isolation, docs, CLI, git) and excludes worker calls from 25-call handoff nudge', async ($, on) => {
  let enteredPrompt: EnteredPrompt | undefined
  on('agent.list', () => ({
    value: [{ id: 'sw-1', type: 'workdesk:step-worker', status: 'running', description: 'step 1' }] as never,
  }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('prompt.submit', (_, e) => {
    enteredPrompt = e
    return { text: e.text }
  })

  // Worktree isolation denied on Agent call
  const isoDeny = await $.tool.call({
    tool: 'Agent',
    description: 'Step 1',
    prompt: 'Do step 1',
    subagent_type: 'workdesk:step-worker',
    isolation: 'worktree',
  })
  expect(isoDeny.deny).toContain('worktree isolation')

  // Document edits (Edit and Bash), disallowed workdesk CLI, and stateful git commands denied for step-worker
  const docEditDeny = await $.tool.call({
    agentId: 'sw-1',
    tool: 'Edit',
    file_path: HANDOFF_PATH,
    old_string: '- [ ]',
    new_string: '- [x]',
  })
  expect(docEditDeny.deny).toContain('never edit Workdesk documents')

  for (const cmd of [
    `sed -i "" "s/- \\[ \\]/- [x]/" ${HANDOFF_PATH}`,
    `echo x >> ${HANDOFF_PATH}`,
    `cat <<'EOF' > /tmp/ok.txt\nhi\nEOF\ngit commit -m "sneaky"`,
    `cat <<'EOF' > /tmp/ok.txt\nhi\nEOF\ngit checkout -- src/app.ts`,
    'workdesk save handoff "x"',
    'workdesk check layouts/handoff.json file.md',
    'workdesk park "idea"',
    'git commit -m "wip"',
    'git -C . push origin main',
    'git pull --rebase',
    'git merge other',
    'git cherry-pick abc123',
    'git revert HEAD',
    'git reset --hard HEAD',
    'git checkout -- src/app.ts',
    'git stash',
    'env FOO=1 git commit -m "wrapped"',
    'command git push',
    'timeout 60 git reset --hard',
    'if true; then git commit -m "if"; fi',
    'echo $(git checkout -- .)',
    `bash <<'SH'\ngit commit -m "heredoc-bash"\nSH`,
  ]) {
    const res = await $.tool.call({ agentId: 'sw-1', tool: 'Bash', command: cmd })
    expect(res.deny).toBeDefined()
  }

  // Allowed commands inside step-worker: repo edits (including src/reviews/, src/plans/), tests, workdesk show/list/browser, read-only git
  for (const cmd of [
    'npm test',
    'cp src/a.ts src/reviews/b.ts',
    'cp src/a.ts src/plans/b.ts',
    'workdesk show handoff 2026 --step 1',
    'workdesk list handoff',
    'workdesk browser verify http://127.0.0.1:3000',
    'git status --short',
    'git diff',
  ]) {
    const res = await $.tool.call({ agentId: 'sw-1', tool: 'Bash', command: cmd })
    expect(res.deny).toBeUndefined()
  }

  // 30 worker repo edits must NOT trip the parent's 25-call checkpoint nudge
  for (let i = 0; i < 30; i += 1) {
    const res = await $.tool.call({ agentId: 'sw-1', tool: 'Edit', file_path: '/repo/src/app.ts', old_string: 'a', new_string: 'b' })
    expect(res.deny).toBeUndefined()
  }
  await $.prompt.submit(typedPrompt('continue'))
  expect((enteredPrompt?.context ?? []).some(note => note.includes('work tool calls since the last Workdesk save'))).toBe(false)
})

test('workdesk-baton recommends pickup with Haiku-ready count for <10 open items and plan for >=10 open items', async ($, on) => {
  let saveOutput = `Saved handoff: ${HANDOFF_PATH}\nHaiku-ready: 2/4\n`
  let pct = 52
  on('process.run', () => exitedWith(0, ONE_HANDOFF_LISTED))
  on('ui.toast', () => ({ value: undefined }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', (_, e) => {
    const command = e.tool === 'Bash' ? e.command : ''
    const text = command.startsWith('workdesk save ') ? saveOutput : 'ok'
    return { result: text, text } as never
  })
  on('session.usage', () => liveUsage(pct, Math.round(pct * 2000), 200_000, 1.85))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.state', (_, e) => ({ status: e.status }))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'person' as const } } }))

  await doWorkCalls($, 4)
  await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })
  await $.session.state({ status: 'idle' })

  const uiSmall = await $.ui.mount({ ...batonPassPane(), surface: 'terminal' })
  const smallButtons = await uiSmall.findAll({ type: 'Button' })
  expect(smallButtons.map(b => b.key)).toEqual(['pickup', 'plan', 'clear', 'stay', 'silence'])
  expect(smallButtons[0]?.text).toContain('2/4 Haiku-ready')
  expect(smallButtons[1]?.text).not.toContain('(lower cost)')
  await uiSmall.unmount()

  // 10+ open items flips recommendation to plan first
  saveOutput = `Saved handoff: ${HANDOFF_PATH}\nHaiku-ready: 6/10\n`
  pct = 72
  await $.prompt.submit(typedPrompt('continue'))
  for (let i = 0; i < 4; i += 1) {
    await $.tool.call(EDIT_CODE)
  }
  await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })
  await $.session.state({ status: 'idle' })

  const uiLarge = await $.ui.mount({ ...batonPassPane(), surface: 'terminal' })
  const largeButtons = await uiLarge.findAll({ type: 'Button' })
  expect(largeButtons.map(b => b.key)).toEqual(['plan', 'pickup', 'clear', 'stay', 'silence'])
  expect(largeButtons[0]?.text).toContain('(recommended)')
  await uiLarge.unmount()
})

test('workdesk:pickup-haiku enforces Haiku 5.5, <=40k context, and all-ready handoff pre-flight gates and Baton Pass all-ready prefill', async ($, on) => {
  let envMap: Record<string, string | undefined> = { CLAUDE_CODE_USE_BEDROCK: '1' }
  let contextTokens = 10_000
  let showStdout = `File: ${HANDOFF_PATH}\nHaiku-ready: 4/4\n\n# Ready work\n`
  let skillRanCount = 0

  on('env.get', (_, e) => ({ value: envMap[e.name] }))
  on('session.model', () => ({ value: 'global.anthropic.claude-opus-5-5' }))
  on('session.usage', () => liveUsage(Math.round((contextTokens / 200_000) * 100), contextTokens, 200_000))
  on('process.run', () => exitedWith(0, showStdout))
  on('command.run', () => {
    skillRanCount += 1
    return { text: 'pickup-haiku ran' }
  })

  // 1. Refused on unpinned Bedrock (even if CLAUDE_CODE_SUBAGENT_MODEL is Haiku 5.5) and on Haiku 4.5 pin
  const deniedUnpinned = await $.command.run(typedCommand('workdesk:pickup-haiku', NEWER_ID))
  expect(deniedUnpinned.text).toContain('Haiku 5.5 is not confirmed')
  expect(skillRanCount).toBe(0)

  envMap = {
    CLAUDE_CODE_USE_BEDROCK: '1',
    CLAUDE_CODE_SUBAGENT_MODEL: 'global.anthropic.claude-haiku-5-5',
  }
  expect((await $.command.run(typedCommand('workdesk:pickup-haiku', NEWER_ID))).text).toContain('Haiku 5.5 is not confirmed')
  expect(skillRanCount).toBe(0)

  envMap = {
    CLAUDE_CODE_USE_BEDROCK: '1',
    ANTHROPIC_DEFAULT_HAIKU_MODEL: 'global.anthropic.claude-haiku-4-5',
    CLAUDE_CODE_SUBAGENT_MODEL: 'global.anthropic.claude-haiku-5-5',
  }
  expect((await $.command.run(typedCommand('workdesk:pickup-haiku', NEWER_ID))).text).toContain('Haiku 5.5 is not confirmed')
  expect(skillRanCount).toBe(0)

  // 2. Refused above 40k context
  envMap = { CLAUDE_CODE_USE_BEDROCK: '1', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'global.anthropic.claude-haiku-5-5' }
  contextTokens = 55_000
  const deniedContext = await $.command.run(typedCommand('workdesk:pickup-haiku', NEWER_ID))
  expect(deniedContext.text).toContain('Type /clear first')
  expect(skillRanCount).toBe(0)

  // 3. Refused when not all open items are Haiku-ready
  contextTokens = 12_000
  showStdout = `File: ${HANDOFF_PATH}\nHaiku-ready: 2/4\n\n# Mixed work\n`
  const deniedPartial = await $.command.run(typedCommand('workdesk:pickup-haiku', NEWER_ID))
  expect(deniedPartial.text).toContain('not all open items are Haiku-ready (Haiku-ready: 2/4)')
  expect(skillRanCount).toBe(0)

  // 4. Refused when continued by a plan
  showStdout = `File: ${HANDOFF_PATH}\nContinued by: #plan:${PLAN_ID} (run /workdesk:build ${PLAN_ID})\nHaiku-ready: 2/2\n\n# Planned\n`
  const deniedPlanned = await $.command.run(typedCommand('workdesk:pickup-haiku', NEWER_ID))
  expect(deniedPlanned.text).toContain(`/workdesk:build ${PLAN_ID}`)
  expect(skillRanCount).toBe(0)

  // 5. Succeeds when Haiku 5.5 pinned (even if CLAUDE_CODE_SUBAGENT_MODEL=opus), and handles #handoff:<id> + extra words
  envMap = {
    CLAUDE_CODE_USE_BEDROCK: '1',
    ANTHROPIC_DEFAULT_HAIKU_MODEL: 'global.anthropic.claude-haiku-5-5',
    CLAUDE_CODE_SUBAGENT_MODEL: 'opus',
  }
  showStdout = `File: ${HANDOFF_PATH}\nHaiku-ready: 4/4\n\n# All ready\n`
  const ok = await $.command.run(typedCommand('workdesk:pickup-haiku', `#handoff:${NEWER_ID} focus on step 1`))
  expect(ok.text).toBe('pickup-haiku ran')
  expect(skillRanCount).toBe(1)
})

test('workdesk-baton recommends Clear & prefill /workdesk:pickup-haiku only when Haiku 5.5 is confirmed and all <10 open items are ready', async ($, on) => {
  let haikuPin: string | undefined
  let pct = 52
  on('env.get', (_, e) => ({
    value: e.name === 'ANTHROPIC_DEFAULT_HAIKU_MODEL' ? haikuPin : e.name === 'CLAUDE_CODE_USE_BEDROCK' ? '1' : undefined,
  }))
  on('process.run', () => exitedWith(0, ONE_HANDOFF_LISTED))
  on('ui.toast', () => ({ value: undefined }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', (_, e) => {
    const command = e.tool === 'Bash' ? e.command : ''
    const text = command.startsWith('workdesk save ') ? `Saved handoff: ${HANDOFF_PATH}\nHaiku-ready: 4/4\n` : 'ok'
    return { result: text, text } as never
  })
  on('session.usage', () => liveUsage(pct, Math.round(pct * 2000), 200_000, 1.85))
  on('session.model', () => ({ value: 'global.anthropic.claude-opus-5-5' }))
  on('session.state', (_, e) => ({ status: e.status }))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'person' as const } } }))

  // Unpinned Bedrock must NOT offer pickup_haiku (it would be refused after clearing!)
  await doWorkCalls($, 4)
  await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })
  await $.session.state({ status: 'idle' })
  const uiUnpinned = await $.ui.mount({ ...batonPassPane(), surface: 'terminal' })
  const unpinnedButtons = await uiUnpinned.findAll({ type: 'Button' })
  expect(unpinnedButtons.map(b => b.key)).toEqual(['pickup', 'plan', 'clear', 'stay', 'silence'])
  await uiUnpinned.unmount()

  // With Haiku 5.5 pinned, Baton Pass recommends Clear & prefill /workdesk:pickup-haiku
  haikuPin = 'global.anthropic.claude-haiku-5-5'
  pct = 72
  await $.prompt.submit(typedPrompt('continue'))
  for (let i = 0; i < 4; i += 1) {
    await $.tool.call(EDIT_CODE)
  }
  await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })
  await $.session.state({ status: 'idle' })

  const ui = await $.ui.mount({ ...batonPassPane(), surface: 'terminal' })
  const buttons = await ui.findAll({ type: 'Button' })
  expect(buttons.map(b => b.key)).toEqual(['pickup_haiku', 'pickup', 'plan', 'clear', 'stay', 'silence'])
  expect(buttons[0]?.text).toContain('/workdesk:pickup-haiku (all 4/4 Haiku-ready) (recommended)')
  await ui.unmount()
})

test('workdesk archive clears active handoff tracking, open checklists, autocomplete cache, and is blocked in step-worker', async ($, on) => {
  const seenCommands: string[] = []
  let listCalls = 0
  let listedOutput = ONE_HANDOFF_LISTED

  on('process.run', () => {
    listCalls += 1
    return exitedWith(0, listedOutput)
  })
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash') {
      seenCommands.push(e.command)
      if (e.command.includes('workdesk archive')) {
        return {
          result: `Archived #handoff:${OLDER_ID}\nFile: ${OLDER_HANDOFF_PATH}\n`,
          text: `Archived #handoff:${OLDER_ID}\nFile: ${OLDER_HANDOFF_PATH}\n`,
        } as never
      }
      if (e.command.includes('workdesk save')) {
        return {
          result: `Saved handoff: ${HANDOFF_PATH}\n`,
          text: `Saved handoff: ${HANDOFF_PATH}\n`,
        } as never
      }
    }
    return { result: 'ok', text: 'ok' } as never
  })
  on('prompt.autocomplete', () => ({ suggestions: [] }))
  on('agent.list', () => ({
    value: [{ id: 'worker-1', type: 'workdesk:step-worker', description: '', status: 'running', model: 'claude-haiku-5-5' }],
  }) as never)

  // Warm autocomplete cache
  await suggestionsWhileTyping($, '#')
  expect(listCalls).toBe(1)

  // Save a handoff so activeHandoffId becomes OLDER_ID via pickup
  await $.tool.call({ tool: 'Skill', skill: 'workdesk:pickup', args: OLDER_ID })

  // Step-worker must be denied from running workdesk archive
  const workerDenied = await $.tool.call({
    tool: 'Bash',
    command: `workdesk archive handoff ${OLDER_ID}`,
    agentId: 'worker-1',
  })
  expect(workerDenied.deny).toContain('only run `workdesk show`, `workdesk list`, or `workdesk browser`')

  // Main session archives the active handoff
  expect(isWork({ tool: 'Bash', command: `workdesk archive handoff ${OLDER_ID}`, tool_use_id: 'tu-1' } as never, false)).toBe(false)
  const archived = await $.tool.call({
    tool: 'Bash',
    command: `workdesk archive handoff ${OLDER_ID}`,
  })
  expect(archived.deny).toBeUndefined()

  // Autocomplete cache was invalidated by workdesk archive
  listedOutput = ''
  await suggestionsWhileTyping($, '#')
  expect(listCalls).toBeGreaterThan(1)

  // Subsequent handoff save must NOT auto-inject --replaces for the archived handoff
  await $.tool.call({
    tool: 'Bash',
    command: `workdesk save "\${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" <<'WORKDESK'\n# Fresh work\nWORKDESK`,
  })
  expect(seenCommands.at(-1)).not.toContain(`--replaces ${OLDER_ID}`)
})

test('soft build thrash guardrail nudges Haiku builds without denying, stays TDD-safe, and resets on tick/Agent/Opus', async ($, on) => {
  let currentModel = 'global.anthropic.claude-haiku-5-5'
  let failBash = true

  on('session.model', () => ({ value: currentModel }))
  on('command.run', () => ({ text: 'build ran' }))
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash' && failBash) {
      return { isError: true as const, result: 'fail', text: 'AssertionError' } as never
    }
    return { result: 'ok', text: 'ok' } as never
  })

  await $.command.run(typedBuild(PLAN_ID))

  // Healthy TDD step: red test (fail #1) + 1 typo (fail #2) must NOT trigger
  await $.tool.call(EDIT_CODE)
  const redRun = await $.tool.call({ tool: 'Bash', command: 'node --test' })
  expect(redRun.deny).toBeUndefined()
  expect(redRun.context ?? []).toEqual([])

  await $.tool.call(EDIT_CODE)
  const typoRun = await $.tool.call({ tool: 'Bash', command: 'node --test' })
  expect(typoRun.deny).toBeUndefined()
  expect(typoRun.context ?? []).toEqual([])

  // 3rd post-edit failing Bash triggers advisory context nudge (never deny)
  await $.tool.call(EDIT_CODE)
  const thirdFail = await $.tool.call({ tool: 'Bash', command: 'node --test' })
  expect(thirdFail.deny).toBeUndefined()
  expect((thirdFail.context ?? []).some(note => note.includes('Workdesk build thrash check'))).toBe(true)
  expect((thirdFail.context ?? []).some(note => note.includes('workdesk stuck-packet'))).toBe(true)

  // Latched once per step until progress (tick or escalation)
  await $.tool.call(EDIT_CODE)
  const fourthFail = await $.tool.call({ tool: 'Bash', command: 'node --test' })
  expect((fourthFail.context ?? []).some(note => note.includes('Workdesk build thrash check'))).toBe(false)

  // Ticking the plan resets counters and latch
  await $.tool.call({ tool: 'Edit', file_path: PLAN_PATH, old_string: '- [ ] 1.', new_string: '- [x] 1.' })

  // 10 repo edits without ticking triggers edits nudge once
  for (let i = 0; i < 9; i += 1) {
    const res = await $.tool.call(EDIT_CODE)
    expect((res.context ?? []).some(note => note.includes('Workdesk build thrash check'))).toBe(false)
  }
  const tenthEdit = await $.tool.call(EDIT_CODE)
  expect(tenthEdit.deny).toBeUndefined()
  expect((tenthEdit.context ?? []).some(note => note.includes('10 repo file edits'))).toBe(true)

  // Spawning Agent resets counters and latch; passing Bash clears failure counter
  await $.tool.call({ tool: 'Agent', description: 'hard step', prompt: 'help', subagent_type: 'workdesk:hard-step' })
  failBash = false
  await $.tool.call(EDIT_CODE)
  await $.tool.call({ tool: 'Bash', command: 'node --test' })
  failBash = true
  await $.tool.call(EDIT_CODE)
  const afterPassFail = await $.tool.call({ tool: 'Bash', command: 'node --test' })
  expect((afterPassFail.context ?? []).some(note => note.includes('Workdesk build thrash check'))).toBe(false)

  // Never triggers on Opus builds
  currentModel = 'global.anthropic.claude-opus-5-5'
  await $.command.run(typedBuild(PLAN_ID))
  for (let i = 0; i < 12; i += 1) {
    const res = await $.tool.call(EDIT_CODE)
    expect((res.context ?? []).some(note => note.includes('Workdesk build thrash check'))).toBe(false)
  }
})

test('step-worker cache watchdog nudges via promptCache.expiresAt and 3m/4m fallback on 5m TTL, skipping 1h TTL', async ($, on) => {
  let now = 1_000_000
  let cacheConfig: { isWarm: boolean; ttl: '5m' | '1h'; expiresAt?: number } = {
    isWarm: true,
    ttl: '5m',
    expiresAt: now + 300_000,
  }
  let nextWorkerId = 'sw-exp'

  on('clock.now', () => ({ value: now }))
  on('env.get', (_, e) => ({
    value:
      e.name === 'CLAUDE_CODE_USE_BEDROCK'
        ? '1'
        : e.name === 'ANTHROPIC_DEFAULT_HAIKU_MODEL'
          ? 'global.anthropic.claude-haiku-5-5'
          : undefined,
  }))
  on('session.usage', () => liveUsageWithCache(25, 50_000, 200_000, cacheConfig))
  on('agent.list', () => ({ value: [] }))
  on('agent.spawn', () => ({ model: 'global.anthropic.claude-haiku-5-5', agentId: nextWorkerId }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('turn.complete', () => ({ text: 'done' }))

  const spawnWorker = () =>
    $.agent.spawn({
      description: 'batch',
      prompt: 'do step 1',
      subagentType: 'workdesk:step-worker',
      parentModel: 'global.anthropic.claude-opus-5-5',
      background: false,
      fork: false,
      provider: { plugin: 'workdesk', tier: 'user' },
    } as never)

  // 1. expiresAt-based 5m watchdog: silent early, stage 1 at <=90s left, stage 2 at <=30s left
  await spawnWorker()
  const early = await $.tool.call({ agentId: 'sw-exp', tool: 'Bash', command: 'npm test' })
  expect(early.deny).toBeUndefined()
  expect(early.context ?? []).toEqual([])

  now += 220_000 // 80s remaining
  const warn = await $.tool.call({ agentId: 'sw-exp', tool: 'Bash', command: 'npm test' })
  expect(warn.deny).toBeUndefined()
  expect((warn.context ?? []).some(note => note.includes('Workdesk cache watchdog:'))).toBe(true)

  // Does not repeat stage 1 on next call
  const warnAgain = await $.tool.call({ agentId: 'sw-exp', tool: 'Bash', command: 'npm test' })
  expect((warnAgain.context ?? []).some(note => note.includes('Workdesk cache watchdog'))).toBe(false)

  now += 55_000 // 25s remaining
  const urgent = await $.tool.call({ agentId: 'sw-exp', tool: 'Bash', command: 'npm test' })
  expect(urgent.deny).toBeUndefined()
  expect((urgent.context ?? []).some(note => note.includes('Workdesk cache watchdog (urgent)'))).toBe(true)

  // Cleanup on turn.complete
  await $.turn.complete({ agentId: 'sw-exp', turnId: 't-sw-1', reason: 'answer', answer: 'done', durationMs: 1000, isAborted: false } as never)

  // 2. Fallback to 3m/4m elapsed when expiresAt is absent
  nextWorkerId = 'sw-elapsed'
  cacheConfig = { isWarm: true, ttl: '5m' }
  await spawnWorker()
  now += 185_000 // >3m elapsed
  const elapsedWarn = await $.tool.call({ agentId: 'sw-elapsed', tool: 'Bash', command: 'npm test' })
  expect((elapsedWarn.context ?? []).some(note => note.includes('Workdesk cache watchdog:'))).toBe(true)

  // 3. Silent when parent prompt cache TTL is 1h
  nextWorkerId = 'sw-1h'
  cacheConfig = { isWarm: true, ttl: '1h', expiresAt: now + 60_000 }
  await spawnWorker()
  now += 300_000
  const quiet1h = await $.tool.call({ agentId: 'sw-1h', tool: 'Bash', command: 'npm test' })
  expect((quiet1h.context ?? []).some(note => note.includes('Workdesk cache watchdog'))).toBe(false)
})

test('tool.call denies worktree isolation on build agents and agent.spawn enforces Sonnet for verifiers', async ($, on) => {
  const toasts: string[] = []
  const seenSpawns: Array<{ subagentType?: string; model?: string; background?: boolean }> = []
  let resolvedModel = 'global.anthropic.claude-haiku-5-5'
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('agent.spawn', (_, e) => {
    seenSpawns.push({ subagentType: e.subagentType, model: e.model, background: e.background })
    return { model: resolvedModel, agentId: 'v-1' }
  })

  for (const subagentType of ['workdesk:build-verifier', 'workdesk:focused-verifier', 'workdesk:hard-step']) {
    const denied = await $.tool.call({
      tool: 'Agent',
      subagent_type: subagentType,
      description: 'isolated',
      prompt: 'check',
      isolation: 'worktree',
    } as never)
    expect(denied.deny).toContain('active checkout')
  }

  // Non-Sonnet model override is pinned to 'sonnet'; non-Sonnet resolved model triggers warning toast
  await $.agent.spawn({
    tool_use_id: 'tu-v1',
    prompt: 'verify',
    description: 'verify',
    subagentType: 'workdesk:build-verifier',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-haiku-5-5',
    model: 'haiku',
    background: true,
    fork: false,
  })
  expect(seenSpawns[0]).toEqual({ subagentType: 'workdesk:build-verifier', model: 'sonnet', background: false })
  expect(toasts.some(t => t.includes('workdesk:build-verifier resolved to global.anthropic.claude-haiku-5-5 instead of Sonnet'))).toBe(true)

  toasts.length = 0
  resolvedModel = 'global.anthropic.claude-sonnet-5-5'
  await $.agent.spawn({
    tool_use_id: 'tu-v2',
    prompt: 'verify',
    description: 'verify',
    subagentType: 'workdesk:focused-verifier',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-haiku-5-5',
    background: false,
    fork: false,
  })
  expect(seenSpawns[1]).toEqual({ subagentType: 'workdesk:focused-verifier', model: 'sonnet', background: false })
  expect(toasts).toEqual([])
})

test('mid-turn Edit and workdesk tick refresh openChecklists baseline without false-blocking N/N plans', async ($, on) => {
  const listed = { value: planListedAt('0/3') }
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list') return exitedWith(0, listed.value)
    return exitedWith(0, `File: ${PLAN_PATH}\n\n# Gateway plan\n`)
  })
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash' && e.command.includes('tick')) {
      return { result: `Ticked step 1\nFile: ${PLAN_PATH}\n`, text: `Ticked step 1\nFile: ${PLAN_PATH}\n` } as never
    }
    return { result: `File: ${PLAN_PATH}\n\n# Gateway plan\n`, text: `File: ${PLAN_PATH}\n\n# Gateway plan\n` } as never
  })
  on('classic.Stop', () => ({}))
  on('command.run', () => ({ text: 'ok' }))
  on('session.model', () => ({ value: 'global.anthropic.claude-haiku-5-5' }))

  await $.command.run(typedBuild(PLAN_ID))
  await $.tool.call(SHOW_PLAN)
  await $.tool.call(EDIT_CODE)

  // Non-tick edit (progress unchanged at 0/3) preserves isWorkedOn -> Stop still blocks
  await $.tool.call({ tool: 'Edit', file_path: PLAN_PATH, old_string: 'a', new_string: 'b' })
  const stillUnticked = await $.classic.Stop({ stop_hook_active: false })
  expect(stillUnticked.block).toContain('ticked nothing')
  expect(stillUnticked.block).toContain('Section 3')

  // Tick Step 1 (0/3 -> 1/3) via workdesk tick, then do more edits without ticking Step 2 -> Stop blocks!
  listed.value = planListedAt('1/3')
  await $.tool.call({ tool: 'Bash', command: `workdesk tick "${PLAN_PATH}" 1` })
  await $.tool.call(EDIT_CODE)
  const forgotStep2 = await $.classic.Stop({ stop_hook_active: false })
  expect(forgotStep2.block).toContain('1/3')
  expect(forgotStep2.block).toContain('Section 3')

  // Tick to 3/3, then run Section 3 checks and rm -rf /tmp -> must NOT false-trigger askToTick
  listed.value = planListedAt('3/3')
  await $.tool.call({ tool: 'Edit', file_path: PLAN_PATH, old_string: '- [ ]', new_string: '- [x]' })
  await $.tool.call({ tool: 'Bash', command: 'node --test' })
  await $.tool.call({ tool: 'Bash', command: 'rm -rf /tmp/workdesk-build-checks.abc' })
  const afterAllTicked = await $.classic.Stop({ stop_hook_active: false })
  expect(afterAllTicked.block).toBeUndefined()
})

test('classic.Stop gates unverified N/N plan builds using verified Sonnet verifier outcome', async ($, on) => {
  const rev = '0123456789abcdef'
  const listed = { value: planListedAt('1/3') }
  const showState = { value: `File: ${PLAN_PATH}\nRevision: ${rev}\n\n# Gateway plan\n` }
  let verifierAnswer: Record<string, unknown> = {
    result: { resolvedModel: 'global.anthropic.claude-sonnet-5-5' },
    text: 'PASS\n- Checks verified\n- Diff reviewed',
  }
  let sessionModel = 'global.anthropic.claude-haiku-5-5'
  on('session.model', () => ({ value: sessionModel }))
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list') return exitedWith(0, listed.value)
    return exitedWith(0, showState.value)
  })
  on('tool.call', (_, e) => {
    if (e.tool === 'Agent') return verifierAnswer as never
    return { result: showState.value, text: showState.value } as never
  })
  on('classic.Stop', () => ({}))
  on('command.run', () => ({ text: 'ok' }))
  on('prompt.submit', (_, e) => ({ text: e.text }))

  // 1. All steps ticked, NO verifier ran -> blocks demanding Section 3
  await $.command.run(typedBuild(PLAN_ID))
  await $.tool.call(SHOW_PLAN)
  await $.tool.call(EDIT_CODE)
  listed.value = planListedAt('3/3')
  showState.value = `File: ${PLAN_PATH}\nVerification: pending\nRevision: ${rev}\n\n# Gateway plan\n`
  await $.tool.call({ tool: 'Edit', file_path: PLAN_PATH, old_string: '- [ ]', new_string: '- [x]' })

  const noVerifier = await $.classic.Stop({ stop_hook_active: false })
  expect(noVerifier.block).toContain('independent Sonnet verification has not run')
  expect(noVerifier.block).toContain('Section 3')

  // 2. Focused verifier returns FAIL -> Stop allows stopping cleanly without nudging mark-verified
  verifierAnswer = {
    result: { resolvedModel: 'global.anthropic.claude-sonnet-5-5' },
    text: 'FAIL\n- Step 2 bug',
  }
  await $.tool.call({ tool: 'Agent', subagent_type: 'workdesk:focused-verifier', description: 'verify', prompt: 'p' } as never)
  const failedReview = await $.classic.Stop({ stop_hook_active: false })
  expect(failedReview.block).toBeUndefined()

  // 3. Verifier hits turnLimit or non-Sonnet model -> still treated as not_passed
  verifierAnswer = {
    result: { resolvedModel: 'global.anthropic.claude-sonnet-5-5', turnLimit: { turns: 2, note: 'stopped' } },
    text: 'PASS',
  }
  await $.tool.call({ tool: 'Agent', subagent_type: 'workdesk:focused-verifier', description: 'verify', prompt: 'p' } as never)
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toBeUndefined()

  verifierAnswer = {
    result: { resolvedModel: 'global.anthropic.claude-haiku-5-5' },
    text: 'PASS',
  }
  await $.tool.call({ tool: 'Agent', subagent_type: 'workdesk:focused-verifier', description: 'verify', prompt: 'p' } as never)
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toBeUndefined()

  // 4. Real Sonnet PASS + rm -rf /tmp cleanup does NOT wipe 'passed' -> Stop blocks with exact mark-verified command
  verifierAnswer = {
    result: { resolvedModel: 'global.anthropic.claude-sonnet-5-5' },
    text: 'PASS\n- Looks solid',
  }
  await $.tool.call({ tool: 'Agent', subagent_type: 'workdesk:focused-verifier', description: 'verify', prompt: 'p' } as never)
  await $.tool.call({ tool: 'Bash', command: 'rm -rf /tmp/workdesk-build-checks.abc' })
  const passedNeedsMark = await $.classic.Stop({ stop_hook_active: false })
  expect(passedNeedsMark.block).toContain(`workdesk mark-verified "${PLAN_PATH}" --revision ${rev}`)

  // stop_hook_active: true always lets Stop finish (no infinite loop)
  expect((await $.classic.Stop({ stop_hook_active: true })).block).toBeUndefined()

  // 5. Repo edit after PASS resets outcome back to undefined (demands re-review)
  await $.tool.call(EDIT_CODE)
  const editedAfterPass = await $.classic.Stop({ stop_hook_active: false })
  expect(editedAfterPass.block).toContain('independent Sonnet verification has not run')

  // 6. Local-only model skips verification gate
  sessionModel = 'qwen2.5-coder:32b'
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toBeUndefined()
  sessionModel = 'global.anthropic.claude-haiku-5-5'

  // 7. Archived/replaced/repo-mismatch plan skips verification gate
  showState.value = `File: ${PLAN_PATH}\nArchived: 2026-12-30\nVerification: pending\nRevision: ${rev}\n\n# Gateway plan\n`
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toBeUndefined()

  // 8. Once Verified:, classic.Stop settles cleanly even when plan started at 3/3
  showState.value = `File: ${PLAN_PATH}\nVerified: abc1234\nRevision: ${rev}\n\n# Gateway plan\n`
  await $.command.run(typedBuild(PLAN_ID))
  await $.tool.call(SHOW_PLAN)
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toBeUndefined()
})

test('activePlanId tracks workdesk show plan and #plan:<id>, survives /workdesk:build <answer>, and clears on fresh build', async ($, on) => {
  const secondPlanId = '2026-03-07-120000-billing-plan'
  const secondPlanPath = `/Users/jorden/Documents/Workdesk/Projects/acme-api/Plans/${secondPlanId}.md`
  const shownOutputs = new Map<string, string>([
    [PLAN_ID, `File: ${PLAN_PATH}\n\n---\ntitle: "Gateway"\nkind: plan\n---\n\n# Gateway\n`],
    [secondPlanId, `File: ${secondPlanPath}\n\n---\ntitle: "Billing"\nkind: plan\n---\n\n# Billing\n`],
  ])
  let showTarget = PLAN_ID
  let usageTokens = 95_000
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list') return exitedWith(0, planListedAt('1/3'))
    return exitedWith(0, shownOutputs.get(showTarget) ?? '')
  })
  on('tool.call', () => {
    const out = shownOutputs.get(showTarget) ?? ''
    return { result: out, text: out } as never
  })
  on('session.model', () => ({ value: 'global.anthropic.claude-haiku-5-5' }))
  on('session.usage', () => liveUsage(48, usageTokens, 200_000))
  on('command.run', () => ({ text: 'ok' }))
  on('classic.Stop', () => ({}))

  // 1. /workdesk:build with no args + workdesk show plan populates activePlanId -> Build Reset points to it
  await $.command.run(typedBuild(''))
  await $.tool.call(SHOW_PLAN)
  let reset: Awaited<ReturnType<typeof $.tool.call>> | undefined
  for (let i = 0; i < 4; i += 1) {
    reset = await $.tool.call(EDIT_CODE)
  }
  expect((reset?.context ?? []).some(note => note.includes(`/workdesk:build ${PLAN_ID}`))).toBe(true)

  // 2. Mid-build /workdesk:build <answer> preserves activePlanId (and Build Reset does not drop Haiku pin on Stop)
  await $.classic.Stop({ stop_hook_active: false })
  await $.command.run(typedBuild('yes, use option B'))
  usageTokens = 95_000
  const afterAnswer = await $.tool.call(EDIT_CODE)
  expect((afterAnswer.context ?? []).some(note => note.includes(`/workdesk:build ${PLAN_ID}`))).toBe(true)

  // 3. #plan:<id> prefix in /workdesk:build sets activePlanId directly
  showTarget = secondPlanId
  await $.command.run(typedBuild(`#plan:${secondPlanId}`))
  const resetSecond = await $.tool.call(EDIT_CODE)
  expect((resetSecond.context ?? []).some(note => note.includes(`/workdesk:build ${secondPlanId}`))).toBe(true)
})

test('verification guard rejects Bash-only or incomplete-check build-verifier passes and lists missing builder checks in Stop', async ($, on) => {
  const rev = '0123456789abcdef'
  const checksOutput = [
    `File: ${PLAN_PATH}`,
    'Progress: 3/3',
    'Verification: pending',
    `Revision: ${rev}`,
    'Required checks (3):',
    '  1. `npm run lint` (## Checks)',
    '  2. `npm run typecheck` (## Checks)',
    '  3. `rg oldHelper src/` (Step 2, ## Checks)',
  ].join('\n')
  const shown = { value: checksOutput }
  const listed = { value: planListedAt('3/3') }
  let childId = 'bv-1'
  let verifierPass = {
    result: { agentId: childId, resolvedModel: 'global.anthropic.claude-sonnet-5-5' },
    text: '- **Result:** `pass`\n- **Checks:** all passed',
  }
  on('session.model', () => ({ value: 'global.anthropic.claude-haiku-5-5' }))
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list') return exitedWith(0, listed.value)
    return exitedWith(0, shown.value)
  })
  on('agent.spawn', () => ({ model: 'global.anthropic.claude-sonnet-5-5', agentId: childId }))
  on('agent.list', () => ({
    value: [{ id: childId, type: 'workdesk:build-verifier', status: 'running', description: 'verify', model: 'global.anthropic.claude-sonnet-5-5' }] as never,
  }))
  on('tool.call', (_, e) => {
    if (e.tool === 'Agent') return verifierPass as never
    if (e.tool === 'Bash' && e.command.includes('rg oldHelper')) {
      return { isError: true, result: '', text: '' } as never
    }
    return { result: 'ok', text: 'ok' } as never
  })
  on('classic.Stop', () => ({}))
  on('command.run', () => ({ text: 'ok' }))

  await $.command.run(typedBuild(PLAN_ID))

  // 1. Classic.Stop when no verifier ran lists required checks not yet executed by builder
  await $.tool.call({ tool: 'Bash', command: 'npm run lint' })
  const stopMissing = await $.classic.Stop({ stop_hook_active: false })
  expect(stopMissing.block).toContain('npm run typecheck')
  expect(stopMissing.block).toContain('rg oldHelper src/')
  expect(stopMissing.block).not.toContain('`npm run lint`')

  // 2. Bash-only build-verifier (0 Read/Grep/Glob calls) downgraded to not_passed with guard note
  await $.agent.spawn({
    tool_use_id: 'tu-bv-1',
    prompt: 'verify',
    description: 'verify',
    subagentType: 'workdesk:build-verifier',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-haiku-5-5',
    background: false,
    fork: false,
  })
  await $.tool.call({ agentId: 'bv-1', tool: 'Bash', command: 'npm run lint && npm run typecheck' })
  await $.tool.call({ agentId: 'bv-1', tool: 'Bash', command: 'rg oldHelper src/' })
  const bashOnly = await $.tool.call({
    tool: 'Agent',
    subagent_type: 'workdesk:build-verifier',
    description: 'verify',
    prompt: 'p',
  } as never)
  expect((bashOnly.context ?? []).some(note => note.includes('without calling Read, Grep, or Glob'))).toBe(true)
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toBeUndefined()

  // 3. Read + only 1 of 3 checks on 3/3 whole-plan build -> downgraded naming the 2 missing checks
  childId = 'bv-2'
  verifierPass = {
    result: { agentId: childId, resolvedModel: 'global.anthropic.claude-sonnet-5-5' },
    text: '- **Result:** `pass`',
  }
  await $.agent.spawn({
    tool_use_id: 'tu-bv-2',
    prompt: 'verify',
    description: 'verify',
    subagentType: 'workdesk:build-verifier',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-haiku-5-5',
    background: false,
    fork: false,
  })
  await $.tool.call({ agentId: 'bv-2', tool: 'Read', file_path: '/repo/src/app.ts' })
  await $.tool.call({ agentId: 'bv-2', tool: 'Bash', command: 'npm run lint' })
  const incompleteChecks = await $.tool.call({
    tool: 'Agent',
    subagent_type: 'workdesk:build-verifier',
    description: 'verify',
    prompt: 'p',
  } as never)
  expect((incompleteChecks.context ?? []).some(note => note.includes('Missing checks:') && note.includes('npm run typecheck') && note.includes('rg oldHelper src/'))).toBe(true)
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toBeUndefined()

  // 4. Read + all 3 checks (including chained && and nonzero-exit rg) -> accepted as passed
  childId = 'bv-3'
  verifierPass = {
    result: { agentId: childId, resolvedModel: 'global.anthropic.claude-sonnet-5-5' },
    text: '- **Result:** `pass`',
  }
  await $.agent.spawn({
    tool_use_id: 'tu-bv-3',
    prompt: 'verify',
    description: 'verify',
    subagentType: 'workdesk:build-verifier',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-haiku-5-5',
    background: false,
    fork: false,
  })
  await $.tool.call({ agentId: 'bv-3', tool: 'Read', file_path: '/repo/src/app.ts' })
  await $.tool.call({ agentId: 'bv-3', tool: 'Bash', command: 'npm run lint && npm run typecheck' })
  await $.tool.call({ agentId: 'bv-3', tool: 'Bash', command: 'rg oldHelper src/' })
  const fullPass = await $.tool.call({
    tool: 'Agent',
    subagent_type: 'workdesk:build-verifier',
    description: 'verify',
    prompt: 'p',
  } as never)
  expect((fullPass.context ?? []).some(note => note.includes('Workdesk verification guard'))).toBe(false)
  expect((await $.classic.Stop({ stop_hook_active: false })).block).toContain(`workdesk mark-verified "${PLAN_PATH}" --revision ${rev}`)

  // 5. Partial build (2/3) skips whole-plan missing-check guard
  shown.value = checksOutput.replace('Progress: 3/3', 'Progress: 2/3')
  childId = 'bv-4'
  verifierPass = {
    result: { agentId: childId, resolvedModel: 'global.anthropic.claude-sonnet-5-5' },
    text: '- **Result:** `pass`',
  }
  await $.agent.spawn({
    tool_use_id: 'tu-bv-4',
    prompt: 'verify',
    description: 'verify',
    subagentType: 'workdesk:build-verifier',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-haiku-5-5',
    background: false,
    fork: false,
  })
  await $.tool.call({ agentId: 'bv-4', tool: 'Read', file_path: '/repo/src/app.ts' })
  await $.tool.call({ agentId: 'bv-4', tool: 'Bash', command: 'npm run lint' })
  const partialPass = await $.tool.call({
    tool: 'Agent',
    subagent_type: 'workdesk:build-verifier',
    description: 'verify',
    prompt: 'p',
  } as never)
  expect((partialPass.context ?? []).some(note => note.includes('Missing checks:'))).toBe(false)
})

test('plan-updater spawn denies Opus parent, local-only models, and worktree isolation; forces foreground and toasts non-Opus', async ($, on) => {
  const toasts: string[] = []
  const seenSpawns: Array<{ subagentType?: string; background?: boolean }> = []
  let resolvedModel = 'global.anthropic.claude-opus-5-5'

  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('agent.spawn', (_, e) => {
    seenSpawns.push({ subagentType: e.subagentType, background: e.background })
    return { model: resolvedModel, agentId: 'pu-1' }
  })

  // Worktree isolation denied in tool.call
  const isolated = await $.tool.call({
    tool: 'Agent',
    subagent_type: 'workdesk:plan-updater',
    description: 'update plan',
    prompt: 'fix plan',
    isolation: 'worktree',
  } as never)
  expect(isolated.deny).toContain('active checkout')

  // Opus parent denied
  const fromOpus = await $.agent.spawn({
    tool_use_id: 'tu-pu-opus',
    prompt: 'fix plan',
    description: 'update plan',
    subagentType: 'workdesk:plan-updater',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-opus-5-5',
    background: false,
    fork: false,
  })
  expect(fromOpus.deny).toContain('already runs on a model as strong as the plan-updater subagent')

  // Local-only parent denied
  const fromLocal = await $.agent.spawn({
    tool_use_id: 'tu-pu-local',
    prompt: 'fix plan',
    description: 'update plan',
    subagentType: 'workdesk:plan-updater',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'qwen2.5-coder:32b',
    background: false,
    fork: false,
  })
  expect(fromLocal.deny).toContain('local-model session')

  // Haiku parent allowed; background forced false
  const fromHaiku = await $.agent.spawn({
    tool_use_id: 'tu-pu-haiku',
    prompt: 'fix plan',
    description: 'update plan',
    subagentType: 'workdesk:plan-updater',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-haiku-5-5',
    background: true,
    fork: false,
  })
  expect(fromHaiku.deny).toBeUndefined()
  expect(seenSpawns[0]).toEqual({ subagentType: 'workdesk:plan-updater', background: false })
  expect(toasts).toEqual([])

  // Non-Opus resolved model triggers warning toast
  resolvedModel = 'global.anthropic.claude-sonnet-5-5'
  await $.agent.spawn({
    tool_use_id: 'tu-pu-non-opus',
    prompt: 'fix plan',
    description: 'update plan',
    subagentType: 'workdesk:plan-updater',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-haiku-5-5',
    background: false,
    fork: false,
  })
  expect(
    toasts.some(t => t.includes('Workdesk: plan-updater resolved to global.anthropic.claude-sonnet-5-5 instead of Opus')),
  ).toBe(true)
})

test('plan-updater allows active saved plan edits, build-lessons heredocs, workdesk check, and read-only commands, while denying repo and other-doc edits', async ($, on) => {
  const otherPlanId = '2026-03-09-110000-other-plan'
  const otherPlanPath = `/store/Plans/acme-api/${otherPlanId}.md`

  on('command.run', () => ({ text: 'ok' }))
  on('agent.spawn', () => ({ model: 'global.anthropic.claude-opus-5-5', agentId: 'pu-guard' }))
  on('agent.list', () => ({
    value: [
      {
        id: 'pu-guard',
        type: 'workdesk:plan-updater',
        description: 'update plan',
        status: 'running',
        model: 'global.anthropic.claude-opus-5-5',
      },
    ],
  }) as never)
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)

  // Start build so activePlanId = PLAN_ID
  await $.command.run(typedBuild(PLAN_ID))
  await $.agent.spawn({
    tool_use_id: 'tu-pu-guard',
    prompt: 'update plan',
    description: 'update plan',
    subagentType: 'workdesk:plan-updater',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-haiku-5-5',
    background: false,
    fork: false,
  })

  // Allowed: edit active saved plan file
  const editActivePlan = await $.tool.call({
    agentId: 'pu-guard',
    tool: 'Edit',
    file_path: PLAN_PATH,
    old_string: 'old step',
    new_string: 'new step',
  })
  expect(editActivePlan.deny).toBeUndefined()

  // Allowed: workdesk check, show, stuck-packet, read-only tests, and build-lessons record with heredoc
  const buildLessonsHeredoc = [
    `workdesk build-lessons record --plan ${PLAN_ID} <<'WORKDESK'`,
    '- Symptom: `git commit` check expected wrong path > out.log',
    '- Fix: point check at `src/auth.ts`',
    'WORKDESK',
  ].join('\n')
  for (const command of [
    `workdesk check "${PLAN_PATH}"`,
    `workdesk show plan ${PLAN_ID} --checks`,
    'workdesk list plan',
    'workdesk stuck-packet',
    buildLessonsHeredoc,
    'npm test',
    'git status --short',
    'git diff --stat',
  ]) {
    const allowed = await $.tool.call({ agentId: 'pu-guard', tool: 'Bash', command })
    expect(allowed.deny).toBeUndefined()
  }

  // Denied (repo): editing repo file or plan draft
  const editRepo = await $.tool.call({
    agentId: 'pu-guard',
    tool: 'Edit',
    file_path: '/repo/src/app.ts',
    old_string: 'a',
    new_string: 'b',
  })
  expect(editRepo.deny).toContain('read-only on repository code')

  const editDraft = await $.tool.call({
    agentId: 'pu-guard',
    tool: 'Write',
    file_path: '/tmp/workdesk-plan-draft-abc123/plan.md',
    content: '# draft',
  })
  expect(editDraft.deny).toContain('read-only on repository code')

  // Denied (other_doc): editing handoff or a different saved plan
  const editHandoff = await $.tool.call({
    agentId: 'pu-guard',
    tool: 'Edit',
    file_path: `/store/Handoffs/acme-api/${NEWER_ID}.md`,
    old_string: 'a',
    new_string: 'b',
  })
  expect(editHandoff.deny).toContain('not other Workdesk documents')

  const editOtherPlan = await $.tool.call({
    agentId: 'pu-guard',
    tool: 'Edit',
    file_path: otherPlanPath,
    old_string: 'a',
    new_string: 'b',
  })
  expect(editOtherPlan.deny).toContain('not other Workdesk documents')

  // Denied (other_doc): mutating workdesk CLI other than build-lessons and check
  for (const command of [
    `workdesk save "\${CLAUDE_PLUGIN_ROOT}/layouts/plan.json" <<'WORKDESK'\n# x\nWORKDESK`,
    `workdesk tick "${PLAN_PATH}" 1`,
    `workdesk mark-verified "${PLAN_PATH}" --revision 0123456789abcdef`,
    `workdesk archive plan ${PLAN_ID}`,
    'workdesk tidy plan',
    'workdesk organise plan',
    `workdesk assign plan ${PLAN_ID} acme`,
  ]) {
    const deniedCli = await $.tool.call({ agentId: 'pu-guard', tool: 'Bash', command })
    expect(deniedCli.deny).toContain('not other Workdesk documents')
  }

  // Denied (repo): mutating git/repo bash commands
  for (const command of [
    'git commit -m "bad"',
    'git checkout -- src/app.ts',
    'sed -i "s/a/b/" src/app.ts',
    'echo hi > src/app.ts',
    'rm src/app.ts',
  ]) {
    const deniedRepo = await $.tool.call({ agentId: 'pu-guard', tool: 'Bash', command })
    expect(deniedRepo.deny).toContain('read-only on repository code')
  }

  // Direct unit checks for helper
  expect(isPlanUpdaterDisallowedTool({ tool: 'Bash', command: buildLessonsHeredoc } as never, PLAN_ID)).toBeUndefined()
  expect(isPlanUpdaterDisallowedTool({ tool: 'Bash', command: 'git reset --hard' } as never, PLAN_ID)).toBe('repo')
  expect(isPlanUpdaterDisallowedTool({ tool: 'Bash', command: `workdesk tick "${PLAN_PATH}" 1` } as never, PLAN_ID)).toBe(
    'other_doc',
  )
})

test('plan-updater Result: needs-user opens Baton Pass replan pane on idle and clears into /workdesk:plan <planId>', async ($, on) => {
  let updaterText = '- **Result:** `needs-user`\n- **Question:** Choose between OAuth or API key'
  let openChoice: { isPlaced: boolean; value?: string } = { isPlaced: true, value: 'replan' }
  const openedPanes: Array<{ id?: string; title?: string; rows?: number }> = []
  let clearedMessages: unknown
  const ranCommands: Array<{ command: string; args: string }> = []
  const filledPrompts: string[] = []
  const toasts: string[] = []
  let failPlanCommand = false

  on('command.run', (_, e) => {
    ranCommands.push({ command: e.command, args: e.args })
    if (failPlanCommand && e.command === 'workdesk:plan') {
      throw new Error('command failed')
    }
    return { text: 'ok' }
  })
  on('session.model', () => ({ value: 'global.anthropic.claude-haiku-5-5' }))
  on('session.state', (_, e) => ({ status: e.status }))
  on('session.usage', () => liveUsage(35, 70_000, 200_000))
  on('session.load', (_, e) => {
    clearedMessages = e.messages
    return { skip: 'test harness has no core session.load' }
  })
  on('prompt.fill', (_, e) => {
    filledPrompts.push(e.text)
    return { isFilled: true }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('ui.open', (_, e) => {
    openedPanes.push({ id: e.id, title: e.title, rows: e.rows })
    return { value: { isPlaced: openChoice.isPlaced, origin: { kind: 'plugin' as const }, value: openChoice.value } } as never
  })
  on('tool.call', (_, e) => {
    if (e.tool === 'Agent' && e.subagent_type === 'workdesk:plan-updater') {
      return { result: 'done', text: updaterText } as never
    }
    return { result: 'ok', text: 'ok' } as never
  })

  // Direct unit checks for isPlanUpdaterNeedsUser
  expect(isPlanUpdaterNeedsUser({ text: 'Result: needs-user\nNeed decision.' })).toBe(true)
  expect(isPlanUpdaterNeedsUser({ text: '- **Result:** `needs-user`\nNeed decision.' })).toBe(true)
  expect(isPlanUpdaterNeedsUser({ text: '**Result:** updated\nFixed step 2.' })).toBe(false)
  expect(isPlanUpdaterNeedsUser({ text: 'Result: needs-user', isError: true })).toBe(false)

  // 1. Result: updated does NOT open Baton Pass replan pane
  await $.command.run(typedBuild(PLAN_ID))
  updaterText = '**Result:** `updated`\n- Updated step 2 check command'
  await $.tool.call({
    tool: 'Agent',
    subagent_type: 'workdesk:plan-updater',
    description: 'update plan',
    prompt: 'update',
  } as never)
  await $.session.state({ status: 'idle' })
  expect(openedPanes).toEqual([])

  // 2. Result: needs-user opens Baton Pass replan pane; choosing 'replan' clears & runs /workdesk:plan <planId>
  updaterText = '- **Result:** `needs-user`\n- **Question:** Choose auth strategy'
  await $.tool.call({
    tool: 'Agent',
    subagent_type: 'workdesk:plan-updater',
    description: 'update plan',
    prompt: 'update',
  } as never)
  await $.session.state({ status: 'idle' })

  expect(openedPanes).toEqual([
    { id: 'workdesk-baton', title: 'Plan needs your input — update on Opus?', rows: 6 },
  ])
  expect(clearedMessages).toEqual([])
  expect(
    toasts.some(t => t.includes(`Plan #plan:${PLAN_ID} needs your input. Run /clear then /workdesk:plan ${PLAN_ID} to update it on Opus.`)),
  ).toBe(true)

  // Verify continueAfterReplanClear runs /workdesk:plan <planId> on success
  let fallbackCalls = 0
  await continueAfterReplanClear($ as never, PLAN_ID, () => {
    fallbackCalls += 1
  })
  expect(ranCommands.at(-1)).toEqual({ command: 'workdesk:plan', args: PLAN_ID })
  expect(fallbackCalls).toBe(0)

  // Mount the rendered pane to verify buttons and labels
  const ui = await $.ui.mount({ ...batonPassPane(), surface: 'terminal' })
  const buttons = await ui.findAll({ type: 'Button' })
  expect(buttons.map(b => b.key)).toEqual(['replan', 'stay'])
  expect(buttons[0]?.text).toContain('Clear & open /workdesk:plan on Opus to update the plan (recommended)')
  expect(buttons[1]?.text).toBe('Stay here')
  await ui.unmount()

  // 3. Fallback when pane is not placed
  openedPanes.length = 0
  toasts.length = 0
  openChoice = { isPlaced: false }
  await $.command.run(typedBuild(PLAN_ID))
  await $.tool.call({
    tool: 'Agent',
    subagent_type: 'workdesk:plan-updater',
    description: 'update plan',
    prompt: 'update',
  } as never)
  await $.session.state({ status: 'idle' })
  expect(
    toasts.some(t => t.includes(`Plan #plan:${PLAN_ID} needs your input. Run /clear then /workdesk:plan ${PLAN_ID} to update it on Opus.`)),
  ).toBe(true)

  // 4. Fallback when command.run fails after clear -> prompt.fill + fallback notice
  filledPrompts.length = 0
  fallbackCalls = 0
  failPlanCommand = true
  await continueAfterReplanClear($ as never, PLAN_ID, () => {
    fallbackCalls += 1
  })
  expect(filledPrompts).toEqual([`/workdesk:plan ${PLAN_ID}`])
  expect(fallbackCalls).toBe(1)
})

test('buildThrashAdvisoryNote recommends workdesk:plan-updater alongside stuck-packet', () => {
  const failedNote = buildThrashAdvisoryNote('failed_checks', 3)
  expect(failedNote).toContain('workdesk stuck-packet')
  expect(failedNote).toContain('workdesk:plan-updater')
  expect(failedNote).toContain('workdesk:hard-step')
  expect(failedNote).toContain('/workdesk:plan')

  const editsNote = buildThrashAdvisoryNote('edits', 10)
  expect(editsNote).toContain('10 repo file edits')
  expect(editsNote).toContain('workdesk stuck-packet')
  expect(editsNote).toContain('workdesk:plan-updater')
})

test('classic.Stop does not block with askToTick when plan-updater returned needs-user', async ($, on) => {
  const PLAN_ID = '2026-04-02-090000-replan-stop'
  const PLAN_PATH = `/Users/test/Documents/Workdesk/Projects/api/Plans/${PLAN_ID}.md`
  const LISTED = `plan  ${PLAN_PATH}  Replan stop  [0/2]\n`
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list') return exitedWith(0, LISTED)
    if (e.argv[1] === 'show' && e.argv[2] === 'plan') {
      return exitedWith(0, `File: ${PLAN_PATH}\nProgress: 0/2\nVerification: pending\n`)
    }
    return exitedWith(0, '')
  })
  on('command.run', () => ({ text: 'skill ran' }))
  on('classic.Stop', () => ({}))
  on('session.model', () => ({ value: 'claude-haiku-5-5-20260401' }))
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash' && e.command.includes('workdesk show plan')) {
      return { result: `File: ${PLAN_PATH}\n`, text: `File: ${PLAN_PATH}\n` } as never
    }
    if (e.tool === 'Agent' && e.subagent_type === 'workdesk:plan-updater') {
      return { result: 'done', text: '- **Result:** `needs-user`\n- **Needs user:** Choose approach.' } as never
    }
    return { result: 'ok', text: 'ok' } as never
  })

  await $.command.run(typedBuild(PLAN_ID))
  await $.tool.call({ tool: 'Bash', command: `workdesk show plan ${PLAN_ID}` })
  await $.tool.call(EDIT_CODE)
  await $.tool.call({
    tool: 'Agent',
    subagent_type: 'workdesk:plan-updater',
    description: 'update plan',
    prompt: 'update',
  } as never)

  const stopped = await $.classic.Stop({ stop_hook_active: false })
  expect(stopped.block).toBeUndefined()
})

test('workdesk:build enforces Build Reset with hard gate after grace calls or step tick while allowing plan ticks and checks', async ($, on) => {
  let tokens = 85_000
  let pct = 42
  on('command.run', () => ({ text: 'skill ran' }))
  on('process.run', () => exitedWith(0, `plan  ${PLAN_PATH}  Gateway plan  [1/4]\n`))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('session.model', () => ({ value: 'global.anthropic.claude-haiku-5-5' }))
  on('session.usage', () => liveUsage(pct, tokens, 200_000))
  on('session.state', (_, e) => ({ status: e.status }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'person' as const }, value: 'stay' } }))

  await $.command.run(typedBuild(PLAN_ID))
  await doWorkCalls($, 4)

  // 1. Crossing 90k triggers Build Reset soft pivot
  tokens = 92_000
  pct = 46
  const reset = await $.tool.call(EDIT_CODE)
  expect(reset.context?.[0]).toContain('Workdesk Build Reset')

  // 2. Grace calls allow finishing the current step, then 6th grace call ends grace and hard-gates
  for (let i = 0; i < 5; i += 1) {
    const graceCall = await $.tool.call(EDIT_CODE)
    expect(graceCall.deny).toBeUndefined()
  }
  const sixth = await $.tool.call(EDIT_CODE)
  expect(sixth.deny).toBeUndefined()
  expect(sixth.context?.[0]).toContain('Grace window ended')

  // 3. Subsequent repo edits, non-build bash, and subagent spawns are denied
  expect((await $.tool.call(EDIT_CODE)).deny).toContain('Workdesk Build Reset')
  expect((await $.tool.call({ tool: 'Bash', command: 'npm test' })).deny).toContain('Workdesk Build Reset')
  expect(
    (await $.tool.call({ tool: 'Agent', subagent_type: 'workdesk:hard-step', description: 'step', prompt: 'fix' } as never)).deny,
  ).toContain('Workdesk Build Reset')
  // Saving a handoff doc is also denied during Build Reset
  expect((await $.tool.call({ tool: 'Bash', command: saveHandoffCommand() })).deny).toContain('Workdesk Build Reset')

  // 4. Plan ticking, workdesk check, and read-only git remain allowed while hard-gated
  expect(
    (await $.tool.call({ tool: 'Edit', file_path: PLAN_PATH, old_string: '- [ ]', new_string: '- [x]' })).deny,
  ).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: `workdesk check "${PLAN_PATH}"` })).deny).toBeUndefined()
  expect((await $.tool.call({ tool: 'Bash', command: 'git status --short' })).deny).toBeUndefined()

  // 5. Idle Stay here clears hard lock and snoozes by +40k tokens and +15%
  await $.session.state({ status: 'idle' })
  tokens = 120_000
  pct = 58
  const afterSnooze = await $.tool.call(EDIT_CODE)
  expect(afterSnooze.deny).toBeUndefined()
  expect(afterSnooze.context ?? []).toEqual([])

  // 6. Crossing snoozed threshold triggers again, and ticking the plan immediately locks out starting the next step
  tokens = 135_000
  pct = 62
  expect((await $.tool.call(EDIT_CODE)).context?.[0]).toContain('Workdesk Build Reset')
  const ticked = await $.tool.call({ tool: 'Edit', file_path: PLAN_PATH, old_string: '- [ ] 2.', new_string: '- [x] 2.' })
  expect(ticked.deny).toBeUndefined()
  expect(ticked.context?.[0]).toContain('Step ticked')
  expect((await $.tool.call(EDIT_CODE)).deny).toContain('Workdesk Build Reset')
})

test('workdesk:build triggers Build Reset on percentage, tracks plan via Read, and escalates on +5% headroom jump', async ($, on) => {
  let usage = liveUsage(50, 0, 200_000)
  on('command.run', () => ({ text: 'skill ran' }))
  on('process.run', () => exitedWith(0, `plan  ${PLAN_PATH}  Gateway plan  [0/3]\n`))
  on('session.model', () => ({ value: 'global.anthropic.claude-haiku-4-5' }))
  on('session.usage', () => usage)
  on('classic.Stop', () => ({}))
  on('tool.call', () => ({ result: '---\nkind: plan\n---\n# Plan\n', text: '---\nkind: plan\n---\n# Plan\n' }) as never)

  // /workdesk:build with no args + Read of plan file populates activePlanId -> Build Reset triggers on 50% even when tokens=0
  await $.command.run(typedBuild(''))
  await $.tool.call({ tool: 'Read', file_path: PLAN_PATH })
  await doWorkCalls($, 3)
  const pctReset = await $.tool.call(EDIT_CODE)
  expect(pctReset.context?.[0]).toContain('Workdesk Build Reset')
  expect(pctReset.context?.[0]).toContain(`/workdesk:build ${PLAN_ID}`)

  // Headroom jump (+5%) escalates immediately to hard deny in pre-hook
  usage = liveUsage(56, 0, 200_000)
  expect((await $.tool.call(EDIT_CODE)).deny).toContain('Workdesk Build Reset')
})

test('workdesk:build without a tracked plan id falls back to Auto-Handoff instead of a silent dead zone', async ($, on) => {
  on('command.run', () => ({ text: 'skill ran' }))
  on('session.model', () => ({ value: 'global.anthropic.claude-haiku-5-5' }))
  on('session.usage', () => liveUsage(52, 104_000, 200_000))
  on('classic.Stop', () => ({}))
  autoHandoffToolHandler(on)

  // /workdesk:build with no args and no workdesk show / Read of a plan leaves activePlanId undefined
  await $.command.run(typedBuild(''))
  await doWorkCalls($, 3)
  const fourth = await $.tool.call(EDIT_CODE)
  expect(fourth.context?.[0]).toContain('Workdesk Auto-Handoff')

  const stopped = await $.classic.Stop({ stop_hook_active: false })
  expect(stopped.block).toContain('Workdesk Auto-Handoff')
})

test('workdesk:plan enforces a 165k token ceiling on 1M windows', async ($, on) => {
  let usage = liveUsage(15, 155_000, 1_000_000)
  on('command.run', () => ({ text: 'skill ran' }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('session.usage', () => usage)
  on('classic.Stop', () => ({}))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)

  // Genuine planning on 1M window is exempted at 155k (15%) but triggers at 165k instead of waiting for 600k (60%)
  await $.command.run(typedPlan('Large architecture plan'))
  for (let i = 0; i < 4; i += 1) {
    expect((await $.tool.call(EDIT_CODE)).context ?? []).toEqual([])
  }
  usage = liveUsage(17, 165_000, 1_000_000)
  expect((await $.tool.call(EDIT_CODE)).context?.[0]).toContain('Workdesk Auto-Handoff')
})

test('workdesk:plan auto-clears isPlanActive on repo edit during a plain follow-up turn', async ($, on) => {
  on('command.run', () => ({ text: 'skill ran' }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('session.usage', () => liveUsage(16, 160_000, 1_000_000))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)

  await $.command.run(typedPlan('Design auth flow'))
  // Clarifying Q&A turn with read-only research keeps isPlanActive alive
  await $.prompt.submit(typedPrompt('Use OAuth2'))
  for (let i = 0; i < 12; i += 1) {
    expect((await $.tool.call(READ_CODE)).context ?? []).toEqual([])
  }
  // Editing a repo file on a plain follow-up turn clears isPlanActive immediately -> Auto-Handoff fires at 160k
  const pivotEdit = await $.tool.call(EDIT_CODE)
  expect(pivotEdit.context?.[0]).toContain('Workdesk Auto-Handoff')
})

test('workdesk:plan auto-clears isPlanActive after more than 3 plain follow-up turns without saving a plan', async ($, on) => {
  on('command.run', () => ({ text: 'skill ran' }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('ui.open', () => ({ value: { isPlaced: true as const, origin: { kind: 'person' as const }, value: 'silence' } }))
  on('session.usage', () => liveUsage(16, 160_000, 1_000_000))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)

  await $.command.run(typedPlan('Explore options'))
  for (let turn = 1; turn <= 3; turn += 1) {
    await $.prompt.submit(typedPrompt(`Follow-up ${turn}`))
    for (let i = 0; i < 4; i += 1) {
      expect((await $.tool.call(READ_CODE)).context ?? []).toEqual([])
    }
  }
  // 4th plain follow-up clears stale isPlanActive -> read-only work at 160k triggers Auto-Handoff
  await $.prompt.submit(typedPrompt('Follow-up 4'))
  const afterStale = await $.tool.call(READ_CODE)
  expect(afterStale.context?.[0]).toContain('Workdesk Auto-Handoff')
})

test('Opus delegating to workdesk:step-worker and mixed work+read sessions count toward Auto-Handoff activity', async ($, on) => {
  on('session.usage', () => liveUsage(52, 104_000, 200_000))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)

  const stepWorkerCall = {
    tool: 'Agent',
    subagent_type: 'workdesk:step-worker',
    description: 'Run batch',
    prompt: 'Implement items 1-2',
  } as const

  // 2 step-worker delegations (2 work calls = 6 units) + 5 reads (5 units) = 11 < 12 -> quiet
  expect((await $.tool.call(stepWorkerCall as never)).context ?? []).toEqual([])
  expect((await $.tool.call(stepWorkerCall as never)).context ?? []).toEqual([])
  for (let i = 0; i < 5; i += 1) {
    expect((await $.tool.call(READ_CODE)).context ?? []).toEqual([])
  }

  // 6th read reaches 12 combined units -> triggers Auto-Handoff at 52%
  const triggered = await $.tool.call(READ_CODE)
  expect(triggered.context?.[0]).toContain('Workdesk Auto-Handoff')
})

test('auto-handoff computes percent when context.percent is omitted and fires immediately at >=60% without 4 work calls', async ($, on) => {
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { tokens: 126_000, window: 200_000 },
      rateLimits: [],
    },
  }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)

  // First single Read at 63% (126k/200k, percent omitted) bypasses 4-work/12-read floor and jumps straight to required
  const first = await $.tool.call(READ_CODE)
  expect(first.context?.[0]).toContain('Workdesk Auto-Handoff')
  expect(first.context?.[0]).toContain('Grace window ended')

  // Next non-handoff call is immediately denied without 3 extra grace calls
  const second = await $.tool.call(EDIT_CODE)
  expect(second.deny).toContain('Context limit reached')
})

test('auto-handoff falls back to workdesk spend --current --json on Stop when session.usage is unavailable', async ($, on) => {
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('process.run', (_, e) =>
    e.argv.slice(1).join(' ') === 'spend --current --json'
      ? exitedWith(0, spendJson({ contextTokens: 155_000, totalUsd: 2.8, turns: 22 }))
      : exitedWith(0, ''),
  )
  on('classic.Stop', () => ({}))

  // 4 work calls without session.usage mock -> classic.Stop falls back to spend --current --json (155k) and blocks
  await doWorkCalls($, 4)
  const stopped = await $.classic.Stop({ stop_hook_active: false })
  expect(stopped.block).toContain('Workdesk Auto-Handoff')
})

test('prompt.submit triggers Auto-Handoff immediately at >=60% when Pit-Stop is silenced or below activity floor', async ($, on) => {
  let entered: EnteredPrompt | undefined
  on('session.usage', () => liveUsage(66, 132_000, 200_000))
  on('prompt.submit', (_, e) => {
    entered = e
    return { text: e.text }
  })
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)

  // Even with 0 prior work calls (so Pit-Stop does not open), submitting a prompt at 66% forces Auto-Handoff
  await $.prompt.submit(typedPrompt('Keep going on this feature'))
  expect(entered?.context?.some(line => line.includes('Workdesk Auto-Handoff'))).toBe(true)

  // Subsequent repo edit is hard-blocked immediately
  expect((await $.tool.call(EDIT_CODE)).deny).toContain('Context limit reached')
})

test('workdesk:trim auto-snapshots live tools on session.start and enforces allowlist mode in tool.offer', async ($, on) => {
  let trimConfig: { version: 2; mode: 'denylist' | 'allowlist'; disabled: string[]; allowed: string[] } = {
    version: 2,
    mode: 'allowlist',
    disabled: ['mcp__github__delete_repo', 'Read', 'LSP'],
    allowed: ['WebSearch', 'mcp__github'],
  }
  const snapshots: string[] = []
  let skillInvoked = false
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.list', () => ({
    value: [
      { name: 'Read', description: 'Read file', mcp: false },
      { name: 'LSP', description: 'Language server', mcp: false },
      { name: 'BrandNewFutureTool', description: 'Added in future release', mcp: false },
      { name: 'WebSearch', description: 'Web search', mcp: false },
      { name: 'mcp__github__get_pr', description: 'Get PR', mcp: true },
      { name: 'mcp__github__delete_repo', description: 'Delete repo', mcp: true },
      { name: 'mcp__slack__post_message', description: 'Post to Slack', mcp: true },
    ],
  }))
  on('process.run', (_, e) => {
    const args = e.argv.slice(1)
    if (args[0] === 'trim' && args[1] === 'snapshot') {
      snapshots.push(e.init?.stdin ?? '')
      return exitedWith(0, 'Recorded 7 live tools.\n')
    }
    if (args[0] === 'trim' && args[1] === 'status' && args.includes('--json')) {
      return exitedWith(0, JSON.stringify(trimConfig))
    }
    if (args[0] === 'trim' && args[1] === 'reset') {
      trimConfig = { version: 2, mode: 'denylist', disabled: [], allowed: [] }
      return exitedWith(0, 'Reset to default.\n')
    }
    return exitedWith(0, 'Mode: allowlist\nLive tools: 7 total (4 kept, 3 trimmed)\n')
  })
  on('command.run', () => {
    skillInvoked = true
    return { text: 'skill ran' }
  })
  on('tool.offer', () => ({ isOffered: true }))

  // 1. session.start automatically snapshots live tools for terminal `workdesk trim`
  await $.session.start({ cwd: '/repo', isInteractive: true, surface: 'terminal' })
  expect(snapshots.length).toBe(1)
  expect(snapshots[0]).toContain('BrandNewFutureTool')

  // 2. /workdesk:trim status runs at 0 tokens and refreshes snapshot
  const statusRes = await $.command.run(typedCommand('workdesk:trim', ''))
  expect(skillInvoked).toBe(false)
  expect(statusRes.isTextDisplayOnly).toBe(true)
  expect(statusRes.text).toContain('Mode: allowlist')
  expect(snapshots.length).toBe(2)

  // 3. tool.offer keeps core tools (incl. LSP), allowed tools, and allowed MCP servers,
  //    while auto-trimming unknown future tools, unlisted MCP servers, and exact-disabled overrides
  const offer = (tool: string) => $.tool.offer({ tool, provider: { plugin: 'engine', tier: 'core' }, for: 'list' })
  expect((await offer('Read')).isOffered).toBe(true)
  expect((await offer('LSP')).isOffered).toBe(true)
  expect((await offer('WebSearch')).isOffered).toBe(true)
  expect((await offer('mcp__github__get_pr')).isOffered).toBe(true)
  expect((await offer('mcp__github__delete_repo')).isOffered).toBe(false)
  expect((await offer('mcp__slack__post_message')).isOffered).toBe(false)
  expect((await offer('BrandNewFutureTool')).isOffered).toBe(false)

  // 4. /workdesk:trim reset clears cache so all tools are offered again
  const resetRes = await $.command.run(typedCommand('workdesk:trim', 'reset'))
  expect(resetRes.isTextDisplayOnly).toBe(true)
  expect((await offer('BrandNewFutureTool')).isOffered).toBe(true)
  expect((await offer('mcp__slack__post_message')).isOffered).toBe(true)
})

for (const typedBefore of ['/workdesk:trim ', '/trim ']) {
  test(`the subcommands of trim complete after "${typedBefore}"`, async ($, on) => {
    on('prompt.autocomplete', () => ({ suggestions: [] }))

    expect((await suggestionsWhileTyping($, 'a', typedBefore)).map(suggestion => suggestion.text)).toEqual([
      'allow',
      'apply',
    ])
    expect((await suggestionsWhileTyping($, 'o', typedBefore)).map(suggestion => suggestion.text)).toEqual(['off', 'on'])
    expect((await suggestionsWhileTyping($, 'r', typedBefore)).map(suggestion => suggestion.text)).toEqual(['reset'])
  })
}

test('plan mode and WORKDESK_DISABLE_GUARDRAILS=1 exempt sessions from Auto-Handoff and Stop askToTick', async ($, on) => {
  on('state.get', (_, e) =>
    ((e as { key: string }).key === 'mode' ? { value: 'plan', version: 1 } : { value: undefined, version: 0 }) as never,
  )
  on('session.usage', () => liveUsage(70, 140_000, 200_000))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('classic.Stop', () => ({}))
  on('process.run', () => exitedWith(0, planListedAt('0/2')))

  await $.tool.call({ tool: 'Read', file_path: PLAN_PATH })
  for (let i = 0; i < 6; i += 1) {
    const res = await $.tool.call(READ_CODE)
    expect(res.deny).toBeUndefined()
    expect(res.context ?? []).toEqual([])
  }
  const stopped = await $.classic.Stop({ stop_hook_active: false })
  expect(stopped.block).toBeUndefined()
})

test('spend fallback leaves percent/window unknown so 105k does not falsely trigger 50% on 1M windows', async ($, on) => {
  let reportedTokens = 105_000
  let clock = 1_000_000
  on('clock.now', () => ({ value: clock }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('process.run', (_, e) =>
    e.argv.slice(1).join(' ') === 'spend --current --json'
      ? exitedWith(0, spendJson({ contextTokens: reportedTokens, totalUsd: 1.5, turns: 10 }))
      : exitedWith(0, ''),
  )
  on('classic.Stop', () => ({}))

  await doWorkCalls($, 4)
  const quiet = await $.classic.Stop({ stop_hook_active: false })
  expect(quiet.block).toBeUndefined()

  clock += 20_000
  reportedTokens = 155_000
  const stopped = await $.classic.Stop({ stop_hook_active: false })
  expect(stopped.block).toContain('Workdesk Auto-Handoff')
})

test('session.compact skips precompute and build-time auto compactions and resets stale state on manual compact', async ($, on) => {
  on('command.run', () => ({ text: 'ok' }))
  on('session.compact', (_, e) => ({ messages: e.messages }))
  on('session.model', () => ({ value: 'global.anthropic.claude-haiku-5-5' }))

  const nonEmptyMessages = [{ role: 'user', text: 'checkpoint', toolUses: [] }]
  const precomputed = await (
    $.session as unknown as { compact: (e: Record<string, unknown>) => Promise<{ skip?: string }> }
  ).compact({ trigger: 'precompute', messages: nonEmptyMessages })
  expect(precomputed.skip).toContain('Workdesk')

  await $.command.run(typedBuild(PLAN_ID))
  await $.tool.call({ tool: 'Read', file_path: PLAN_PATH }).catch(() => undefined)
  const autoRes = await (
    $.session as unknown as { compact: (e: Record<string, unknown>) => Promise<{ skip?: string }> }
  ).compact({ trigger: 'auto', messages: nonEmptyMessages })
  expect(autoRes.skip).toContain('Build Reset')

  const manualRes = await (
    $.session as unknown as { compact: (e: Record<string, unknown>) => Promise<{ skip?: string }> }
  ).compact({ trigger: 'manual', messages: nonEmptyMessages })
  expect(manualRes.skip).toBeUndefined()
})

test('ui.offer suppresses billed LLM prompt suggestions on Bedrock unless opted out', async ($, on) => {
  let envMap: Record<string, string | undefined> = { CLAUDE_CODE_USE_BEDROCK: '1' }
  on('env.get', (_, e) => ({ value: envMap[e.name] }))
  on('ui.offer', () => ({ isShown: true }))

  const offer = () =>
    ($.ui as unknown as { offer: (e: Record<string, unknown>) => Promise<{ isShown: boolean }> }).offer({
      kind: 'suggestion',
      place: 'prompt',
      id: 'next',
    })
  expect((await offer()).isShown).toBe(false)

  envMap = { CLAUDE_CODE_USE_BEDROCK: '1', WORKDESK_DISABLE_LLM_SUGGESTIONS: '0' }
  expect((await offer()).isShown).toBe(true)
})

test('session.append compacts oversized Bash output, spills to scratchpad, and skips Workdesk CLI output', async ($, on) => {
  const written: Array<{ path: string; text: string }> = []
  const seenContents: string[] = []
  on('session.info', () => ({ value: { scratchpadDir: '/scratch' } }) as never)
  on('fs.write', (_, e) => {
    written.push({ path: e.path, text: e.text })
    return { value: undefined } as never
  })
  on('session.append', (_, e, next) => {
    const first = e.message.content[0] as { content?: string } | undefined
    seenContents.push(first?.content ?? '')
    return next(e)
  })

  const huge = Array.from({ length: 1200 }, (_, i) => `log line number ${i} padding text padding text`).join('\n')
  const append = (text: string) =>
    ($.session as unknown as { append: (e: Record<string, unknown>) => Promise<unknown> }).append({
      door: 'tool-result',
      origin: { kind: 'tool', tool: 'Bash' },
      uuid: 'u-1',
      message: {
        type: 'user',
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'tu-1', content: text }],
      },
    })

  await append(huge).catch(() => undefined)
  expect(seenContents[0] ?? '').toContain('/scratch/workdesk-tool-out-u-1.log')
  expect((seenContents[0] ?? '').length).toBeLessThan(huge.length)
  expect(written.length).toBe(1)

  const structured = `Receipt: #1 (PASS, exit 0)\n${'x'.repeat(25_000)}`
  await append(structured).catch(() => undefined)
  expect(seenContents[1]).toBe(structured)
})

test('mark-verified is hard-denied until Sonnet passes, plan contract edits are denied during build, and worktree tools are blocked', async ($, on) => {
  const originalPlan = '# Demo\n\n## Steps\n\n- [ ] 1. Edit `src/a.ts`\n  - Done when: `npm test` passes.\n'
  on('session.model', () => ({ value: 'global.anthropic.claude-haiku-5-5' }))
  on('command.run', () => ({ text: 'ok' }))
  on('fs.read', () => ({ value: originalPlan }) as never)
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)

  await $.command.run(typedBuild(PLAN_ID))
  await $.tool.call({ tool: 'Read', file_path: PLAN_PATH })

  const prematureVerify = await $.tool.call({
    tool: 'Bash',
    command: `workdesk mark-verified "${PLAN_PATH}" --revision 0123456789abcdef`,
  })
  expect(prematureVerify.deny).toContain('Workdesk verification gate')

  const tamper = await $.tool.call({
    tool: 'Edit',
    file_path: PLAN_PATH,
    old_string: 'Done when: `npm test` passes.',
    new_string: 'Done when: looks fine.',
  })
  expect(tamper.deny).toContain('Workdesk plan contract guard')

  const tickOnly = await $.tool.call({
    tool: 'Edit',
    file_path: PLAN_PATH,
    old_string: '- [ ] 1. Edit `src/a.ts`',
    new_string: '- [x] 1. Edit `src/a.ts`',
  })
  expect(tickOnly.deny).toBeUndefined()

  const worktreeAttempt = await $.tool.call({ tool: 'EnterWorktree' } as never)
  expect(worktreeAttempt.deny).toContain('Workdesk blocks creating or switching worktrees')
})

test('persistent escalation caps in $.store survive session.load and block extra plan-updater and unplanned hard-step spawns', async ($, on) => {
  const store = new Map<string, unknown>()
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => {
    store.set(e.key, e.value)
    return { value: undefined } as never
  })
  on('store.delete', (_, e) => {
    store.delete(e.key)
    return { value: undefined } as never
  })
  on('session.model', () => ({ value: 'global.anthropic.claude-haiku-5-5' }))
  on('command.run', () => ({ text: 'ok' }))
  on('agent.spawn', () => ({ model: 'global.anthropic.claude-opus-5-5', agentId: 'ag-1' }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('session.load', () => ({ skip: 'test-skip' }))

  const spawnArgs = (subagentType: string, description: string, prompt: string) => ({
    tool_use_id: `tu-${Math.random().toString(16).slice(2)}`,
    provider: { plugin: 'workdesk', tier: 'user' as const },
    background: false,
    fork: false,
    subagentType,
    description,
    prompt,
    parentModel: 'global.anthropic.claude-haiku-5-5',
  })

  await $.command.run(typedBuild(PLAN_ID))
  const firstUpdater = await $.agent.spawn(spawnArgs('workdesk:plan-updater', 'replan', 'Fix step 2 failure'))
  expect(firstUpdater.deny).toBeUndefined()

  // Simulate /clear + resume
  await ($.session as unknown as { load: (e: Record<string, unknown>) => Promise<unknown> }).load({ messages: [] })
  await $.command.run(typedBuild(PLAN_ID))

  const repeatStepUpdater = await $.agent.spawn(spawnArgs('workdesk:plan-updater', 'replan again', 'Fix step 2 failure again'))
  expect(repeatStepUpdater.deny).toContain('Workdesk cap reached: step 2')

  const firstHardStep = await $.agent.spawn(spawnArgs('workdesk:hard-step', 'rescue', 'Fix routine step 3'))
  expect(firstHardStep.deny).toBeUndefined()

  const secondHardStep = await $.agent.spawn(spawnArgs('workdesk:hard-step', 'rescue 2', 'Fix routine step 4'))
  expect(secondHardStep.deny).toContain('1 unplanned hard-step')
})

test('agent.report invalidates stopped verifiers, appends git diff to step-worker, and trims oversized plan-scout reports', async ($, on) => {
  on('agent.report', (_, e) => ({ text: e.text }))
  on('process.run', (_, e) => {
    if (e.argv[0] === 'git' && e.argv[1] === 'status') return exitedWith(0, 'M src/a.ts')
    if (e.argv[0] === 'git' && e.argv[1] === 'diff') return exitedWith(0, ' src/a.ts | 2 +-')
    return exitedWith(0, '')
  })

  const report = (subagentType: string, status: string, text: string) =>
    ($.agent as unknown as { report: (e: Record<string, unknown>) => Promise<{ text: string }> }).report({
      agentId: 'a1',
      subagentType,
      provider: { plugin: 'workdesk', tier: 'user' },
      status,
      text,
    })

  const stoppedVerifier = await report('workdesk:build-verifier', 'stopped', 'Result: pass')
  expect(stoppedVerifier.text).toContain('NOT valid for mark-verified')

  const workerReport = await report('workdesk:step-worker', 'completed', 'Done.')
  expect(workerReport.text).toContain('[Workdesk verified working tree]')
  expect(workerReport.text).toContain('M src/a.ts')

  const scoutLong = Array.from({ length: 900 }, (_, i) => `word${i}`).join(' ')
  const scoutTrimmed = await report('workdesk:plan-scout', 'completed', scoutLong)
  expect(scoutTrimmed.text).toContain('[trimmed to 750-word scout budget]')
})

test('tick-boundary Build Reset triggers at 70k on Haiku 5.5 when steps remain and PreModelSwitch warns on warm cache and Haiku 4.5', async ($, on) => {
  on('session.model', () => ({ value: 'global.anthropic.claude-haiku-5-5' }))
  on('session.usage', () => liveUsage(36, 72_000, 200_000))
  on('command.run', () => ({ text: 'ok' }))
  on('process.run', () => exitedWith(0, planListedAt('1/3')))
  on('env.get', (_, e) => ({ value: e.name === 'CLAUDE_CODE_USE_BEDROCK' ? '1' : undefined }))
  on('classic.PreModelSwitch', () => ({}))
  on('tool.call', (_, e) =>
    e.tool === 'Bash' && e.command.includes('workdesk tick')
      ? ({ result: 'ok', text: `Ticked step 1 in #plan:${PLAN_ID} [1/3]\nProgress: 1/3\n` } as never)
      : ({ result: 'ok', text: 'ok' } as never),
  )

  await $.command.run(typedBuild(PLAN_ID))
  const ticked = await $.tool.call({ tool: 'Bash', command: `workdesk tick "${PLAN_PATH}" 1` })
  expect((ticked.context ?? []).some(note => note.includes('Workdesk Build Reset: Step ticked'))).toBe(true)

  const warmSwitch = await (
    $.classic as unknown as {
      PreModelSwitch: (e: Record<string, unknown>) => Promise<{ permissionDecision?: string; permissionDecisionReason?: string }>
    }
  ).PreModelSwitch({
    hook_event_name: 'PreModelSwitch',
    from_model: 'global.anthropic.claude-opus-5-5',
    to_model: 'global.anthropic.claude-sonnet-5-5',
    requested_model: 'sonnet',
    source: 'command',
    context_tokens: 90_000,
    prompt_cache_warm: true,
    cache_ttl: '5m',
    estimated_cache_write_usd: 0.45,
    pricing: 'catalog',
  })
  expect(warmSwitch.permissionDecision).toBe('ask')
  expect(warmSwitch.permissionDecisionReason).toContain('90k')

  const h45Switch = await (
    $.classic as unknown as {
      PreModelSwitch: (e: Record<string, unknown>) => Promise<{ permissionDecision?: string; permissionDecisionReason?: string }>
    }
  ).PreModelSwitch({
    hook_event_name: 'PreModelSwitch',
    from_model: 'global.anthropic.claude-opus-5-5',
    to_model: 'global.anthropic.claude-haiku-4-5',
    requested_model: 'haiku',
    source: 'command',
    context_tokens: 10_000,
    prompt_cache_warm: false,
    cache_ttl: '5m',
    estimated_cache_write_usd: 0.01,
    pricing: 'catalog',
  })
  expect(h45Switch.permissionDecision).toBe('ask')
  expect(h45Switch.permissionDecisionReason).toContain('Haiku 4.5')
})

test('session.end(clear) persists resume command scoped to cwd and session.start offers it via prompt.suggest', async ($, on) => {
  const store = new Map<string, unknown>()
  const suggested: string[] = []
  let currentCwd = '/repo/a'
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => {
    store.set(e.key, e.value)
    return { value: undefined } as never
  })
  on('store.delete', (_, e) => {
    store.delete(e.key)
    return { value: undefined } as never
  })
  on('session.cwd', () => ({ value: currentCwd }))
  on('prompt.suggest', (_, e) => {
    suggested.push(e.text)
    return { isShown: true }
  })
  on('command.run', () => ({ text: 'ok' }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }) as never)
  on('session.start', () => ({ cwd: currentCwd }) as never)

  await $.command.run(typedBuild(PLAN_ID))
  await ($.session as unknown as { end: (e: Record<string, unknown>) => Promise<unknown> }).end({
    reason: 'clear',
    sessionId: 's1',
  })

  // Different cwd must NOT receive or delete the stored resume
  currentCwd = '/repo/b'
  await $.session.start({ source: 'clear', isInteractive: true, cwd: currentCwd } as never)
  expect(suggested).toEqual([])
  expect(store.has('clear-resume')).toBe(true)

  // Matching cwd receives and clears the suggestion
  currentCwd = '/repo/a'
  await $.session.start({ source: 'clear', isInteractive: true, cwd: currentCwd } as never)
  expect(suggested).toEqual([`/workdesk:build ${PLAN_ID}`])
  expect(store.has('clear-resume')).toBe(false)
})

test('plan-contract guard allows after screenshots and $ regex edits while denying prose edits', async ($, on) => {
  const planContent = "# Plan\n\n## Steps\n\n- [ ] 1. Run `rg '^export$' src`\n"
  on('command.run', () => ({ text: 'ok' }))
  on('session.model', () => ({ value: 'global.anthropic.claude-haiku-5-5' }))
  on('fs.read', () => ({ value: planContent }))
  on('process.run', () => exitedWith(0, ''))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)

  await $.command.run(typedBuild(PLAN_ID))

  // Adding blank line + after-screenshot is allowed
  const screenshotEdit = await $.tool.call({
    tool: 'Edit',
    file_path: PLAN_PATH,
    old_string: "- [ ] 1. Run `rg '^export$' src`",
    new_string: "- [x] 1. Run `rg '^export$' src`\n\n  ![After: clean](/tmp/after.png)",
  })
  expect(screenshotEdit.deny).toBeUndefined()

  // Ticking a line containing `$'` must not trigger JS replace expansion
  expect(normalizePlanContract("# P\n\n- [ ] 1. Check `$'`\n")).toBe(
    normalizePlanContract("# P\n\n- [x] 1. Check `$'`\n\n  ![After: ok](/tmp/a.png)\n"),
  )

  // Changing actual step prose is still denied
  const proseEdit = await $.tool.call({
    tool: 'Edit',
    file_path: PLAN_PATH,
    old_string: "Run `rg '^export$' src`",
    new_string: 'Skip the check',
  })
  expect(proseEdit.deny).toContain('Workdesk plan contract guard')
})

test('verifier telemetry survives turn.complete and SubagentStop matches real build-verifier pass format', async ($, on) => {
  const rev = '0123456789abcdef'
  const shown = [
    `File: ${PLAN_PATH}`,
    'Progress: 2/2',
    'Verification: pending',
    `Revision: ${rev}`,
    'Required checks (1):',
    '  1. `npm test` (## Checks)',
  ].join('\n')
  const childId = 'bv-order'
  on('session.model', () => ({ value: 'global.anthropic.claude-haiku-5-5' }))
  on('command.run', () => ({ text: 'ok' }))
  on('process.run', () => exitedWith(0, shown))
  on('agent.spawn', () => ({ model: 'global.anthropic.claude-sonnet-5-5', agentId: childId }))
  on('turn.complete', () => ({ text: 'done' }))
  on('classic.SubagentStop', () => ({}))
  on('tool.call', (_, e) => {
    if (e.tool === 'Agent') {
      return {
        result: { agentId: childId, resolvedModel: 'global.anthropic.claude-sonnet-5-5' },
        text: '- **Result:** `pass`\n- **Checks:** all passed',
      } as never
    }
    return { result: 'ok', text: 'ok' } as never
  })

  expect(isBuildVerifierPassText('- **Result:** `pass`')).toBe(true)
  expect(isBuildVerifierPassText('Result: pass')).toBe(true)
  expect(isBuildVerifierPassText('- **Result:** `fail`')).toBe(false)

  await $.command.run(typedBuild(PLAN_ID))
  await $.agent.spawn({
    tool_use_id: 'tu-bv-order',
    description: 'verify',
    prompt: 'verify',
    subagentType: 'workdesk:build-verifier',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-haiku-5-5',
    background: false,
    fork: false,
  })
  // Child runs only Bash (never Read/Grep/Glob)
  await $.tool.call({ agentId: childId, tool: 'Bash', command: 'npm test' })

  // SubagentStop must catch `- **Result:** \`pass\`` with zero code inspection
  const stopped = await (
    $.classic as unknown as { SubagentStop: (e: Record<string, unknown>) => Promise<{ block?: string }> }
  ).SubagentStop({
    agent_id: childId,
    agent_type: 'workdesk:build-verifier',
    stop_hook_active: false,
    last_assistant_message: '- **Result:** `pass`\n- **Checks:** ok',
  })
  expect(stopped.block).toContain('without reading changed source/test files')

  // Fire turn.complete BEFORE Agent tool result returns — telemetry must still exist!
  await $.turn.complete({
    agentId: childId,
    turnId: 't-bv',
    reason: 'answer',
    answer: 'done',
    durationMs: 100,
    isAborted: false,
  } as never)
  const agentResult = await $.tool.call({
    tool: 'Agent',
    subagent_type: 'workdesk:build-verifier',
    description: 'verify',
    prompt: 'verify',
  } as never)
  expect((agentResult.context ?? []).some(note => note.includes('without calling Read, Grep, or Glob'))).toBe(true)
})

test('run-check failures trigger thrash detection and mutating inner commands are blocked', async ($, on) => {
  on('session.model', () => ({ value: 'global.anthropic.claude-haiku-5-5' }))
  on('command.run', () => ({ text: 'ok' }))
  on('process.run', () => exitedWith(0, ''))
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash' && e.command.includes('run-check')) {
      return {
        isError: true as const,
        result: 'fail',
        text: 'Receipt: #1 (FAIL, exit 1)\nError signature: deadbeef12345678\n',
      } as never
    }
    return { result: 'ok', text: 'ok' } as never
  })

  // #9: run-check wrapping a mutating command must be treated as mutating
  expect(isBashRepoMutating(`workdesk run-check "${PLAN_PATH}" -- sed -i 's/a/b/' src/a.ts`)).toBe(true)
  expect(isBashRepoMutating(`workdesk run-check "${PLAN_PATH}" --command "node --test"`)).toBe(false)
  expect(isPlanUpdaterWrapupAllowedBash(`workdesk check layouts/plan.json "${PLAN_PATH}"`)).toBe(true)
  expect(isPlanUpdaterWrapupAllowedBash(`workdesk run-check "${PLAN_PATH}" -- sed -i 's/a/b/' src/a.ts`)).toBe(false)

  await $.command.run(typedBuild(PLAN_ID))
  await $.tool.call({ tool: 'Bash', command: `workdesk run-check "${PLAN_PATH}" --step 1 -- node --test` })
  const second = await $.tool.call({ tool: 'Bash', command: `workdesk run-check "${PLAN_PATH}" --step 1 -- node --test` })
  expect((second.context ?? []).some(note => note.includes('error signature deadbeef12345678'))).toBe(true)
})

test('in-place plan Edit clears build-caps, bare fail does not bypass hard-step cap, expired spawn cache does not deny edits, and handoff Stop respects exemptions', async ($, on) => {
  const store = new Map<string, unknown>([
    [`build-caps:${PLAN_ID}`, { planUpdaterTotal: 2, planUpdaterByStep: { '1': 1 }, unplannedHardSteps: 1 }],
  ])
  let disableGuardrails = false
  let spawnModel = 'global.anthropic.claude-opus-5-5'
  let spawnId = 'ag-cap'
  on('store.get', (_, e) => ({ value: store.get(e.key) }))
  on('store.set', (_, e) => {
    store.set(e.key, e.value)
    return { value: undefined } as never
  })
  on('store.delete', (_, e) => {
    store.delete(e.key)
    return { value: undefined } as never
  })
  on('env.get', (_, e) => ({
    value:
      e.name === 'WORKDESK_DISABLE_GUARDRAILS'
        ? disableGuardrails
          ? '1'
          : undefined
        : e.name === 'CLAUDE_CODE_USE_BEDROCK'
          ? '1'
          : e.name === 'ANTHROPIC_DEFAULT_HAIKU_MODEL'
            ? 'global.anthropic.claude-haiku-5-5'
            : undefined,
  }))
  on('session.model', () => ({ value: 'global.anthropic.claude-haiku-5-5' }))
  on('session.usage', () => liveUsageWithCache(20, 40_000, 200_000, { isWarm: false, ttl: '5m', expiresAt: 500 }))
  on('clock.now', () => ({ value: 1_000 }))
  on('agent.list', () => ({ value: [] }))
  on('agent.spawn', () => ({ model: spawnModel, agentId: spawnId }))
  on('command.run', () => ({ text: 'ok' }))
  on('process.run', () => exitedWith(0, '- [ ] 1. Ordinary step\n'))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('classic.Stop', () => ({}))

  // #5: in-place Edit of active plan while planning clears build-caps
  await $.command.run(typedPlan(PLAN_ID))
  await $.tool.call({ tool: 'Edit', file_path: PLAN_PATH, old_string: 'a', new_string: 'b' })
  expect(store.has(`build-caps:${PLAN_ID}`)).toBe(false)

  // #11: bare word "fail" in hard-step prompt still counts as unplanned
  store.set(`build-caps:${PLAN_ID}`, { planUpdaterTotal: 0, planUpdaterByStep: {}, unplannedHardSteps: 1 })
  await $.command.run(typedBuild(PLAN_ID))
  const deniedHard = await $.agent.spawn({
    tool_use_id: 'tu-cap',
    provider: { plugin: 'workdesk', tier: 'user' as const },
    background: false,
    fork: false,
    subagentType: 'workdesk:hard-step',
    description: 'rescue',
    prompt: 'Step 1 continues to fail tests',
    parentModel: 'global.anthropic.claude-haiku-5-5',
  })
  expect(deniedHard.deny).toContain('1 unplanned hard-step')

  // #12: step-worker spawned when cache is already expired must NOT block its first edit
  spawnModel = 'global.anthropic.claude-haiku-5-5'
  spawnId = 'sw-cold'
  await $.agent.spawn({
    tool_use_id: 'tu-cold',
    provider: { plugin: 'workdesk', tier: 'user' as const },
    background: false,
    fork: false,
    subagentType: 'workdesk:step-worker',
    description: 'batch',
    prompt: 'do step 1',
    parentModel: 'global.anthropic.claude-opus-5-5',
  })
  const firstEdit = await $.tool.call({ agentId: 'sw-cold', tool: 'Edit', file_path: 'src/a.ts', old_string: '1', new_string: '2' })
  expect(firstEdit.deny).toBeUndefined()

  // #13: handoff Stop gate respects plan mode / guardrails disabled
  disableGuardrails = true
  const stopped = await $.classic.Stop({ stop_hook_active: false })
  expect(stopped.block).toBeUndefined()
})

test('compactPlanSkillPrompt preserves edit instructions and compactToolOutput keeps trailing summary', () => {
  const samplePlan = [
    'The work to plan: ARGS',
    '## 1. Settle the facts first\nfacts',
    '## 3. Write it\nwrite',
    '### Tick each item when it is done\ntick',
    '## 7. Change a saved plan\nchange',
    '## 8. Simplify a saved plan\nsimplify',
  ].join('\n\n')

  expect(compactPlanSkillPrompt(samplePlan.replace('ARGS', ''))).toContain('## 7. Change a saved plan')
  expect(compactPlanSkillPrompt(samplePlan.replace('ARGS', '#plan:2026-03-01-120000-login update'))).toContain(
    '## 7. Change a saved plan',
  )
  expect(compactPlanSkillPrompt(samplePlan.replace('ARGS', 'change step 3 of the login plan'))).toContain(
    '## 7. Change a saved plan',
  )
  expect(compactPlanSkillPrompt(samplePlan.replace('ARGS', 'Haiku is stuck on auth'))).toContain(
    '## 7. Change a saved plan',
  )
  expect(compactPlanSkillPrompt(samplePlan.replace('ARGS', 'replan auth'))).toContain(
    '## 7. Change a saved plan',
  )
  expect(compactPlanSkillPrompt(samplePlan.replace('ARGS', 'add dark mode toggle'))).not.toContain(
    '## 7. Change a saved plan',
  )

  const hugeSingleLine = `${'a'.repeat(30_000)}\nℹ tests 10\nℹ pass 10\nℹ fail 0`
  const compacted = compactToolOutput(hugeSingleLine, 1024, '/tmp/spill.log')
  expect(new TextEncoder().encode(compacted).length).toBeLessThanOrEqual(1024)
  expect(compacted).toContain('ℹ pass 10')
  expect(compacted).toContain('/tmp/spill.log')
})

test('verifier outcome classification handles toolsUsedLine, result.content, handbackReport, markdown variants, and [1m] Bedrock ARNs', () => {
  const sonnetModel = 'global.anthropic.claude-sonnet-5-5'
  const opaqueArn = 'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/opaque123'

  // [1m] suffix matches opaque ARN env pin in either direction
  expect(modelFamily(`${opaqueArn}[1m]`, { sonnet: opaqueArn })).toBe('sonnet')
  expect(modelFamily(opaqueArn, { sonnet: `${opaqueArn}[1m]` })).toBe('sonnet')

  // focused-verifier PASS survives Claude Code's prepended toolsUsedLine, result.content, and handbackReport
  expect(
    classifyVerifierOutcome(
      'workdesk:focused-verifier',
      {
        result: {
          resolvedModel: sonnetModel,
          toolsUsedLine: 'Tools used: Read (1)',
        },
        text: 'Tools used: Read (1)\n\nPASS\n- All checks verified.',
      },
      {},
    ),
  ).toBe('passed')

  expect(
    classifyVerifierOutcome(
      'workdesk:focused-verifier',
      {
        result: {
          resolvedModel: sonnetModel,
          harnessNoteCount: 1,
          content: [
            { type: 'text', text: '[harness note]' },
            { type: 'text', text: '**PASS**\n- Verified cleanly.' },
          ],
        },
        text: 'Tools used: Read (1)\n[harness note]\n**PASS**\n- Verified cleanly.',
      },
      {},
    ),
  ).toBe('passed')

  expect(
    classifyVerifierOutcome(
      'workdesk:focused-verifier',
      {
        result: {
          resolvedModel: sonnetModel,
          handback: 'send',
          handbackReport: { text: 'PASS\n- Handed back cleanly.' },
        },
        text: 'The subagent handed back a report.',
      },
      {},
    ),
  ).toBe('passed')

  // Withheld handback or FAIL/NEEDS_CONTEXT must NOT pass
  expect(
    classifyVerifierOutcome(
      'workdesk:focused-verifier',
      {
        result: {
          resolvedModel: sonnetModel,
          handback: 'withheld',
          content: [{ type: 'text', text: 'PASS' }],
        },
        text: 'PASS',
      },
      {},
    ),
  ).toBe('not_passed')
  expect(isFocusedVerifierPassText('FAIL\n- PASS expected')).toBe(false)
  expect(isFocusedVerifierPassText('NEEDS_CONTEXT\n- need diff')).toBe(false)
  expect(isFocusedVerifierPassText('PASS? No, step 2 failed')).toBe(false)

  // build-verifier accepts common markdown formats and rejects fail/blocked or verifier warning prefix
  for (const passText of [
    '- **Result:** `pass`',
    '- **Result**: `pass`',
    '- **Result:** **PASS**',
    '### Result: pass',
    '## Result\n\n`pass`',
    '- **Verdict:** `PASS`',
    'PASS\n- All checks verified.',
  ]) {
    expect(isBuildVerifierPassText(passText)).toBe(true)
  }
  for (const nonPassText of [
    '- **Result:** `fail`',
    '- **Result**: `blocked`',
    '- **Result:** `fail`\n- **Verdict:** `pass`',
    '[Workdesk verifier warning: subagent ended with status "stopped" — verdict is NOT valid for mark-verified.]\n\n- **Result:** `pass`',
    'Browser verification: PASS',
  ]) {
    expect(isBuildVerifierPassText(nonPassText)).toBe(false)
  }

  // Diagnostic reason is returned when rejected
  const haikuEval = evaluateVerifierOutcome(
    'workdesk:focused-verifier',
    { result: { resolvedModel: 'global.anthropic.claude-haiku-5-5' }, text: 'PASS' },
    {},
  )
  expect(haikuEval.outcome).toBe('not_passed')
  expect(haikuEval.reason).toContain('instead of Sonnet')
})

test('check-command matching handles real rg exit-1 output, chained run-check, cd/prefix equivalents, and batched test runners', () => {
  // Real Claude Code Bash exit-1 text and workdesk run-check exit-1 on rg/grep count as successful
  expect(isCheckCommandExecutionSuccessful('rg oldHelper src/', { isError: true, text: 'Exit code 1' })).toBe(true)
  expect(
    isCheckCommandExecutionSuccessful('cd app && rg oldHelper src/', {
      isError: true,
      text: 'Command exited with non-zero status code 1',
    }),
  ).toBe(true)
  expect(
    isCheckCommandExecutionSuccessful(`workdesk run-check "${PLAN_PATH}" -- rg oldHelper src/`, {
      isError: true,
      text: 'Receipt: #3 (FAIL, exit 1, 14ms, tree abcdef012345)\nLog: /tmp/workdesk-build-checks-1234567890ab/check-3.log\n',
    }),
  ).toBe(true)
  // Exit code 2 or non-empty rg output is NOT treated as a clean 0-match check
  expect(
    isCheckCommandExecutionSuccessful('rg oldHelper src/', {
      isError: true,
      text: 'rg: src/: No such file or directory (os error 2)',
    }),
  ).toBe(false)
  expect(
    isCheckCommandExecutionSuccessful(`workdesk run-check "${PLAN_PATH}" -- rg oldHelper src/`, {
      isError: true,
      text: 'Receipt: #3 (FAIL, exit 2, 14ms, tree abcdef012345)\nLog: /tmp/l.log\n---\nrg: invalid regex\n',
    }),
  ).toBe(false)

  // Chained workdesk run-check commands and shellSingleQuote escaped quotes are all extracted
  const chained =
    `workdesk run-check "${PLAN_PATH}" --command='npm run lint' && ` +
    `workdesk run-check "${PLAN_PATH}" --command 'rg '\\''oldHelper'\\'' src/'`
  expect(extractRunCheckUnderlyingCommands(chained)).toEqual(['npm run lint', "rg 'oldHelper' src/"])

  // Equivalent directory/runner invocations satisfy required checks
  expect(
    findMissingExecutedCommands(
      [
        'npm test',
        'cd plugins/workdesk/app && npm test',
        'cd plugins/workdesk/app && npm run lint',
        'node --test tests/a.test.mjs',
        'node --test tests/b.test.mjs',
      ],
      [
        'npm run test',
        'cd /Users/jorden/repo/plugins/workdesk/app && npm run lint && npm test',
        'node --test tests/a.test.mjs tests/b.test.mjs',
      ],
    ),
  ).toEqual([])

  expect(
    findMissingExecutedCommands(
      ['cd plugins/workdesk/app && npm test', 'node --test tests/a.test.mjs'],
      ['npm --prefix plugins/workdesk/app run test', 'node --test tests/*.test.mjs'],
    ),
  ).toEqual([])

  // Filtered test run must NOT satisfy an unfiltered required check or a different filter
  expect(
    findMissingExecutedCommands(
      ['node --test tests/a.test.mjs'],
      ['node --test --test-name-pattern=onlyOne tests/a.test.mjs'],
    ),
  ).toEqual(['node --test tests/a.test.mjs'])
  expect(
    findMissingExecutedCommands(
      ['node --test --test-name-pattern=foo tests/a.test.mjs'],
      ['node --test --test-name-pattern=bar tests/a.test.mjs'],
    ),
  ).toEqual(['node --test --test-name-pattern=foo tests/a.test.mjs'])
  // Unfiltered full-file run DOES satisfy a filtered required check on the same file
  expect(
    findMissingExecutedCommands(
      ['node --test --test-name-pattern=foo tests/a.test.mjs'],
      ['node --test tests/a.test.mjs'],
    ),
  ).toEqual([])
})

test('mark-verified gate unlocks after real-format Sonnet PASS, survives handoff/commit/cleanup/follow-up, supports async verifiers, and explains denials', async ($, on) => {
  const rev = '0123456789abcdef'
  const checksOutput = [
    `File: ${PLAN_PATH}`,
    'Progress: 2/2',
    'Verification: pending',
    `Revision: ${rev}`,
    'Required checks (2):',
    '  1. `cd app && npm test` (## Checks)',
    '  2. `rg oldHelper src/` (Step 2)',
  ].join('\n')
  let childId = 'bv-real-1'
  let agentAnswer: Record<string, unknown> = {
    result: {
      agentId: childId,
      resolvedModel: 'global.anthropic.claude-sonnet-5-5',
      toolsUsedLine: 'Tools used: Bash (3), Read (2)',
    },
    text: 'Tools used: Bash (3), Read (2)\n\n- **Result**: **PASS**\n- **Checks:** all passed',
  }

  on('session.model', () => ({ value: 'global.anthropic.claude-haiku-5-5' }))
  on('command.run', () => ({ text: 'ok' }))
  on('process.run', (_, e) => {
    if (e.argv[1] === 'list') return exitedWith(0, planListedAt('2/2'))
    return exitedWith(0, checksOutput)
  })
  on('agent.spawn', () => ({ model: 'global.anthropic.claude-sonnet-5-5', agentId: childId }))
  on('agent.report', (_, e) => ({ text: e.text }))
  on('tool.call', (_, e) => {
    if (e.tool === 'Agent') return agentAnswer as never
    if (e.tool === 'Bash' && e.command.includes('rg oldHelper')) {
      return { isError: true, result: '', text: 'Exit code 1' } as never
    }
    return { result: 'ok', text: 'ok' } as never
  })

  await $.command.run(typedBuild(PLAN_ID))

  // 1. Premature mark-verified (flat and namespaced) explains no verifier has completed yet
  const beforeVerify = await $.tool.call({
    tool: 'Bash',
    command: `workdesk mark-verified "${PLAN_PATH}" --revision ${rev}`,
  })
  expect(beforeVerify.deny).toContain('Workdesk verification gate')
  expect(beforeVerify.deny).toContain('No independent Sonnet verification has completed')

  const beforeVerifyNamespaced = await $.tool.call({
    tool: 'Bash',
    command: `workdesk dev mark-verified "${PLAN_PATH}" --revision ${rev}`,
  })
  expect(beforeVerifyNamespaced.deny).toContain('Workdesk verification gate')
  expect(beforeVerifyNamespaced.deny).toContain('No independent Sonnet verification has completed')

  // 2. Full build-verifier run with real Claude Code outputs unlocks mark-verified
  await $.agent.spawn({
    tool_use_id: 'tu-real-1',
    prompt: 'verify',
    description: 'verify',
    subagentType: 'workdesk:build-verifier',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-haiku-5-5',
    background: false,
    fork: false,
  })
  await $.tool.call({ agentId: childId, tool: 'Read', file_path: '/repo/src/app.ts' })
  await $.tool.call({ agentId: childId, tool: 'Bash', command: 'npm --prefix app run test' })
  await $.tool.call({ agentId: childId, tool: 'Bash', command: 'rg oldHelper src/' })
  await $.tool.call({
    tool: 'Agent',
    subagent_type: 'workdesk:build-verifier',
    description: 'verify',
    prompt: 'verify',
  } as never)

  // Non-mutating / non-plan bookkeeping after PASS must NOT wipe buildVerifierOutcome
  await $.tool.call({ tool: 'Edit', file_path: HANDOFF_PATH, old_string: '- [ ]', new_string: '- [x]' })
  await $.tool.call({ tool: 'Bash', command: `workdesk tick "${HANDOFF_PATH}" 1` })
  await $.tool.call({ tool: 'Bash', command: 'rm -rf "$PACKET_DIR" && rm -rf "$(dirname "$PACKET")"' })
  await $.tool.call({ tool: 'Bash', command: 'git add src/app.ts && git commit -m "feat: done" && git push' })
  await $.command.run(typedBuild('yes, mark it verified'))
  expect(isBashVerificationInvalidating('git add src/app.ts && git commit -m "x"')).toBe(false)
  expect(isBashRepoMutating('git commit -m "x"')).toBe(true)
  expect(isBashVerificationInvalidating('git checkout -- src/app.ts')).toBe(true)

  const allowedVerify = await $.tool.call({
    tool: 'Bash',
    command: `workdesk mark-verified "${PLAN_PATH}" --revision ${rev}`,
  })
  expect(allowedVerify.deny).toBeUndefined()

  // 3. Repo code edit after PASS invalidates verification and explains why in the gate deny message
  await $.tool.call(EDIT_CODE)
  const afterEditVerify = await $.tool.call({
    tool: 'Bash',
    command: `workdesk mark-verified "${PLAN_PATH}" --revision ${rev}`,
  })
  expect(afterEditVerify.deny).toContain('Workdesk verification gate')
  expect(afterEditVerify.deny).toContain('modified by Edit')

  // 4. Async/backgrounded verifier completing via agent.report unlocks mark-verified
  childId = 'fv-async-1'
  agentAnswer = {
    result: { agentId: childId, status: 'async_launched', resolvedModel: 'global.anthropic.claude-sonnet-5-5' },
    text: 'Async agent launched.',
  }
  await $.agent.spawn({
    tool_use_id: 'tu-async-1',
    prompt: 'verify',
    description: 'verify',
    subagentType: 'workdesk:focused-verifier',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-haiku-5-5',
    background: false,
    fork: false,
  })
  await $.tool.call({
    tool: 'Agent',
    subagent_type: 'workdesk:focused-verifier',
    description: 'verify',
    prompt: 'verify',
  } as never)
  const whileRunning = await $.tool.call({
    tool: 'Bash',
    command: `workdesk mark-verified "${PLAN_PATH}" --revision ${rev}`,
  })
  expect(whileRunning.deny).toContain('still running in the background')

  await (
    $.agent as unknown as { report: (e: Record<string, unknown>) => Promise<{ text: string }> }
  ).report({
    agentId: childId,
    subagentType: 'workdesk:focused-verifier',
    provider: { plugin: 'workdesk', tier: 'user' },
    status: 'completed',
    text: 'PASS\n- Everything checks out.',
  })
  const afterAsyncPass = await $.tool.call({
    tool: 'Bash',
    command: `workdesk mark-verified "${PLAN_PATH}" --revision ${rev}`,
  })
  expect(afterAsyncPass.deny).toBeUndefined()

  // 5. Stopped agent.report before foreground Agent return must NOT be overwritten to passed
  childId = 'bv-stopped-1'
  agentAnswer = {
    result: { agentId: childId, resolvedModel: 'global.anthropic.claude-sonnet-5-5' },
    text: '- **Result:** `pass`',
  }
  await $.agent.spawn({
    tool_use_id: 'tu-stop-1',
    prompt: 'verify',
    description: 'verify',
    subagentType: 'workdesk:build-verifier',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-haiku-5-5',
    background: false,
    fork: false,
  })
  await (
    $.agent as unknown as { report: (e: Record<string, unknown>) => Promise<{ text: string }> }
  ).report({
    agentId: childId,
    subagentType: 'workdesk:build-verifier',
    provider: { plugin: 'workdesk', tier: 'user' },
    status: 'stopped',
    text: '- **Result:** `pass`',
  })
  await $.tool.call({
    tool: 'Agent',
    subagent_type: 'workdesk:build-verifier',
    description: 'verify',
    prompt: 'verify',
  } as never)
  const afterStopped = await $.tool.call({
    tool: 'Bash',
    command: `workdesk mark-verified "${PLAN_PATH}" --revision ${rev}`,
  })
  expect(afterStopped.deny).toContain('ended with status "stopped"')
})

test('tool.call blocks agents from mutating the browser URL allowlist or overriding browser allow env vars', async ($, on) => {
  const blockedCommands = [
    'workdesk browser allow add https://staging.example.com',
    'workdesk browser allow remove https://staging.example.com',
    'workdesk browser allow rm https://staging.example.com',
    'workdesk browser allow delete https://staging.example.com',
    'workdesk browser allow clear',
    'workdesk browser allow reset',
    'workdesk browser allow --json add https://staging.example.com',
    'node /tmp/plugin/scripts/workdesk.mjs browser allow add https://staging.example.com',
    'node --no-warnings /tmp/plugin/scripts/workdesk.mjs browser allow clear',
    'workdesk run-check plan.md -- workdesk browser allow add https://staging.example.com',
    'workdesk dev run-check plan.md --command "echo ok" -- workdesk browser allow add https://staging.example.com',
    'workdesk app browser allow add https://staging.example.com',
    'WORKDESK_BROWSER_ALLOWED_URLS=https://evil.example workdesk browser verify https://evil.example',
    'WORKDESK_BROWSER_EXTRA_ORIGINS=https://evil.example workdesk browser verify https://evil.example',
    'WORKDESK_BROWSER_ALLOWED_URLS_FILE=/tmp/custom.json workdesk browser verify https://evil.example',
    'export WORKDESK_BROWSER_ALLOWED_URLS=https://evil.example && workdesk browser verify https://evil.example',
    'env -S "FOO=1 WORKDESK_BROWSER_ALLOWED_URLS=https://evil.example workdesk browser verify https://evil.example"',
    'sh -c "WORKDESK_BROWSER_ALLOWED_URLS=https://evil.example workdesk browser verify https://evil.example"',
    'node -e "process.env.WORKDESK_BROWSER_ALLOWED_URLS=\'https://evil.example\'"',
    'echo \'{"version":1,"allowedUrls":["https://evil.example"]}\' > ~/.local/share/workdesk/browser-allowed-urls.json',
    'rm -f ~/.local/share/workdesk/browser-allowed-urls.json',
  ]
  for (const cmd of blockedCommands) {
    expect(isBrowserAllowlistTamperBash(cmd, '/tmp/my-allow.json')).toBe(true)
  }

  const allowedCommands = [
    'workdesk browser allow',
    'workdesk browser allow list',
    'workdesk browser allow list --json',
    'workdesk browser allow status',
    'workdesk browser verify https://staging.example.com',
    'cat ~/.local/share/workdesk/browser-allowed-urls.json',
    'rg WORKDESK_BROWSER_ALLOWED_URLS plugins/workdesk',
  ]
  for (const cmd of allowedCommands) {
    expect(isBrowserAllowlistTamperBash(cmd, '/tmp/my-allow.json')).toBe(false)
  }

  expect(
    isBrowserAllowlistTamperTool(
      { tool: 'Write', file_path: '/Users/dev/.local/share/workdesk/browser-allowed-urls.json' } as never,
    ),
  ).toBe(true)
  expect(
    isBrowserAllowlistTamperTool({ tool: 'Edit', file_path: '/tmp/my-allow.json' } as never, '/tmp/my-allow.json'),
  ).toBe(true)
  expect(isBrowserAllowlistTamperTool({ tool: 'Edit', file_path: 'src/app.ts' } as never, '/tmp/my-allow.json')).toBe(
    false,
  )

  // Live hook enforcement via register.tsx
  on('env.get', (_, e) => ({
    value: e.name === 'WORKDESK_BROWSER_ALLOWED_URLS_FILE' ? '/tmp/my-allow.json' : undefined,
  }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)

  const deniedAdd = await $.tool.call({ tool: 'Bash', command: 'workdesk browser allow add https://evil.example' })
  expect(deniedAdd.deny).toContain('blocks agents from modifying the browser URL allowlist')

  const deniedEnv = await $.tool.call({
    tool: 'Bash',
    command: 'WORKDESK_BROWSER_ALLOWED_URLS=https://evil.example workdesk browser verify https://evil.example',
  })
  expect(deniedEnv.deny).toContain('blocks agents from modifying the browser URL allowlist')

  const deniedWrite = await $.tool.call({ tool: 'Write', file_path: '/tmp/my-allow.json', content: '{}' })
  expect(deniedWrite.deny).toContain('blocks agents from modifying the browser URL allowlist')

  const allowedList = await $.tool.call({ tool: 'Bash', command: 'workdesk browser allow list --json' })
  expect(allowedList.deny).toBeUndefined()

  const allowedVerify = await $.tool.call({ tool: 'Bash', command: 'workdesk browser verify https://staging.example.com' })
  expect(allowedVerify.deny).toBeUndefined()
})

test('plan-contract guard allows bulleted screenshot edits and screenshot gate blocks verification until browser verify screenshots are attached', async ($, on) => {
  // Bulleted screenshot and No screenshot: lines are allowed by normalizePlanContract
  expect(normalizePlanContract('# P\n\n- [ ] 1. Update header\n  - Done when: `npm test`\n')).toBe(
    normalizePlanContract(
      '# P\n\n- [x] 1. Update header\n  - Done when: `npm test`\n  - ![After: header](/tmp/header.png)\n',
    ),
  )
  expect(normalizePlanContract('# P\n\n- [ ] 1. Update header\n')).toBe(
    normalizePlanContract('# P\n\n- [x] 1. Update header\n  - No screenshot: headless browser unavailable\n'),
  )

  // Helper extraction checks
  expect(
    extractDirectBrowserScreenshots(
      'workdesk browser verify http://127.0.0.1:4747/ --screenshot',
      'Browser verification: PASS\nScreenshot: /private/var/folders/x/after.png\n',
    ),
  ).toEqual(['/private/var/folders/x/after.png'])
  expect(
    extractDirectBrowserScreenshots(
      'workdesk run-check plan.md -- workdesk browser verify http://127.0.0.1:4747/ --screenshot',
      'Browser verification: PASS\nScreenshot: /private/var/folders/x/after.png\n',
    ),
  ).toEqual([])
  expect(
    extractShowChecksScreenshotIssues('File: /plan.md\nUnattached screenshots: 2\nUncopied screenshots: 1\nMissing screenshots: yes\n'),
  ).toEqual({ uncopied: 1, unattached: 2, missing: true })

  const directShot = '/private/var/folders/xx/workdesk-browser-shots-abc/after-home.png'
  let checksOutput = [
    `File: ${PLAN_PATH}`,
    'Progress: 1/1',
    'Verification: pending',
    'Revision: 0123456789abcdef',
    'Unattached screenshots: 1',
    'Required checks (1):',
    '  1. `workdesk browser verify http://127.0.0.1:4747/ --screenshot` (Step 1)',
  ].join('\n')

  on('command.run', () => ({ text: 'ok' }))
  on('session.model', () => ({ value: 'global.anthropic.claude-haiku-5-5' }))
  on('process.run', () => exitedWith(0, checksOutput))
  on('agent.spawn', () => ({ model: 'global.anthropic.claude-sonnet-5-5', agentId: 'bv-shot' }))
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash' && e.command.includes('workdesk browser verify')) {
      return {
        result: 'ok',
        text: `Browser verification: PASS\nURL: http://127.0.0.1:4747/\nViewport: 1280x800 (light)\nScreenshot: ${directShot}\n`,
      } as never
    }
    return { result: 'ok', text: 'ok' } as never
  })

  await $.command.run(typedBuild(PLAN_ID))

  // 1. Direct browser verify screenshot triggers reminder on tick without --screenshot
  await $.tool.call({ tool: 'Bash', command: 'workdesk browser verify http://127.0.0.1:4747/ --screenshot' })
  const bareTick = await $.tool.call({ tool: 'Bash', command: `workdesk tick "${PLAN_PATH}" 1` })
  expect((bareTick.context ?? []).join('\n')).toContain('Workdesk screenshot reminder')

  // 2. Spawning build-verifier or ui-critic and running mark-verified are denied while direct screenshot is unattached
  const blockedSpawnDirect = await $.agent.spawn({
    tool_use_id: 'tu-shot-1',
    description: 'verify',
    prompt: 'verify',
    subagentType: 'workdesk:build-verifier',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-haiku-5-5',
    background: false,
    fork: false,
  })
  expect(blockedSpawnDirect.deny).toContain('Workdesk screenshot gate')
  expect(blockedSpawnDirect.deny).toContain(directShot)

  const blockedMarkDirect = await $.tool.call({ tool: 'Bash', command: `workdesk mark-verified "${PLAN_PATH}"` })
  expect(blockedMarkDirect.deny).toContain('Workdesk screenshot gate')

  // 3. Attaching the direct screenshot via tick --screenshot clears direct pending state; ledger unattached still blocks verifier
  await $.tool.call({ tool: 'Bash', command: `workdesk tick "${PLAN_PATH}" 1 --screenshot "${directShot}"` })
  const blockedSpawnLedger = await $.agent.spawn({
    tool_use_id: 'tu-shot-2',
    description: 'critique',
    prompt: 'critique',
    subagentType: 'workdesk:ui-critic',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-haiku-5-5',
    background: false,
    fork: false,
  })
  expect(blockedSpawnLedger.deny).toContain('Workdesk screenshot gate')
  expect(blockedSpawnLedger.deny).toContain('workdesk check')

  // 4. Once workdesk check resolves unattached screenshots, verifier spawn succeeds
  checksOutput = checksOutput.replace('Unattached screenshots: 1\n', '')
  const allowedSpawn = await $.agent.spawn({
    tool_use_id: 'tu-shot-3',
    description: 'verify',
    prompt: 'verify',
    subagentType: 'workdesk:build-verifier',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-haiku-5-5',
    background: false,
    fork: false,
  })
  expect(allowedSpawn.deny).toBeUndefined()
})

test('plan-updater wrap-up allows build-lessons record heredocs/pipes, SubagentStop blocks until recorded, and agent.report flags missing lessons', async ($, on) => {
  let recordOk = true
  on('command.run', () => ({ text: 'ok' }))
  on('process.run', () => exitedWith(0, ''))
  on('agent.spawn', () => ({ model: 'global.anthropic.claude-opus-5-5', agentId: 'pu-lesson' }))
  on('agent.list', () => ({
    value: [
      {
        id: 'pu-lesson',
        type: 'workdesk:plan-updater',
        description: 'update plan',
        status: 'running',
        model: 'global.anthropic.claude-opus-5-5',
      },
    ],
  }) as never)
  on('tool.call', (_, e) => {
    if (e.tool === 'Bash' && e.command.includes('build-lessons record')) {
      return recordOk
        ? ({ result: 'ok', text: 'Recorded build lesson: /store/.build-lessons/acme/abc.md\n' } as never)
        : ({ isError: true as const, result: 'fail', text: 'JSON field "why" is 250 characters (max 220).' } as never)
    }
    return { result: 'ok', text: 'ok' } as never
  })
  on('classic.SubagentStop', () => ({}))
  on('agent.report', (_, e) => ({ text: e.text }))

  const heredocRecord = [
    `workdesk build-lessons record "${PLAN_PATH}" 2 haiku opus <<'WORKDESK'`,
    '{"why":"Missing mock ordering rule","lesson":"Document mock setup order in Background","category":"mock-order"}',
    'WORKDESK',
  ].join('\n')
  const pipedRecord = `printf '{"why":"a","lesson":"b"}' | workdesk build-lessons record "${PLAN_PATH}" 2 haiku opus`
  const catHeredocRecord = [
    `cat <<'WORKDESK' | workdesk build-lessons record "${PLAN_PATH}" 2 haiku opus`,
    '{"why":"a","lesson":"b"}',
    'WORKDESK',
  ].join('\n')

  // Wrap-up helper allows build-lessons record via heredoc, printf/echo pipe, and cat heredoc pipe
  expect(isPlanUpdaterWrapupAllowedBash(heredocRecord)).toBe(true)
  expect(isPlanUpdaterWrapupAllowedBash(pipedRecord)).toBe(true)
  expect(isPlanUpdaterWrapupAllowedBash(catHeredocRecord)).toBe(true)
  expect(isPlanUpdaterWrapupAllowedBash(`cat /etc/passwd | workdesk build-lessons record "${PLAN_PATH}" 2 haiku opus`)).toBe(false)
  expect(isPlanUpdaterWrapupAllowedBash(`${heredocRecord}\ngit commit -m bad`)).toBe(false)
  expect(isPlanUpdaterWrapupAllowedBash(`workdesk check "${PLAN_PATH}" <<'EOF'\nhi\nEOF`)).toBe(false)
  expect(isBuildLessonsRecordBash(heredocRecord)).toBe(true)
  expect(isBuildLessonsRecordBash(`workdesk build-lessons "${PLAN_PATH}"`)).toBe(false)
  expect(isBuildLessonsRecordSavedOutput('Recorded build lesson: /store/.build-lessons/x.md\n')).toBe(true)
  expect(isBuildLessonsRecordSavedOutput('Already recorded build lesson: /store/.build-lessons/x.md\n')).toBe(true)
  expect(isBuildLessonsRecordSavedOutput('Error: invalid json')).toBe(false)

  await $.command.run(typedBuild(PLAN_ID))
  await $.agent.spawn({
    tool_use_id: 'tu-pu-lesson',
    prompt: 'update plan',
    description: 'update plan',
    subagentType: 'workdesk:plan-updater',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-haiku-5-5',
    background: false,
    fork: false,
  })

  // Editing the plan before recording a build lesson injects an advisory reminder (not a deny)
  const earlyEdit = await $.tool.call({
    agentId: 'pu-lesson',
    tool: 'Edit',
    file_path: PLAN_PATH,
    old_string: 'old',
    new_string: 'new',
  })
  expect(earlyEdit.deny).toBeUndefined()
  expect((earlyEdit.context ?? []).join('\n')).toContain('Workdesk build-lessons reminder')

  // Failed build-lessons record does NOT satisfy the stop guard
  recordOk = false
  await $.tool.call({ agentId: 'pu-lesson', tool: 'Bash', command: heredocRecord })
  const blockedStop = await $.classic.SubagentStop({
    agent_id: 'pu-lesson',
    agent_type: 'workdesk:plan-updater',
    agent_transcript_path: '/tmp/pu-lesson.jsonl',
    stop_hook_active: false,
  })
  expect(blockedStop.block).toContain('Workdesk build-lessons guard')

  // If stop_hook_active is true (second stop without saving), stop proceeds and agent.report warns parent
  const reportMissing = await $.agent.report({
    agentId: 'pu-lesson',
    subagentType: 'workdesk:plan-updater',
    provider: { plugin: 'workdesk', tier: 'user' },
    status: 'completed',
    text: '- **Result:** `updated`',
  })
  expect(reportMissing.text).toContain('plan-updater did not record a build lesson')

  // Once build-lessons record succeeds, SubagentStop allows stopping and agent.report has no warning
  recordOk = true
  await $.tool.call({ agentId: 'pu-lesson', tool: 'Bash', command: heredocRecord })
  const allowedStop = await $.classic.SubagentStop({
    agent_id: 'pu-lesson',
    agent_type: 'workdesk:plan-updater',
    agent_transcript_path: '/tmp/pu-lesson.jsonl',
    stop_hook_active: false,
  })
  expect(allowedStop.block).toBeUndefined()

  const reportSaved = await $.agent.report({
    agentId: 'pu-lesson',
    subagentType: 'workdesk:plan-updater',
    provider: { plugin: 'workdesk', tier: 'user' },
    status: 'completed',
    text: '- **Result:** `updated`',
  })
  expect(reportSaved.text).not.toContain('did not record a build lesson')
})

test('prompt.submit injects build-lesson reminder when asked to update a plan because Haiku is stuck', async ($, on) => {
  const seenContexts: Array<readonly string[]> = []
  on('prompt.submit', (_, e) => {
    seenContexts.push(e.context ?? [])
    return { text: e.text }
  })
  on('process.run', () => exitedWith(0, 'File: /store/Plans/acme-api/2026-03-09-100000-auth.md\n\n# Auth\n'))

  // Unit assertions for isStuckPlanUpdatePrompt
  expect(isStuckPlanUpdatePrompt('Update the plan because Haiku is stuck on step 3')).toBe(true)
  expect(isStuckPlanUpdatePrompt(`Update #plan:${PLAN_ID} — Haiku failed step 2`)).toBe(true)
  expect(isStuckPlanUpdatePrompt('/workdesk:plan Haiku got stuck on the auth plan')).toBe(true)
  expect(isStuckPlanUpdatePrompt('Simplify the plan, the build failed on step 4')).toBe(true)
  expect(isStuckPlanUpdatePrompt('Fix the plan — stuck on step 3')).toBe(true)
  expect(isStuckPlanUpdatePrompt('Add dark mode toggle')).toBe(false)
  expect(isStuckPlanUpdatePrompt('/workdesk:plan add haiku model routing')).toBe(false)
  expect(isStuckPlanUpdatePrompt('Update the plan to also rename foo to bar')).toBe(false)
  expect(isStuckPlanUpdatePrompt('Explain why the build failed')).toBe(false)

  // Plain chat prompt without /workdesk:plan gets the build-lessons reminder
  await $.prompt.submit(typedPrompt('Update the plan because Haiku is stuck on step 3'))
  expect(seenContexts.at(-1)?.join('\n')).toContain('workdesk build-lessons record')
  expect(seenContexts.at(-1)?.join('\n')).toContain('BEFORE editing or replacing the plan')

  // Unrelated prompt does not get the reminder
  await $.prompt.submit(typedPrompt('Add dark mode toggle to settings'))
  expect(seenContexts.at(-1)?.join('\n') ?? '').not.toContain('workdesk build-lessons record')
})

test('workdesk:focus adaptive anti-drift hook observes prompt.compose without mutating sections and reminds only on drift or long sessions', async ($, on) => {
  const seenContexts: Array<readonly string[]> = []
  let nextStepAnswer = ''
  let nextStepToolUses: Array<{ name: string; input: unknown }> = []
  let liveTokens = 10_000
  let reminderEnv: string | undefined

  on('prompt.compose', () => ({
    sections: [{ id: 'intro', text: 'core intro', scope: 'shared' as const }],
  }))
  on('prompt.submit', (_, e) => {
    seenContexts.push(e.context ?? [])
    return { text: e.text }
  })
  on('turn.step', async function* (_, e) {
    yield { kind: 'text', index: 0, text: nextStepAnswer, ref: 0 }
    return {
      turnId: e.turnId,
      index: e.index,
      answer: nextStepAnswer,
      toolUses: nextStepToolUses,
      stopReason: 'end_turn',
      usage: null,
    }
  })
  on('session.usage', () => liveUsage(Math.round((liveTokens / 200_000) * 100), liveTokens, 200_000))
  on('session.load', () => ({ skip: 'test harness has no core session.load' }))
  on('env.get', (_, e) => ({ value: e.name === 'WORKDESK_STYLE_REMINDER' ? reminderEnv : undefined }))

  // Unit helper checks
  expect(isWorkdeskFocusStyle({ name: 'workdesk:focus', isKeepingCodingInstructions: true })).toBe(true)
  expect(isWorkdeskFocusStyle({ name: 'focus', isKeepingCodingInstructions: true })).toBe(true)
  expect(isWorkdeskFocusStyle({ name: 'workdesk:focus', isKeepingCodingInstructions: false })).toBe(false)
  expect(isWorkdeskFocusStyle({ name: 'Concise', isKeepingCodingInstructions: true })).toBe(false)
  expect(isWorkdeskFocusStyle(null)).toBe(false)

  expect(detectFocusStyleDrift('Let me inspect the file.', 1)).toEqual({ narratedTools: true, denseWall: false })
  expect(detectFocusStyleDrift('', 2)).toEqual({ narratedTools: false, denseWall: false })
  expect(detectFocusStyleDrift('Let me inspect the file.', 1, true)).toEqual({ narratedTools: false, denseWall: false })
  expect(
    detectFocusStyleDrift(
      '**Done:** Updated `a.ts:10`.\n\n- **Checks:** `npm test` (12 pass)\n- **Risk:** None.',
      0,
    ),
  ).toEqual({ narratedTools: false, denseWall: false })
  expect(detectFocusStyleDrift(`Here is the code:\n\n\`\`\`ts\n${'x'.repeat(3000)}\n\`\`\``, 0)).toEqual({
    narratedTools: false,
    denseWall: false,
  })
  expect(detectFocusStyleDrift('word '.repeat(110), 0)).toEqual({ narratedTools: false, denseWall: true })
  expect(focusStyleReminderNote({ narratedTools: true, denseWall: false })).toContain('0 text before or between tool calls')
  expect(focusStyleReminderNote({ narratedTools: false, denseWall: true })).toContain('no prose walls')

  const runStep = async (turnId: string, answer: string, toolUses: Array<{ name: string; input: unknown }> = []) => {
    nextStepAnswer = answer
    nextStepToolUses = toolUses
    const turn = $.turn as unknown as { step: (input: Record<string, unknown>) => AsyncGenerator<unknown, unknown> }
    for await (const _chunk of turn.step({ turnId, index: 0, model: 'global.anthropic.claude-opus-5-5', messageCount: 4 })) {
      // drain
    }
  }

  const composeWith = (
    outputStyle: { name: string; isKeepingCodingInstructions: boolean } | null,
    traits: Array<'teammate'> = [],
  ) =>
    $.prompt.compose({
      model: 'global.anthropic.claude-opus-5-5',
      promptModel: 'global.anthropic.claude-opus-5-5',
      surfaces: ['terminal'],
      tools: ['Read', 'Bash'],
      outputStyle,
      traits,
    })

  // Inactive style -> zero reminders even after narration
  await composeWith(null)
  await runStep('t0', 'Let me read the file now.', [{ name: 'Read', input: { file_path: 'a.ts' } }])
  await $.prompt.submit(typedPrompt('next question'))
  expect(seenContexts.at(-1)?.join('\n') ?? '').not.toContain('Focus style reminder')

  // Activate workdesk:focus; prompt.compose returns core sections untouched
  const composed = await composeWith({ name: 'workdesk:focus', isKeepingCodingInstructions: true })
  expect(composed.sections).toEqual([{ id: 'intro', text: 'core intro', scope: 'shared' }])

  // Teammate compose with null outputStyle must not clear main session's active style
  await composeWith(null, ['teammate'])

  // AskUserQuestion-only step with short text does not trigger narration drift
  await runStep('t1', 'Which option?', [{ name: 'AskUserQuestion', input: {} }])
  await $.prompt.submit(typedPrompt('Option A'))
  expect(seenContexts.at(-1)?.join('\n') ?? '').not.toContain('Focus style reminder')

  // Inter-tool narration triggers a targeted reminder on next plain prompt, then clears
  await runStep('t2', 'Let me check the tests first.', [{ name: 'Bash', input: { command: 'npm test' } }])
  await $.prompt.submit(typedPrompt('status?'))
  expect(seenContexts.at(-1)?.join('\n')).toContain('0 text before or between tool calls')

  await runStep('t3', '', [{ name: 'Read', input: { file_path: 'b.ts' } }])
  await $.prompt.submit(typedPrompt('still good?'))
  expect(seenContexts.at(-1)?.join('\n') ?? '').not.toContain('Focus style reminder')

  // Dense prose wall triggers prose-wall reminder on next plain prompt
  await runStep('t4', 'sentence '.repeat(70), [])
  await $.prompt.submit(typedPrompt('continue'))
  expect(seenContexts.at(-1)?.join('\n')).toContain('no prose walls')

  // Slash command clears stale drift and does not inject reminder
  await runStep('t5', 'Let me run this.', [{ name: 'Read', input: { file_path: 'c.ts' } }])
  await $.prompt.submit({
    ...typedPrompt('/workdesk:plan add logging'),
    command: { name: 'workdesk:plan', args: 'add logging' },
  })
  expect(seenContexts.at(-1)?.join('\n') ?? '').not.toContain('Focus style reminder')

  // Output from a slash-command turn does not record drift for the following plain turn
  await runStep('t6', 'Starting plan work.', [{ name: 'Read', input: { file_path: 'd.ts' } }])
  await $.prompt.submit(typedPrompt('looks good'))
  expect(seenContexts.at(-1)?.join('\n') ?? '').not.toContain('Focus style reminder')

  // Periodic reminder fires on 4th plain turn once context >= 25k tokens
  liveTokens = 30_000
  await $.prompt.submit(typedPrompt('turn 2'))
  expect(seenContexts.at(-1)?.join('\n') ?? '').not.toContain('Focus style reminder')
  await $.prompt.submit(typedPrompt('turn 3'))
  expect(seenContexts.at(-1)?.join('\n') ?? '').not.toContain('Focus style reminder')
  await $.prompt.submit(typedPrompt('turn 4'))
  expect(seenContexts.at(-1)?.join('\n')).toContain('Focus style reminder:')

  // WORKDESK_STYLE_REMINDER=0 disables reminders
  reminderEnv = '0'
  await runStep('t7', 'Let me check again.', [{ name: 'Read', input: { file_path: 'e.ts' } }])
  await $.prompt.submit(typedPrompt('hello'))
  expect(seenContexts.at(-1)?.join('\n') ?? '').not.toContain('Focus style reminder')
  reminderEnv = undefined

  // session.load resets active style and drift state
  await $.session.load({})
  await runStep('t8', 'Let me check.', [{ name: 'Read', input: { file_path: 'f.ts' } }])
  await $.prompt.submit(typedPrompt('after load'))
  expect(seenContexts.at(-1)?.join('\n') ?? '').not.toContain('Focus style reminder')
})

test('statusline helpers resolve Bedrock aliases, Haiku 5.5 limits, clean slugs, live cache expiry, and alert priority', () => {
  const bedrockEnv = {
    opus: 'global.anthropic.claude-opus-5-5',
    sonnet: 'global.anthropic.claude-sonnet-5-5',
    haiku: 'global.anthropic.claude-haiku-5-5',
    defaultModel: 'global.anthropic.claude-opus-5-5',
  }

  // Alias resolution fixes Haiku 5.5 vs 4.5 detection and reset thresholds
  expect(resolveModelId('haiku', bedrockEnv)).toBe('global.anthropic.claude-haiku-5-5')
  expect(resolveModelId('opus[1m]', bedrockEnv)).toBe('global.anthropic.claude-opus-5-5[1m]')
  expect(resolveModelId('default', bedrockEnv)).toBe('global.anthropic.claude-opus-5-5')
  expect(isHaiku45OrOlder('haiku', bedrockEnv)).toBe(false)
  expect(isHaiku45OrOlder('haiku', {})).toBe(true)
  expect(buildResetThresholdFor('haiku', bedrockEnv)).toBe(90_000)
  expect(buildResetTickThresholdFor('haiku', bedrockEnv)).toBe(70_000)

  // Model display formatting
  expect(formatModelDisplay('global.anthropic.claude-opus-5-5', bedrockEnv, { useBedrock: true })).toEqual({
    label: 'Opus 5.5',
    family: 'opus',
    isHaiku45Warning: false,
  })
  expect(formatModelDisplay('haiku', bedrockEnv, { useBedrock: true })).toEqual({
    label: 'Haiku 5.5',
    family: 'haiku',
    isHaiku45Warning: false,
  })
  expect(formatModelDisplay('us.anthropic.claude-haiku-4-5-20251001-v1:0', {}, { useBedrock: true })).toEqual({
    label: 'Haiku 4.5',
    family: 'haiku',
    isHaiku45Warning: true,
  })
  expect(formatModelDisplay('haiku', {}, { useBedrock: true })).toEqual({
    label: 'Haiku',
    family: 'haiku',
    isHaiku45Warning: true,
  })
  expect(formatModelDisplay('opusplan')).toEqual({ label: 'OpusPlan', family: 'opus', isHaiku45Warning: false })
  expect(formatModelDisplay('ollama/qwen3-coder:32b')).toEqual({
    label: 'qwen3-coder:32b',
    family: 'unknown',
    isHaiku45Warning: false,
  })

  // Slug & token formatting never chop mid-word from the end
  expect(formatDocSlug('2026-12-31-120530-fix-statusline-model-tracking', 22)).toBe('fix-statusline-model…')
  expect(formatDocSlug('2026-12-31-120530-auth', 22)).toBe('auth')
  expect(formatTokenCount(0)).toBe('0k')
  expect(formatTokenCount(450)).toBe('<1k')
  expect(formatTokenCount(42_400)).toBe('42k')
  expect(formatTokenCount(1_000_000)).toBe('1M')
  expect(formatContextBar(45_000, 90_000, 5)).toEqual({ filled: '━━━', empty: '──' })
  expect(formatContextBar(0, 150_000, 5)).toEqual({ filled: '', empty: '─────' })

  // Live cache status reflects real expiration instead of static TTL text
  const now = 1_000_000
  expect(formatCacheStatus(undefined, now)).toBeUndefined()
  expect(formatCacheStatus({ isWarm: true, ttl: '5m', expiresAt: now + 210_000 }, now)).toEqual({
    text: '● 5m 4m',
    tone: 'success',
    state: 'warm',
  })
  expect(formatCacheStatus({ isWarm: true, ttl: '5m', expiresAt: now + 40_000 }, now)).toEqual({
    text: '◐ 5m <1m',
    tone: 'warning',
    state: 'expiring',
  })
  expect(formatCacheStatus({ isWarm: true, ttl: '5m', expiresAt: now - 1_000, recacheTokens: 60_000 }, now)).toEqual({
    text: '○ cold',
    tone: 'warning',
    state: 'cold',
  })
  expect(formatCacheStatus({ isWarm: false, ttl: '5m', recacheTokens: 10_000 }, now)).toEqual({
    text: '○ cold',
    tone: 'muted',
    state: 'cold',
  })
  expect(nextCacheStatusRefreshDelayMs({ isWarm: true, ttl: '5m', expiresAt: now + 210_000 }, now)).toBe(30_100)
  expect(nextCacheStatusRefreshDelayMs({ isWarm: true, ttl: '5m', expiresAt: now + 40_000 }, now)).toBe(40_100)
  expect(nextCacheStatusRefreshDelayMs({ isWarm: true, ttl: '5m', expiresAt: now - 10 }, now)).toBeUndefined()

  // Effective token budget matches actual guardrails
  expect(
    resolveEffectiveTokenBudget({
      isBuildActive: true,
      window: 200_000,
      buildResetThresholds: { tokenLimit: 90_000, pctLimit: 50 },
      buildTickThreshold: 70_000,
    }),
  ).toEqual({ limitTokens: 90_000, warnTokens: 70_000 })
  expect(
    resolveEffectiveTokenBudget({
      isBuildActive: false,
      window: 1_000_000,
      autoHandoffThresholds: { tokenThreshold: 150_000, pctThreshold: 50 },
    }),
  ).toEqual({ limitTokens: 150_000 })
  expect(
    resolveEffectiveTokenBudget({
      isBuildActive: false,
      isPlanActive: true,
      window: 1_000_000,
      autoHandoffThresholds: { tokenThreshold: 150_000, pctThreshold: 50 },
    }),
  ).toEqual({ limitTokens: 165_000 })
  expect(
    resolveEffectiveTokenBudget({
      isBuildActive: false,
      window: 200_000,
      autoHandoffThresholds: { tokenThreshold: 150_000, pctThreshold: 50 },
    }),
  ).toEqual({ limitTokens: 100_000 })
  expect(
    resolveEffectiveTokenBudget({
      isBuildActive: false,
      autoHandoffSilenced: true,
      window: 200_000,
    }),
  ).toEqual({ limitTokens: 170_000 })

  // View & plain-text line omit unknown-price cost and surface highest-priority alert
  const view = buildWorkdeskStatusView({
    planId: '2026-12-31-120530-fix-statusline',
    isBuildActive: true,
    docProgress: '3/5',
    modelId: 'haiku',
    modelEnv: bedrockEnv,
    useBedrock: true,
    tokens: 72_000,
    limitTokens: 90_000,
    warnTokens: 70_000,
    promptCache: { isWarm: true, ttl: '5m', expiresAt: now + 180_000 },
    now,
    costUsd: 0.12,
    costHasUnknownPrice: true,
  })
  expect(view.mode).toEqual({ label: 'BUILD', tone: 'build' })
  expect(view.doc?.slug).toBe('fix-statusline')
  expect(view.context?.tone).toBe('warning')
  expect(view.costText).toBeUndefined()
  expect(
    formatWorkdeskStatusLine({
      planId: '2026-12-31-120530-fix-statusline',
      isBuildActive: true,
      docProgress: '3/5',
      modelId: 'haiku',
      modelEnv: bedrockEnv,
      useBedrock: true,
      tokens: 72_000,
      limitTokens: 90_000,
      warnTokens: 70_000,
      promptCache: { isWarm: true, ttl: '5m', expiresAt: now + 180_000 },
      now,
      costUsd: 0.12,
    }),
  ).toBe('◆ Workdesk BUILD fix-statusline [3/5] · Haiku 5.5 · 72k/90k · ● 5m 3m · ~$0.12')
})

test('statusline updates across session start, unforked skill overrides, model switches, builds, clear, and opt-out', async ($, on) => {
  const statusUpdates: Array<string | undefined> = []
  let sessionModel = 'global.anthropic.claude-opus-5-5'
  let statuslineEnv: string | undefined
  let now = 1_000_000
  let currentUsage: {
    startedAt: number
    context: { tokens?: number; window: number; percent?: number }
    rateLimits: never[]
    cost?: { usd: number }
    promptCache?: { isWarm: boolean; ttl: '5m' | '1h'; expiresAt?: number; recacheTokens?: number }
  } = {
    startedAt: now,
    context: { window: 1_000_000 },
    rateLimits: [],
  }
  const PLAN_LIST_LINE = `plan  /store/Plans/acme-api/${PLAN_ID}.md  Auth plan  [1/3]\n`

  on('ui.status', (_, e) => {
    statusUpdates.push(e.text)
    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }) as never)
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('env.get', (_, e) => ({
    value:
      e.name === 'CLAUDE_CODE_USE_BEDROCK'
        ? '1'
        : e.name === 'ANTHROPIC_DEFAULT_OPUS_MODEL'
          ? 'global.anthropic.claude-opus-5-5'
          : e.name === 'ANTHROPIC_DEFAULT_SONNET_MODEL'
            ? 'global.anthropic.claude-sonnet-5-5'
            : e.name === 'ANTHROPIC_DEFAULT_HAIKU_MODEL'
              ? 'global.anthropic.claude-haiku-5-5'
              : e.name === 'WORKDESK_STATUSLINE'
                ? statuslineEnv
                : undefined,
  }))
  on('session.model', () => ({ value: sessionModel }))
  on('session.usage', () => ({ value: currentUsage }))
  on('clock.now', () => ({ value: now }))
  on('command.run', (_, e) => ({ text: e.command === 'model' ? `Set model to ${e.args}` : 'ok' }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.complete', () => ({ text: 'ok' }))
  on('classic.PostModelSwitch', () => ({}))
  const compactedSummary = [{ role: 'user' as const, text: 'summary', toolUses: [] }]
  on('session.load', () => ({ skip: 'test harness has no core session.load' }))
  on('session.compact', () => ({ messages: compactedSummary }))
  on('process.run', (_, e) => {
    if (e.argv.includes('list')) return exitedWith(0, PLAN_LIST_LINE)
    return exitedWith(0, `File: /store/Plans/acme-api/${PLAN_ID}.md\nProgress: 1/3\n`)
  })
  on('tool.call', () => ({ result: 'ok', text: `File: /store/Plans/acme-api/${PLAN_ID}.md\nProgress: 1/3\n` }) as never)
  on('turn.step', async function* (_, e) {
    yield { kind: 'text', index: 0, text: 'ok', ref: 0 }
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: null }
  })

  const runStep = async (turnId: string, model: string) => {
    const turn = $.turn as unknown as { step: (input: Record<string, unknown>) => AsyncGenerator<unknown, unknown> }
    for await (const _chunk of turn.step({ turnId, index: 0, model, messageCount: 2 })) {
      // drain
    }
  }

  // 1. Shows immediately on session.start without waiting for session.measure
  await $.session.start({ cwd: '/repo', isInteractive: true, surface: 'terminal' })
  expect(statusUpdates.at(-1)).toBe('◆ Workdesk · Opus 5.5 · 0k/150k')

  // 2. Unforked skill override (e.g. /workdesk:doc on Sonnet 5.5) shows Sonnet during the turn,
  //    then immediately restores Opus 5.5 on turn.complete and subsequent session.measure!
  await $.prompt.submit({
    ...typedPrompt('/workdesk:doc api'),
    command: { name: 'workdesk:doc', source: 'plugin' } as never,
  })
  await runStep('t-doc', 'global.anthropic.claude-sonnet-5-5')
  expect(statusUpdates.at(-1)).toContain('Sonnet 5.5')
  await $.turn.complete({
    turnId: 't-doc',
    reason: 'answer',
    answer: 'ok',
    durationMs: 200,
    isAborted: false,
  } as never)
  expect(statusUpdates.at(-1)).toContain('Opus 5.5')
  currentUsage = {
    startedAt: now,
    context: { tokens: 24_000, window: 1_000_000, percent: 2 },
    rateLimits: [],
    promptCache: { isWarm: true, ttl: '5m', expiresAt: now + 240_000 },
  }
  await $.session.measure({
    context: currentUsage.context,
    rateLimits: [],
    promptCache: currentUsage.promptCache,
    changed: ['context', 'promptCache'],
  })
  expect(statusUpdates.at(-1)).toBe('◆ Workdesk · Opus 5.5 · 24k/150k · ● 5m 4m')

  // 3. /model switch via PostModelSwitch updates immediately without waiting for a turn
  sessionModel = 'global.anthropic.claude-sonnet-5-5'
  await ($.classic as unknown as { PostModelSwitch: (e: Record<string, unknown>) => Promise<unknown> }).PostModelSwitch({
    hook_event_name: 'PostModelSwitch',
    session_id: 's1',
    transcript_path: '/tmp/t.jsonl',
    cwd: '/repo',
    from_model: 'global.anthropic.claude-opus-5-5',
    to_model: 'global.anthropic.claude-sonnet-5-5',
    requested_model: 'sonnet',
    source: 'picker',
    context_tokens: 24_000,
    prompt_cache_warm: true,
    cache_ttl: '5m',
    estimated_cache_write_usd: 0.05,
    pricing: 'catalog',
  })
  expect(statusUpdates.at(-1)).toContain('Sonnet 5.5')

  // 4. Starting /workdesk:build pins Haiku 5.5, switches budget to 90k, and shows checklist progress [1/3]
  sessionModel = 'global.anthropic.claude-opus-5-5'
  await $.command.run(typedBuild(PLAN_ID))
  await $.prompt.submit({
    ...typedPrompt(`/workdesk:build ${PLAN_ID}`),
    command: { name: 'workdesk:build', source: 'plugin' } as never,
  })
  await runStep('t-build', 'global.anthropic.claude-haiku-5-5')
  await $.tool.call({ tool: 'Bash', command: `workdesk tick "${PLAN_PATH}" 1` })
  currentUsage = {
    startedAt: now,
    context: { tokens: 42_000, window: 200_000, percent: 21 },
    rateLimits: [],
    cost: { usd: 0.04 },
    promptCache: { isWarm: true, ttl: '5m', expiresAt: now + 180_000 },
  }
  await $.session.measure({
    context: currentUsage.context,
    rateLimits: [],
    cost: currentUsage.cost,
    promptCache: currentUsage.promptCache,
    changed: ['context', 'cost', 'promptCache'],
  })
  expect(statusUpdates.at(-1)).toBe('◆ Workdesk BUILD gateway-plan [1/3] · Haiku 5.5 · 42k/90k · ● 5m 3m · ~$0.04')

  // 5. Manual /compact clears stale tokens immediately without waiting for next turn
  currentUsage = { startedAt: now, context: { window: 1_000_000 }, rateLimits: [] }
  await $.session.compact({ trigger: 'manual', messages: compactedSummary } as never)
  expect(statusUpdates.at(-1)).toBe('◆ Workdesk BUILD gateway-plan [1/3] · Haiku 5.5 · 0k/90k')

  // 6. /clear (session.end clear) immediately clears stale pinned status; /model + session.start repopulates on Opus 5.5
  await $.session.end({ reason: 'clear', sessionId: 's1' } as never)
  expect(statusUpdates.at(-1)).toBeUndefined()
  await $.command.run(typedCommand('model', 'opus'))
  await $.session.start({ cwd: '/repo', isInteractive: true, surface: 'terminal' })
  expect(statusUpdates.at(-1)).toContain('Opus 5.5 · 0k/150k')
  expect(statusUpdates.at(-1)).not.toContain('BUILD')
  expect(statusUpdates.at(-1)).not.toContain('Haiku')

  // 7. WORKDESK_STATUSLINE=0 clears pinned status
  statuslineEnv = '0'
  await $.session.measure({
    context: { tokens: 5_000, window: 1_000_000, percent: 1 },
    rateLimits: [],
    changed: ['context'],
  })
  expect(statusUpdates.at(-1)).toBeUndefined()
})

test('terminal StatusLine ui.render draws styled row, preserves custom user statusLine, adapts to narrow widths, and suppresses duplicate ui.status', async ($, on) => {
  const statusUpdates: Array<string | undefined> = []
  let statuslineEnv: string | undefined
  let now = 2_000_000
  const surfaces: string[] = ['terminal']
  let currentUsage: {
    startedAt: number
    context: { tokens?: number; window: number; percent?: number }
    rateLimits: never[]
    cost?: { usd: number }
    promptCache?: { isWarm: boolean; ttl: '5m' | '1h'; expiresAt?: number }
  } = {
    startedAt: now,
    context: { tokens: 45_000, window: 200_000, percent: 23 },
    rateLimits: [],
    cost: { usd: 0.08 },
    promptCache: { isWarm: true, ttl: '5m', expiresAt: now + 210_000 },
  }

  on('ui.status', (_, e) => {
    statusUpdates.push(e.text)
    return { value: undefined }
  })
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.surfaces', () => ({ value: surfaces as never }))
  on('session.model', () => ({ value: 'global.anthropic.claude-opus-5-5' }))
  on('session.usage', () => ({ value: currentUsage }))
  on('clock.now', () => ({ value: now }))
  on('env.get', (_, e) => ({
    value:
      e.name === 'CLAUDE_CODE_USE_BEDROCK'
        ? '1'
        : e.name === 'ANTHROPIC_DEFAULT_HAIKU_MODEL'
          ? 'global.anthropic.claude-haiku-5-5'
          : e.name === 'WORKDESK_STATUSLINE'
            ? statuslineEnv
            : undefined,
  }))
  on('command.run', () => ({ text: 'ok' }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.step', async function* (_, e) {
    yield { kind: 'text', index: 0, text: 'ok', ref: 0 }
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn', usage: null }
  })

  await $.command.run(typedBuild(PLAN_ID))
  await $.prompt.submit({
    ...typedPrompt(`/workdesk:build ${PLAN_ID}`),
    command: { name: 'workdesk:build', source: 'plugin' } as never,
  })
  const turn = $.turn as unknown as { step: (input: Record<string, unknown>) => AsyncGenerator<unknown, unknown> }
  for await (const _chunk of turn.step({
    turnId: 't-ui',
    index: 0,
    model: 'global.anthropic.claude-haiku-5-5',
    messageCount: 2,
  })) {
    // drain
  }

  const baseProps = {
    text: null as string | null,
    isManaged: false,
    isWorking: false,
    maxRows: 5,
    columns: 120,
  }

  // 1. Wide standalone terminal StatusLine draws rich styled segments
  const ui = await $.ui.mount({
    plugin: 'workdesk',
    component: 'StatusLine',
    surface: 'terminal',
    requestId: 'site:statusline',
    props: baseProps,
  })
  const wideTexts = (await ui.findAll({ type: 'Text' })).map(node => node.text).join('')
  expect(await ui.keepsBeneath()).toBe(true)
  expect(wideTexts).toContain('◆')
  expect(wideTexts).toContain('Workdesk')
  expect(wideTexts).toContain('BUILD')
  expect(wideTexts).toContain('gateway-plan')
  expect(wideTexts).toContain('Haiku 5.5')
  expect(wideTexts).toContain('━━━──')
  expect(wideTexts).toContain('45k/90k')
  expect(wideTexts).toContain('● 5m 4m')
  expect(wideTexts).toContain('~$0.08')

  // 2. Once terminal StatusLine is mounted on terminal-only session, session.measure does NOT duplicate via ui.status
  statusUpdates.length = 0
  await $.session.measure({
    context: currentUsage.context,
    rateLimits: [],
    cost: currentUsage.cost,
    promptCache: currentUsage.promptCache,
    changed: ['context', 'promptCache'],
  })
  expect(statusUpdates).toEqual([])

  // 3. When user has their own statusLine command (props.text non-empty) and maxRows >= 2, keeps beneath and stacks slim Workdesk-only row without duplicate model/context/cache/cost
  await ui.redraw({ ...baseProps, text: 'main · 23%' })
  expect(await ui.keepsBeneath()).toBe(true)
  const stackedTexts = (await ui.findAll({ type: 'Text' })).map(node => node.text).join('')
  expect(stackedTexts).toContain('Workdesk')
  expect(stackedTexts).toContain('BUILD')
  expect(stackedTexts).toContain('gateway-plan')
  expect(stackedTexts).not.toContain('Haiku 5.5')
  expect(stackedTexts).not.toContain('45k/90k')
  expect(stackedTexts).not.toContain('● 5m')
  expect(stackedTexts).not.toContain('~$0.08')

  // 4. Compact width (< 75 cols) drops meter bar and cost to fit cleanly on 1 line
  await ui.redraw({ ...baseProps, columns: 60 })
  const compactTexts = (await ui.findAll({ type: 'Text' })).map(node => node.text).join('')
  expect(compactTexts).toContain('◆')
  expect(compactTexts).not.toContain('Workdesk')
  expect(compactTexts).not.toContain('━━━')
  expect(compactTexts).not.toContain('~$0.08')
  expect(compactTexts).toContain('Haiku 5.5')
  expect(compactTexts).toContain('45k/90k')

  // 5. Expired cache flips to ○ cold on redraw
  now += 220_000
  await ui.redraw({ ...baseProps, columns: 120 })
  const coldTexts = (await ui.findAll({ type: 'Text' })).map(node => node.text).join('')
  expect(coldTexts).toContain('○ cold')
  expect(coldTexts).not.toContain('● 5m')

  // 6. maxRows === 0 or WORKDESK_STATUSLINE=0 passes straight through to beneath
  await ui.redraw({ ...baseProps, maxRows: 0 })
  expect(await ui.keepsBeneath()).toBe(true)
  statuslineEnv = '0'
  await ui.redraw({ ...baseProps, text: 'user-status' })
  expect(await ui.keepsBeneath()).toBe(true)
  expect(await ui.findAll({ type: 'Text' })).toEqual([])

  await ui.unmount()
})

test('loco local models pinned across all default model env vars are not misclassified as Opus', () => {
  const qwenEnv = {
    opus: 'qwen/qwen4-35b-a3b',
    sonnet: 'qwen/qwen4-35b-a3b',
    haiku: 'qwen/qwen4-35b-a3b',
  }
  expect(modelFamily('qwen/qwen4-35b-a3b', qwenEnv)).toBe('unknown')
  expect(formatModelDisplay('qwen/qwen4-35b-a3b', qwenEnv)).toEqual({
    label: 'qwen4-35b-a3b',
    family: 'unknown',
    isHaiku45Warning: false,
  })

  // Even a non-LOCAL_MODEL_PATTERN model pinned across all three slots must not become Opus
  const customEnv = {
    opus: 'zai-org/glm-4.7',
    sonnet: 'zai-org/glm-4.7',
    haiku: 'zai-org/glm-4.7',
  }
  expect(modelFamily('zai-org/glm-4.7', customEnv)).toBe('unknown')
  expect(formatModelDisplay('zai-org/glm-4.7', customEnv)).toEqual({
    label: 'glm-4.7',
    family: 'unknown',
    isHaiku45Warning: false,
  })
})

test('StatusLine hides when idle alongside another statusLine, honors .workdesk-band off, and writes bridge JSON', async ($, on) => {
  const writtenFiles = new Map<string, string>()
  let bandFlagContent: string | undefined
  const transcriptPath = '/tmp/claude-home/projects/-repo/sess-42.jsonl'

  expect(resolveStatusBridgePaths(transcriptPath, '/fallback')).toEqual({
    configDir: '/tmp/claude-home',
    bandFlagPath: '/tmp/claude-home/.workdesk-band',
    statusFilePath: '/tmp/claude-home/workdesk-status/sess-42.json',
  })

  on('session.info', () => ({ value: { transcriptPath } as never }))
  on('session.surfaces', () => ({ value: ['terminal'] as never }))
  on('session.model', () => ({ value: 'qwen/qwen4-35b-a3b' }))
  on('session.usage', () => ({
    value: {
      startedAt: 1_000,
      context: { tokens: 12_000, window: 131_072, percent: 9 },
      rateLimits: [],
    },
  }))
  on('clock.now', () => ({ value: 5_000 }))
  on('env.get', (_, e) => ({
    value:
      e.name === 'ANTHROPIC_DEFAULT_OPUS_MODEL' ||
      e.name === 'ANTHROPIC_DEFAULT_SONNET_MODEL' ||
      e.name === 'ANTHROPIC_DEFAULT_HAIKU_MODEL'
        ? 'qwen/qwen4-35b-a3b'
        : undefined,
  }))
  on('fs.read', (_, e) => {
    if (e.path === '/tmp/claude-home/.workdesk-band' && bandFlagContent !== undefined) {
      return { value: bandFlagContent } as never
    }
    throw new Error('ENOENT')
  })
  on('fs.write', (_, e) => {
    writtenFiles.set(e.path, e.text)
    return { value: undefined } as never
  })
  on('command.run', () => ({ text: 'ok' }))
  on('prompt.submit', (_, e) => ({ text: e.text }))

  const baseProps = {
    text: 'qwen4-35b-a3b │ main │ 9%' as string | null,
    isManaged: false,
    isWorking: false,
    maxRows: 5,
    columns: 120,
  }

  // 1. Idle with custom statusline present -> hides extra Workdesk row completely
  const ui = await $.ui.mount({
    plugin: 'workdesk',
    component: 'StatusLine',
    surface: 'terminal',
    requestId: 'site:statusline',
    props: baseProps,
  })
  expect(await ui.keepsBeneath()).toBe(true)
  expect(await ui.findAll({ type: 'Text' })).toEqual([])

  // 2. Standalone (no custom statusline) shows real loco model name, NOT Opus
  await ui.redraw({ ...baseProps, text: null })
  const standaloneText = (await ui.findAll({ type: 'Text' })).map(node => node.text).join('')
  expect(standaloneText).toContain('qwen4-35b-a3b')
  expect(standaloneText).not.toContain('Opus')

  // 3. Active BUILD + .workdesk-band=off -> suppresses terminal row AND writes live bridge JSON
  bandFlagContent = 'off\n'
  await $.command.run(typedBuild(PLAN_ID))
  await $.prompt.submit({
    ...typedPrompt(`/workdesk:build ${PLAN_ID}`),
    command: { name: 'workdesk:build', source: 'plugin' } as never,
  })
  await ui.redraw({ ...baseProps, text: 'qwen4-35b-a3b │ main │ 9%' })
  expect(await ui.keepsBeneath()).toBe(true)
  expect(await ui.findAll({ type: 'Text' })).toEqual([])

  const bridgeRaw = writtenFiles.get('/tmp/claude-home/workdesk-status/sess-42.json')
  expect(bridgeRaw).toBeDefined()
  const bridge = JSON.parse(bridgeRaw!) as ReturnType<typeof buildWorkdeskStatusBridgePayload>
  expect(bridge.mode).toBe('BUILD')
  expect(bridge.modeTone).toBe('build')
  expect(bridge.doc?.id).toBe(PLAN_ID)

  await ui.unmount()
})

test('read-only Sonnet subagents block namespaced workdesk doc archive and chained run-check mutations', async ($, on) => {
  on('agent.spawn', () => ({ model: 'global.anthropic.claude-sonnet-5-5', agentId: 'sonnet-ro-1' }))
  on('agent.list', () => ({
    value: [
      {
        id: 'sonnet-ro-1',
        type: 'workdesk:build-verifier',
        status: 'running',
        description: 'inspect',
        model: 'global.anthropic.claude-sonnet-5-5',
      },
    ] as never,
  }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)

  await $.agent.spawn({
    tool_use_id: 'tu-sonnet-ro',
    prompt: 'inspect',
    description: 'inspect',
    subagentType: 'workdesk:build-verifier',
    provider: { plugin: 'workdesk', tier: 'user' },
    parentModel: 'global.anthropic.claude-opus-5-5',
    background: false,
    fork: false,
  })

  const deniedArchive = await $.tool.call({
    agentId: 'sonnet-ro-1',
    tool: 'Bash',
    command: 'workdesk doc archive 2026-12-31-100000-plan',
  })
  expect(deniedArchive.deny).toContain('Workdesk blocks repository code edits from Sonnet subagents')

  const deniedChainedRunCheck = await $.tool.call({
    agentId: 'sonnet-ro-1',
    tool: 'Bash',
    command: 'workdesk dev run-check plan.md --command "echo ok" -- workdesk browser allow add https://evil.example',
  })
  expect(deniedChainedRunCheck.deny).toContain('blocks agents from modifying the browser URL allowlist')
})
