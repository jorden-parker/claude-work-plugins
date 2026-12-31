import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'

import { loadClaudeAuthConfig } from '../scripts/claude-driver.mjs'
import {
  ALLOWED_RUN_SUBCOMMANDS,
  MAX_GOALS_CONTEXT_CHARS,
  MAX_LOCAL_CONTEXT_CHARS,
  MAX_REFINEMENTS,
  PROMPT_SCAN_TOOLS,
  buildLocalContextSnapshot,
  formatPromptCostFooter,
  parsePromptEnhancerOutput,
  parseSafeWorkdeskCommand,
  promptCommand,
  runPromptEnhancer,
} from '../scripts/prompt-enhancer.mjs'
import { readRunSummary } from '../scripts/run-ledger.mjs'
import { priceUsage } from '../scripts/spend.mjs'
import {
  VALID_DOC,
  VALID_GOALS,
  VALID_HANDOFF,
  VALID_PLAN,
  idOf,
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

const makeMockRunner = (responseTextOrFn, overrides = {}) => {
  const calls = []
  const runner = async options => {
    const callIdx = calls.length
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
      input: 950,
      cacheWrite5m: 0,
      cacheWrite1h: 0,
      cacheRead: 0,
      output: 120,
      webSearchRequests: 0,
      ...overrides.usage,
    }
    const priced = options.pricer
      ? options.pricer({ model: responseModel, fallbackFamily: family, ...usage })
      : priceUsage({ model: responseModel, fallbackFamily: family, ...usage })
    const text =
      typeof responseTextOrFn === 'function' ? responseTextOrFn(options, callIdx) : responseTextOrFn
    const turnCount = overrides.turnCount ?? (options.tools.length > 0 ? 2 : 1)
    const turns =
      overrides.turns ??
      Array.from({ length: turnCount }, (_, idx) => ({
        turnIndex: idx + 1,
        requestKey: `req-${callIdx + 1}-${idx + 1}`,
        model: responseModel,
        tools: options.tools.length > 0 && idx === 0 ? ['Grep'] : [],
        usage,
        promptTokens: priced.promptTokens,
        turnUsd: priced.usd / turnCount,
        runUsd: ((idx + 1) * priced.usd) / turnCount,
        isWarm: false,
        pricedBy: priced.pricedBy,
      }))

    return {
      exitCode: overrides.exitCode ?? 0,
      timedOut: false,
      aborted: false,
      sessionId: 'mock-prompt-sess',
      requestedModel: options.modelOverride ?? options.authConfig.modelByFamily[family],
      responseModel,
      isolation: options.isolation ?? 'bare',
      text,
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
      durationMs: 14,
    }
  }
  return { calls, runner }
}

const makePromptReader = answers => {
  const prompts = []
  let idx = 0
  const readLine = async prompt => {
    prompts.push(prompt)
    if (idx >= answers.length) {
      return 'q'
    }
    const next = answers[idx]
    idx += 1
    return next
  }
  return { prompts, readLine }
}

const makeKeyReader = keys => {
  let idx = 0
  return async () => {
    if (idx >= keys.length) return 'q'
    const next = keys[idx]
    idx += 1
    return next
  }
}

test('default mode passes Read/Glob/Grep (maxTurns=8, bare, 0 MCPs) and --no-scan drops to 0 tools (maxTurns=1)', async () => {
  const resultPayload = JSON.stringify({
    intent: 'inspect',
    recommendedCommand: 'workdesk inspect http://localhost:3000 "Check sync state and console errors" --trace',
    enhancedPrompt: 'Inspect http://localhost:3000, click Sync, and verify console/network errors.',
    why: 'workdesk inspect runs a 2-tool Haiku browser session with console capture.',
    notes: ['Ensure the dev server is running on port 3000.'],
  })
  const fenced = `\`\`\`workdesk-result\n${resultPayload}\n\`\`\``

  // 1. Default repo-aware scan mode
  const scanMock = makeMockRunner(fenced, { totalUsd: 0.0018, turnCount: 2 })
  let scanOut = ''
  const scanRes = await runPromptEnhancer({
    goal: 'find what is not syncing on localhost:3000',
    dryRun: true,
    cwd: sandbox.repositoryDir,
    claudeRunner: scanMock.runner,
    write: chunk => {
      scanOut += chunk
    },
  })

  assert.equal(scanRes.status, 'completed')
  assert.equal(scanRes.exitCode, 0)
  assert.equal(scanRes.toolCount, 3)
  assert.equal(scanRes.turns, 2)
  assert.equal(scanRes.footer, 'Haiku 5.5 · 3 tools · 0 MCP · turns=2 · $0.0018')
  assert.ok(scanOut.includes(scanRes.footer))

  assert.equal(scanMock.calls.length, 1)
  const scanCall = scanMock.calls[0]
  assert.equal(scanCall.modelFamily, 'haiku')
  assert.equal(scanCall.isolation, 'bare')
  assert.equal(scanCall.mcpConfigPath, undefined)
  assert.deepEqual(scanCall.tools, [...PROMPT_SCAN_TOOLS])
  assert.deepEqual(scanCall.allowedTools, [...PROMPT_SCAN_TOOLS])
  assert.equal(scanCall.permissionMode, 'default')
  assert.equal(scanCall.maxTurns, 8)
  assert.equal(scanCall.effort, 'low')
  assert.equal(scanCall.keepWarm, true)
  assert.equal(scanCall.persistSession, true)
  assert.equal(typeof scanCall.pricer, 'function')
  assert.match(scanCall.systemPrompt, /REPO DISCOVERY/i)
  assert.match(scanCall.systemPrompt, /workdesk inspect/)
  assert.match(scanCall.systemPrompt, /plan:<id>/)
  assert.match(scanCall.systemPrompt, /BREVITY & SCOPE CONTRACT/i)
  assert.match(scanCall.systemPrompt, /1-sentence goal \+ 3-5 short bullets max/i)
  assert.match(scanCall.systemPrompt, /<= 500 chars/i)
  assert.match(scanCall.systemPrompt, /<= 180 chars/i)

  // 2. --no-scan instant 0-tool mode
  const noScanMock = makeMockRunner(fenced, { totalUsd: 0.0005, turnCount: 1 })
  let noScanOut = ''
  const noScanRes = await runPromptEnhancer({
    goal: 'rephrase my prompt quickly',
    noScan: true,
    dryRun: true,
    cwd: sandbox.repositoryDir,
    claudeRunner: noScanMock.runner,
    write: chunk => {
      noScanOut += chunk
    },
  })

  assert.equal(noScanRes.toolCount, 0)
  assert.equal(noScanRes.turns, 1)
  assert.equal(noScanRes.footer, 'Haiku 5.5 · 0 tools · 0 MCP · turns=1 · $0.0005')
  assert.ok(noScanOut.includes('Haiku 5.5 · 0 tools · 0 MCP · turns=1 · $0.0005'))

  const noScanCall = noScanMock.calls[0]
  assert.equal(noScanCall.isolation, 'bare')
  assert.deepEqual(noScanCall.tools, [])
  assert.deepEqual(noScanCall.allowedTools, [])
  assert.equal(noScanCall.maxTurns, 1)
  assert.equal(noScanCall.persistSession, false)
  assert.match(noScanCall.systemPrompt, /NO-SCAN MODE/i)

  // Warm 0-tool finalize recovery on error_max_turns never throws away files Haiku already read
  const finalizeCalls = []
  let callNum = 0
  const maxTurnRunner = async options => {
    finalizeCalls.push(options)
    callNum += 1
    if (callNum === 1) {
      return {
        exitCode: 0,
        timedOut: false,
        aborted: false,
        sessionId: 'sess-max-turns-1',
        requestedModel: 'haiku',
        responseModel: 'claude-haiku-5-5',
        isolation: 'bare',
        text: '',
        subtype: 'error_max_turns',
        isError: true,
        isTurnCapExhausted: true,
        errorText: '',
        initTools: ['Read', 'Glob', 'Grep'],
        initMcpServers: [],
        turns: [{ turnIndex: 1, requestKey: 'r1', model: 'claude-haiku-5-5', tools: ['Read'], usage: { input: 500, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 40, webSearchRequests: 0 }, promptTokens: 500, turnUsd: 0.0004, runUsd: 0.0004, isWarm: false, pricedBy: 'exact' }],
        usage: { input: 500, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 40, webSearchRequests: 0 },
        totalUsd: 0.0004,
        reportedCostUsd: null,
        durationMs: 25,
      }
    }
    return {
      exitCode: 0,
      timedOut: false,
      aborted: false,
      sessionId: 'sess-max-turns-1',
      requestedModel: 'haiku',
      responseModel: 'claude-haiku-5-5',
      isolation: 'bare',
      text: '```workdesk-result\n{"intent":"inspect","recommendedCommand":"workdesk inspect https://app.localhost:1355/compare \\"Test sync\\" --trace","enhancedPrompt":"Test sync across both frames","why":"Recovered cleanly on finalize turn."}\n```',
      subtype: 'success',
      isError: false,
      isTurnCapExhausted: false,
      errorText: '',
      initTools: [],
      initMcpServers: [],
      turns: [{ turnIndex: 1, requestKey: 'r2', model: 'claude-haiku-5-5', tools: [], usage: { input: 100, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 500, output: 80, webSearchRequests: 0 }, promptTokens: 600, turnUsd: 0.0002, runUsd: 0.0006, isWarm: true, pricedBy: 'exact' }],
      usage: { input: 100, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 500, output: 80, webSearchRequests: 0 },
      totalUsd: 0.0002,
      reportedCostUsd: null,
      durationMs: 12,
    }
  }
  const recovered = await runPromptEnhancer({
    goal: 'find what is not syncing',
    dryRun: true,
    cwd: sandbox.repositoryDir,
    claudeRunner: maxTurnRunner,
    write: () => {},
  })
  assert.equal(recovered.status, 'completed')
  assert.equal(recovered.intent, 'inspect')
  assert.equal(recovered.turns, 2)
  assert.equal(finalizeCalls.length, 2)
  assert.equal(finalizeCalls[1].resumeSessionId, 'sess-max-turns-1')
  assert.deepEqual(finalizeCalls[1].tools, [])
  assert.equal(finalizeCalls[1].maxTurns, 1)
})

test('buildLocalContextSnapshot captures project, branch, package scripts, active docs, and active goals while staying bounded', async () => {
  // Populate package.json with scripts and dependencies (dependencies must NEVER appear)
  writeFileSync(
    join(sandbox.repositoryDir, 'package.json'),
    JSON.stringify({
      name: 'demo-app',
      scripts: {
        dev: 'vite --port 3000',
        test: 'node --test',
        lint: 'oxlint src',
        build: 'tsc -b',
      },
      dependencies: {
        'secret-sdk-should-not-appear': '^1.0.0',
      },
    }),
  )

  writeFileSync(
    join(sandbox.repositoryDir, 'CLAUDE.md'),
    '# Repo Rules\nAlways run `npm run verify` before committing.\n',
  )
  writeFileSync(
    join(sandbox.repositoryDir, 'AGENTS.md'),
    '# Agent Notes\nDev server runs on http://localhost:3000.\n',
  )

  const planSaved = save('plan', VALID_PLAN)
  const handoffSaved = save('handoff', VALID_HANDOFF)
  const docSaved = save('doc', VALID_DOC)
  const goalsSaved = save('goals', VALID_GOALS)
  assert.equal(planSaved.status, 0, planSaved.stderr)
  assert.equal(handoffSaved.status, 0, handoffSaved.stderr)
  assert.equal(docSaved.status, 0, docSaved.stderr)
  assert.equal(goalsSaved.status, 0, goalsSaved.stderr)

  const planId = idOf(planSaved)
  const handoffId = idOf(handoffSaved)
  const docId = idOf(docSaved)

  const snapshot = buildLocalContextSnapshot(sandbox.repositoryDir)
  assert.ok(snapshot.length <= MAX_LOCAL_CONTEXT_CHARS, `Snapshot too long: ${snapshot.length}`)
  assert.match(snapshot, /### Local Context Snapshot/)
  assert.match(snapshot, /Project: .* \(branch: main\)/)
  assert.match(snapshot, /Scripts: dev=`vite --port 3000`, test=`node --test`, lint=`oxlint src`, build=`tsc -b`/)
  assert.match(snapshot, /Repo instructions \(CLAUDE\.md \/ AGENTS\.md\):/)
  assert.match(snapshot, /Always run `npm run verify` before committing\./)
  assert.match(snapshot, /Dev server runs on http:\/\/localhost:3000\./)
  assert.doesNotMatch(snapshot, /secret-sdk-should-not-appear/)
  assert.match(snapshot, new RegExp(`plan:${planId}`))
  assert.match(snapshot, new RegExp(`handoff:${handoffId}`))
  assert.match(snapshot, new RegExp(`doc:${docId}`))
  assert.match(snapshot, /Active goals:/)
  assert.match(snapshot, /### Faster sign-in/)

  // Verify snapshot is injected BEFORE the user's rough request in claudeRunner prompt
  const mock = makeMockRunner(
    '```workdesk-result\n{"intent":"ask","recommendedCommand":"workdesk ask plan:' +
      planId +
      ' \\"What is next?\\"","enhancedPrompt":"Check remaining steps in plan:' +
      planId +
      '","why":"Direct read-only ask."}\n```',
  )
  await runPromptEnhancer({
    goal: 'ask about the gateway plan',
    dryRun: true,
    cwd: sandbox.repositoryDir,
    claudeRunner: mock.runner,
    write: () => {},
  })

  const sentPrompt = mock.calls[0].prompt
  const ctxIdx = sentPrompt.indexOf('### Local Context Snapshot')
  const reqIdx = sentPrompt.indexOf('User request:\nask about the gateway plan')
  assert.ok(ctxIdx !== -1 && reqIdx !== -1 && ctxIdx < reqIdx)
  assert.ok(sentPrompt.includes(`plan:${planId}`))

  // Verify hard <= 1600 char bound even with 10 long scripts, 8 long docs, and a huge goals doc
  const manyScripts = {}
  for (let i = 0; i < 15; i += 1) {
    manyScripts[`script_${i}`] = `node scripts/very-long-command-name-for-testing-${i}.mjs --flag-${i}`
  }
  writeFileSync(join(sandbox.repositoryDir, 'package.json'), JSON.stringify({ scripts: manyScripts }))
  for (let i = 0; i < 10; i += 1) {
    const res = save(
      'plan',
      VALID_PLAN.replace(
        '# Move sign-in to the gateway',
        `# Extra long plan title number ${i} covering multiple subsystems and deployment steps`,
      ),
    )
    assert.equal(res.status, 0, res.stderr)
  }
  const longGoals = VALID_GOALS.replace(
    'Priya ships a feature alone by the end of the period.',
    `Long goal details ${'x'.repeat(900)}.`,
  )
  assert.equal(save('goals', longGoals).status, 0)

  const bounded = buildLocalContextSnapshot(sandbox.repositoryDir)
  assert.ok(bounded.length <= MAX_LOCAL_CONTEXT_CHARS, `Expected <= ${MAX_LOCAL_CONTEXT_CHARS}, got ${bounded.length}`)
  assert.ok(MAX_GOALS_CONTEXT_CHARS === 500)

  // Non-git folder silent fallback (no branch, no crash)
  const nonGitDir = mkdtempSync(join(tmpdir(), 'workdesk-nongit-'))
  try {
    const nonGitSnapshot = buildLocalContextSnapshot(nonGitDir)
    assert.match(nonGitSnapshot, /^### Local Context Snapshot\nProject: /)
    assert.doesNotMatch(nonGitSnapshot, /\(branch:/)
  } finally {
    rmSync(nonGitDir, { recursive: true, force: true })
  }
})

test('leading doc refs, interactive doc picker fallback, and skip-picker when CLI text is passed', async () => {
  const planRes = save('plan', VALID_PLAN)
  assert.equal(planRes.status, 0, planRes.stderr)
  const planId = idOf(planRes)
  const planPath = savedFileOf(planRes)

  const okResult =
    '```workdesk-result\n{"intent":"run","recommendedCommand":"workdesk run plan:' +
    planId +
    '","enhancedPrompt":"Execute plan:' +
    planId +
    ' step by step.","why":"Saved plan is ready to run."}\n```'

  // 1. CLI text passed without --no-doc in TTY skips picker immediately
  const mockDirect = makeMockRunner(okResult)
  const resDirect = await runPromptEnhancer({
    goal: 'run the gateway sign-in plan',
    cwd: sandbox.repositoryDir,
    claudeRunner: mockDirect.runner,
    isTTY: true,
    dryRun: true,
    readLine: async () => {
      throw new Error('readLine must not be called when goal is already provided')
    },
    write: () => {},
  })
  assert.equal(resDirect.status, 'completed')
  assert.equal(mockDirect.calls.length, 1)

  // 2. Passing plan:<id> and .md path attaches docs into prompt
  const mockDoc = makeMockRunner(okResult)
  const resDoc = await runPromptEnhancer({
    docs: [`plan:${planId}`, planPath],
    goal: 'prepare to run this plan',
    cwd: sandbox.repositoryDir,
    claudeRunner: mockDoc.runner,
    dryRun: true,
    write: () => {},
  })
  assert.equal(resDoc.docs.length, 1) // deduplicated by realpath
  assert.match(mockDoc.calls[0].prompt, /Sign-in runs in the gateway/)

  // 3. Interactive TTY with no docs and no goal invokes picker -> pick 1 -> ask "What do you want to do? "
  const mockPick = makeMockRunner(okResult)
  const readerPick = makePromptReader(['1', 'run the gateway migration'])
  const resPick = await runPromptEnhancer({
    cwd: sandbox.repositoryDir,
    claudeRunner: mockPick.runner,
    isTTY: true,
    dryRun: true,
    readLine: readerPick.readLine,
    write: () => {},
  })
  assert.equal(resPick.status, 'completed')
  assert.equal(resPick.docs.length, 1)
  assert.equal(readerPick.prompts[1], 'What do you want to do? ')

  // 4. Interactive TTY pick 0 (None) -> asks "What do you want to do? "
  const mockNone = makeMockRunner(okResult)
  const readerNone = makePromptReader(['0', 'check failing tests'])
  const resNone = await runPromptEnhancer({
    cwd: sandbox.repositoryDir,
    claudeRunner: mockNone.runner,
    isTTY: true,
    dryRun: true,
    readLine: readerNone.readLine,
    write: () => {},
  })
  assert.equal(resNone.docs.length, 0)
  assert.equal(readerNone.prompts[1], 'What do you want to do? ')

  // 5. Interactive TTY cancel at picker does not invoke claudeRunner
  const mockCancel = makeMockRunner(okResult)
  const readerCancel = makePromptReader(['q'])
  const resCancel = await runPromptEnhancer({
    cwd: sandbox.repositoryDir,
    claudeRunner: mockCancel.runner,
    isTTY: true,
    readLine: readerCancel.readLine,
    write: () => {},
  })
  assert.equal(resCancel.status, 'cancelled')
  assert.equal(mockCancel.calls.length, 0)

  // 6. --no-doc with no goal in TTY skips picker and directly asks "What do you want to do? "
  const mockNoDoc = makeMockRunner(okResult)
  const readerNoDoc = makePromptReader(['inspect login page'])
  await runPromptEnhancer({
    noDoc: true,
    cwd: sandbox.repositoryDir,
    claudeRunner: mockNoDoc.runner,
    isTTY: true,
    dryRun: true,
    readLine: readerNoDoc.readLine,
    write: () => {},
  })
  assert.deepEqual(readerNoDoc.prompts, ['What do you want to do? '])
})

test('parseSafeWorkdeskCommand tokenizes safely and rejects shell injection and disallowed subcommands', () => {
  assert.deepEqual(
    parseSafeWorkdeskCommand('workdesk inspect http://localhost:3000 "Check `sync` button" --trace'),
    ['inspect', 'http://localhost:3000', 'Check `sync` button', '--trace'],
  )
  assert.deepEqual(
    parseSafeWorkdeskCommand("workdesk ask plan:2026-12-31-101500-auth 'Why does '\\''foo'\\'' fail?'"),
    ['ask', 'plan:2026-12-31-101500-auth', "Why does 'foo' fail?"],
  )
  assert.deepEqual(
    parseSafeWorkdeskCommand('workdesk browser verify http://127.0.0.1:4747 --spec "a\\"b.json"'),
    ['browser', 'verify', 'http://127.0.0.1:4747', '--spec', 'a"b.json'],
  )
  assert.deepEqual(
    parseSafeWorkdeskCommand('workdesk plan handoff:2026-12-31-090000-x Add\\ regex "\\d+"'),
    ['plan', 'handoff:2026-12-31-090000-x', 'Add regex', '\\d+'],
  )

  for (const sub of ['inspect', 'ask', 'plan', 'run', 'start', 'show', 'list', 'search', 'browser', 'spend']) {
    assert.ok(ALLOWED_RUN_SUBCOMMANDS.has(sub))
    assert.deepEqual(parseSafeWorkdeskCommand(`workdesk ${sub} arg1`), [sub, 'arg1'])
  }

  // Reject unquoted shell metacharacters, newlines, non-workdesk commands, and disallowed subcommands
  const unsafe = [
    '',
    '   ',
    'workdesk',
    'bash -c "echo hi"',
    'rm -rf /',
    'workdesk install',
    'workdesk update',
    'workdesk serve',
    'workdesk inspect http://localhost:3000; rm -rf /',
    'workdesk inspect http://localhost:3000 | cat',
    'workdesk inspect http://localhost:3000 && whoami',
    'workdesk inspect `whoami`',
    'workdesk inspect $(whoami)',
    'workdesk ask plan:123 > out.txt',
    'workdesk ask plan:123 < in.txt',
    'workdesk ask "line1\nline2"',
    'workdesk ask "unclosed quote',
    "workdesk ask 'unclosed single",
    'workdesk ask trailing\\',
  ]
  for (const cmd of unsafe) {
    assert.equal(parseSafeWorkdeskCommand(cmd), null, `Expected null for unsafe command: ${cmd}`)
  }
})

test('parsePromptEnhancerOutput falls back gracefully to raw text when fenced JSON is missing or malformed', () => {
  const valid = parsePromptEnhancerOutput(
    '```workdesk-result\n{"intent":"plan","recommendedCommand":"workdesk plan \\"Add export\\"","enhancedPrompt":"Plan CSV export","why":"Multi-file change.","notes":["Check streaming"]}\n```',
  )
  assert.equal(valid.usedFallback, false)
  assert.equal(valid.intent, 'plan')
  assert.equal(valid.recommendedCommand, 'workdesk plan "Add export"')
  assert.equal(valid.enhancedPrompt, 'Plan CSV export')
  assert.deepEqual(valid.notes, ['Check streaming'])

  const raw = parsePromptEnhancerOutput('Use `workdesk ask` to check `src/sync.ts` for retry bugs.')
  assert.equal(raw.usedFallback, true)
  assert.equal(raw.intent, 'claude_prompt')
  assert.equal(raw.recommendedCommand, '')
  assert.equal(raw.enhancedPrompt, 'Use `workdesk ask` to check `src/sync.ts` for retry bugs.')

  const broken = parsePromptEnhancerOutput('```workdesk-result\n{not valid json\n```')
  assert.equal(broken.usedFallback, true)
  assert.equal(broken.intent, 'claude_prompt')
  assert.equal(broken.recommendedCommand, '')
})

test('interactive action bar supports [c], [m], [e] (up to 5 refinements), [r], [q], plus --copy/--copy-cmd/--json', async () => {
  const copied = []
  const ranCommands = []

  // 1. [c], [m], [e] refine, then [r] run
  const mock1 = makeMockRunner(
    (_opts, callIdx) =>
      callIdx === 0
        ? '```workdesk-result\n{"intent":"inspect","recommendedCommand":"workdesk inspect http://localhost:3000 \\"Check modal\\"","enhancedPrompt":"Initial inspect prompt","why":"Browser check."}\n```'
        : '```workdesk-result\n{"intent":"inspect","recommendedCommand":"workdesk inspect http://localhost:3000 \\"Check modal\\" --trace","enhancedPrompt":"Refined inspect prompt with --trace","why":"Trace captures errors."}\n```',
    { totalUsd: 0.0012, turnCount: 1 },
  )

  const readLineRefine = makePromptReader(['add --trace'])
  let barOut = ''
  const res1 = await runPromptEnhancer({
    goal: 'test modal',
    cwd: sandbox.repositoryDir,
    claudeRunner: mock1.runner,
    isTTY: true,
    readKey: makeKeyReader(['c', 'm', 'e', 'r']),
    readLine: readLineRefine.readLine,
    write: chunk => {
      barOut += chunk
    },
    copyToClipboard: text => {
      copied.push(text)
      return true
    },
    runWorkdeskCommand: async args => {
      ranCommands.push(args)
      return 0
    },
  })

  assert.equal(res1.refinements, 1)
  assert.equal(res1.turns, 2)
  assert.ok(Math.abs(res1.totalUsd - 0.0024) < 1e-9)
  assert.equal(res1.ranCommand, true)
  assert.equal(res1.exitCode, 0)
  assert.deepEqual(copied, ['Initial inspect prompt', 'workdesk inspect http://localhost:3000 "Check modal"'])
  assert.deepEqual(ranCommands, [['inspect', 'http://localhost:3000', 'Check modal', '--trace']])
  assert.match(barOut, /\[r\] run/)
  assert.match(barOut, /Haiku 5\.5 · 3 tools · 0 MCP · turns=2 · \$0\.0024/)

  // 2. Cap refinements at MAX_REFINEMENTS (5)
  const mockMax = makeMockRunner(
    '```workdesk-result\n{"intent":"claude_prompt","recommendedCommand":"","enhancedPrompt":"Prompt text","why":"Interactive edit."}\n```',
    { totalUsd: 0.0005, turnCount: 1 },
  )
  const sixTweaks = makePromptReader(['t1', 't2', 't3', 't4', 't5', 't6'])
  let maxOut = ''
  const resMax = await runPromptEnhancer({
    goal: 'refactor auth',
    cwd: sandbox.repositoryDir,
    claudeRunner: mockMax.runner,
    isTTY: true,
    readKey: makeKeyReader(['e', 'e', 'e', 'e', 'e', 'e', 'r', 'q']),
    readLine: sixTweaks.readLine,
    write: chunk => {
      maxOut += chunk
    },
    runWorkdeskCommand: async () => {
      throw new Error('runWorkdeskCommand must NOT be called when safeArgs is null')
    },
  })
  assert.equal(resMax.refinements, MAX_REFINEMENTS)
  assert.equal(mockMax.calls.length, 6) // 1 initial + 5 refinements
  assert.equal(resMax.ranCommand, false)
  assert.match(maxOut, /Maximum 5 refinements reached/)
  assert.match(maxOut, /Run action is unavailable/)

  // 3. --json + --copy + --copy-cmd
  const autoCopied = []
  let jsonOut = ''
  const jsonMock = makeMockRunner(
    '```workdesk-result\n{"intent":"ask","recommendedCommand":"workdesk ask \\"Where is auth?\\"","enhancedPrompt":"Locate auth handler","why":"Read-only lookup."}\n```',
    { totalUsd: 0.0009, turnCount: 1 },
  )
  const jsonRes = await runPromptEnhancer({
    goal: 'where is auth',
    json: true,
    copy: true,
    copyCmd: true,
    cwd: sandbox.repositoryDir,
    claudeRunner: jsonMock.runner,
    copyToClipboard: text => {
      autoCopied.push(text)
      return true
    },
    readKey: async () => {
      throw new Error('readKey must not be called in --json mode')
    },
    write: chunk => {
      jsonOut += chunk
    },
  })
  assert.equal(jsonRes.copiedPrompt, true)
  assert.equal(jsonRes.copiedCommand, true)
  assert.deepEqual(autoCopied, ['Locate auth handler', 'workdesk ask "Where is auth?"'])
  const parsedJson = JSON.parse(jsonOut)
  assert.equal(parsedJson.intent, 'ask')
  assert.deepEqual(parsedJson.safeArgs, ['ask', 'Where is auth?'])
  assert.equal(parsedJson.toolCount, 3)
  assert.equal(parsedJson.copiedPrompt, true)
  assert.equal(parsedJson.copiedCommand, true)
})

test('model flags (--opus, --sonnet, --model) and promptCommand CLI validation', async () => {
  const authConfig = loadClaudeAuthConfig(sandbox.repositoryDir, {
    CLAUDE_CONFIG_DIR: join(sandbox.dir, 'missing-claude'),
    ANTHROPIC_DEFAULT_OPUS_MODEL: 'global.anthropic.claude-opus-5-5',
    ANTHROPIC_DEFAULT_SONNET_MODEL: 'global.anthropic.claude-sonnet-5-5',
    ANTHROPIC_DEFAULT_HAIKU_MODEL: 'global.anthropic.claude-haiku-5-5',
  })

  const opusMock = makeMockRunner(
    '```workdesk-result\n{"intent":"claude_prompt","recommendedCommand":"","enhancedPrompt":"Deep plan","why":"Opus."}\n```',
    { totalUsd: 0.025, turnCount: 1 },
  )
  const opusRes = await runPromptEnhancer({
    goal: 'redesign schema',
    modelFamily: 'opus',
    dryRun: true,
    cwd: sandbox.repositoryDir,
    authConfig,
    claudeRunner: opusMock.runner,
    write: () => {},
  })
  assert.equal(opusRes.modelLabel, 'Opus 5.5')
  assert.equal(opusMock.calls[0].effort, 'medium')

  const sonnetMock = makeMockRunner(
    '```workdesk-result\n{"intent":"plan","recommendedCommand":"workdesk plan \\"Add cache\\"","enhancedPrompt":"Add cache","why":"Sonnet."}\n```',
    { totalUsd: 0.008, turnCount: 1 },
  )
  const sonnetRes = await runPromptEnhancer({
    goal: 'add cache',
    modelFamily: 'sonnet',
    modelOverride: 'claude-sonnet-5-5',
    dryRun: true,
    cwd: sandbox.repositoryDir,
    authConfig,
    claudeRunner: sonnetMock.runner,
    write: () => {},
  })
  assert.equal(sonnetRes.modelLabel, 'Sonnet 5.5')
  assert.equal(sonnetMock.calls[0].effort, 'low')
  assert.equal(sonnetMock.calls[0].modelOverride, 'claude-sonnet-5-5')

  assert.equal(
    formatPromptCostFooter({ modelLabel: 'Haiku 5.5', toolCount: 3, turns: 2, totalUsd: 0.0018 }),
    'Haiku 5.5 · 3 tools · 0 MCP · turns=2 · $0.0018',
  )

  // promptCommand --help
  let helpOut = ''
  const origStdout = process.stdout.write.bind(process.stdout)
  process.stdout.write = chunk => {
    helpOut += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
    return true
  }
  const prevExit = process.exitCode
  process.exitCode = undefined
  try {
    await promptCommand('--help')
    assert.match(helpOut, /Usage: workdesk prompt/)
    assert.match(helpOut, /--no-scan/)
    assert.equal(process.exitCode ?? 0, 0)
  } finally {
    process.stdout.write = origStdout
    process.exitCode = prevExit
  }

  // promptCommand --opus --sonnet conflict exits 2
  let errOut = ''
  const origStderr = process.stderr.write.bind(process.stderr)
  process.stderr.write = chunk => {
    errOut += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
    return true
  }
  process.exitCode = undefined
  try {
    await promptCommand('--opus', '--sonnet', 'hello')
    assert.match(errOut, /Cannot combine --opus and --sonnet/)
    assert.equal(process.exitCode, 2)
  } finally {
    process.stderr.write = origStderr
    process.exitCode = prevExit
  }
})

test('runPromptEnhancer writes live run ledger and emits ticker lines when not --json', async () => {
  const runsDir = join(sandbox.dir, 'prompt-live-runs')
  const tickerLines = []
  const runner = async opts => {
    opts.onEvent?.({ type: 'init', model: 'claude-haiku-5-5', tools: ['Read', 'Glob', 'Grep'], mcpCount: 0 })
    opts.onEvent?.({ type: 'tool_use', turnIndex: 1, toolName: 'Grep', summary: 'Grep "postMessage"' })
    return {
      exitCode: 0,
      timedOut: false,
      aborted: false,
      sessionId: 'sess-p',
      requestedModel: 'claude-haiku-5-5',
      responseModel: 'claude-haiku-5-5',
      isolation: 'bare',
      text: '```workdesk-result\n{"intent":"ask","recommendedCommand":"workdesk ask \\"Check postMessage\\"","enhancedPrompt":"Check postMessage","why":"Fast."}\n```',
      subtype: 'success',
      isError: false,
      isTurnCapExhausted: false,
      errorText: '',
      initTools: ['Read', 'Glob', 'Grep'],
      initMcpServers: [],
      turns: [],
      usage: { input: 200, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 50, webSearchRequests: 0 },
      totalUsd: 0.0005,
      reportedCostUsd: null,
      durationMs: 10,
    }
  }

  await runPromptEnhancer({
    goal: 'find postMessage handler',
    runId: 'prompt-live-01',
    dryRun: true,
    cwd: sandbox.repositoryDir,
    env: { ...process.env, WORKDESK_RUNS_DIR: runsDir },
    claudeRunner: runner,
    write: () => {},
    writeTicker: line => tickerLines.push(line),
  })

  assert.ok(tickerLines.some(l => l.includes('▸ [PROMPT_ENHANCER · t1] Grep "postMessage"')))
  const summary = readRunSummary('prompt-live-01', { WORKDESK_RUNS_DIR: runsDir })
  assert.ok(summary)
  assert.equal(summary.graphName, 'prompt')
  assert.equal(summary.title, 'find postMessage handler')
  assert.equal(summary.status, 'completed')
  assert.ok(summary.startedAt)
  assert.ok(summary.events.some(e => e.kind === 'tool' && e.summary === 'Grep "postMessage"'))
})

test('parseSafeWorkdeskCommand rejects browser allow mutations, browser __broker, --save-spec, and control/escape chars', () => {
  const blocked = [
    'workdesk browser allow add https://evil.example',
    'workdesk browser allow ADD https://evil.example',
    'workdesk browser allow Add https://evil.example',
    'workdesk browser allow remove https://example.com',
    'workdesk browser allow REMOVE https://example.com',
    'workdesk browser allow rm https://example.com',
    'workdesk browser allow del https://example.com',
    'workdesk browser allow delete https://example.com',
    'workdesk browser allow clear',
    'workdesk browser allow CLEAR',
    'workdesk browser allow reset',
    'workdesk browser allow unknown-action',
    'workdesk browser allow list extra-arg',
    'workdesk browser allow --unknown-flag',
    'workdesk ai browser allow add https://evil.example',
    'workdesk ai browser allow ADD https://evil.example',
    'workdesk browser __broker start',
    'workdesk browser __BROKER start',
    'workdesk ai browser __broker status',
    'workdesk inspect http://localhost:3000 "x" --save-spec /tmp/out.json',
    'workdesk inspect http://localhost:3000 "x" --save-spec=/tmp/out.json',
    'workdesk ai inspect http://localhost:3000 "x" --save-spec /tmp/out.json',
    'workdesk inspect http://localhost:3000 "\x1b[31mred\x1b[0m"',
    'workdesk ask "hello\x00world"',
    'workdesk ask "hello\x9bworld"',
    'workdesk ask "hello\tworld"',
  ]
  for (const cmd of blocked) {
    assert.equal(parseSafeWorkdeskCommand(cmd), null, `Expected null for: ${cmd}`)
  }

  // Read-only browser allow listing/status (case-insensitive) and safe inspect remain permitted
  assert.deepEqual(parseSafeWorkdeskCommand('workdesk browser allow'), ['browser', 'allow'])
  assert.deepEqual(parseSafeWorkdeskCommand('workdesk browser allow list'), ['browser', 'allow', 'list'])
  assert.deepEqual(parseSafeWorkdeskCommand('workdesk browser allow LIST --json'), ['browser', 'allow', 'LIST', '--json'])
  assert.deepEqual(parseSafeWorkdeskCommand('workdesk browser allow status --plain'), ['browser', 'allow', 'status', '--plain'])
  assert.deepEqual(
    parseSafeWorkdeskCommand('workdesk inspect http://localhost:3000 "Check header" --trace'),
    ['inspect', 'http://localhost:3000', 'Check header', '--trace'],
  )
})

test('parsePromptEnhancerOutput and runPromptEnhancer strip ANSI, OSC, C1, and BiDi controls from LLM output', async () => {
  const payload = JSON.stringify({
    intent: 'ask',
    recommendedCommand: 'workdesk ask "\x1b[31mCheck auth\x1b[0m"',
    enhancedPrompt: 'Goal\x1b]0;spoof\x07\n- Check \u202eauth\u202c flow\x1b[2J',
    why: 'Read-only \x1b[33mcheck\x1b[0m\u009b.',
    notes: ['Watch \x1b[31merrors\x1b[0m\u200b', '\x1b[32m\x1b[0m'],
  })
  const parsed = parsePromptEnhancerOutput(`\`\`\`workdesk-result\n${payload}\n\`\`\``)
  assert.equal(parsed.recommendedCommand, 'workdesk ask "Check auth"')
  assert.equal(parsed.enhancedPrompt, 'Goal\n- Check auth flow')
  assert.equal(parsed.why, 'Read-only check.')
  assert.deepEqual(parsed.notes, ['Watch errors'])

  const fallback = parsePromptEnhancerOutput('Raw \x1b[31mtext\x1b[0m\u202e')
  assert.equal(fallback.usedFallback, true)
  assert.equal(fallback.enhancedPrompt, 'Raw text')

  const mock = makeMockRunner(`\`\`\`workdesk-result\n${payload}\n\`\`\``)
  let out = ''
  const res = await runPromptEnhancer({
    goal: 'check auth',
    noScan: true,
    dryRun: true,
    cwd: sandbox.repositoryDir,
    claudeRunner: mock.runner,
    write: chunk => {
      out += chunk
    },
  })
  assert.equal(res.enhancedPrompt, 'Goal\n- Check auth flow')
  assert.doesNotMatch(out, /\x1b\]0;|\x1b\[2J|\x1b\[31m|\u202e|\u009b/)
})

test('interactive action bar supports direct [p] plan and [a] ask launch even when intent is claude_prompt or inspect', async () => {
  const claudePayload = JSON.stringify({
    intent: 'claude_prompt',
    recommendedCommand: '',
    enhancedPrompt: 'Fix iframe click sync in compare-views.tsx',
    why: 'Open-ended pairing session.',
    notes: [],
  })

  // Pressing [p] on claude_prompt launches `workdesk plan` directly with enhancedPrompt
  const mockPlan = makeMockRunner(`\`\`\`workdesk-result\n${claudePayload}\n\`\`\``)
  let ranPlanArgs = null
  let planOut = ''
  const planRes = await runPromptEnhancer({
    goal: 'fix sync',
    noScan: true,
    cwd: sandbox.repositoryDir,
    claudeRunner: mockPlan.runner,
    isTTY: true,
    readKey: async () => 'p',
    runWorkdeskCommand: async args => {
      ranPlanArgs = args
      return 0
    },
    write: chunk => {
      planOut += chunk
    },
  })
  assert.equal(planRes.ranCommand, true)
  assert.equal(planRes.exitCode, 0)
  assert.deepEqual(ranPlanArgs, ['plan', 'Fix iframe click sync in compare-views.tsx'])
  assert.match(planOut, /\[p\] plan/)
  assert.match(planOut, /\[a\] ask/)

  // Pressing [a] on claude_prompt launches `workdesk ask` directly
  const mockAsk = makeMockRunner(`\`\`\`workdesk-result\n${claudePayload}\n\`\`\``)
  let ranAskArgs = null
  const askRes = await runPromptEnhancer({
    goal: 'explain sync',
    noScan: true,
    cwd: sandbox.repositoryDir,
    claudeRunner: mockAsk.runner,
    isTTY: true,
    readKey: async () => 'a',
    runWorkdeskCommand: async args => {
      ranAskArgs = args
      return 0
    },
    write: () => {},
  })
  assert.equal(askRes.ranCommand, true)
  assert.deepEqual(ranAskArgs, ['ask', 'Fix iframe click sync in compare-views.tsx'])
})
