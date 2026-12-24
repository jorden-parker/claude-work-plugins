import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { auditSpend, readCurrentSessionHealth, summarizeSpend } from '../scripts/spend.mjs'

const createSandbox = t => {
  const dir = mkdtempSync(join(tmpdir(), 'workdesk-spend-iterations-'))
  const home = join(dir, 'home')
  const cwd = join(dir, 'work')
  const config = join(home, '.claude')
  const folder = cwd.replace(/[^a-zA-Z0-9]/g, '-')
  const projects = join(config, 'projects', folder)
  const copiedProjects = join(home, 'copy', 'projects', folder)
  const previousEnv = {}
  const env = {
    HOME: home,
    CLAUDE_CONFIG_DIR: config,
    CLAUDE_CONFIG_DIRS: join(home, 'copy'),
    LOCO_HOME: join(home, '.loco'),
    XDG_CONFIG_HOME: join(home, '.config'),
  }

  for (const [name, value] of Object.entries(env)) {
    previousEnv[name] = process.env[name]
    process.env[name] = value
  }
  t.after(() => {
    for (const [name, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    rmSync(dir, { recursive: true, force: true })
  })

  mkdirSync(projects, { recursive: true })
  mkdirSync(copiedProjects, { recursive: true })
  mkdirSync(cwd, { recursive: true })

  return { dir, cwd, config, projects, copiedProjects }
}

test('prices separately billed advisor and compaction iterations once across streamed snapshots', t => {
  const { cwd, projects, copiedProjects } = createSandbox(t)
  const timestamp = new Date(Date.now() - 1_000).toISOString()
  const base = {
    type: 'assistant',
    sessionId: 'session',
    requestId: 'request',
    timestamp,
    cwd,
  }
  const executor = {
    id: 'message',
    model: 'claude-sonnet-5-5',
    role: 'assistant',
    content: [],
  }
  const executorUsage = {
    input_tokens: 20_000,
    output_tokens: 2_000,
    cache_read_input_tokens: 10_000,
  }
  const iterations = [
    { type: 'message', input_tokens: 5_000, output_tokens: 500 },
    {
      type: 'advisor_message',
      model: 'claude-opus-5-5',
      input_tokens: 250_000,
      output_tokens: 1_000,
      cache_read_input_tokens: 10_000,
      cache_creation_input_tokens: 10_000,
      cache_creation: { ephemeral_1h_input_tokens: 10_000 },
    },
    {
      type: 'compaction',
      input_tokens: 300_000,
      output_tokens: 2_000,
    },
    {
      type: 'advisor_message',
      model: 'claude-opus-5-5',
      input_tokens: 1_000,
      output_tokens: 2_000,
      cache_read_input_tokens: 200_000,
      cache_creation_input_tokens: 2_000,
    },
    {
      type: 'advisor_message',
      model: 'unknown-advisor',
      input_tokens: 11,
      output_tokens: 7,
    },
    { type: 'message', input_tokens: 15_000, output_tokens: 1_500, cache_read_input_tokens: 10_000 },
  ]
  const docId = '2026-12-24-000001-advice'
  const log = [
    { type: 'user', sessionId: 'session', timestamp, cwd, message: { role: 'user', content: `#work:${docId}` } },
    { ...base, uuid: 'stream-1', message: { ...executor, usage: { ...executorUsage, output_tokens: 1_000, iterations } } },
    { ...base, uuid: 'stream-2', message: { ...executor, usage: executorUsage } },
  ].map(row => JSON.stringify(row)).join('\n') + '\n'

  writeFileSync(join(projects, 'session.jsonl'), log)
  writeFileSync(join(copiedProjects, 'session.jsonl'), log)

  const summary = summarizeSpend({ days: 7 })
  assert.equal(summary.totalUsd, 1.877)
  assert.equal(summary.sessions, 1)
  assert.equal(summary.byModel.sonnet.usd, 0.681)
  assert.equal(summary.byModel.opus.usd, 1.196)
  assert.equal(summary.byModel.opus.cacheWriteTokens, 12_000)
  assert.equal(summary.byModel.opus.outputTokens, 3_000)
  assert.equal(summary.unpricedTokens, 18)
  assert.deepEqual(summary.unpricedModels, ['unknown-advisor'])
  assert.equal(summarizeSpend({ documentId: docId }).totalUsd, summary.totalUsd)

  const audit = auditSpend({ days: 7 })
  assert.equal(audit.totalUsd, summary.totalUsd)
  assert.equal(audit.byBucket.cacheWrite1h, 0.08)
  assert.equal(audit.byBucket.cacheWrite5m, 0.01)
  assert.equal(audit.over200kTurns, 0)
  assert.equal(audit.topSessions[0].turns, 1)
  assert.equal(audit.topSessions[0].maxContextTokens, 30_000)
  assert.deepEqual(audit.byModel, summary.byModel)

  const health = readCurrentSessionHealth({ cwd })
  assert.equal(health.totalUsd, summary.totalUsd)
  assert.equal(health.contextTokens, 30_000)
  assert.equal(health.turns, 1)
  assert.equal(health.model, 'claude-sonnet-5-5')
})

test('compares the local calendar-week boundary without changing rolling results or project scope', t => {
  const { dir, cwd, config, projects } = createSandbox(t)
  const now = new Date(2026, 11, 24, 12)
  const calendarStart = new Date(2026, 11, 17)
  const rollingStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1_000)
  const originalNow = Date.now
  Date.now = () => now.getTime()
  t.after(() => { Date.now = originalNow })

  const otherCwd = join(dir, 'other')
  const otherProjects = join(config, 'projects', otherCwd.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(otherCwd)
  mkdirSync(otherProjects, { recursive: true })

  const row = (projectDir, id, timestamp, sessionId) => JSON.stringify({
    type: 'assistant',
    timestamp: new Date(timestamp).toISOString(),
    cwd: projectDir,
    sessionId,
    message: {
      id,
      model: 'claude-sonnet-5-5',
      usage: { input_tokens: 100_000, output_tokens: 10_000 },
    },
  })

  writeFileSync(join(projects, 'session.jsonl'), [
    row(cwd, 'too-old', calendarStart.getTime() - 1, 'session'),
    row(cwd, 'calendar-exact', calendarStart, 'session'),
    row(cwd, 'rolling-minus-one', rollingStart.getTime() - 1, 'session'),
    row(cwd, 'rolling-exact', rollingStart, 'session'),
    row(cwd, 'now-exact', now, 'session'),
    row(cwd, 'future', now.getTime() + 1, 'session'),
  ].join('\n'))
  writeFileSync(join(otherProjects, 'other-session.jsonl'), [
    row(otherCwd, 'other-calendar', calendarStart, 'other-session'),
  ].join('\n'))
  utimesSync(join(projects, 'session.jsonl'), now, now)
  utimesSync(join(otherProjects, 'other-session.jsonl'), now, now)

  const scoped = summarizeSpend({ days: 7, project: cwd, includeCalendarWeek: true })
  assert.equal(scoped.calendarWeekFrom, calendarStart.toISOString())
  assert.equal(scoped.from, rollingStart.toISOString())
  assert.equal(scoped.calendarWeekUsd, 1.2)
  assert.equal(scoped.totalUsd, 0.6)
  assert.equal(scoped.sessions, 1)
  assert.equal(scoped.byModel.sonnet.inputTokens, 200_000)
  assert.equal(summarizeSpend({ days: 7, includeCalendarWeek: true }).calendarWeekUsd, 1.5)
  assert.equal(summarizeSpend({ days: 7, project: cwd }).calendarWeekUsd, undefined)
  assert.equal(summarizeSpend({ days: 30, includeCalendarWeek: true }).calendarWeekUsd, undefined)
  assert.equal(auditSpend({ days: 7, project: cwd }).calendarWeekUsd, undefined)
})
