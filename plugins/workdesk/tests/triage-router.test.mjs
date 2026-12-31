import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'

import { loadClaudeAuthConfig } from '../scripts/claude-driver.mjs'
import { priceUsage } from '../scripts/spend.mjs'
import {
  countHandoffHaikuReadyItems,
  runStartCommand,
  startCommand,
  triageTask,
} from '../scripts/triage-router.mjs'
import {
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

beforeEach(() => {
  prevCwd = process.cwd()
  prevWorkdeskDir = process.env.CLAUDE_WORKDESK_DIR
  prevHandoffsDir = process.env.CLAUDE_HANDOFFS_DIR
  setupSandbox()
  process.env.CLAUDE_WORKDESK_DIR = sandbox.env.CLAUDE_WORKDESK_DIR
  process.env.CLAUDE_HANDOFFS_DIR = sandbox.env.CLAUDE_HANDOFFS_DIR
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
  teardownSandbox()
})

const makeMockRunner = (responseText, overrides = {}) => {
  const calls = []
  const runner = async options => {
    calls.push(options)
    const usage = {
      input: 420,
      cacheWrite5m: 0,
      cacheWrite1h: 0,
      cacheRead: 0,
      output: 38,
      webSearchRequests: 0,
      ...overrides.usage,
    }
    const priced = priceUsage({
      model: overrides.responseModel ?? 'global.anthropic.claude-haiku-5-5',
      fallbackFamily: 'haiku',
      ...usage,
    })
    return {
      exitCode: overrides.exitCode ?? 0,
      timedOut: false,
      aborted: false,
      sessionId: 'mock-triage-sess',
      requestedModel: options.authConfig.modelByFamily.haiku,
      responseModel: overrides.responseModel ?? 'global.anthropic.claude-haiku-5-5',
      isolation: options.isolation ?? 'bare',
      text: responseText,
      subtype: overrides.subtype ?? 'success',
      isError: overrides.isError ?? false,
      isTurnCapExhausted: false,
      errorText: overrides.errorText ?? '',
      initTools: [],
      initMcpServers: [],
      turns: [],
      usage,
      totalUsd: overrides.totalUsd ?? priced.usd,
      reportedCostUsd: null,
      durationMs: 12,
    }
  }
  return { calls, runner }
}

const haikuReadyHandoff = (openCount, extraBody = '') => {
  const items = Array.from({ length: openCount }, (_, idx) => {
    const num = idx + 1
    return `- [ ] ${num}. Update \`src/file-${num}.mts\` handler. Check: \`node --test\``
  }).join('\n')

  return `${VALID_HANDOFF.replace(
    /## Next steps\n\n[\s\S]*?(?=\n## )/,
    `## Next steps\n\n${items}\n${extraBody}`,
  )}`
}

test('0-token pre-rule routes #plan:<id> and saved plan file paths straight to build_graph at $0 triage', async () => {
  const saved = save('plan', VALID_PLAN)
  assert.equal(saved.status, 0, saved.stderr)
  const planId = idOf(saved)
  const planPath = savedFileOf(saved)

  let runnerCalled = false
  const neverRun = async () => {
    runnerCalled = true
    throw new Error('claudeRunner must not run for deterministic pre-rules')
  }

  const byRef = await triageTask(`#plan:${planId}`, {
    cwd: sandbox.repositoryDir,
    claudeRunner: neverRun,
  })
  assert.equal(runnerCalled, false)
  assert.equal(byRef.route, 'build_graph')
  assert.equal(byRef.usedPreRule, true)
  assert.equal(byRef.preRule, 'plan_reference')
  assert.equal(byRef.triageUsd, 0)
  assert.equal(byRef.targetRef, `#plan:${planId}`)
  assert.match(byRef.command, /^workdesk run /)

  const byPath = await triageTask(planPath, {
    cwd: sandbox.repositoryDir,
    claudeRunner: neverRun,
  })
  assert.equal(runnerCalled, false)
  assert.equal(byPath.route, 'build_graph')
  assert.equal(byPath.usedPreRule, true)
  assert.equal(byPath.triageUsd, 0)
  assert.equal(byPath.command, `workdesk run ${planPath}`)
})

test('0-token pre-rule routes N/N Haiku-ready #handoff:<id> (<10 open, no linked #plan:) to direct_haiku at $0 triage', async () => {
  mkdirSync(join(sandbox.repositoryDir, 'src'), { recursive: true })
  const handoffRes = save('handoff', haikuReadyHandoff(3))
  assert.equal(handoffRes.status, 0, handoffRes.stderr)
  const handoffId = idOf(handoffRes)

  let runnerCalled = false
  const decision = await triageTask(`#handoff:${handoffId}`, {
    cwd: sandbox.repositoryDir,
    claudeRunner: async () => {
      runnerCalled = true
      throw new Error('should not invoke classifier')
    },
  })

  assert.equal(runnerCalled, false)
  assert.equal(decision.route, 'direct_haiku')
  assert.equal(decision.usedPreRule, true)
  assert.equal(decision.preRule, 'handoff_haiku_ready')
  assert.equal(decision.triageUsd, 0)
  assert.equal(decision.targetRef, `#handoff:${handoffId}`)
  assert.equal(decision.command, `workdesk pickup-haiku ${handoffId}`)
})

test('handoffs that are partial Haiku-ready, >=10 open items, or have a linked #plan: fall back to TRIAGE_ROUTER', async () => {
  // 1. Mixed Haiku-ready (1/2)
  const mixedDoc = VALID_HANDOFF.replace(
    /## Next steps\n\n[\s\S]*?(?=\n## )/,
    `## Next steps\n\n- [ ] 1. Needs Opus: redesign auth flow\n- [ ] 2. Update \`src/file-2.mts\` handler. Check: \`node --test\`\n`,
  )
  const mixedSaved = save('handoff', mixedDoc)
  assert.equal(mixedSaved.status, 0, mixedSaved.stderr)
  const mixedMock = makeMockRunner(
    '```workdesk-result\n{"route":"plan_and_build","rationale":"Includes Needs Opus auth redesign."}\n```',
  )
  const mixedRes = await triageTask(`#handoff:${idOf(mixedSaved)}`, {
    cwd: sandbox.repositoryDir,
    claudeRunner: mixedMock.runner,
  })
  assert.equal(mixedMock.calls.length, 1)
  assert.equal(mixedRes.usedPreRule, false)
  assert.equal(mixedRes.route, 'plan_and_build')

  // 2. 10/10 open items (>= 10 threshold)
  const tenSaved = save('handoff', haikuReadyHandoff(10))
  assert.equal(tenSaved.status, 0, tenSaved.stderr)
  assert.deepEqual(countHandoffHaikuReadyItems(haikuReadyHandoff(10), sandbox.repositoryDir), {
    ready: 10,
    open: 10,
  })
  const tenMock = makeMockRunner(
    '```workdesk-result\n{"route":"plan_and_build","rationale":"Ten open items warrant a structured plan."}\n```',
  )
  const tenRes = await triageTask(`#handoff:${idOf(tenSaved)}`, {
    cwd: sandbox.repositoryDir,
    claudeRunner: tenMock.runner,
  })
  assert.equal(tenMock.calls.length, 1)
  assert.equal(tenRes.usedPreRule, false)
  assert.equal(tenRes.route, 'plan_and_build')

  // 3. Linked #plan: in handoff body
  const planSaved = save('plan', VALID_PLAN)
  assert.equal(planSaved.status, 0, planSaved.stderr)
  const linkedDoc = haikuReadyHandoff(2, `\nSee #plan:${idOf(planSaved)} for details.\n`)
  const linkedSaved = save('handoff', linkedDoc)
  assert.equal(linkedSaved.status, 0, linkedSaved.stderr)
  const linkedMock = makeMockRunner(
    '```workdesk-result\n{"route":"plan_and_build","rationale":"Linked plan already exists."}\n```',
  )
  const linkedRes = await triageTask(`#handoff:${idOf(linkedSaved)}`, {
    cwd: sandbox.repositoryDir,
    claudeRunner: linkedMock.runner,
  })
  assert.equal(linkedMock.calls.length, 1)
  assert.equal(linkedRes.usedPreRule, false)
})

test('TRIAGE_ROUTER invokes bare 0-tool Haiku with asymmetric safety bias and prices usage via priceUsage', async () => {
  const authConfig = loadClaudeAuthConfig(sandbox.repositoryDir, {
    CLAUDE_CONFIG_DIR: join(sandbox.dir, 'missing-claude'),
    ANTHROPIC_DEFAULT_HAIKU_MODEL: 'global.anthropic.claude-haiku-5-5',
  })

  for (const [route, task] of [
    ['direct_haiku', 'Fix typo in README button label'],
    ['plan_and_build', 'Add export CSV button with API endpoint and tests'],
    ['investigate', 'Why are webhook retries duplicating every 5 minutes?'],
    ['direct_opus', 'Migrate OAuth session cookies and JWT signing across auth middleware'],
  ]) {
    const mock = makeMockRunner(
      `\`\`\`workdesk-result\n{"route":"${route}","rationale":"Matched ${route}."}\n\`\`\``,
    )
    const decision = await triageTask(task, {
      cwd: sandbox.repositoryDir,
      authConfig,
      claudeRunner: mock.runner,
    })

    assert.equal(mock.calls.length, 1)
    const opts = mock.calls[0]
    assert.equal(opts.modelFamily, 'haiku')
    assert.equal(opts.isolation, 'bare')
    assert.deepEqual(opts.tools, [])
    assert.deepEqual(opts.allowedTools, [])
    assert.equal(opts.maxTurns, 1)
    assert.equal(opts.effort, 'low')
    assert.equal(opts.persistSession, false)
    assert.match(opts.systemPrompt, /ASYYMETRIC SAFETY BIAS|ASYMMETRIC SAFETY BIAS/i)
    assert.match(opts.systemPrompt, /auth/i)

    assert.equal(decision.route, route)
    assert.equal(decision.usedPreRule, false)
    assert.equal(decision.rationale, `Matched ${route}.`)
    // 420 * 0.10/1e6 + 38 * 0.50/1e6 = 0.000042 + 0.000019 = 0.000061
    assert.ok(Math.abs(decision.triageUsd - 0.000061) < 1e-9)
  }
})

test('TRIAGE_ROUTER defaults safely to plan_and_build on malformed classifier output and throws on hard failure', async () => {
  const malformed = makeMockRunner('I am not sure, maybe edit something?')
  const safeFallback = await triageTask('Update billing webhook verification', {
    cwd: sandbox.repositoryDir,
    claudeRunner: malformed.runner,
  })
  assert.equal(safeFallback.route, 'plan_and_build')
  assert.match(safeFallback.rationale, /plan & build/i)

  const invalidRoute = makeMockRunner('```workdesk-result\n{"route":"unknown_route","rationale":"nope"}\n```')
  const safeFallback2 = await triageTask('Update billing webhook verification', {
    cwd: sandbox.repositoryDir,
    claudeRunner: invalidRoute.runner,
  })
  assert.equal(safeFallback2.route, 'plan_and_build')

  const crashed = makeMockRunner('', { isError: true, exitCode: 1, errorText: 'Bedrock auth expired' })
  await assert.rejects(
    () =>
      triageTask('Update billing webhook verification', {
        cwd: sandbox.repositoryDir,
        claudeRunner: crashed.runner,
      }),
    /Triage classifier failed: Bedrock auth expired/,
  )
})

test('runStartCommand supports --dry-run, --json, and 1-key confirmation ([Enter], [1-4], [q])', async () => {
  const mock = makeMockRunner(
    '```workdesk-result\n{"route":"investigate","rationale":"Needs RCA before editing."}\n```',
  )

  // 1. --dry-run prints route, rationale, est $, exact triage $, and prompt preview without reading stdin
  let outDry = ''
  const dryRes = await runStartCommand(['--dry-run', 'Why is cache cold?'], {
    cwd: sandbox.repositoryDir,
    claudeRunner: mock.runner,
    stdout: chunk => {
      outDry += chunk
    },
    readKey: async () => {
      throw new Error('must not prompt on --dry-run')
    },
  })
  assert.equal(dryRes.exitCode, 0)
  assert.equal(dryRes.dryRun, true)
  assert.equal(dryRes.confirmed, false)
  assert.match(outDry, /Route:\s+investigate \(Investigate\)/)
  assert.match(outDry, /Rationale:\s+Needs RCA before editing\./)
  assert.match(outDry, /Est\. run:\s+~\$0\.15/)
  assert.match(outDry, /Triage \$:\s+\$0\.0001/)
  assert.match(outDry, /\[dry-run\]/)

  // 2. --json outputs machine-readable JSON without prompting
  let outJson = ''
  const jsonRes = await runStartCommand(['--json', 'Why is cache cold?'], {
    cwd: sandbox.repositoryDir,
    claudeRunner: mock.runner,
    stdout: chunk => {
      outJson += chunk
    },
    readKey: async () => {
      throw new Error('must not prompt on --json')
    },
  })
  assert.equal(jsonRes.exitCode, 0)
  const parsedJson = JSON.parse(outJson)
  assert.equal(parsedJson.route, 'investigate')
  assert.equal(parsedJson.selectedRoute, 'investigate')
  assert.ok(Math.abs(parsedJson.triageUsd - 0.000061) < 1e-9)

  // 3. [Enter] confirms recommended route
  let confirmedPayload = null
  const enterRes = await runStartCommand(['Why is cache cold?'], {
    cwd: sandbox.repositoryDir,
    claudeRunner: mock.runner,
    stdout: () => {},
    readKey: async () => '\r',
    onConfirm: payload => {
      confirmedPayload = payload
    },
  })
  assert.equal(enterRes.confirmed, true)
  assert.equal(enterRes.selectedRoute, 'investigate')
  assert.equal(confirmedPayload.selectedRoute, 'investigate')

  // 4. Key [4] overrides to direct_opus
  const overrideRes = await runStartCommand(['Why is cache cold?'], {
    cwd: sandbox.repositoryDir,
    claudeRunner: mock.runner,
    stdout: () => {},
    readKey: async () => '4',
  })
  assert.equal(overrideRes.confirmed, true)
  assert.equal(overrideRes.selectedRoute, 'direct_opus')
  assert.match(overrideRes.decision.rationale, /Needs RCA/)

  // 5. Key [q] cancels cleanly
  let cancelConfirmed = false
  let cancelOut = ''
  const cancelRes = await runStartCommand(['Why is cache cold?'], {
    cwd: sandbox.repositoryDir,
    claudeRunner: mock.runner,
    stdout: chunk => {
      cancelOut += chunk
    },
    readKey: async () => 'q',
    onConfirm: () => {
      cancelConfirmed = true
    },
  })
  assert.equal(cancelRes.confirmed, false)
  assert.equal(cancelRes.cancelled, true)
  assert.equal(cancelConfirmed, false)
  assert.match(cancelOut, /Cancelled\./)

  // 6. Missing input sets exitCode=2 without crashing process
  const prevExitCode = process.exitCode
  let errMsg = ''
  const missing = await runStartCommand([], {
    stderr: chunk => {
      errMsg += chunk
    },
  })
  assert.equal(missing.exitCode, 2)
  assert.match(errMsg, /Missing task description/)
  assert.equal(typeof startCommand, 'function')
  process.exitCode = prevExitCode
})
