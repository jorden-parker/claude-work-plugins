import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'

import {
  ASK_TOOLS,
  askCommand,
  formatAskCostFooter,
  formatModelLabel,
  parseAskPositionals,
  runAsk,
} from '../scripts/ask-graph.mjs'
import {
  completeCommand,
  formatCompletionLines,
  listCompletionCandidates,
  pickDocumentInteractively,
} from '../scripts/doc-picker.mjs'
import { readRunSummary } from '../scripts/run-ledger.mjs'
import { buildCompletionsByShell } from '../scripts/shell-completions.mjs'
import { priceUsage } from '../scripts/spend.mjs'
import {
  LAYOUT_FILES,
  PLUGIN_DIR,
  VALID_DOC,
  VALID_HANDOFF,
  VALID_PLAN,
  createRepository,
  hasShell,
  idOf,
  runWorkdesk,
  sandbox,
  save,
  savedFileOf,
  setupSandbox,
  teardownSandbox,
} from './helpers/sandbox.mjs'

let prevCwd
let prevWorkdeskDir
let prevHandoffsDir
let prevRunsDir

beforeEach(() => {
  prevCwd = process.cwd()
  prevWorkdeskDir = process.env.CLAUDE_WORKDESK_DIR
  prevHandoffsDir = process.env.CLAUDE_HANDOFFS_DIR
  prevRunsDir = process.env.WORKDESK_RUNS_DIR
  setupSandbox()
  process.env.CLAUDE_WORKDESK_DIR = sandbox.env.CLAUDE_WORKDESK_DIR
  process.env.CLAUDE_HANDOFFS_DIR = sandbox.env.CLAUDE_HANDOFFS_DIR
  process.env.WORKDESK_RUNS_DIR = join(sandbox.dir, 'runs')
  process.chdir(sandbox.repositoryDir)
})

afterEach(() => {
  process.chdir(prevCwd)
  if (prevWorkdeskDir === undefined) {
    delete process.env.CLAUDE_WORKDESK_DIR
  } else {
    process.env.CLAUDE_WORKDESK_DIR = prevWorkdeskDir
  }
  if (prevHandoffsDir === undefined) {
    delete process.env.CLAUDE_HANDOFFS_DIR
  } else {
    process.env.CLAUDE_HANDOFFS_DIR = prevHandoffsDir
  }
  if (prevRunsDir === undefined) {
    delete process.env.WORKDESK_RUNS_DIR
  } else {
    process.env.WORKDESK_RUNS_DIR = prevRunsDir
  }
  teardownSandbox()
})

const makeMockRunner = (answerText, overrides = {}) => {
  const calls = []
  const runner = async options => {
    calls.push(options)
    const family = options.modelFamily ?? 'haiku'
    const responseModel =
      overrides.responseModel ??
      (family === 'opus'
        ? 'global.anthropic.claude-opus-5-5'
        : family === 'sonnet'
          ? 'global.anthropic.claude-sonnet-5-5'
          : 'global.anthropic.claude-haiku-5-5')
    const usage = {
      input: 1200,
      cacheWrite5m: 0,
      cacheWrite1h: 0,
      cacheRead: 0,
      output: 140,
      webSearchRequests: 0,
      ...overrides.usage,
    }
    const priced = options.pricer
      ? options.pricer({ model: responseModel, fallbackFamily: family, ...usage })
      : priceUsage({ model: responseModel, fallbackFamily: family, ...usage })
    const turns = overrides.turns ?? [
      {
        turnIndex: 1,
        requestKey: 'req-1:msg-1',
        model: responseModel,
        tools: ['Read'],
        usage,
        promptTokens: priced.promptTokens,
        turnUsd: priced.usd,
        runUsd: priced.usd,
        isWarm: false,
        pricedBy: priced.pricedBy,
      },
    ]
    return {
      exitCode: overrides.exitCode ?? 0,
      timedOut: false,
      aborted: false,
      sessionId: 'mock-ask-sess',
      requestedModel: options.modelOverride ?? options.authConfig.modelByFamily[family],
      responseModel,
      isolation: options.isolation ?? 'bare',
      text: answerText,
      subtype: overrides.subtype ?? 'success',
      isError: overrides.isError ?? false,
      isTurnCapExhausted: false,
      errorText: overrides.errorText ?? '',
      initTools: options.tools ?? [],
      initMcpServers: overrides.initMcpServers ?? [],
      turns,
      usage,
      totalUsd: overrides.totalUsd ?? priced.usd,
      reportedCostUsd: null,
      durationMs: 18,
    }
  }
  return { calls, runner }
}

const makePromptReader = answers => {
  const prompts = []
  let index = 0
  const readLine = async prompt => {
    prompts.push(prompt)
    if (index >= answers.length) {
      return 'q'
    }
    const next = answers[index]
    index += 1
    return next
  }
  return { prompts, readLine }
}

test('listCompletionCandidates prioritizes current project, filters active docs newest-first, and supports prefix and limit', () => {
  const otherRepo = join(sandbox.dir, 'other-api')
  createRepository(otherRepo)
  const olderPlan = save('plan', VALID_PLAN.replace('# Move sign-in to the gateway', '# Older gateway migration'))
  assert.equal(olderPlan.status, 0, olderPlan.stderr)
  const olderPlanId = idOf(olderPlan)

  const newerPlan = save('plan', VALID_PLAN.replace('# Move sign-in to the gateway', '# Newer token refresh'))
  assert.equal(newerPlan.status, 0, newerPlan.stderr)
  const newerPlanId = idOf(newerPlan)

  const archivedPlan = save('plan', VALID_PLAN.replace('# Move sign-in to the gateway', '# Archived draft work'))
  assert.equal(archivedPlan.status, 0, archivedPlan.stderr)
  const archivedId = idOf(archivedPlan)
  assert.equal(runWorkdesk(['archive', 'plan', archivedId]).status, 0)

  const replacedPlan = runWorkdesk(
    ['save', '--no-open', '--replaces', olderPlanId, LAYOUT_FILES.plan],
    {
      input: VALID_PLAN.replace('# Move sign-in to the gateway', '# Replacement for older plan'),
    },
  )
  assert.equal(replacedPlan.status, 0, replacedPlan.stderr)
  const replacementId = idOf(replacedPlan)

  // Plan in a different repository should be excluded when current project has plans
  const otherPlan = runWorkdesk(
    ['save', '--no-open', '--in', otherRepo, LAYOUT_FILES.plan],
    {
      input: VALID_PLAN.replace('# Move sign-in to the gateway', '# Other repo billing plan'),
    },
  )
  assert.equal(otherPlan.status, 0, otherPlan.stderr)
  const otherPlanId = idOf(otherPlan)

  const currentCandidates = listCompletionCandidates({
    cwd: sandbox.repositoryDir,
    kinds: ['plan'],
  })
  assert.equal(currentCandidates.length, 2)
  assert.deepEqual(
    currentCandidates.map(c => c.id),
    [replacementId, newerPlanId],
  )
  assert.ok(currentCandidates.every(c => c.isCurrentProject === true))
  assert.equal(currentCandidates[0].ref, `#plan:${replacementId}`)
  assert.equal(currentCandidates[0].progress, '[0/2]')

  // Prefix filters by title, id, or #kind:id case-insensitively
  const byTitle = listCompletionCandidates({
    cwd: sandbox.repositoryDir,
    kinds: ['plan'],
    prefix: 'TOKEN',
  })
  assert.deepEqual(
    byTitle.map(c => c.id),
    [newerPlanId],
  )

  const byRef = listCompletionCandidates({
    cwd: sandbox.repositoryDir,
    kinds: ['plan'],
    prefix: `#plan:${replacementId}`,
  })
  assert.deepEqual(
    byRef.map(c => c.id),
    [replacementId],
  )

  // Cap limit
  const capped = listCompletionCandidates({
    cwd: sandbox.repositoryDir,
    kinds: ['plan'],
    limit: 1,
  })
  assert.equal(capped.length, 1)
  assert.equal(capped[0].id, replacementId)

  // Falls back to other projects when current project has none of that kind
  const emptyRepo = join(sandbox.dir, 'empty-repo')
  createRepository(emptyRepo)
  const fallback = listCompletionCandidates({
    cwd: emptyRepo,
    kinds: ['plan'],
  })
  assert.ok(fallback.some(c => c.id === otherPlanId))
  assert.ok(fallback.every(c => c.isCurrentProject === false))
})

test('formatCompletionLines formats fish, zsh, and bash lines and sanitizes titles', () => {
  const candidates = [
    {
      ref: '#plan:2026-12-31-101500-auth-fix',
      cliRef: 'plan:2026-12-31-101500-auth-fix',
      kind: 'plan',
      id: '2026-12-31-101500-auth-fix',
      title: 'Fix\tauth\nredirect',
      progress: '[2/5]',
      project: 'acme-api',
      isCurrentProject: true,
    },
    {
      ref: '#doc:2026-12-31-101600-arch',
      cliRef: 'doc:2026-12-31-101600-arch',
      kind: 'doc',
      id: '2026-12-31-101600-arch',
      title: 'Auth architecture',
      project: 'Workdesk',
      isCurrentProject: false,
    },
  ]

  assert.deepEqual(formatCompletionLines(candidates, 'fish'), [
    'plan:2026-12-31-101500-auth-fix\t[2/5] Fix auth redirect',
    'doc:2026-12-31-101600-arch\tAuth architecture',
  ])

  assert.deepEqual(formatCompletionLines(candidates, 'zsh'), [
    'plan\\:2026-12-31-101500-auth-fix:[2/5] Fix auth redirect',
    'doc\\:2026-12-31-101600-arch:Auth architecture',
  ])

  assert.deepEqual(formatCompletionLines(candidates, 'bash'), [
    'plan:2026-12-31-101500-auth-fix',
    'doc:2026-12-31-101600-arch',
  ])

  // show <kind> emits bare ids without kind: prefix
  assert.deepEqual(formatCompletionLines(candidates, 'bash', 'id'), [
    '2026-12-31-101500-auth-fix',
    '2026-12-31-101600-arch',
  ])
})

test('completeCommand handles run, plan, start, ask, show, and stays silent on errors', () => {
  const planRes = save('plan', VALID_PLAN)
  const handoffRes = save('handoff', VALID_HANDOFF)
  const docRes = save('doc', VALID_DOC)
  assert.equal(planRes.status, 0, planRes.stderr)
  assert.equal(handoffRes.status, 0, handoffRes.stderr)
  assert.equal(docRes.status, 0, docRes.stderr)

  const planId = idOf(planRes)
  const handoffId = idOf(handoffRes)
  const docId = idOf(docRes)

  const capture = (...args) => {
    let out = ''
    const origWrite = process.stdout.write.bind(process.stdout)
    process.stdout.write = chunk => {
      out += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      return true
    }
    try {
      completeCommand(...args)
    } finally {
      process.stdout.write = origWrite
    }
    return out
  }

  assert.equal(capture('bash', 'run').trim(), `plan:${planId}`)
  assert.deepEqual(capture('bash', 'plan').trim().split('\n').sort(), [
    `doc:${docId}`,
    `handoff:${handoffId}`,
  ])
  assert.deepEqual(capture('bash', 'start').trim().split('\n').sort(), [
    `doc:${docId}`,
    `handoff:${handoffId}`,
    `plan:${planId}`,
  ])
  assert.deepEqual(capture('bash', 'ask').trim().split('\n').sort(), [
    `doc:${docId}`,
    `handoff:${handoffId}`,
    `plan:${planId}`,
  ])
  assert.equal(capture('bash', 'show', 'handoff').trim(), handoffId)
  assert.match(capture('fish', 'run'), new RegExp(`^plan:${planId}\\t\\[0/2\\] Move sign-in to the gateway\\n$`))
  assert.match(capture('zsh', 'run'), new RegExp(`^plan\\\\:${planId}:\\[0/2\\] Move sign-in to the gateway\\n$`))

  // Silent on invalid shell, unknown subcommand, missing/bad kind, or --flag prefix
  assert.equal(capture('powershell', 'run'), '')
  assert.equal(capture('bash', 'unknown-cmd'), '')
  assert.equal(capture('bash', 'show', 'not-a-kind'), '')
  assert.equal(capture('bash', 'run', '--resume'), '')
})

test('pickDocumentInteractively handles non-TTY, numbered pick, allowNone, invalid retry, and cancel', async () => {
  const planRes = save('plan', VALID_PLAN)
  assert.equal(planRes.status, 0, planRes.stderr)
  const planId = idOf(planRes)

  // Non-TTY without readLine returns clean guidance
  const nonTty = await pickDocumentInteractively({
    title: 'Select a plan:',
    kinds: ['plan'],
    cwd: sandbox.repositoryDir,
    isTTY: false,
  })
  assert.equal(nonTty.status, 'non_tty')
  assert.match(nonTty.message, /#plan:/)

  // Pick 1 after an invalid input
  let output = ''
  const reader1 = makePromptReader(['99', '1'])
  const picked = await pickDocumentInteractively({
    title: 'Select a plan:',
    kinds: ['plan'],
    cwd: sandbox.repositoryDir,
    allowNone: true,
    readLine: reader1.readLine,
    write: text => {
      output += text
    },
  })
  assert.equal(picked.status, 'picked')
  assert.equal(picked.candidate.id, planId)
  assert.match(output, new RegExp(`1\\) #plan:${planId} \\[0/2\\] Move sign-in to the gateway`))
  assert.match(output, /0\) None \(ask without a document\)/)
  assert.match(output, /q\) Cancel/)
  assert.match(output, /Invalid choice/)

  // Pick 0 -> none
  const reader0 = makePromptReader(['0'])
  const noneRes = await pickDocumentInteractively({
    title: 'Select a doc:',
    kinds: ['plan'],
    cwd: sandbox.repositoryDir,
    allowNone: true,
    readLine: reader0.readLine,
    write: () => {},
  })
  assert.deepEqual(noneRes, { status: 'none' })

  // Pick q -> cancelled
  const readerQ = makePromptReader(['q'])
  const cancelRes = await pickDocumentInteractively({
    title: 'Select a doc:',
    kinds: ['plan'],
    cwd: sandbox.repositoryDir,
    allowNone: true,
    readLine: readerQ.readLine,
    write: () => {},
  })
  assert.deepEqual(cancelRes, { status: 'cancelled' })
})

test('parseAskPositionals splits leading #kind:id and existing .md files from question text', () => {
  const planRes = save('plan', VALID_PLAN)
  assert.equal(planRes.status, 0, planRes.stderr)
  const planPath = savedFileOf(planRes)

  assert.deepEqual(
    parseAskPositionals(['#plan:2026-12-31-101500-x', 'handoff:2026-12-31-090000-y', 'what', 'remains?'], sandbox.repositoryDir),
    {
      docs: ['#plan:2026-12-31-101500-x', 'handoff:2026-12-31-090000-y'],
      question: 'what remains?',
    },
  )

  assert.deepEqual(parseAskPositionals(['error:something', 'broke'], sandbox.repositoryDir), {
    docs: [],
    question: 'error:something broke',
  })

  assert.deepEqual(parseAskPositionals([planPath, 'which', 'step', 'is', 'next?'], sandbox.repositoryDir), {
    docs: [planPath],
    question: 'which step is next?',
  })

  assert.deepEqual(parseAskPositionals(['how', 'does', 'auth', 'work?'], sandbox.repositoryDir), {
    docs: [],
    question: 'how does auth work?',
  })
})

test('runAsk runs bare Haiku 5.5 with Read/Glob/Grep, 0 MCPs, pre-loaded docs, and cost footer', async () => {
  const planRes = save('plan', VALID_PLAN)
  assert.equal(planRes.status, 0, planRes.stderr)
  const planId = idOf(planRes)

  const mock = makeMockRunner('Step 1 adds gateway middleware in `src/auth.ts:12`.', {
    totalUsd: 0.0014,
  })
  let stdout = ''
  const result = await runAsk({
    docs: [`#plan:${planId}`],
    question: 'What is step 1?',
    cwd: sandbox.repositoryDir,
    claudeRunner: mock.runner,
    write: chunk => {
      stdout += chunk
    },
  })

  assert.equal(result.status, 'completed')
  assert.equal(result.exitCode, 0)
  assert.equal(result.modelFamily, 'haiku')
  assert.equal(result.modelLabel, 'Haiku 5.5')
  assert.equal(result.footer, 'Haiku 5.5 · 3 tools · 0 MCP · turns=1 · $0.0014')
  assert.ok(stdout.includes('Step 1 adds gateway middleware in `src/auth.ts:12`.'))
  assert.ok(stdout.includes('Haiku 5.5 · 3 tools · 0 MCP · turns=1 · $0.0014'))

  assert.equal(mock.calls.length, 1)
  const call = mock.calls[0]
  assert.equal(call.modelFamily, 'haiku')
  assert.equal(call.isolation, 'bare')
  assert.equal(call.mcpConfigPath, undefined)
  assert.deepEqual(call.tools, [...ASK_TOOLS])
  assert.deepEqual(call.allowedTools, [...ASK_TOOLS])
  assert.equal(call.permissionMode, 'default')
  assert.equal(call.maxTurns, 10)
  assert.equal(call.effort, 'low')
  assert.equal(call.keepWarm, true)
  assert.equal(call.persistSession, true)
  assert.equal(typeof call.pricer, 'function')
  assert.match(call.prompt, new RegExp(`#plan:${planId}`))
  assert.match(call.prompt, /Sign-in runs in the gateway/)
  assert.match(call.prompt, /Question:\nWhat is step 1\?/)
})

test('runAsk supports interactive picker + Question prompt, allowNone=0, cancel, and --no-doc', async () => {
  const planRes = save('plan', VALID_PLAN)
  assert.equal(planRes.status, 0, planRes.stderr)
  const planId = idOf(planRes)

  // Interactive pick 1 + Question prompt
  const mock1 = makeMockRunner('Gateway check is in `src/auth.ts:1`.')
  const reader1 = makePromptReader(['1', 'Where is the check?'])
  let out1 = ''
  const res1 = await runAsk({
    cwd: sandbox.repositoryDir,
    claudeRunner: mock1.runner,
    isTTY: true,
    readLine: reader1.readLine,
    write: text => {
      out1 += text
    },
  })
  assert.equal(res1.status, 'completed')
  assert.equal(res1.docs.length, 1)
  assert.equal(res1.docs[0].ref, `#plan:${planId}`)
  assert.equal(reader1.prompts[1], 'Question: ')
  assert.match(mock1.calls[0].prompt, /Where is the check\?/)
  assert.match(out1, /Gateway check is in/)

  // Interactive pick 0 (plain codebase Q&A without doc)
  const mock0 = makeMockRunner('Plain answer.')
  const reader0 = makePromptReader(['0', 'Explain routing'])
  const res0 = await runAsk({
    cwd: sandbox.repositoryDir,
    claudeRunner: mock0.runner,
    isTTY: true,
    readLine: reader0.readLine,
    write: () => {},
  })
  assert.equal(res0.status, 'completed')
  assert.equal(res0.docs.length, 0)
  assert.equal(mock0.calls[0].prompt, 'Question:\nExplain routing')

  // Interactive cancel on picker does not call claudeRunner
  const mockCancel = makeMockRunner('Should not run')
  const readerCancel = makePromptReader(['q'])
  const resCancel = await runAsk({
    cwd: sandbox.repositoryDir,
    claudeRunner: mockCancel.runner,
    isTTY: true,
    readLine: readerCancel.readLine,
    write: () => {},
  })
  assert.equal(resCancel.status, 'cancelled')
  assert.equal(mockCancel.calls.length, 0)

  // noDoc skips picker even in TTY
  const mockNoDoc = makeMockRunner('No doc answer.')
  const resNoDoc = await runAsk({
    question: 'List entrypoints',
    noDoc: true,
    cwd: sandbox.repositoryDir,
    claudeRunner: mockNoDoc.runner,
    isTTY: true,
    readLine: async () => {
      throw new Error('readLine should not be called when question and noDoc are set')
    },
    write: () => {},
  })
  assert.equal(resNoDoc.status, 'completed')
  assert.equal(resNoDoc.docs.length, 0)
})

test('runAsk supports opus/sonnet/modelOverride and json output; askCommand handles --help and invalid flags', async () => {
  const mockOpus = makeMockRunner('Deep answer.', { totalUsd: 0.042 })
  let jsonOut = ''
  const opusRes = await runAsk({
    question: 'Why does it fail?',
    noDoc: true,
    modelFamily: 'opus',
    json: true,
    cwd: sandbox.repositoryDir,
    claudeRunner: mockOpus.runner,
    write: chunk => {
      jsonOut += chunk
    },
  })
  assert.equal(opusRes.modelLabel, 'Opus 5.5')
  assert.equal(mockOpus.calls[0].effort, 'medium')
  const parsedJson = JSON.parse(jsonOut)
  assert.equal(parsedJson.model, 'Opus 5.5')
  assert.equal(parsedJson.answer, 'Deep answer.')
  assert.equal(parsedJson.footer, 'Opus 5.5 · 3 tools · 0 MCP · turns=1 · $0.0420')

  const mockSonnet = makeMockRunner('Sonnet answer.')
  const sonnetRes = await runAsk({
    question: 'Summarize',
    noDoc: true,
    modelFamily: 'sonnet',
    modelOverride: 'claude-sonnet-5-5',
    cwd: sandbox.repositoryDir,
    claudeRunner: mockSonnet.runner,
    write: () => {},
  })
  assert.equal(sonnetRes.modelLabel, 'Sonnet 5.5')
  assert.equal(mockSonnet.calls[0].effort, 'low')
  assert.equal(mockSonnet.calls[0].modelOverride, 'claude-sonnet-5-5')

  assert.equal(formatModelLabel('claude-haiku-4-5-20251001', 'haiku'), 'Haiku 4.5')
  assert.equal(formatAskCostFooter({ modelLabel: 'Haiku 5.5', turns: 1, totalUsd: 0.0014 }), 'Haiku 5.5 · 3 tools · 0 MCP · turns=1 · $0.0014')

  // askCommand --help
  let helpOut = ''
  const origStdout = process.stdout.write.bind(process.stdout)
  process.stdout.write = chunk => {
    helpOut += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
    return true
  }
  const prevExit = process.exitCode
  process.exitCode = undefined
  try {
    await askCommand('--help')
    assert.match(helpOut, /Usage: workdesk ask/)
    assert.equal(process.exitCode ?? 0, 0)
  } finally {
    process.stdout.write = origStdout
    process.exitCode = prevExit
  }

  // askCommand --opus --sonnet conflict exits 2
  let errOut = ''
  const origStderr = process.stderr.write.bind(process.stderr)
  process.stderr.write = chunk => {
    errOut += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
    return true
  }
  process.exitCode = undefined
  try {
    await askCommand('--opus', '--sonnet', 'hello')
    assert.match(errOut, /Cannot combine --opus and --sonnet/)
    assert.equal(process.exitCode, 2)
  } finally {
    process.stderr.write = origStderr
    process.exitCode = prevExit
  }
})

test('shell completions wire _complete for run, plan, start, ask, and show while keeping valid shell syntax', () => {
  const scripts = buildCompletionsByShell({
    appName: 'workdesk',
    commandGuide: [
      { name: 'list', purpose: 'list docs' },
      { name: 'show', purpose: 'show doc' },
      { name: 'run', purpose: 'run plan' },
      { name: 'plan', purpose: 'plan work' },
      { name: 'start', purpose: 'triage task' },
      { name: 'ask', purpose: 'ask question' },
      { name: 'completions', purpose: 'print completions' },
    ],
    commandsTakingKind: ['list', 'show', 'archive', 'assign'],
    commandsTakingFiles: ['save', 'template', 'check'],
    shells: ['fish', 'zsh', 'bash'],
    listOptions: [{ name: 'all', type: 'boolean', purpose: 'all projects' }],
    searchOptions: [{ name: 'kind', type: 'string', purpose: 'kind', takesKind: true }],
    archiveOptions: [{ name: 'restore', type: 'boolean', purpose: 'restore' }],
    tickOptions: [{ name: 'undo', type: 'boolean', purpose: 'undo' }],
  })

  for (const cmd of ['run', 'plan', 'start', 'ask', 'prompt', 'show']) {
    assert.match(scripts.fish, new RegExp(`workdesk _complete fish ${cmd}\\b`))
  }
  for (const cmd of ['run', 'plan', 'start', 'show']) {
    assert.match(scripts.bash, new RegExp(`_workdesk_docs ${cmd}\\b`))
  }
  assert.match(scripts.bash, /_workdesk_docs "\$\{COMP_WORDS\[1\]\}"/)
  assert.match(scripts.zsh, /workdesk _complete zsh "\$words\[2\]"/)
  assert.match(scripts.zsh, /workdesk _complete zsh show "\$words\[3\]"/)
  assert.match(scripts.bash, /_complete bash "\$@"/)

  // Validate syntax in bash, zsh, and fish when available
  const bashSyntax = spawnSync('bash', ['-n'], { input: scripts.bash, encoding: 'utf8' })
  assert.equal(bashSyntax.status, 0, bashSyntax.stderr)

  if (hasShell('zsh')) {
    const zshSyntax = spawnSync('zsh', ['-n'], { input: scripts.zsh, encoding: 'utf8' })
    assert.equal(zshSyntax.status, 0, zshSyntax.stderr)
  }
  if (hasShell('fish')) {
    const fishSyntax = spawnSync('fish', ['--no-config', '-n'], { input: scripts.fish, encoding: 'utf8' })
    assert.equal(fishSyntax.status, 0, fishSyntax.stderr)
  }

  // End-to-end dynamic completion execution in bash and fish via a shim workdesk executable
  const planRes = save('plan', VALID_PLAN)
  const handoffRes = save('handoff', VALID_HANDOFF)
  const docRes = save('doc', VALID_DOC)
  assert.equal(planRes.status, 0, planRes.stderr)
  assert.equal(handoffRes.status, 0, handoffRes.stderr)
  assert.equal(docRes.status, 0, docRes.stderr)

  const planRef = `plan:${idOf(planRes)}`
  const handoffRef = `handoff:${idOf(handoffRes)}`
  const docRef = `doc:${idOf(docRes)}`
  const handoffIdOnly = idOf(handoffRes)

  const shimDir = join(sandbox.dir, 'shim-bin')
  mkdirSync(shimDir, { recursive: true })
  const docPickerPath = join(PLUGIN_DIR, 'scripts', 'doc-picker.mjs')
  const shimPath = join(shimDir, 'workdesk')
  writeFileSync(
    shimPath,
    `#!/bin/sh
if [ "$1" = "_complete" ]; then
  shift
  exec ${JSON.stringify(process.execPath)} -e 'import(${JSON.stringify(docPickerPath)}).then(m => m.completeCommand(...process.argv.slice(1)))' "$@"
fi
if [ "$1" = "kinds" ]; then
  printf "handoff\\nplan\\ndoc\\n"
  exit 0
fi
exit 0
`,
  )
  chmodSync(shimPath, 0o755)

  const bashFile = join(sandbox.dir, 'workdesk.bash')
  writeFileSync(bashFile, scripts.bash)
  const envWithShim = {
    ...sandbox.env,
    PATH: `${shimDir}:${process.env.PATH}`,
  }

  const completeBash = (...words) =>
    spawnSync(
      'bash',
      [
        '-c',
        'source "$1"; shift; COMP_WORDS=("$@"); COMP_CWORD=$(( $# - 1 )); _workdesk; printf "%s\\n" "${COMPREPLY[@]}"',
        'bash',
        bashFile,
        ...words,
      ],
      { cwd: sandbox.repositoryDir, env: envWithShim, encoding: 'utf8' },
    )
      .stdout.trim()
      .split('\n')
      .filter(Boolean)

  assert.deepEqual(completeBash('workdesk', 'run', ''), [planRef])
  assert.deepEqual(completeBash('workdesk', 'ai', 'run', ''), [planRef])
  assert.deepEqual(completeBash('workdesk', 'plan', '').sort(), [docRef, handoffRef].sort())
  assert.deepEqual(completeBash('workdesk', 'ai', 'plan', '').sort(), [docRef, handoffRef].sort())
  assert.deepEqual(completeBash('workdesk', 'start', '').sort(), [docRef, handoffRef, planRef].sort())
  assert.deepEqual(completeBash('workdesk', 'ask', '').sort(), [docRef, handoffRef, planRef].sort())
  assert.deepEqual(completeBash('workdesk', 'ai', 'prompt', '').sort(), [docRef, handoffRef, planRef].sort())
  assert.deepEqual(completeBash('workdesk', 'ask', planRef, 'handoff:'), [handoffRef])
  assert.deepEqual(completeBash('workdesk', 'show', 'handoff', ''), [handoffIdOnly])
  assert.deepEqual(completeBash('workdesk', 'doc', 'show', 'handoff', ''), [handoffIdOnly])
  assert.ok(completeBash('workdesk', 'ask', '--').includes('--opus'))
  assert.ok(completeBash('workdesk', 'ai', 'prompt', '--').includes('--no-scan'))

  if (hasShell('fish')) {
    const fishFile = join(sandbox.dir, 'workdesk.fish')
    writeFileSync(fishFile, scripts.fish)
    const completeFish = typed =>
      spawnSync('fish', ['--no-config', '-c', 'source $argv[1]; complete -C $argv[2]', fishFile, typed], {
        cwd: sandbox.repositoryDir,
        env: envWithShim,
        encoding: 'utf8',
      })
        .stdout.trim()
        .split('\n')
        .filter(Boolean)
        .map(line => line.split('\t')[0])

    assert.deepEqual(completeFish('workdesk run '), [planRef])
    assert.deepEqual(completeFish('workdesk ai run '), [planRef])
    assert.deepEqual(completeFish('workdesk plan ').sort(), [docRef, handoffRef].sort())
    assert.deepEqual(completeFish('workdesk ai plan ').sort(), [docRef, handoffRef].sort())
    assert.deepEqual(completeFish('workdesk start ').sort(), [docRef, handoffRef, planRef].sort())
    assert.deepEqual(completeFish('workdesk ask ').sort(), [docRef, handoffRef, planRef].sort())
    assert.deepEqual(completeFish('workdesk ai prompt ').sort(), [docRef, handoffRef, planRef].sort())
    assert.deepEqual(completeFish('workdesk show handoff '), [handoffIdOnly])
    assert.deepEqual(completeFish('workdesk doc show handoff '), [handoffIdOnly])
    assert.ok(completeFish('workdesk ask --').includes('--opus'))
    assert.ok(completeFish('workdesk ai prompt --').includes('--no-scan'))
  }
})

test('runAsk streams live ticker lines and writes live run ledger checkpoint', async () => {
  const runsDir = join(sandbox.dir, 'ask-live-runs')
  const tickerLines = []
  const runner = async opts => {
    opts.onEvent?.({ type: 'init', model: 'claude-haiku-5-5', tools: ['Read', 'Glob', 'Grep'], mcpCount: 0 })
    opts.onEvent?.({ type: 'tool_use', turnIndex: 1, toolName: 'Read', summary: 'Read src/foo.ts' })
    return {
      exitCode: 0,
      timedOut: false,
      aborted: false,
      sessionId: 'sess-ask-live',
      requestedModel: 'claude-haiku-5-5',
      responseModel: 'claude-haiku-5-5',
      isolation: 'bare',
      text: 'Answer from src/foo.ts:1.',
      subtype: 'success',
      isError: false,
      isTurnCapExhausted: false,
      errorText: '',
      initTools: ['Read', 'Glob', 'Grep'],
      initMcpServers: [],
      turns: [],
      usage: { input: 200, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 30, webSearchRequests: 0 },
      totalUsd: 0.0003,
      reportedCostUsd: null,
      durationMs: 9,
    }
  }

  await runAsk({
    question: 'What is in foo.ts?',
    noDoc: true,
    runId: 'ask-live-01',
    cwd: sandbox.repositoryDir,
    env: { ...process.env, WORKDESK_RUNS_DIR: runsDir },
    claudeRunner: runner,
    write: () => {},
    writeTicker: line => tickerLines.push(line),
  })

  assert.ok(tickerLines.some(l => l.includes('▸ [ASK · t1] Read src/foo.ts')))
  const summary = readRunSummary('ask-live-01', { WORKDESK_RUNS_DIR: runsDir })
  assert.ok(summary)
  assert.equal(summary.graphName, 'ask')
  assert.equal(summary.title, 'What is in foo.ts?')
  assert.equal(summary.status, 'completed')
  assert.ok(summary.startedAt)
  assert.ok(summary.events.some(e => e.kind === 'tool' && e.summary === 'Read src/foo.ts'))
})
