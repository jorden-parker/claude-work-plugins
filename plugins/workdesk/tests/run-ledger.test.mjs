import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { describeRun, describeRuns } from '../scripts/api.mjs'
import { findLatestRunForDoc, isValidRunId, listRunSummaries, readRunSummary, runsDirOf } from '../scripts/run-ledger.mjs'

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
    'graphName',
    'loopCounts',
    'maxRunUsd',
    'pauseReason',
    'planPath',
    'runId',
    'status',
    'supersteps',
    'telemetry',
    'totalUsd',
    'updatedAt',
  ])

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
