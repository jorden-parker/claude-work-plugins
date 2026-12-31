import assert from 'node:assert/strict'
import { lstatSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  acquireRepoLock,
  checkpointPathOf,
  defineGraph,
  listCheckpoints,
  loadCheckpoint,
  releaseRepoLock,
  runGraph,
  runParallelAllRequired,
  runsDirOf,
  saveCheckpoint,
} from '../scripts/graph-runtime.mjs'

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')

const makeTempDir = (t, prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('graph-runtime.mts stays portable with zero Workdesk relative imports', () => {
  const src = readFileSync(join(PLUGIN_DIR, 'src', 'graph-runtime.mts'), 'utf8')
  const imports = [...src.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(m => m[1])
  assert.ok(imports.length > 0)
  for (const spec of imports) {
    assert.ok(spec.startsWith('node:'), `graph-runtime.mts must only import node:* built-ins, found "${spec}"`)
  }
})

test('runsDirOf respects WORKDESK_RUNS_DIR and XDG_DATA_HOME', () => {
  assert.equal(runsDirOf({ WORKDESK_RUNS_DIR: '/tmp/custom-runs', XDG_DATA_HOME: '/tmp/xdg' }), '/tmp/custom-runs')
  assert.equal(runsDirOf({ XDG_DATA_HOME: '/tmp/xdg' }), '/tmp/xdg/workdesk/runs')
})

test('saveCheckpoint, loadCheckpoint, and listCheckpoints persist atomically with 0600 mode', t => {
  const dir = makeTempDir(t, 'workdesk-cp-')
  const env = { WORKDESK_RUNS_DIR: dir }

  assert.throws(() => checkpointPathOf('../escape', env), /Invalid runId/)

  const cp1 = {
    version: 1,
    runId: 'run-alpha',
    graphName: 'build',
    docId: '2026-12-31-120000-test',
    planPath: '/tmp/plan.md',
    repoRoot: '/tmp/repo',
    status: 'paused',
    currentNode: 'STEP_EDITOR',
    supersteps: 3,
    createdAt: '2026-12-31T12:00:00.000Z',
    updatedAt: '2026-12-31T12:01:00.000Z',
    totalUsd: 0.012,
    maxRunUsd: 2.5,
    loopCounts: { stepAttempt: 1 },
    pauseReason: { kind: 'user_pause', message: 'Paused' },
    telemetry: {
      nodeCalls: { STEP_EDITOR: 1 },
      nodeUsd: { STEP_EDITOR: 0.012 },
      nodeTurns: { STEP_EDITOR: 2 },
      cacheReadTokens: 1000,
      cacheWriteTokens: 500,
      errorSignatures: {},
      loopCapHits: {},
    },
    state: { step: 1 },
  }

  const savedPath = saveCheckpoint(cp1, env)
  assert.equal(statSync(savedPath).mode & 0o777, 0o600)
  const loaded = loadCheckpoint('run-alpha', env)
  assert.deepEqual(loaded, cp1)
  assert.equal(loadCheckpoint('does-not-exist', env), null)

  saveCheckpoint({ ...cp1, runId: 'run-beta', updatedAt: '2026-12-31T12:05:00.000Z' }, env)
  const listed = listCheckpoints(env)
  assert.deepEqual(listed.map(c => c.runId), ['run-beta', 'run-alpha'])
})

test('acquireRepoLock rejects live PIDs and reclaims stale dead PID lockfiles', t => {
  const dir = makeTempDir(t, 'workdesk-lock-')
  const repo = makeTempDir(t, 'workdesk-repo-')
  const env = { WORKDESK_RUNS_DIR: dir }

  const lockPath = acquireRepoLock(repo, 'run-1', env)
  assert.equal(lstatSync(lockPath).mode & 0o777, 0o600)

  // Live current process PID rejects concurrent acquisition.
  assert.throws(() => acquireRepoLock(repo, 'run-2', env), /active run/)

  // Write a stale dead PID lockfile and verify automatic reclamation.
  writeFileSync(lockPath, JSON.stringify({ pid: 99999999, runId: 'dead-run', repoRoot: repo }), { mode: 0o600 })
  const reclaimed = acquireRepoLock(repo, 'run-3', env)
  assert.equal(reclaimed, lockPath)
  const parsed = JSON.parse(readFileSync(reclaimed, 'utf8'))
  assert.equal(parsed.runId, 'run-3')
  assert.equal(parsed.pid, process.pid)

  releaseRepoLock(reclaimed)
  assert.throws(() => statSync(reclaimed), /ENOENT/)
})

test('defineGraph enforces compile-time loop-cap registry on all directed cycles', () => {
  const noop = async () => ({ type: 'done' })

  // Uncapped 2-node cycle throws at construction time.
  assert.throws(
    () =>
      defineGraph({
        name: 'uncapped-2',
        start: 'A',
        nodes: { A: noop, B: noop },
        edges: [
          { from: 'A', to: 'B' },
          { from: 'B', to: 'A' },
        ],
        loopCaps: {},
      }),
    /uncapped cycle/i,
  )

  // Chord bypassing a tagged edge still leaves an uncapped cycle -> must throw!
  assert.throws(
    () =>
      defineGraph({
        name: 'chord-bypass',
        start: 'A',
        nodes: { A: noop, B: noop, C: noop },
        edges: [
          { from: 'A', to: 'B' },
          { from: 'B', to: 'C', loopKey: 'retry' },
          { from: 'C', to: 'A' },
          { from: 'B', to: 'A' }, // bypasses B->C!
        ],
        loopCaps: { retry: 2 },
      }),
    /uncapped cycle/i,
  )

  // Tag with missing or non-positive cap throws.
  assert.throws(
    () =>
      defineGraph({
        name: 'zero-cap',
        start: 'A',
        nodes: { A: noop },
        edges: [{ from: 'A', to: 'A', loopKey: 'self' }],
        loopCaps: { self: 0 },
      }),
    /positive integer loopCaps/,
  )

  // Properly capped cycle succeeds.
  const compiled = defineGraph({
    name: 'valid-cycle',
    start: 'A',
    nodes: { A: noop, B: noop },
    edges: [
      { from: 'A', to: 'B' },
      { from: 'B', to: 'A', loopKey: 'retry' },
    ],
    loopCaps: { retry: 2 },
  })
  assert.equal(compiled.name, 'valid-cycle')
})

test('runParallelAllRequired aborts sibling branches on failure and fails closed', async () => {
  const okRes = await runParallelAllRequired([
    async () => 'first',
    async () => 'second',
  ])
  assert.equal(okRes.allOk, true)
  assert.deepEqual(okRes.branches.map(b => b.value), ['first', 'second'])

  let siblingAborted = false
  const failRes = await runParallelAllRequired([
    async () => {
      throw new Error('branch-0 failed')
    },
    async signal => {
      await new Promise(resolve => {
        if (signal.aborted) {
          siblingAborted = true
          resolve()
          return
        }
        signal.addEventListener(
          'abort',
          () => {
            siblingAborted = true
            resolve()
          },
          { once: true },
        )
      })
      return 'cancelled'
    },
  ])

  assert.equal(failRes.allOk, false)
  assert.equal(siblingAborted, true, 'failing branch must abort siblings via AbortController')
  assert.equal(failRes.branches[0].ok, false)
  assert.match(failRes.branches[0].error?.message ?? '', /branch-0 failed/)
})

test('runGraph tracks telemetry, enforces loopCaps and maxRunUsd, and resumes checkpoints cleanly', async t => {
  const dir = makeTempDir(t, 'workdesk-run-')
  const env = { WORKDESK_RUNS_DIR: dir }

  const loopGraph = defineGraph({
    name: 'loop-test',
    start: 'WORK',
    loopCaps: { retry: 2 },
    edges: [
      { from: 'WORK', to: 'CHECK' },
      { from: 'CHECK', to: 'WORK', loopKey: 'retry' },
    ],
    nodes: {
      WORK: async ctx => ({
        type: 'next',
        to: 'CHECK',
        usd: 0.1,
        turns: 1,
        cacheReadTokens: 200,
        cacheWriteTokens: 50,
        state: { count: ctx.state.count + 1 },
      }),
      CHECK: async ctx => {
        if (ctx.state.count >= 5) return { type: 'done', state: ctx.state }
        return { type: 'next', to: 'WORK', loopKey: 'retry', errorSignature: 'sig-1', state: ctx.state }
      },
    },
  })

  // retry cap = 2 allows 2 back-edges (count=1,2,3), pauses on 3rd retry (count=3).
  const paused = await runGraph(loopGraph, {
    runId: 'run-loop-1',
    repoRoot: dir,
    initialState: { count: 0 },
    env,
  })
  assert.equal(paused.status, 'paused')
  assert.equal(paused.exitCode, 20)
  assert.equal(paused.checkpoint.pauseReason?.kind, 'loop_cap')
  assert.equal(paused.checkpoint.telemetry.loopCapHits.retry, 1)
  assert.equal(paused.checkpoint.telemetry.errorSignatures['sig-1'], 3)
  assert.equal(paused.checkpoint.state.count, 3)

  // Budget cap pause test
  const budgetGraph = defineGraph({
    name: 'budget-test',
    start: 'STEP',
    loopCaps: {},
    edges: [{ from: 'STEP', to: 'FINISH' }],
    nodes: {
      STEP: async ctx => ({ type: 'next', to: 'FINISH', usd: 1.5, turns: 2, state: ctx.state }),
      FINISH: async ctx => ({ type: 'done', state: ctx.state }),
    },
  })

  const budgetPaused = await runGraph(budgetGraph, {
    runId: 'run-budget-1',
    repoRoot: dir,
    initialState: { ok: false },
    maxRunUsd: 1.0,
    env,
  })
  assert.equal(budgetPaused.status, 'paused')
  assert.equal(budgetPaused.exitCode, 20)
  assert.equal(budgetPaused.checkpoint.pauseReason?.kind, 'budget_cap')
  assert.equal(budgetPaused.checkpoint.currentNode, 'FINISH')

  // Resume with higher budget finishes cleanly at FINISH -> done (exitCode 0).
  const resumed = await runGraph(budgetGraph, {
    repoRoot: dir,
    resumeCheckpoint: budgetPaused.checkpoint,
    maxRunUsd: 3.0,
    env,
  })
  assert.equal(resumed.status, 'completed')
  assert.equal(resumed.exitCode, 0)
  assert.equal(resumed.checkpoint.currentNode, 'FINISH')
})
