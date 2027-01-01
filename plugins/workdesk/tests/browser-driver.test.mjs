import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  BROWSER_DRIVER_ALLOWED_TOOLS,
  BROWSER_DRIVER_TOOLS,
  BROWSER_SWEEP_ALLOWED_TOOLS,
  CODE_TRACE_TOOLS,
  INSPECT_USAGE,
  buildCodeTracePrompt,
  inspectCommand,
  mergeSweepFindings,
  parseBrowserDriverFindings,
  parseSweepPlan,
  runInspect,
  validateExportCheckSpec,
} from '../scripts/browser-driver.mjs'
import { browserCommand } from '../scripts/browser.mjs'
import { loadClaudeAuthConfig } from '../scripts/claude-driver.mjs'
import { readRunSummary } from '../scripts/run-ledger.mjs'
import { buildCompletionsByShell } from '../scripts/shell-completions.mjs'
import { priceUsage } from '../scripts/spend.mjs'

const makeTempDir = (t, prefix = 'workdesk-browser-driver-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

const makeDummyAuth = dir =>
  loadClaudeAuthConfig(dir, {
    CLAUDE_CONFIG_DIR: join(dir, 'missing-claude-config'),
  })

const makeMockRunner = handlerOrQueue => {
  const calls = []
  const queue = Array.isArray(handlerOrQueue) ? [...handlerOrQueue] : null
  const runner = async options => {
    calls.push(options)
    if (typeof handlerOrQueue === 'function') {
      return await handlerOrQueue(options, calls.length - 1)
    }
    const next = queue.shift() ?? {}
    if (next.throwError) {
      throw next.throwError
    }
    const family = options.modelFamily ?? 'haiku'
    const responseModel =
      next.responseModel ??
      (family === 'opus'
        ? 'global.anthropic.claude-opus-5-5'
        : family === 'sonnet'
          ? 'global.anthropic.claude-sonnet-5-5'
          : 'global.anthropic.claude-haiku-5-5')
    const usage = {
      input: 1500,
      cacheWrite5m: 0,
      cacheWrite1h: 0,
      cacheRead: 2000,
      output: 220,
      webSearchRequests: 0,
      ...next.usage,
    }
    const priced = options.pricer
      ? options.pricer({ model: responseModel, fallbackFamily: family, ...usage })
      : priceUsage({ model: responseModel, fallbackFamily: family, ...usage })
    const turns = next.turns ?? [
      {
        turnIndex: 1,
        requestKey: 'req-1:msg-1',
        model: responseModel,
        tools: [...(options.tools ?? [])],
        usage,
        promptTokens: priced.promptTokens,
        turnUsd: priced.usd,
        runUsd: priced.usd,
        isWarm: usage.cacheRead > 0,
        pricedBy: priced.pricedBy,
      },
    ]
    return {
      exitCode: next.exitCode ?? 0,
      timedOut: next.timedOut ?? false,
      aborted: next.aborted ?? false,
      sessionId: next.sessionId ?? `mock-sess-${calls.length}`,
      requestedModel: options.modelOverride ?? options.authConfig.modelByFamily[family],
      responseModel,
      isolation: options.isolation ?? 'bare',
      text: next.text ?? '',
      subtype: next.subtype ?? 'success',
      isError: next.isError ?? false,
      isTurnCapExhausted: next.isTurnCapExhausted ?? false,
      errorText: next.errorText ?? '',
      initTools: [...(options.tools ?? [])],
      initMcpServers: next.initMcpServers ?? [],
      turns,
      usage,
      totalUsd: next.totalUsd ?? priced.usd,
      reportedCostUsd: null,
      durationMs: next.durationMs ?? 25,
    }
  }
  return { calls, runner }
}

const captureConsoleStreams = async fn => {
  const stdoutChunks = []
  const stderrChunks = []
  const origOut = process.stdout.write.bind(process.stdout)
  const origErr = process.stderr.write.bind(process.stderr)
  const prevExitCode = process.exitCode
  process.exitCode = undefined
  process.stdout.write = chunk => {
    stdoutChunks.push(String(chunk))
    return true
  }
  process.stderr.write = chunk => {
    stderrChunks.push(String(chunk))
    return true
  }
  try {
    await fn()
    return {
      stdout: stdoutChunks.join(''),
      stderr: stderrChunks.join(''),
      exitCode: process.exitCode ?? 0,
    }
  } finally {
    process.stdout.write = origOut
    process.stderr.write = origErr
    process.exitCode = prevExitCode
  }
}

test('exported tool constants enforce 1-tool browser driver (no Read, allow, or __broker) and 3-tool code trace', () => {
  assert.deepEqual(BROWSER_DRIVER_TOOLS, ['Bash'])
  assert.equal(BROWSER_DRIVER_TOOLS.includes('Read'), false)
  assert.equal(BROWSER_DRIVER_ALLOWED_TOOLS.length, 49)
  assert.equal(BROWSER_DRIVER_ALLOWED_TOOLS.some(t => t === 'Read' || /\ballow\b|__broker|\*/.test(t) && t === 'Bash(workdesk browser *)'), false)
  assert.equal(BROWSER_DRIVER_ALLOWED_TOOLS.some(t => t.includes('allow')), false)
  assert.equal(BROWSER_DRIVER_ALLOWED_TOOLS.some(t => t.includes('__broker')), false)
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser start *)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser start)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser back)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser forward)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser reload)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser tabs)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser tab *)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser text)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser text *)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser check *)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser uncheck *)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser dialog *)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser snapshot)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser snapshot *)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser drag *)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser focus *)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser blur)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser blur *)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser mouse *)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser upload *)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser stop)'))
  assert.ok(BROWSER_DRIVER_ALLOWED_TOOLS.includes('Bash(workdesk browser stop *)'))
  assert.equal(BROWSER_SWEEP_ALLOWED_TOOLS.some(t => t.includes('stop')), false)
  assert.deepEqual(CODE_TRACE_TOOLS, ['Read', 'Glob', 'Grep'])
})

test('fail-fast URL guard rejects non-loopback URLs and disallowed --allow-origin with 0 LLM tokens', async t => {
  const dir = makeTempDir(t)
  const { calls, runner } = makeMockRunner([])
  let stopCalls = 0

  await assert.rejects(
    () =>
      runInspect({
        url: 'https://app.example.com/dashboard',
        goal: 'Check dashboard rendering',
        cwd: dir,
        env: { WORKDESK_DISABLE_RUN_LEDGER: '1' },
        authConfig: makeDummyAuth(dir),
        claudeRunner: runner,
        stopBrowser: async () => {
          stopCalls += 1
        },
        write: () => {},
        writeTicker: () => {},
      }),
    err => {
      assert.match(err.message, /workdesk browser allow add https:\/\/app\.example\.com/)
      return true
    },
  )

  assert.equal(calls.length, 0)
  assert.equal(stopCalls, 0)

  await assert.rejects(
    () =>
      runInspect({
        url: 'http://127.0.0.1:4173',
        goal: 'Check API origin',
        allowOrigins: ['https://api.example.com'],
        cwd: dir,
        env: { WORKDESK_DISABLE_RUN_LEDGER: '1' },
        authConfig: makeDummyAuth(dir),
        claudeRunner: runner,
        stopBrowser: async () => {
          stopCalls += 1
        },
        write: () => {},
        writeTicker: () => {},
      }),
    err => {
      assert.match(err.message, /workdesk browser allow add https:\/\/api\.example\.com/)
      return true
    },
  )

  assert.equal(calls.length, 0)
  assert.equal(stopCalls, 0)
})

test('fail-fast guard permits allowlisted non-loopback URL and validates viewport/theme before invoking Claude', async t => {
  const dir = makeTempDir(t)
  const { calls, runner } = makeMockRunner([
    {
      text: '```workdesk-result\n{"summary":"Staging ok","status":"pass","frames":[],"checks":[],"consoleErrors":[],"networkErrors":[],"exportCheckSpec":null,"suggestedNextStep":""}\n```',
    },
  ])

  await assert.rejects(
    () =>
      runInspect({
        url: 'http://127.0.0.1:4173',
        goal: 'Bad viewport check',
        viewport: 'invalid',
        cwd: dir,
        env: { WORKDESK_DISABLE_RUN_LEDGER: '1' },
        authConfig: makeDummyAuth(dir),
        claudeRunner: runner,
        stopBrowser: async () => {},
        write: () => {},
        writeTicker: () => {},
      }),
    /Invalid viewport/,
  )
  assert.equal(calls.length, 0)

  const allowFile = join(dir, 'allowed-urls.json')
  writeFileSync(allowFile, JSON.stringify({ version: 1, allowedUrls: ['https://staging.example.com'] }), {
    mode: 0o600,
  })

  const res = await runInspect({
    url: 'https://staging.example.com/login',
    goal: 'Check login form',
    cwd: dir,
    env: { WORKDESK_BROWSER_ALLOWED_URLS_FILE: allowFile, WORKDESK_RUNS_DIR: join(dir, 'runs') },
    authConfig: makeDummyAuth(dir),
    claudeRunner: runner,
    stopBrowser: async () => {},
    write: () => {},
    writeTicker: () => {},
  })

  assert.equal(calls.length, 1)
  assert.equal(res.status, 'pass')
})

test('Stage 1 configures bare 1-tool Haiku driver with general-purpose prompt and forwards options', async t => {
  const dir = makeTempDir(t)
  let stopCalls = 0
  const { calls, runner } = makeMockRunner([
    {
      text: [
        'Inspection complete.',
        '```workdesk-result',
        JSON.stringify({
          summary: 'Tested login form and preview iframe; submit button returned 500.',
          status: 'issues_found',
          frames: ['main', 'f1 (iframe#preview)'],
          checks: [
            { action: 'Open login page', expected: 'Form visible', actual: 'Form rendered', status: 'ok' },
            {
              action: 'Click submit in preview',
              expected: '200 OK',
              actual: '500 Internal Server Error',
              status: 'fail',
              error: 'POST /api/login returned 500',
            },
          ],
          consoleErrors: ['Uncaught TypeError: Cannot read properties of undefined'],
          networkErrors: ['500 POST http://127.0.0.1:4173/api/login'],
          exportCheckSpec: { url: 'http://127.0.0.1:4173/', steps: [{ action: 'click', target: '@e1' }] },
          suggestedNextStep: 'Inspect /api/login error handler.',
        }),
        '```',
      ].join('\n'),
    },
  ])

  let outputText = ''
  const result = await runInspect({
    url: 'http://127.0.0.1:4173/',
    goal: 'Test login submit and preview pane',
    headed: true,
    allowOrigins: ['http://127.0.0.1:8787'],
    viewport: '390x844',
    theme: 'dark',
    maxTurns: 250,
    cwd: dir,
    env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
    authConfig: makeDummyAuth(dir),
    claudeRunner: runner,
    stopBrowser: async () => {
      stopCalls += 1
    },
    write: chunk => {
      outputText += chunk
    },
    writeTicker: () => {},
  })

  assert.equal(calls.length, 1)
  assert.equal(stopCalls, 1)

  const driverCall = calls[0]
  assert.equal(driverCall.modelFamily, 'haiku')
  assert.equal(driverCall.isolation, 'bare')
  assert.deepEqual(driverCall.tools, ['Bash', 'Read'])
  const shotDir = driverCall.extraEnv?.WORKDESK_BROWSER_SHOTS_DIR
  assert.ok(shotDir && shotDir.includes('workdesk-browser-shots-'))
  assert.equal(driverCall.extraEnv?.WORKDESK_BROWSER_UPLOAD_ROOT, dir)
  assert.equal(existsSync(shotDir), false)
  assert.deepEqual(driverCall.allowedTools, [
    ...BROWSER_DRIVER_ALLOWED_TOOLS,
    `Read(//${shotDir.replace(/^\/+/, '')}/**)`,
  ])
  assert.equal(driverCall.allowedTools.includes('Read'), false)
  assert.equal(driverCall.permissionMode, 'default')
  assert.equal(driverCall.maxTurns, 120)
  assert.equal(driverCall.effort, 'medium')
  assert.equal(driverCall.keepWarm, true)
  assert.equal(driverCall.persistSession, true)
  assert.equal(typeof driverCall.pricer, 'function')

  assert.match(driverCall.systemPrompt, /workdesk browser start/)
  assert.match(driverCall.systemPrompt, /workdesk browser open/)
  assert.match(driverCall.systemPrompt, /workdesk browser snapshot/)
  assert.match(driverCall.systemPrompt, /workdesk browser frames/)
  assert.match(driverCall.systemPrompt, /--frame <fN>/)
  assert.match(driverCall.systemPrompt, /workdesk browser logs --all/)
  assert.match(driverCall.systemPrompt, /workdesk browser export-check/)
  assert.match(driverCall.systemPrompt, /workdesk browser stop/)
  assert.match(driverCall.systemPrompt, /ONE `workdesk browser \.\.\.` command per Bash call/)
  assert.match(driverCall.systemPrompt, /frame-scoped/i)
  assert.match(driverCall.systemPrompt, /--allow-origin/)

  assert.match(driverCall.prompt, /--headed/)
  assert.match(driverCall.prompt, /--allow-origin http:\/\/127\.0\.0\.1:8787/)
  assert.match(driverCall.prompt, /--viewport 390x844/)
  assert.match(driverCall.prompt, /--theme dark/)

  assert.equal(result.status, 'issues_found')
  assert.equal(result.exitCode, 0)
  assert.equal(result.findings.parsedFromJson, true)
  assert.deepEqual(result.findings.frames, ['main', 'f1 (iframe#preview)'])
  assert.equal(result.findings.checks.length, 2)
  assert.equal(result.trace, null)

  assert.match(outputText, /Inspect: ISSUES FOUND/)
  assert.match(outputText, /\[PASS\] Open login page/)
  assert.match(outputText, /\[FAIL\] Click submit in preview/)
  assert.match(outputText, /Console errors \(1\):/)
  assert.match(outputText, /Network errors \(1\):/)
  assert.match(outputText, /Cost: BROWSER_DRIVER \(Haiku 5\.5 · 1 tools · 0 MCP · turns=1 · \$/)
})

test('supports --haiku, --sonnet, and --model override inference and prose fallback when JSON is omitted', async t => {
  const dir = makeTempDir(t)
  const { calls, runner } = makeMockRunner([
    { text: 'Checked the page and saw a broken layout on mobile.' },
    { text: '```workdesk-result\n{"summary":"All good","status":"pass","frames":[],"checks":[],"consoleErrors":[],"networkErrors":[],"exportCheckSpec":null,"suggestedNextStep":""}\n```' },
    { text: '```workdesk-result\n{"summary":"Sonnet pass","status":"pass","frames":[],"checks":[],"consoleErrors":[],"networkErrors":[],"exportCheckSpec":null,"suggestedNextStep":""}\n```' },
  ])

  const haikuProse = await runInspect({
    url: 'http://localhost:3000',
    goal: 'Check mobile layout',
    haiku: true,
    maxTurns: 0,
    cwd: dir,
    env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
    authConfig: makeDummyAuth(dir),
    claudeRunner: runner,
    stopBrowser: async () => {},
    write: () => {},
    writeTicker: () => {},
  })

  assert.equal(calls[0].modelFamily, 'haiku')
  assert.equal(calls[0].maxTurns, 1)
  assert.equal(haikuProse.findings.parsedFromJson, false)
  assert.equal(haikuProse.findings.status, 'issues_found')
  assert.equal(haikuProse.findings.summary, 'Checked the page and saw a broken layout on mobile.')

  await runInspect({
    url: 'http://localhost:3000',
    goal: 'Verify page with explicit model',
    modelOverride: 'claude-opus-5-5',
    cwd: dir,
    env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
    authConfig: makeDummyAuth(dir),
    claudeRunner: runner,
    stopBrowser: async () => {},
    write: () => {},
    writeTicker: () => {},
  })

  assert.equal(calls[1].modelFamily, 'opus')
  assert.equal(calls[1].modelOverride, 'claude-opus-5-5')

  await runInspect({
    url: 'http://localhost:3000',
    goal: 'Verify page with sonnet upgrade',
    sonnet: true,
    cwd: dir,
    env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
    authConfig: makeDummyAuth(dir),
    claudeRunner: runner,
    stopBrowser: async () => {},
    write: () => {},
    writeTicker: () => {},
  })

  assert.equal(calls[2].modelFamily, 'sonnet')
})

test('guaranteed cleanup runs stopBrowser on driver crash, error result, and turn-cap exhaustion', async t => {
  const dir = makeTempDir(t)

  // 1. Driver throws
  let stops1 = 0
  const throwingRunner = makeMockRunner([{ throwError: new Error('spawn failed') }])
  await assert.rejects(
    () =>
      runInspect({
        url: 'http://127.0.0.1:3000',
        goal: 'Check app',
        cwd: dir,
        env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
        authConfig: makeDummyAuth(dir),
        claudeRunner: throwingRunner.runner,
        stopBrowser: async () => {
          stops1 += 1
        },
        write: () => {},
        writeTicker: () => {},
      }),
    /spawn failed/,
  )
  assert.equal(stops1, 1)

  // 2. Driver returns isError with empty text
  let stops2 = 0
  const errRunner = makeMockRunner([{ isError: true, exitCode: 1, errorText: 'auth error', text: '' }])
  await assert.rejects(
    () =>
      runInspect({
        url: 'http://127.0.0.1:3000',
        goal: 'Check app',
        cwd: dir,
        env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
        authConfig: makeDummyAuth(dir),
        claudeRunner: errRunner.runner,
        stopBrowser: async () => {
          stops2 += 1
        },
        write: () => {},
        writeTicker: () => {},
      }),
    /Browser driver failed: auth error/,
  )
  assert.equal(stops2, 1)

  // 3. Turn-cap exhaustion returns blocked status and still cleans up even if stopBrowser fails
  let stops3 = 0
  const capRunner = makeMockRunner([{ isTurnCapExhausted: true, subtype: 'error_max_turns', text: '' }])
  const capRes = await runInspect({
    url: 'http://127.0.0.1:3000',
    goal: 'Check app',
    cwd: dir,
    env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
    authConfig: makeDummyAuth(dir),
    claudeRunner: capRunner.runner,
    stopBrowser: async () => {
      stops3 += 1
      throw new Error('stop failed harmlessly')
    },
    write: () => {},
    writeTicker: () => {},
  })
  assert.equal(stops3, 1)
  assert.equal(capRes.status, 'blocked')
  assert.equal(capRes.exitCode, 1)
})

test('Stage 2 CODE_TRACE runs 3-tool Haiku or Opus with bounded <= 8 KB prompt, saves 0600 spec, and outputs JSON', async t => {
  const dir = makeTempDir(t)
  const hugeBlob = 'x'.repeat(12_000)
  const specPath = join(dir, 'nested', 'specs', 'login-check.json')

  // Verify buildCodeTracePrompt strictly stays <= 8192 bytes and omits exportCheckSpec
  const boundedPrompt = buildCodeTracePrompt({
    url: 'http://127.0.0.1:4173/',
    goal: 'Find failing submit handler',
    findings: {
      summary: hugeBlob,
      status: 'issues_found',
      frames: ['main'],
      checks: [{ action: 'Submit', actual: '500', status: 'fail', error: 'TypeError' }],
      consoleErrors: [hugeBlob],
      networkErrors: ['500 /api/login'],
      exportCheckSpec: { url: 'http://127.0.0.1:4173/', secretMarker: 'OMIT_ME' },
      suggestedNextStep: 'Check handler',
      parsedFromJson: true,
    },
  })
  assert.ok(Buffer.byteLength(boundedPrompt, 'utf8') <= 8192)
  assert.equal(boundedPrompt.includes('OMIT_ME'), false)

  // Test --trace (Haiku, effort low) + --save-spec + --json
  const { calls: traceCalls, runner: traceRunner } = makeMockRunner([
    {
      text: [
        '```workdesk-result',
        JSON.stringify({
          summary: 'Submit failed with HTTP 500.',
          status: 'issues_found',
          frames: ['main'],
          checks: [{ action: 'Submit form', expected: '200', actual: '500', status: 'fail' }],
          consoleErrors: ['Unhandled rejection in submitHandler'],
          networkErrors: ['500 POST http://127.0.0.1:4173/api/login'],
          exportCheckSpec: {
            url: 'http://127.0.0.1:4173/',
            viewport: '1280x800',
            theme: 'light',
            steps: [{ action: 'click', target: '@e2' }],
          },
          suggestedNextStep: 'Inspect src/routes/login.ts',
        }),
        '```',
      ].join('\n'),
    },
    {
      text: 'Root cause: `src/routes/login.ts:42` dereferences `req.body.email` before validating payload.',
      usage: { input: 2000, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 4000, output: 180, webSearchRequests: 0 },
    },
  ])

  let jsonOut = ''
  const haikuTraceRes = await runInspect({
    url: 'http://127.0.0.1:4173/',
    goal: 'Diagnose login submit 500',
    trace: true,
    saveSpec: specPath,
    json: true,
    cwd: dir,
    env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
    authConfig: makeDummyAuth(dir),
    claudeRunner: traceRunner,
    stopBrowser: async () => {},
    write: chunk => {
      jsonOut += chunk
    },
    writeTicker: () => {},
  })

  assert.equal(traceCalls.length, 2)
  const stage2Call = traceCalls[1]
  assert.equal(stage2Call.modelFamily, 'haiku')
  assert.equal(stage2Call.isolation, 'bare')
  assert.deepEqual(stage2Call.tools, ['Read', 'Glob', 'Grep'])
  assert.deepEqual(stage2Call.allowedTools, ['Read', 'Glob', 'Grep'])
  assert.equal(stage2Call.permissionMode, 'default')
  assert.equal(stage2Call.maxTurns, 16)
  assert.equal(stage2Call.effort, 'low')
  assert.equal(stage2Call.keepWarm, true)
  assert.equal(stage2Call.persistSession, true)
  assert.ok(Buffer.byteLength(stage2Call.prompt, 'utf8') <= 8192)

  assert.equal(existsSync(specPath), true)
  assert.equal(statSync(specPath).mode & 0o777, 0o600)
  const savedSpec = JSON.parse(readFileSync(specPath, 'utf8'))
  assert.equal(savedSpec.url, 'http://127.0.0.1:4173/')

  const parsedJson = JSON.parse(jsonOut)
  assert.equal(parsedJson.stages.length, 2)
  assert.equal(parsedJson.stages[0].name, 'BROWSER_DRIVER')
  assert.equal(parsedJson.stages[1].name, 'CODE_TRACE')
  assert.equal(parsedJson.turns, 2)
  assert.equal(parsedJson.savedSpecPath, specPath)
  assert.match(parsedJson.trace.text, /src\/routes\/login\.ts:42/)
  assert.ok(Math.abs(parsedJson.totalUsd - (haikuTraceRes.stages[0].totalUsd + haikuTraceRes.stages[1].totalUsd)) < 1e-12)

  // Test --opus-trace (Opus, effort medium) + human-readable replay hint
  const { calls: opusCalls, runner: opusRunner } = makeMockRunner([
    {
      text: '```workdesk-result\n{"summary":"Found auth bug","status":"issues_found","frames":[],"checks":[{"action":"Click","actual":"401","status":"fail"}],"consoleErrors":[],"networkErrors":[],"exportCheckSpec":{"url":"http://127.0.0.1:4173/","steps":[]},"suggestedNextStep":""}\n```',
    },
    { text: 'Root cause at `src/auth.ts:18`.' },
  ])

  let humanOut = ''
  await runInspect({
    url: 'http://127.0.0.1:4173/',
    goal: 'Trace auth bug',
    opusTrace: true,
    saveSpec: specPath,
    cwd: dir,
    env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
    authConfig: makeDummyAuth(dir),
    claudeRunner: opusRunner,
    stopBrowser: async () => {},
    write: chunk => {
      humanOut += chunk
    },
    writeTicker: () => {},
  })

  assert.equal(opusCalls[1].modelFamily, 'opus')
  assert.equal(opusCalls[1].effort, 'medium')
  assert.match(humanOut, /Root Causes \(Opus 5\.5\):/)
  assert.match(humanOut, /src\/auth\.ts:18/)
  assert.match(humanOut, /Replay: workdesk browser verify http:\/\/127\.0\.0\.1:4173\/ --spec /)
  assert.match(humanOut, /BROWSER_DRIVER \(Haiku 5\.5.*\) \+ CODE_TRACE \(Opus 5\.5.*\) \| Total: \$/)
})

test('saveSpec refuses overwriting symlinks', async t => {
  const dir = makeTempDir(t)
  const target = join(dir, 'real.json')
  const link = join(dir, 'link.json')
  writeFileSync(target, '{}')
  symlinkSync(target, link)

  const { runner } = makeMockRunner([
    {
      text: '```workdesk-result\n{"summary":"ok","status":"pass","frames":[],"checks":[],"consoleErrors":[],"networkErrors":[],"exportCheckSpec":{"url":"http://127.0.0.1:3000/","steps":[]},"suggestedNextStep":""}\n```',
    },
  ])

  await assert.rejects(
    () =>
      runInspect({
        url: 'http://127.0.0.1:3000/',
        goal: 'Test symlink guard',
        saveSpec: link,
        cwd: dir,
        env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
        authConfig: makeDummyAuth(dir),
        claudeRunner: runner,
        stopBrowser: async () => {},
        write: () => {},
        writeTicker: () => {},
      }),
    /Refusing to overwrite non-regular file/,
  )
})

test('inspectCommand validates CLI flags, help, missing arguments, and --max-turns range', async () => {
  const helpOut = await captureConsoleStreams(() => inspectCommand('--help'))
  assert.equal(helpOut.exitCode, 0)
  assert.equal(helpOut.stdout, INSPECT_USAGE)

  const missingGoal = await captureConsoleStreams(() => inspectCommand('http://127.0.0.1:3000'))
  assert.equal(missingGoal.exitCode, 2)
  assert.match(missingGoal.stderr, /inspect requires <url>/)

  const badTurnsZero = await captureConsoleStreams(() =>
    inspectCommand('http://127.0.0.1:3000', 'Check page', '--max-turns', '0'),
  )
  assert.equal(badTurnsZero.exitCode, 2)
  assert.match(badTurnsZero.stderr, /--max-turns must be an integer between 1 and 120/)

  const badTurnsOver = await captureConsoleStreams(() =>
    inspectCommand('http://127.0.0.1:3000', 'Check page', '--max-turns', '121'),
  )
  assert.equal(badTurnsOver.exitCode, 2)
  assert.match(badTurnsOver.stderr, /--max-turns must be an integer between 1 and 120/)

  const badTurnsAlpha = await captureConsoleStreams(() =>
    inspectCommand('http://127.0.0.1:3000', 'Check page', '--max-turns', 'abc'),
  )
  assert.equal(badTurnsAlpha.exitCode, 2)
  assert.match(badTurnsAlpha.stderr, /--max-turns must be an integer between 1 and 120/)

  const badFlowsOver = await captureConsoleStreams(() =>
    inspectCommand('http://127.0.0.1:3000', 'Check page', '--full', '--max-flows', '13'),
  )
  assert.equal(badFlowsOver.exitCode, 2)
  assert.match(badFlowsOver.stderr, /--max-flows must be an integer between 1 and 12/)

  const unknownFlag = await captureConsoleStreams(() =>
    inspectCommand('http://127.0.0.1:3000', 'Check page', '--bogus'),
  )
  assert.equal(unknownFlag.exitCode, 2)
  assert.match(unknownFlag.stderr, /Unknown option/)

  const headedHeadlessConflict = await captureConsoleStreams(() =>
    inspectCommand('http://127.0.0.1:3000', 'Check page', '--headed', '--headless'),
  )
  assert.equal(headedHeadlessConflict.exitCode, 2)
  assert.match(headedHeadlessConflict.stderr, /Cannot combine --headed and --headless/)
})

test('workdesk inspect defaults to headed, honors --headless and WORKDESK_BROWSER_HEADLESS=1, and streams live run ledger + ticker', async t => {
  const dir = makeTempDir(t)
  const runsDir = join(dir, 'runs')
  const prompts = []
  const tickerLines = []

  const runner = async options => {
    prompts.push(options.prompt)
    options.onEvent?.({
      type: 'init',
      model: 'claude-haiku-5-5',
      tools: ['Read', 'Bash'],
      mcpCount: 0,
    })
    options.onEvent?.({
      type: 'tool_use',
      turnIndex: 2,
      toolName: 'Bash',
      summary: 'Bash: workdesk browser frames',
    })
    options.onEvent?.({
      type: 'turn_usage',
      turnIndex: 2,
      model: 'claude-haiku-5-5',
      promptTokens: 1200,
      turnUsd: 0.0004,
      runUsd: 0.0004,
      cacheHitRate: 0.75,
    })
    return {
      exitCode: 0,
      timedOut: false,
      aborted: false,
      sessionId: 'sess-live',
      requestedModel: 'claude-haiku-5-5',
      responseModel: 'claude-haiku-5-5',
      isolation: 'bare',
      text: '```workdesk-result\n{"summary":"ok","status":"pass","frames":["main"],"checks":[],"consoleErrors":[],"networkErrors":[],"exportCheckSpec":null,"suggestedNextStep":""}\n```',
      subtype: 'success',
      isError: false,
      isTurnCapExhausted: false,
      errorText: '',
      initTools: ['Read', 'Bash'],
      initMcpServers: [],
      turns: [
        {
          turnIndex: 1,
          requestKey: 'r1',
          model: 'claude-haiku-5-5',
          tools: ['Bash'],
          usage: { input: 300, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 900, output: 80, webSearchRequests: 0 },
          promptTokens: 1200,
          turnUsd: 0.0004,
          runUsd: 0.0004,
          isWarm: true,
          pricedBy: 'exact',
        },
      ],
      usage: { input: 300, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 900, output: 80, webSearchRequests: 0 },
      totalUsd: 0.0004,
      reportedCostUsd: null,
      durationMs: 12,
    }
  }

  // 1. Default is headed
  const res1 = await runInspect({
    url: 'http://127.0.0.1:4173/',
    goal: 'Check live run',
    cwd: dir,
    env: { WORKDESK_RUNS_DIR: runsDir },
    authConfig: makeDummyAuth(dir),
    claudeRunner: runner,
    stopBrowser: async () => {},
    write: () => {},
    writeTicker: line => tickerLines.push(line),
  })
  assert.match(prompts[0], /Start command: workdesk browser start --headed/)
  assert.ok(tickerLines.some(l => l.includes(`Live monitor: http://127.0.0.1:4747/runs?id=${res1.runId}`)))
  assert.ok(tickerLines.some(l => l.includes('▸ [BROWSER_DRIVER · t2] Bash: workdesk browser frames')))

  const liveRun = readRunSummary(res1.runId, { WORKDESK_RUNS_DIR: runsDir })
  assert.ok(liveRun)
  assert.equal(liveRun.graphName, 'inspect')
  assert.equal(liveRun.status, 'completed')
  assert.ok(liveRun.startedAt)
  assert.match(liveRun.title ?? '', /Inspect http:\/\/127\.0\.0\.1:4173\//)
  assert.ok(liveRun.events.some(e => e.kind === 'tool' && e.summary === 'Bash: workdesk browser frames'))

  // 2. --headless omits --headed
  await runInspect({
    url: 'http://127.0.0.1:4173/',
    goal: 'Check headless flag',
    headless: true,
    cwd: dir,
    env: { WORKDESK_RUNS_DIR: runsDir },
    authConfig: makeDummyAuth(dir),
    claudeRunner: runner,
    stopBrowser: async () => {},
    write: () => {},
    writeTicker: () => {},
  })
  assert.match(prompts[1], /Start command: workdesk browser start --viewport/)
  assert.doesNotMatch(prompts[1], /--headed/)

  // 3. WORKDESK_BROWSER_HEADLESS=1 omits --headed
  await runInspect({
    url: 'http://127.0.0.1:4173/',
    goal: 'Check env headless',
    cwd: dir,
    env: { WORKDESK_RUNS_DIR: runsDir, WORKDESK_BROWSER_HEADLESS: '1' },
    authConfig: makeDummyAuth(dir),
    claudeRunner: runner,
    stopBrowser: async () => {},
    write: () => {},
    writeTicker: () => {},
  })
  assert.doesNotMatch(prompts[2], /--headed/)

  // 4. browser start --headed --headless exits 2; shell completions include --headless
  const origExit = process.exit
  const origErr = process.stderr.write.bind(process.stderr)
  let browserErr = ''
  let exitThrown = null
  process.stderr.write = chunk => {
    browserErr += String(chunk)
    return true
  }
  process.exit = code => {
    exitThrown = code
    throw new Error(`EXIT_${code}`)
  }
  try {
    await assert.rejects(() => browserCommand('start', '--headed', '--headless'), /EXIT_2/)
    assert.equal(exitThrown, 2)
    assert.match(browserErr, /Cannot combine --headed and --headless/)
  } finally {
    process.exit = origExit
    process.stderr.write = origErr
  }

  const completions = buildCompletionsByShell({
    appName: 'workdesk',
    commandGuide: [{ name: 'inspect', purpose: 'inspect' }],
    commandsTakingKind: ['list'],
    commandsTakingFiles: ['save'],
    shells: ['fish', 'zsh', 'bash'],
    listOptions: [],
    searchOptions: [],
    archiveOptions: [],
    tickOptions: [],
  })
  assert.match(completions.bash, /--headless/)
  assert.match(completions.fish, /-l headless/)
  assert.match(completions.zsh, /--headless/)
})

test('validateExportCheckSpec rejects prototype pollution, invalid url/steps, and oversized specs; runInspect refuses saving invalid specs', async t => {
  const dir = makeTempDir(t)
  const validSpec = {
    url: 'http://127.0.0.1:4173/',
    steps: [{ action: 'click', target: '@e1' }],
  }
  assert.deepEqual(validateExportCheckSpec(validSpec), validSpec)
  assert.equal(validateExportCheckSpec(null), null)
  assert.equal(validateExportCheckSpec(['not-an-object']), null)
  assert.equal(validateExportCheckSpec(JSON.parse('{"__proto__":{"polluted":true}}')), null)
  assert.equal(validateExportCheckSpec({ constructor: { x: 1 } }), null)
  assert.equal(validateExportCheckSpec({ prototype: {} }), null)
  assert.equal(validateExportCheckSpec({ url: 'javascript:alert(1)' }), null)
  assert.equal(validateExportCheckSpec({ url: 'http://127.0.0.1:3000/bad url' }), null)
  assert.equal(validateExportCheckSpec({ steps: [{ target: '@e1' }] }), null)
  assert.equal(validateExportCheckSpec({ steps: 'not-array' }), null)
  assert.equal(validateExportCheckSpec({}), null)
  assert.equal(validateExportCheckSpec({ foo: 'bar' }), null)
  assert.equal(validateExportCheckSpec({ steps: [] }), null)
  assert.equal(validateExportCheckSpec({ padding: 'a'.repeat(70 * 1024) }), null)

  const specPath = join(dir, 'invalid-spec.json')
  const { runner } = makeMockRunner([
    {
      text: '```workdesk-result\n{"summary":"ok","status":"pass","frames":[],"checks":[],"consoleErrors":[],"networkErrors":[],"exportCheckSpec":{"url":"javascript:alert(1)","steps":[]},"suggestedNextStep":""}\n```',
    },
  ])
  const res = await runInspect({
    url: 'http://127.0.0.1:3000/',
    goal: 'Reject unsafe spec',
    saveSpec: specPath,
    cwd: dir,
    env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
    authConfig: makeDummyAuth(dir),
    claudeRunner: runner,
    stopBrowser: async () => {},
    write: () => {},
    writeTicker: () => {},
  })
  assert.equal(res.findings.exportCheckSpec, null)
  assert.equal(res.savedSpecPath, null)
  assert.equal(existsSync(specPath), false)
})

test('parseBrowserDriverFindings strips unsafe ANSI, OSC, C1, and BiDi controls', () => {
  const res = {
    exitCode: 0,
    timedOut: false,
    aborted: false,
    sessionId: 's1',
    requestedModel: 'haiku',
    responseModel: 'claude-haiku-5-5',
    isolation: 'bare',
    text: `\`\`\`workdesk-result
${JSON.stringify({
  summary: 'Broken \x1b[31mbutton\x1b[0m\x1b]0;spoof\x07',
  status: 'issues_found',
  frames: ['main\u202e'],
  checks: [{ action: 'Click \x1b[2J', expected: '200\u009b', actual: '500\x00', status: 'fail', error: 'Boom\x1b[31m' }],
  consoleErrors: ['Err\x1b[31m'],
  networkErrors: ['500\u200b'],
  exportCheckSpec: null,
  suggestedNextStep: 'Fix \x1b[32mnow\x1b[0m',
})}
\`\`\``,
    subtype: 'success',
    isError: false,
    isTurnCapExhausted: false,
    errorText: '',
    initTools: ['Bash'],
    initMcpServers: [],
    turns: [],
    usage: { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0, webSearchRequests: 0 },
    totalUsd: 0,
    reportedCostUsd: null,
    durationMs: 1,
  }
  const findings = parseBrowserDriverFindings(res)
  assert.equal(findings.summary, 'Broken button')
  assert.deepEqual(findings.frames, ['main'])
  assert.equal(findings.checks[0].action, 'Click')
  assert.equal(findings.checks[0].expected, '200')
  assert.equal(findings.checks[0].actual, '500')
  assert.equal(findings.checks[0].error, 'Boom')
  assert.deepEqual(findings.consoleErrors, ['Err'])
  assert.deepEqual(findings.networkErrors, ['500'])
  assert.equal(findings.suggestedNextStep, 'Fix now')
})

test('interactive [p] Plan a fix bridge triggers workdesk plan on issues_found and respects q, pass, json, and noPlanPrompt', async t => {
  const dir = makeTempDir(t)
  const specPath = join(dir, 'repro.json')
  const issuesPayload = JSON.stringify({
    summary: 'Submit button fails with 500.',
    status: 'issues_found',
    frames: ['main'],
    checks: [{ action: 'Click Submit', expected: '200', actual: '500', status: 'fail', error: 'HTTP 500' }],
    consoleErrors: [],
    networkErrors: ['500 /api/save'],
    exportCheckSpec: { url: 'http://127.0.0.1:4173/', steps: [{ action: 'click', target: '@e1' }] },
    suggestedNextStep: 'Check API route',
  })

  // 1. Pressing 'p' launches runPlanCommand(['plan', goal], cwd)
  const { runner: r1 } = makeMockRunner([
    { text: `\`\`\`workdesk-result\n${issuesPayload}\n\`\`\`` },
    { text: 'Root cause in `src/save.ts:12`.' },
  ])
  const planCalls = []
  let out1 = ''
  const res1 = await runInspect({
    url: 'http://127.0.0.1:4173/',
    goal: 'Test save',
    trace: true,
    saveSpec: specPath,
    cwd: dir,
    env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
    authConfig: makeDummyAuth(dir),
    claudeRunner: r1,
    stopBrowser: async () => {},
    isTTY: true,
    readKey: async () => 'p',
    runPlanCommand: async (args, callCwd) => {
      planCalls.push({ args, cwd: callCwd })
      return 0
    },
    write: chunk => {
      out1 += chunk
    },
    writeTicker: () => {},
  })
  assert.match(out1, /\[p\] Plan a fix from these findings · \[q\/Enter\] Done: /)
  assert.equal(planCalls.length, 1)
  assert.equal(planCalls[0].cwd, dir)
  assert.equal(planCalls[0].args[0], 'plan')
  assert.match(planCalls[0].args[1], /Fix issue on http:\/\/127\.0\.0\.1:4173\/: Submit button fails with 500\./)
  assert.match(planCalls[0].args[1], /Click Submit \(HTTP 500\)/)
  assert.match(planCalls[0].args[1], /src\/save\.ts:12/)
  assert.match(planCalls[0].args[1], new RegExp(`Verify with: workdesk browser verify http://127\\.0\\.0\\.1:4173/ --spec `))
  assert.equal(res1.exitCode, 0)

  // 2. Pressing 'q' does NOT call runPlanCommand
  const { runner: r2 } = makeMockRunner([{ text: `\`\`\`workdesk-result\n${issuesPayload}\n\`\`\`` }])
  let called2 = false
  await runInspect({
    url: 'http://127.0.0.1:4173/',
    goal: 'Test save',
    cwd: dir,
    env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
    authConfig: makeDummyAuth(dir),
    claudeRunner: r2,
    stopBrowser: async () => {},
    isTTY: true,
    readKey: async () => 'q',
    runPlanCommand: async () => {
      called2 = true
      return 0
    },
    write: () => {},
    writeTicker: () => {},
  })
  assert.equal(called2, false)

  // 3. noPlanPrompt, json, and pass never prompt or call runPlanCommand
  const { runner: r3 } = makeMockRunner([
    { text: `\`\`\`workdesk-result\n${issuesPayload}\n\`\`\`` },
    { text: `\`\`\`workdesk-result\n${issuesPayload}\n\`\`\`` },
    { text: '```workdesk-result\n{"summary":"ok","status":"pass","frames":[],"checks":[],"consoleErrors":[],"networkErrors":[],"exportCheckSpec":null,"suggestedNextStep":""}\n```' },
  ])
  for (const extra of [{ noPlanPrompt: true }, { json: true }, {}]) {
    await runInspect({
      url: 'http://127.0.0.1:4173/',
      goal: 'Test skip',
      cwd: dir,
      env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
      authConfig: makeDummyAuth(dir),
      claudeRunner: r3,
      stopBrowser: async () => {},
      isTTY: true,
      readKey: async () => {
        throw new Error('readKey must not be called')
      },
      runPlanCommand: async () => {
        throw new Error('runPlanCommand must not be called')
      },
      write: () => {},
      writeTicker: () => {},
      ...extra,
    })
  }
})

test('runInspect --full executes BROWSER_SCOUT then fresh per-flow workers over one live browser session and merges findings', async t => {
  const dir = makeTempDir(t)
  const scoutPayload = JSON.stringify({
    frames: ['main', 'f1', 'f2'],
    summary: 'Compare page with shop selector and catalog tabs',
    flows: [
      { id: 'flow-1', title: 'Shop selector', goal: 'Open shop dropdown and check sync across f1/f2' },
      { id: 'flow-2', title: 'Catalog scroll', goal: 'Scroll f1 catalog and check f2 scroll sync' },
    ],
  })
  const flow1Payload = JSON.stringify({
    summary: 'Dropdown opens in f1 only',
    status: 'issues_found',
    frames: ['main', 'f1', 'f2'],
    checks: [
      {
        action: 'Click `Select your shop` in `f1`',
        expected: 'Dropdown opens in both frames',
        actual: 'Opened in `f1`, stayed collapsed in `f2`',
        status: 'fail',
      },
    ],
    consoleErrors: [],
    networkErrors: [],
    exportCheckSpec: { url: 'http://127.0.0.1:4173/', steps: [{ action: 'click', target: '@e2' }] },
    suggestedNextStep: 'Forward combobox click events',
  })
  const flow2Payload = JSON.stringify({
    summary: 'Scroll synced cleanly',
    status: 'pass',
    frames: ['main', 'f1', 'f2'],
    checks: [
      {
        action: 'Scroll `f1` down 400px',
        expected: '`f2` mirrors scroll',
        actual: 'Both frames scrolled',
        status: 'ok',
      },
    ],
    consoleErrors: [],
    networkErrors: [],
    exportCheckSpec: null,
    suggestedNextStep: '',
  })

  const { calls, runner } = makeMockRunner([
    { text: `\`\`\`workdesk-result\n${scoutPayload}\n\`\`\`` },
    { text: `\`\`\`workdesk-result\n${flow1Payload}\n\`\`\`` },
    { text: `\`\`\`workdesk-result\n${flow2Payload}\n\`\`\`` },
  ])
  let stopCalls = 0
  let outputText = ''

  const res = await runInspect({
    url: 'http://127.0.0.1:4173/',
    goal: 'Test the entire compare app across both iframes',
    full: true,
    maxFlows: 4,
    cwd: dir,
    env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
    authConfig: makeDummyAuth(dir),
    claudeRunner: runner,
    stopBrowser: async () => {
      stopCalls += 1
    },
    noPlanPrompt: true,
    write: chunk => {
      outputText += chunk
    },
    writeTicker: () => {},
  })

  assert.equal(calls.length, 3)
  assert.equal(stopCalls, 1)
  assert.equal(res.status, 'issues_found')
  assert.deepEqual(res.stages.map(s => s.name), ['BROWSER_SCOUT', 'BROWSER_FLOW_1', 'BROWSER_FLOW_2'])
  assert.equal(res.findings.checks.length, 2)
  assert.match(res.findings.checks[0].action, /^\[Shop selector\]/)
  assert.match(res.findings.checks[1].action, /^\[Catalog scroll\]/)
  assert.deepEqual(res.findings.exportCheckSpec, {
    url: 'http://127.0.0.1:4173/',
    steps: [{ action: 'click', target: '@e2' }],
  })
  // Flow 2 receives Flow 1 summary context without restarting browser
  assert.match(calls[2].prompt, /Prior flows completed:/)
  assert.match(calls[2].prompt, /Shop selector \(issues_found\)/)
  assert.match(outputText, /BROWSER_SCOUT/)
  assert.match(outputText, /BROWSER_FLOW_1/)
  assert.match(outputText, /BROWSER_FLOW_2/)

  // Verify pure helpers handle fallback when scout returns prose
  const fallbackPlan = parseSweepPlan({ ...calls[0], text: 'Plain text map' }, 'Check app', 3)
  assert.equal(fallbackPlan.flows.length, 1)
  assert.equal(fallbackPlan.flows[0].goal, 'Check app')
  const merged = mergeSweepFindings('App map', ['main'], [])
  assert.equal(merged.status, 'pass')
})

test('runInspect runs 3-tool Haiku CONTEXT_BRIEF by default (matching driver model) and injects approved plan into driver prompt', async t => {
  const dir = makeTempDir(t)
  const briefText = '- Sync toggle starts ON (`useState(true)`) in `compare-views.tsx:384`.\n- Click shop dropdown in `f1`, verify `f2` mirrors.'
  const driverPayload = JSON.stringify({
    summary: 'Tested sync with toggle kept ON',
    status: 'issues_found',
    frames: ['main', 'f1', 'f2'],
    checks: [],
    consoleErrors: [],
    networkErrors: [],
    exportCheckSpec: null,
    suggestedNextStep: '',
  })

  const { calls, runner } = makeMockRunner([
    { text: briefText },
    { text: `\`\`\`workdesk-result\n${driverPayload}\n\`\`\`` },
  ])

  const res = await runInspect({
    url: 'http://127.0.0.1:4173/compare',
    goal: 'Test iframe click sync',
    contextBrief: true,
    cwd: dir,
    env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
    authConfig: makeDummyAuth(dir),
    claudeRunner: runner,
    stopBrowser: async () => {},
    noPlanPrompt: true,
    write: () => {},
    writeTicker: () => {},
  })

  assert.equal(calls.length, 2)
  assert.equal(calls[0].modelFamily, 'haiku')
  assert.equal(calls[0].effort, 'medium')
  assert.deepEqual(calls[0].tools, ['Read', 'Glob', 'Grep'])
  assert.equal(calls[0].maxTurns, 8)
  assert.equal(calls[1].modelFamily, 'haiku')
  assert.match(calls[1].prompt, /Approved Test Plan & Repo Context/)
  assert.match(calls[1].prompt, /Sync toggle starts ON/)
  assert.deepEqual(res.stages.map(s => s.name), ['CONTEXT_BRIEF', 'BROWSER_DRIVER'])
})

test('runInspect interactive test-plan loop revises via [e] and re-prompts before running, replaces via [w], and cancels via [q]', async t => {
  const dir = makeTempDir(t)
  const badBrief = '- Wrong plan: toggle sync switch off first.'
  const revisedBrief = '- Sync toggle starts ON; do NOT toggle it.\n1. Pick Shop A in f1, click Continue.\n2. Check category dropdown mirrors in f2.'
  const driverPayload = JSON.stringify({
    summary: 'Followed revised plan',
    status: 'pass',
    frames: ['main', 'f1', 'f2'],
    checks: [],
    consoleErrors: [],
    networkErrors: [],
    exportCheckSpec: null,
    suggestedNextStep: '',
  })

  // 1. [e] revises the plan with AI, displays the revised plan, and RE-PROMPTS until user explicitly presses Enter (never launches browser right after [e])
  const { calls: reviseCalls, runner: reviseRunner } = makeMockRunner([
    { text: badBrief },
    { text: revisedBrief },
    { text: `\`\`\`workdesk-result\n${driverPayload}\n\`\`\`` },
  ])
  const keys1 = ['x', 'e', '\r']
  let out1 = ''
  const reviseRes = await runInspect({
    url: 'http://127.0.0.1:4173/compare',
    goal: 'Test sync',
    contextBrief: true,
    cwd: dir,
    env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
    authConfig: makeDummyAuth(dir),
    claudeRunner: reviseRunner,
    stopBrowser: async () => {},
    isTTY: true,
    readKey: async () => keys1.shift() ?? 'q',
    readLine: async () => 'Do NOT toggle sync off; pick Shop A, click Continue, then test category dropdown',
    write: chunk => {
      out1 += chunk
    },
    writeTicker: () => {},
  })
  assert.equal(reviseRes.status, 'pass')
  assert.equal(reviseCalls.length, 3)
  assert.equal(reviseCalls[1].modelFamily, 'haiku')
  assert.match(reviseCalls[1].prompt, /Do NOT toggle sync off/)
  assert.match(out1, /Revised Test Plan:/)
  // Driver receives the REVISED plan only (broken draft completely replaced!)
  assert.match(reviseCalls[2].prompt, /Pick Shop A in f1, click Continue/)
  assert.doesNotMatch(reviseCalls[2].prompt, /Wrong plan: toggle sync switch off first/)

  // 2. [e] then [q] after seeing revised plan cancels WITHOUT ever opening Chromium
  const { calls: abortAfterEditCalls, runner: abortAfterEditRunner } = makeMockRunner([
    { text: badBrief },
    { text: revisedBrief },
  ])
  const keys2 = ['e', 'q']
  let stopCalls2 = 0
  const abortAfterEditRes = await runInspect({
    url: 'http://127.0.0.1:4173/compare',
    goal: 'Test sync',
    contextBrief: true,
    cwd: dir,
    env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
    authConfig: makeDummyAuth(dir),
    claudeRunner: abortAfterEditRunner,
    stopBrowser: async () => {
      stopCalls2 += 1
    },
    isTTY: true,
    readKey: async () => keys2.shift() ?? 'q',
    readLine: async () => 'Fix it',
    write: () => {},
    writeTicker: () => {},
  })
  assert.equal(abortAfterEditRes.exitCode, 0)
  assert.equal(abortAfterEditCalls.length, 2)
  assert.equal(stopCalls2, 0)

  // 3. [w] replaces AI brief completely with user's own plan (0 extra AI calls) and loops back for confirmation
  const { calls: ownPlanCalls, runner: ownPlanRunner } = makeMockRunner([
    { text: badBrief },
    { text: `\`\`\`workdesk-result\n${driverPayload}\n\`\`\`` },
  ])
  const keys3 = ['w', '\r']
  const ownPlanRes = await runInspect({
    url: 'http://127.0.0.1:4173/compare',
    goal: 'Test sync',
    contextBrief: true,
    cwd: dir,
    env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
    authConfig: makeDummyAuth(dir),
    claudeRunner: ownPlanRunner,
    stopBrowser: async () => {},
    isTTY: true,
    readKey: async () => keys3.shift() ?? 'q',
    readLine: async () => 'Select store 1, click Continue, open the filter dropdown in f1 and check f2',
    write: () => {},
    writeTicker: () => {},
  })
  assert.equal(ownPlanRes.status, 'pass')
  assert.equal(ownPlanCalls.length, 2)
  assert.match(ownPlanCalls[1].prompt, /User-authored test plan/)
  assert.match(ownPlanCalls[1].prompt, /Select store 1, click Continue/)
  assert.doesNotMatch(ownPlanCalls[1].prompt, /Wrong plan: toggle sync switch off first/)

  // 4. [q] cancels immediately without calling BROWSER_DRIVER or opening Chromium
  const { calls: cancelCalls, runner: cancelRunner } = makeMockRunner([{ text: badBrief }])
  let cancelStopCalls = 0
  const cancelRes = await runInspect({
    url: 'http://127.0.0.1:4173/compare',
    goal: 'Test sync',
    contextBrief: true,
    cwd: dir,
    env: { WORKDESK_RUNS_DIR: join(dir, 'runs') },
    authConfig: makeDummyAuth(dir),
    claudeRunner: cancelRunner,
    stopBrowser: async () => {
      cancelStopCalls += 1
    },
    isTTY: true,
    readKey: async () => 'q',
    write: () => {},
    writeTicker: () => {},
  })
  assert.equal(cancelRes.exitCode, 0)
  assert.equal(cancelCalls.length, 1)
  assert.equal(cancelStopCalls, 0)
})
