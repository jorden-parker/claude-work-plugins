import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { auditSpend, readCurrentSessionHealth, summarizeSpend } from '../scripts/spend.mjs'

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const WORKDESK_SCRIPT = join(PLUGIN_DIR, 'scripts', 'workdesk.mjs')

const ENV_KEYS = ['HOME', 'CLAUDE_CONFIG_DIR', 'LOCO_HOME', 'XDG_CONFIG_HOME']

let sandbox
let savedEnv

const createSandbox = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'workdesk-spend-guardrails-')))
  const homeDir = join(dir, 'home')
  const claudeConfigDir = join(homeDir, '.claude')
  const repoDir = join(dir, 'work', 'api.v2')

  mkdirSync(claudeConfigDir, { recursive: true })
  mkdirSync(repoDir, { recursive: true })

  const env = {
    ...process.env,
    HOME: homeDir,
    CLAUDE_CONFIG_DIR: claudeConfigDir,
    LOCO_HOME: join(homeDir, '.loco'),
    XDG_CONFIG_HOME: join(homeDir, '.config'),
  }

  return { dir, homeDir, claudeConfigDir, repoDir, env }
}

const runWorkdesk = (args, { cwd = sandbox.repoDir, env = sandbox.env } = {}) =>
  spawnSync(process.execPath, [WORKDESK_SCRIPT, ...args], {
    cwd,
    env,
    encoding: 'utf8',
  })

const encodeFolder = dirPath => dirPath.replace(/[^a-zA-Z0-9]/g, '-')

beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map(key => [key, process.env[key]]))
  sandbox = createSandbox()
  for (const key of ENV_KEYS) {
    process.env[key] = sandbox.env[key]
  }
})

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = savedEnv[key]
    }
  }
  rmSync(sandbox.dir, { recursive: true, force: true })
})

test('prices Bedrock, proxy, and 5.x model IDs across legacy and modern tiers', () => {
  const sessionsDir = join(sandbox.claudeConfigDir, 'projects', 'bedrock-models')
  mkdirSync(sessionsDir, { recursive: true })

  const nowIso = new Date().toISOString()
  writeFileSync(
    join(sessionsDir, 'bedrock-session.jsonl'),
    [
      // Modern Opus 4.6 Bedrock (200k prompt tokens, <=200k): 50k in ($0.25) + 10k out ($0.25) + 50k 5m ($0.3125) + 100k read ($0.05) = $0.8625
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: {
          id: 'm1',
          model: 'us.anthropic.claude-opus-4-6-v1:0',
          usage: {
            input_tokens: 50_000,
            output_tokens: 10_000,
            cache_creation_input_tokens: 50_000,
            cache_read_input_tokens: 100_000,
          },
        },
      }),
      // Modern Opus 5.6 EU Bedrock: 100k in ($0.50) + 10k out ($0.25) = $0.75
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: {
          id: 'm2',
          model: 'eu.anthropic.claude-opus-5-6-v1:0',
          usage: { input_tokens: 100_000, output_tokens: 10_000 },
        },
      }),
      // Modern Haiku 5.5 global Bedrock: 100k in ($0.10) + 100k out ($0.50) = $0.60
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: {
          id: 'm3',
          model: 'global.anthropic.claude-haiku-5-5-v1:0',
          usage: { input_tokens: 100_000, output_tokens: 100_000 },
        },
      }),
      // Sonnet 4.5 bedrock/ prefix: 100k in ($0.30) + 10k out ($0.15) = $0.45
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: {
          id: 'm4',
          model: 'bedrock/us.anthropic.claude-sonnet-4-5-20250929-v1:0',
          usage: { input_tokens: 100_000, output_tokens: 10_000 },
        },
      }),
      // Legacy Haiku 3.5 Bedrock: 100k in ($0.08) + 100k out ($0.40) = $0.48
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: {
          id: 'm5',
          model: 'anthropic.claude-3-5-haiku-20241022-v1:0',
          usage: { input_tokens: 100_000, output_tokens: 100_000 },
        },
      }),
      // Legacy Opus 4 Bedrock: 100k in ($1.50) + 10k out ($0.75) = $2.25
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: {
          id: 'm6',
          model: 'anthropic.claude-opus-4-20250514-v1:0',
          usage: { input_tokens: 100_000, output_tokens: 10_000 },
        },
      }),
      // Bare 5.x models: claude-opus-5-6 ($0.75) + claude-haiku-5-5 ($0.60)
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: {
          id: 'm7',
          model: 'claude-opus-5-6',
          usage: { input_tokens: 100_000, output_tokens: 10_000 },
        },
      }),
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: {
          id: 'm8',
          model: 'claude-haiku-5-5',
          usage: { input_tokens: 100_000, output_tokens: 100_000 },
        },
      }),
      // Unpriced synthetic & local models
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: {
          id: 'm9',
          model: '<synthetic>',
          usage: { input_tokens: 1_000, output_tokens: 500 },
        },
      }),
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: {
          id: 'm10',
          model: 'qwen3-coder',
          usage: { input_tokens: 2_000, output_tokens: 1_000 },
        },
      }),
    ].join('\n') + '\n',
  )

  const summary = summarizeSpend({ days: 7 })
  // opus: 0.8625 + 0.75 + 2.25 + 0.75 = 4.6125
  // sonnet: 0.45
  // haiku: 0.60 + 0.48 + 0.60 = 1.68
  // total = 6.7425
  assert.equal(summary.totalUsd, 6.7425)
  assert.equal(summary.byModel.opus.usd, 4.6125)
  assert.equal(summary.byModel.sonnet.usd, 0.45)
  assert.equal(summary.byModel.haiku.usd, 1.68)
  assert.equal(summary.unpricedTokens, 4_500)
  assert.deepEqual(summary.unpricedModels, ['<synthetic>', 'qwen3-coder'])
  // Priced input+cache = (50k+50k+100k) + 100k*7 = 900,000; cacheRead = 100,000 -> 0.1111
  assert.equal(summary.cacheHitRate, 0.1111)

  const audit = auditSpend({ days: 7 })
  assert.equal(audit.totalUsd, 6.7425)
  assert.equal(audit.over200kTurns, 0)
})

test('applies 2x input/cache and 1.5x output surcharge for Opus and Sonnet turns over 200k prompt tokens', () => {
  const sessionsDir = join(sandbox.claudeConfigDir, 'projects', 'long-ctx')
  mkdirSync(sessionsDir, { recursive: true })

  const nowIso = new Date().toISOString()
  writeFileSync(
    join(sessionsDir, 'long-context.jsonl'),
    [
      // Opus 4.6 at exactly 200,000 prompt tokens -> NO surcharge (1x):
      // 100k in ($0.50) + 100k cacheRead ($0.05) + 10k out ($0.25) = $0.80
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: {
          id: 't1',
          model: 'us.anthropic.claude-opus-4-6-v1:0',
          usage: { input_tokens: 100_000, cache_read_input_tokens: 100_000, output_tokens: 10_000 },
        },
      }),
      // Opus 4.6 at 250,000 prompt tokens (>200k) -> 2x input/cache, 1.5x output:
      // 50k in * $10/M ($0.50) + 150k read * $1/M ($0.15) + 50k 1h * $20/M ($1.00) + 20k out * $37.50/M ($0.75) = $2.40
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: {
          id: 't2',
          model: 'claude-opus-4-6',
          usage: {
            input_tokens: 50_000,
            cache_read_input_tokens: 150_000,
            cache_creation_input_tokens: 50_000,
            cache_creation: { ephemeral_1h_input_tokens: 50_000, ephemeral_5m_input_tokens: 0 },
            output_tokens: 20_000,
          },
        },
      }),
      // Sonnet 4.5 at 210,000 prompt tokens (>200k) -> 2x input/cache, 1.5x output:
      // 10k in * $6/M ($0.06) + 200k read * $0.60/M ($0.12) + 10k out * $22.50/M ($0.225) = $0.405
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: {
          id: 't3',
          model: 'claude-sonnet-4-5',
          usage: { input_tokens: 10_000, cache_read_input_tokens: 200_000, output_tokens: 10_000 },
        },
      }),
      // Haiku 4.5 at 250,000 prompt tokens -> NO >200k surcharge (stays 1x):
      // 50k in ($0.05) + 200k read ($0.02) + 10k out ($0.05) = $0.12
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: {
          id: 't4',
          model: 'claude-haiku-4-5',
          usage: { input_tokens: 50_000, cache_read_input_tokens: 200_000, output_tokens: 10_000 },
        },
      }),
    ].join('\n') + '\n',
  )

  const audit = auditSpend({ days: 7 })
  assert.equal(audit.over200kTurns, 2)
  assert.equal(audit.over200kUsd, 2.805) // 2.40 + 0.405
  assert.equal(audit.totalUsd, 3.725) // 0.80 + 2.40 + 0.405 + 0.12
  assert.deepEqual(audit.byBucket, {
    input: 1.11, // 0.50 + 0.50 + 0.06 + 0.05
    cacheWrite5m: 0,
    cacheWrite1h: 1,
    cacheRead: 0.34, // 0.05 + 0.15 + 0.12 + 0.02
    output: 1.275, // 0.25 + 0.75 + 0.225 + 0.05
  })
  assert.equal(audit.topSessions[0].maxContextTokens, 250_000)
  assert.equal(audit.topSessions[0].over200kTurns, 2)
})

test('auditSpend and workdesk spend --top report buckets, idle rewrites, subagents, top sessions, and tips', () => {
  const projA = join(sandbox.claudeConfigDir, 'projects', 'alpha-repo')
  const projB = join(sandbox.claudeConfigDir, 'projects', 'beta-repo')
  const subDir = join(projA, 'main-alpha', 'subagents')
  mkdirSync(projA, { recursive: true })
  mkdirSync(projB, { recursive: true })
  mkdirSync(subDir, { recursive: true })

  const now = Date.now()
  const t0 = new Date(now - 30 * 60 * 1000).toISOString()
  const t2m = new Date(now - 28 * 60 * 1000).toISOString()
  const t10m = new Date(now - 20 * 60 * 1000).toISOString() // +8m gap (>5m!)
  const t18m = new Date(now - 12 * 60 * 1000).toISOString() // +8m gap (>5m!)

  // Main alpha session (Opus, >200k turn + idle rewrite after >5m gap)
  writeFileSync(
    join(projA, 'main-alpha.jsonl'),
    [
      // Turn 1: initial cache write (NOT an idle rewrite because it's the first turn)
      JSON.stringify({
        type: 'assistant',
        timestamp: t0,
        message: {
          id: 'a1',
          model: 'claude-opus-4-6',
          usage: { input_tokens: 10_000, cache_creation_input_tokens: 50_000, output_tokens: 5_000 },
        },
      }),
      // Turn 2 (2m later): cache write > $0.02 but gap <= 5m (NOT an idle rewrite)
      JSON.stringify({
        type: 'assistant',
        timestamp: t2m,
        message: {
          id: 'a2',
          model: 'claude-opus-4-6',
          usage: { input_tokens: 1_000, cache_creation_input_tokens: 50_000, output_tokens: 1_000 },
        },
      }),
      // Turn 3 (8m later > 5m): 250k prompt with 100k 5m cache write -> >200k (2x) => cacheWriteUsd = $1.25 (> $0.02)
      JSON.stringify({
        type: 'assistant',
        timestamp: t10m,
        message: {
          id: 'a3',
          model: 'claude-opus-4-6',
          usage: {
            input_tokens: 10_000,
            cache_read_input_tokens: 140_000,
            cache_creation_input_tokens: 100_000,
            output_tokens: 10_000,
          },
        },
      }),
      // Turn 4 (8m later > 5m): tiny cache write 1_000 * $6.25/M = $0.00625 (<= $0.02, NOT an idle rewrite)
      JSON.stringify({
        type: 'assistant',
        timestamp: t18m,
        message: {
          id: 'a4',
          model: 'claude-opus-4-6',
          usage: { input_tokens: 1_000, cache_creation_input_tokens: 1_000, output_tokens: 1_000 },
        },
      }),
    ].join('\n') + '\n',
  )

  // Subagent session under alpha
  writeFileSync(
    join(subDir, 'agent-sub1.jsonl'),
    JSON.stringify({
      type: 'assistant',
      timestamp: t10m,
      sessionId: 'main-alpha',
      message: {
        id: 's1',
        model: 'claude-haiku-4-5',
        usage: { input_tokens: 100_000, output_tokens: 10_000 },
      },
    }) + '\n',
  )

  // Beta session (smaller Sonnet + unpriced)
  writeFileSync(
    join(projB, 'beta-1.jsonl'),
    [
      JSON.stringify({
        type: 'assistant',
        timestamp: t10m,
        message: {
          id: 'b1',
          model: 'claude-sonnet-4-5',
          usage: { input_tokens: 50_000, output_tokens: 10_000 },
        },
      }),
      JSON.stringify({
        type: 'assistant',
        timestamp: t10m,
        message: {
          id: 'b2',
          model: 'local-llama',
          usage: { input_tokens: 5_000, output_tokens: 5_000 },
        },
      }),
    ].join('\n') + '\n',
  )

  const audit = auditSpend({ days: 7, limit: 2 })
  assert.equal(audit.sessions, 3)
  assert.equal(audit.subagentSessions, 1)
  assert.equal(audit.subagentUsd, 0.15)
  assert.equal(audit.idleRewriteCount, 1)
  assert.equal(audit.idleRewriteUsd, 1.25)
  assert.equal(audit.over200kTurns, 1)
  assert.equal(audit.unpricedTokens, 10_000)
  assert.deepEqual(audit.unpricedModels, ['local-llama'])
  assert.equal(audit.topSessions.length, 2)
  assert.equal(audit.topSessions[0].project, 'alpha-repo')
  assert.equal(audit.topSessions[0].isSubagent, false)
  assert.equal(audit.topSessions[0].turns, 4)
  assert.equal(audit.topSessions[0].maxContextTokens, 250_000)
  assert.equal(audit.topSessions[1].project, 'beta-repo')

  const cliTop = runWorkdesk(['spend', '--top', '2', '--days', '7'])
  assert.equal(cliTop.status, 0, cliTop.stderr)
  assert.match(cliTop.stdout, /Estimated spend \(last 7 days\): \$/)
  assert.match(cliTop.stdout, /By model: opus \$/)
  assert.match(cliTop.stdout, /Buckets: cacheRead \$.*cacheWrite1h \$.*cacheWrite5m \$.*output \$.*input \$/)
  assert.match(cliTop.stdout, /Over 200k context turns: 1/)
  assert.match(cliTop.stdout, /Idle >5m cache rewrites: 1 \(\$1\.25\)/)
  assert.match(cliTop.stdout, /Subagents: 1 session \(\$0\.15\)/)
  assert.match(cliTop.stdout, /Unpriced tokens: 10000 \(local-llama\)/)
  assert.match(cliTop.stdout, /Top sessions:/)
  assert.match(cliTop.stdout, /MAIN\s+alpha-repo\s+opus/)
  assert.match(cliTop.stdout, /Tip: Switching default \/model to sonnet cuts routine session cost ~2-3x\./)
  assert.match(cliTop.stdout, /Tip: Handoff \+ \/clear before 200k tokens avoids the 2x long-context tier\./)

  // Also check --audit alias and --top with no numeric argument
  const cliAudit = runWorkdesk(['spend', '--audit'])
  assert.equal(cliAudit.status, 0, cliAudit.stderr)
  assert.match(cliAudit.stdout, /SUB\s+alpha-repo\s+haiku/)

  const cliTopDefault = runWorkdesk(['spend', '--top'])
  assert.equal(cliTopDefault.status, 0, cliTopDefault.stderr)
  assert.match(cliTopDefault.stdout, /SUB\s+alpha-repo\s+haiku/)
})

test('readCurrentSessionHealth and workdesk spend --current --json resolve active session for cwd', () => {
  // Missing session initially
  assert.equal(readCurrentSessionHealth({ cwd: sandbox.repoDir }), undefined)
  const emptyJson = runWorkdesk(['spend', '--current', '--json'])
  assert.equal(emptyJson.status, 0, emptyJson.stderr)
  assert.equal(emptyJson.stdout.trim(), 'null')

  const emptyText = runWorkdesk(['spend', '--current'])
  assert.equal(emptyText.status, 0, emptyText.stderr)
  assert.match(emptyText.stdout, /No active session found for this folder\./)

  // Create encoded folder matching sandbox.repoDir (includes dots and slashes)
  const encodedDir = join(sandbox.claudeConfigDir, 'projects', encodeFolder(sandbox.repoDir))
  const subagentsDir = join(encodedDir, 'sess-new', 'subagents')
  mkdirSync(subagentsDir, { recursive: true })

  const now = Date.now()
  const stalePath = join(encodedDir, 'sess-stale.jsonl')
  const olderActivePath = join(encodedDir, 'sess-old.jsonl')
  const newestActivePath = join(encodedDir, 'sess-new.jsonl')
  const newestSubagentPath = join(subagentsDir, 'agent-1.jsonl')

  writeFileSync(
    stalePath,
    JSON.stringify({
      type: 'assistant',
      timestamp: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
      message: { id: 'old1', model: 'claude-opus-4-6', usage: { input_tokens: 99_000, output_tokens: 1_000 } },
    }) + '\n',
  )
  const twoHoursAgo = new Date(now - 2 * 60 * 60 * 1000)
  utimesSync(stalePath, twoHoursAgo, twoHoursAgo)

  writeFileSync(
    olderActivePath,
    JSON.stringify({
      type: 'assistant',
      timestamp: new Date(now - 10 * 60 * 1000).toISOString(),
      message: { id: 'prev1', model: 'claude-sonnet-4-5', usage: { input_tokens: 10_000, output_tokens: 1_000 } },
    }) + '\n',
  )
  const tenMinAgo = new Date(now - 10 * 60 * 1000)
  utimesSync(olderActivePath, tenMinAgo, tenMinAgo)

  // Newest main session: streamed duplicate chunk + second turn + trailing <synthetic> error
  writeFileSync(
    newestActivePath,
    [
      JSON.stringify({
        type: 'assistant',
        timestamp: new Date(now - 3 * 60 * 1000).toISOString(),
        sessionId: 'sess-new-id',
        message: {
          id: 'n1',
          model: 'us.anthropic.claude-opus-4-6-v1:0',
          usage: { input_tokens: 50_000, cache_read_input_tokens: 50_000, output_tokens: 1_000 },
        },
      }),
      // Duplicate chunk for n1 with final output_tokens: 10_000
      // n1 cost: 0.05*5 ($0.25) + 0.05*0.5 ($0.025) + 0.01*25 ($0.25) = $0.525
      JSON.stringify({
        type: 'assistant',
        timestamp: new Date(now - 3 * 60 * 1000).toISOString(),
        sessionId: 'sess-new-id',
        message: {
          id: 'n1',
          model: 'us.anthropic.claude-opus-4-6-v1:0',
          usage: { input_tokens: 50_000, cache_read_input_tokens: 50_000, output_tokens: 10_000 },
        },
      }),
      // Turn 2: 220k prompt tokens (>200k surcharge!)
      // 20k in * $10/M ($0.20) + 180k read * $1/M ($0.18) + 20k 5m * $12.50/M ($0.25) + 10k out * $37.50/M ($0.375) = $1.005
      JSON.stringify({
        type: 'assistant',
        timestamp: new Date(now - 1 * 60 * 1000).toISOString(),
        sessionId: 'sess-new-id',
        message: {
          id: 'n2',
          model: 'us.anthropic.claude-opus-4-6-v1:0',
          usage: {
            input_tokens: 20_000,
            cache_read_input_tokens: 180_000,
            cache_creation_input_tokens: 20_000,
            output_tokens: 10_000,
          },
        },
      }),
    ].join('\n') + '\n',
  )

  // Subagent touched more recently — must be ignored by readCurrentSessionHealth!
  writeFileSync(
    newestSubagentPath,
    JSON.stringify({
      type: 'assistant',
      timestamp: new Date(now).toISOString(),
      sessionId: 'sess-new-id',
      message: { id: 'sub1', model: 'claude-haiku-4-5', usage: { input_tokens: 5_000, output_tokens: 500 } },
    }) + '\n',
  )

  const health = readCurrentSessionHealth({ cwd: sandbox.repoDir })
  assert.deepEqual(health, {
    sessionId: 'sess-new-id',
    contextTokens: 220_000,
    totalUsd: 1.53,
    turns: 2,
    model: 'us.anthropic.claude-opus-4-6-v1:0',
    family: 'opus',
    isEstimate: true,
  })

  // Symlinked cwd also resolves via realpathSync
  const symlinkPath = join(sandbox.dir, 'repo-symlink')
  symlinkSync(sandbox.repoDir, symlinkPath)
  const symlinkHealth = readCurrentSessionHealth({ cwd: symlinkPath })
  assert.equal(symlinkHealth?.sessionId, 'sess-new-id')

  // CLI --current --json and --current
  const cliJson = runWorkdesk(['spend', '--current', '--json'], { cwd: symlinkPath })
  assert.equal(cliJson.status, 0, cliJson.stderr)
  assert.deepEqual(JSON.parse(cliJson.stdout), health)

  const cliText = runWorkdesk(['spend', '--current'], { cwd: sandbox.repoDir })
  assert.equal(cliText.status, 0, cliText.stderr)
  assert.match(cliText.stdout, /Current session sess-new-id: 220k ctx \(220000 tokens\), \$1\.53, 2 turns, us\.anthropic\.claude-opus-4-6-v1:0/)
})
