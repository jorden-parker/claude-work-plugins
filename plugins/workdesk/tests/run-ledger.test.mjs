import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { describeRun, describeRuns } from '../scripts/api.mjs'
import {
  abortRunById,
  createLiveRunTracker,
  findLatestRunForDoc,
  formatLiveTickerLine,
  isValidRunId,
  listRunSummaries,
  readRunSummary,
  runsDirOf,
} from '../scripts/run-ledger.mjs'

const makeTempRuns = t => {
  const dir = mkdtempSync(join(tmpdir(), 'workdesk-runs-test-'))
  const runsDir = join(dir, 'workdesk', 'runs')
  mkdirSync(runsDir, { recursive: true })
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return { dataHome: dir, runsDir, env: { XDG_DATA_HOME: dir } }
}

test('runsDirOf respects WORKDESK_RUNS_DIR and XDG_DATA_HOME', () => {
  assert.equal(
    runsDirOf({ WORKDESK_RUNS_DIR: '/tmp/custom-runs', XDG_DATA_HOME: '/tmp/xdg' }),
    '/tmp/custom-runs',
  )
  assert.equal(runsDirOf({ XDG_DATA_HOME: '/tmp/xdg' }), '/tmp/xdg/workdesk/runs')
})

test('run-ledger whitelist-sanitizes checkpoints and never leaks env, secrets, or raw state', t => {
  const { runsDir, env } = makeTempRuns(t)

  writeFileSync(
    join(runsDir, 'run-build-01.json'),
    JSON.stringify({
      runId: 'run-build-01',
      graphName: 'build-graph',
      docId: '2026-12-31-100000-auth-plan',
      planPath: '/workspace/Plans/2026-12-31-100000-auth-plan.md',
      status: 'paused',
      currentNode: 'OPUS_RESCUE',
      supersteps: 7,
      totalUsd: 0.1842,
      maxRunUsd: 2.5,
      updatedAt: '2026-12-31T10:12:00Z',
      pauseReason: {
        code: 'approve_opus',
        message: 'Step 2 hit circuit breaker; approve OPUS_RESCUE?',
        choices: [
          { key: 'Enter', label: 'Run OPUS_RESCUE', dangerousSecret: 'should-not-leak' },
          { key: 'q', label: 'Pause' },
        ],
        rawAuth: 'Bearer sk-ant-secret-123',
      },
      telemetry: {
        cacheHitRate: 0.78,
        totalTurns: 9,
        byAgent: {
          STEP_EDITOR: { usd: 0.0242, turns: 6, cacheHitRate: 0.85, secretPrompt: 'DROP' },
          VERIFIER: { usd: 0.16, turns: 3, cacheHitRate: 0.4 },
        },
        secretDebugDump: { apiKey: 'sk-ant-9999' },
      },
      loopCounts: { stepAttempts: 2, verifyRepairs: 0 },
      // Sensitive fields that MUST NEVER appear in output:
      env: { AWS_SECRET_ACCESS_KEY: 'super-secret', ANTHROPIC_API_KEY: 'sk-ant-leak' },
      authConfig: { apiKeyHelper: '/bin/secret-helper' },
      state: { fileContents: 'TOP SECRET SOURCE', credentials: 'password123' },
      secrets: ['token-1'],
    }),
  )

  const summary = readRunSummary('run-build-01', env)
  assert.ok(summary)
  assert.deepEqual(Object.keys(summary).sort(), [
    'currentNode',
    'docId',
    'events',
    'graphName',
    'loopCounts',
    'maxRunUsd',
    'pauseReason',
    'planPath',
    'runId',
    'startedAt',
    'status',
    'supersteps',
    'telemetry',
    'title',
    'totalUsd',
    'updatedAt',
  ])
  assert.equal(summary.title, null)
  assert.equal(summary.startedAt, null)
  assert.deepEqual(summary.events, [])

  const serialized = JSON.stringify(summary)
  assert.doesNotMatch(serialized, /AWS_SECRET_ACCESS_KEY|ANTHROPIC_API_KEY|super-secret|sk-ant|TOP SECRET|password123|secretPrompt|dangerousSecret|rawAuth|secretDebugDump/)
  assert.equal(summary.status, 'paused')
  assert.equal(summary.currentNode, 'OPUS_RESCUE')
  assert.equal(summary.supersteps, 7)
  assert.equal(summary.totalUsd, 0.1842)
  assert.equal(summary.maxRunUsd, 2.5)
  assert.equal(summary.telemetry.cacheHitRate, 0.78)
  assert.equal(summary.telemetry.byAgent.STEP_EDITOR.usd, 0.0242)
  assert.equal(summary.telemetry.byAgent.STEP_EDITOR.turns, 6)
  assert.deepEqual(summary.pauseReason, {
    code: 'approve_opus',
    message: 'Step 2 hit circuit breaker; approve OPUS_RESCUE?',
    choices: [
      { key: 'Enter', label: 'Run OPUS_RESCUE' },
      { key: 'q', label: 'Pause' },
    ],
  })
  assert.deepEqual(summary.loopCounts, { stepAttempts: 2, verifyRepairs: 0 })
})

test('run-ledger sorts newest first, ignores malformed/tmp/symlink files, and finds latest run per docId', t => {
  const { runsDir, dataHome, env } = makeTempRuns(t)
  const secretFile = join(dataHome, 'secret.json')
  writeFileSync(secretFile, JSON.stringify({ runId: 'secret', status: 'leaked' }))

  writeFileSync(
    join(runsDir, 'older-run.json'),
    JSON.stringify({
      runId: 'older-run',
      docId: '2026-12-30-090000-plan-a',
      status: 'completed',
      supersteps: 4,
      totalUsd: 0.12,
      updatedAt: '2026-12-30T09:10:00Z',
    }),
  )
  writeFileSync(
    join(runsDir, 'newer-run.json'),
    JSON.stringify({
      runId: 'newer-run',
      docId: '2026-12-30-090000-plan-a',
      status: 'running',
      currentNode: 'STEP_EDITOR',
      supersteps: 5,
      totalUsd: 0.08,
      updatedAt: '2026-12-31T08:00:00Z',
    }),
  )
  writeFileSync(join(runsDir, 'corrupt.json'), '{not json')
  writeFileSync(join(runsDir, 'atomic.json.tmp'), '{"runId":"tmp"}')
  symlinkSync(secretFile, join(runsDir, 'symlink-escape.json'))

  const all = listRunSummaries(env)
  assert.deepEqual(
    all.map(r => r.runId),
    ['newer-run', 'older-run'],
  )

  const latest = findLatestRunForDoc('2026-12-30-090000-plan-a', env)
  assert.equal(latest?.runId, 'newer-run')
  assert.equal(readRunSummary('symlink-escape', env), undefined)
  assert.equal(describeRuns('2026-12-30-090000-plan-a', env).runs.length, 2)
  assert.equal(describeRun('newer-run', env)?.status, 'running')
})

test('isValidRunId enforces strict regex and rejects path traversal', () => {
  assert.equal(isValidRunId('run-2026-12-31_abc.1'), true)
  for (const bad of ['', '.', '..', '../secret', 'a/b', 'a\\b', 'bad id', 'a$b', 'x'.repeat(121)]) {
    assert.equal(isValidRunId(bad), false, `expected invalid runId: ${bad}`)
    assert.equal(readRunSummary(bad), undefined)
  }
})

test('run-ledger sanitizes title, startedAt, and 300-event ring buffer with secret redaction and multiline summary up to 16000 chars', t => {
  const { runsDir, env } = makeTempRuns(t)
  const rawEvents = Array.from({ length: 320 }, (_, i) => ({
    seq: i + 1,
    ts: `2026-12-31T10:00:${String(i % 60).padStart(2, '0')}Z`,
    node: 'BROWSER_DRIVER',
    kind: 'tool',
    tool: 'Bash',
    summary: `evt ${i + 1}\nline2\u0007\u202E Bearer secret_bearer_token_123 sk-ant-secret-999 AKIAIOSFODNN7EXAMPLE token=tok123 password=pw123 ANTHROPIC_API_KEY=anth_key_123 SHORTCUT_API_TOKEN=sc_tok_123 AWS_SECRET_ACCESS_KEY=aws_sec_123 DATABASE_PASSWORD=db_pw_123 GITHUB_TOKEN=gh_tok_123 promptTokens=1000 **unclosed ${'z'.repeat(16200)}`,
    extraLeak: 'should-be-stripped',
  }))
  rawEvents.push({ seq: 321, ts: '2026-12-31T10:02:00Z', node: 'X', kind: 'bogus_kind', summary: 'ignored' })

  writeFileSync(
    join(runsDir, 'live-events-01.json'),
    JSON.stringify({
      runId: 'live-events-01',
      graphName: 'inspect',
      title: `Inspect app\n\u0007 Bearer secret_tok_999 ${'a'.repeat(360)}`,
      startedAt: '2026-12-31T10:00:00.000Z',
      updatedAt: '2026-12-31T10:02:00.000Z',
      status: 'running',
      events: rawEvents,
    }),
  )

  const summary = readRunSummary('live-events-01', env)
  assert.ok(summary)
  assert.equal(summary.startedAt, '2026-12-31T10:00:00.000Z')
  assert.ok(summary.title && summary.title.length <= 320)
  assert.doesNotMatch(summary.title, /secret_tok_999|[\u0000-\u001f]/)
  assert.equal(summary.events.length, 300, 'events ring buffer must cap to last 300 valid events')
  assert.equal(summary.events[0].seq, 21)
  assert.equal(summary.events[299].seq, 320)
  for (const evt of summary.events) {
    assert.ok(evt.summary.length <= 16000)
    assert.ok(evt.summary.length > 1200, 'summary should retain >1200 chars up to 16000')
    assert.ok(evt.summary.includes('\n'), 'summary should preserve newlines')
    assert.equal((evt.summary.match(/\*\*/g) ?? []).length % 2, 0, 'truncated summary should not leave dangling **')
    assert.match(evt.summary, /ANTHROPIC_API_KEY=\[REDACTED\]/)
    assert.match(evt.summary, /SHORTCUT_API_TOKEN=\[REDACTED\]/)
    assert.match(evt.summary, /AWS_SECRET_ACCESS_KEY=\[REDACTED\]/)
    assert.match(evt.summary, /DATABASE_PASSWORD=\[REDACTED\]/)
    assert.match(evt.summary, /GITHUB_TOKEN=\[REDACTED\]/)
    assert.match(evt.summary, /promptTokens=1000/)
    assert.doesNotMatch(
      evt.summary,
      /secret_bearer_token_123|sk-ant-secret-999|AKIAIOSFODNN7EXAMPLE|tok123|pw123|anth_key_123|sc_tok_123|aws_sec_123|db_pw_123|gh_tok_123|\u0007|\u202E/,
    )
    assert.equal('extraLeak' in evt, false)
  }
})

test('createLiveRunTracker writes atomic 0600 checkpoints, throttles intermediate writes, and formats live ticker lines', async t => {
  const { runsDir, env } = makeTempRuns(t)
  const tracker = createLiveRunTracker({
    runId: 'live-tracker-01',
    graphName: 'inspect',
    title: 'Inspect localhost:3000',
    env,
    throttleMs: 120,
  })

  tracker.startNode('BROWSER_DRIVER', 'claude-haiku-5-5')
  const filePath = join(runsDir, 'live-tracker-01.json')
  assert.equal(statSync(filePath).mode & 0o777, 0o600)

  tracker.recordLiveEvent('BROWSER_DRIVER', {
    type: 'init',
    model: 'claude-haiku-5-5',
    tools: ['Read', 'Bash'],
    mcpCount: 0,
  })
  tracker.recordLiveEvent('BROWSER_DRIVER', {
    type: 'tool_use',
    turnIndex: 1,
    toolName: 'Bash',
    summary: 'Bash: workdesk browser frames',
  })
  tracker.recordLiveEvent('BROWSER_DRIVER', {
    type: 'turn_usage',
    turnIndex: 1,
    model: 'claude-haiku-5-5',
    promptTokens: 1000,
    turnUsd: 0.0005,
    runUsd: 0.0005,
    cacheHitRate: 0.8,
  })
  // Same turnIndex update should not double-count turn count
  tracker.recordLiveEvent('BROWSER_DRIVER', {
    type: 'turn_usage',
    turnIndex: 1,
    model: 'claude-haiku-5-5',
    promptTokens: 1200,
    turnUsd: 0.0007,
    runUsd: 0.0007,
    cacheHitRate: 0.75,
  })

  tracker.finish('completed')
  const finalSummary = readRunSummary('live-tracker-01', env)
  assert.ok(finalSummary)
  assert.equal(finalSummary.status, 'completed')
  assert.equal(finalSummary.currentNode, 'BROWSER_DRIVER')
  assert.equal(finalSummary.supersteps, 1)
  assert.equal(finalSummary.telemetry.totalTurns, 1)
  assert.ok(Math.abs(finalSummary.totalUsd - 0.0007) < 1e-9)
  assert.equal(finalSummary.telemetry.cacheHitRate, 0.75)
  assert.ok(finalSummary.events.some(e => e.kind === 'tool' && e.summary === 'Bash: workdesk browser frames'))
  assert.ok(finalSummary.events.some(e => e.kind === 'node_end'))

  // Never throws when target path is blocked by an existing file used as dir
  const blockedFile = join(runsDir, 'not-a-dir')
  writeFileSync(blockedFile, 'block')
  const badTracker = createLiveRunTracker({
    runId: 'safe-fail-01',
    graphName: 'ask',
    env: { WORKDESK_RUNS_DIR: blockedFile },
  })
  assert.doesNotThrow(() => {
    badTracker.startNode('ASK')
    badTracker.finish('completed')
  })
  assert.equal(readFileSync(blockedFile, 'utf8'), 'block')

  assert.equal(
    formatLiveTickerLine('BROWSER_DRIVER', {
      type: 'tool_use',
      turnIndex: 2,
      toolName: 'Bash',
      summary: 'Bash: workdesk browser frames',
    }),
    '  ▸ [BROWSER_DRIVER · t2] Bash: workdesk browser frames',
  )
  assert.equal(
    formatLiveTickerLine('ASK', { type: 'init', model: 'claude-haiku-5-5', tools: ['Read'], mcpCount: 0 }),
    '  ▸ [ASK] claude-haiku-5-5 · 1 tool · 0 MCP',
  )
  assert.equal(
    formatLiveTickerLine('BROWSER_DRIVER', {
      type: 'tool_result',
      turnIndex: 2,
      toolName: 'Bash',
      isError: false,
      summary: 'Action: click e2 [frame f1]\nAdded (1):\n  + option "Shop A"',
    }),
    '    ✓ [BROWSER_DRIVER · t2] Action: click e2 [frame f1] · Added (1): · + option "Shop A"',
  )
  assert.equal(
    formatLiveTickerLine('BROWSER_DRIVER', {
      type: 'tool_result',
      turnIndex: 3,
      toolName: 'Bash',
      isError: true,
      summary: 'Unknown ref "e9"',
    }),
    '    ✗ [BROWSER_DRIVER · t3] Unknown ref "e9"',
  )
  assert.equal(
    formatLiveTickerLine('ASK', { type: 'text', turnIndex: 1, preview: 'Checking frame sync now.' }),
    '  · [ASK · t1] Checking frame sync now.',
  )
  assert.equal(
    formatLiveTickerLine('ASK', { type: 'text', turnIndex: 1, preview: '```workdesk-result\n{"status":"pass"}\n```' }),
    null,
  )
})

test('run-ledger records pid and auto-heals dead-pid running checkpoints to aborted', t => {
  const { runsDir, env } = makeTempRuns(t)
  const tracker = createLiveRunTracker({
    runId: 'alive-pid-run',
    graphName: 'inspect',
    title: 'Active run',
    env,
    throttleMs: 0,
  })
  tracker.startNode('BROWSER_DRIVER', 'claude-sonnet-5-5')
  const alive = readRunSummary('alive-pid-run', env)
  assert.equal(alive?.status, 'running')
  assert.equal(alive?.pid, process.pid)

  writeFileSync(
    join(runsDir, 'dead-pid-run.json'),
    JSON.stringify({
      runId: 'dead-pid-run',
      graphName: 'inspect',
      title: 'Interrupted run',
      status: 'running',
      pid: 999999,
      updatedAt: new Date().toISOString(),
      events: [],
    }),
  )
  const healed = readRunSummary('dead-pid-run', env)
  assert.equal(healed?.status, 'aborted')
  assert.match(healed?.pauseReason?.message ?? '', /Process exited/)

  const stopped = abortRunById('alive-pid-run', env, 'Stopped in test')
  assert.equal(stopped.found, true)
  assert.equal(stopped.run?.status, 'aborted')
  assert.equal(stopped.run?.pauseReason?.message, 'Stopped in test')
  assert.equal(abortRunById('../escape', env).found, false)

  // Already-completed runs are not clobbered or signaled
  writeFileSync(
    join(runsDir, 'done-run.json'),
    JSON.stringify({
      runId: 'done-run',
      graphName: 'inspect',
      title: 'Finished run',
      status: 'completed',
      pid: process.pid,
      updatedAt: new Date().toISOString(),
      events: [],
    }),
  )
  const doneStop = abortRunById('done-run', env, 'Should not overwrite')
  assert.equal(doneStop.found, true)
  assert.equal(doneStop.signaled, false)
  assert.equal(doneStop.run?.status, 'completed')
})
