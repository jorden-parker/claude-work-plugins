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

const ENV_KEYS = ['HOME', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CONFIG_DIRS', 'LOCO_HOME', 'XDG_CONFIG_HOME']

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
    CLAUDE_CONFIG_DIRS: '',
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
      // Modern Opus 5.6 EU Bedrock: 100k in ($0.40) + 10k out ($0.20) = $0.60
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: {
          id: 'm2',
          model: 'eu.anthropic.claude-opus-5-6-v1:0',
          usage: { input_tokens: 100_000, output_tokens: 10_000 },
        },
      }),
      // Modern Haiku 5.5 global Bedrock, exactly 100k prompt: 100k in ($0.01) + 100k out ($0.05) = $0.06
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
      // Bare 5.x models: claude-opus-5-6 ($0.60) + claude-haiku-5-5 ($0.06)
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
  // opus: 0.8625 + 0.60 + 2.25 + 0.60 = 4.3125
  // sonnet: 0.45
  // haiku: 0.06 + 0.48 + 0.06 = 0.60
  // total = 5.3625
  assert.equal(summary.totalUsd, 5.3625)
  assert.equal(summary.byModel.opus.usd, 4.3125)
  assert.equal(summary.byModel.sonnet.usd, 0.45)
  assert.equal(summary.byModel.haiku.usd, 0.6)
  assert.equal(summary.unpricedTokens, 4_500)
  assert.deepEqual(summary.unpricedModels, ['<synthetic>', 'qwen3-coder'])
  // Priced input+cache = (50k+50k+100k) + 100k*7 = 900,000; cacheRead = 100,000 -> 0.1111
  assert.equal(summary.cacheHitRate, 0.1111)

  const audit = auditSpend({ days: 7 })
  assert.equal(audit.totalUsd, 5.3625)
  assert.equal(audit.over200kTurns, 0)
})

test('prices modern 4.6 at standard rates and legacy Sonnet 4.5 long context at its premium tier', () => {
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
      // Modern Opus 4.6 at 250,000 prompt tokens uses standard pricing:
      // 50k in ($0.25) + 150k read ($0.075) + 50k 1h ($0.50) + 20k out ($0.50) = $1.325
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
  assert.equal(audit.over200kTurns, 3)
  assert.equal(audit.over200kUsd, 1.85) // 1.325 + 0.405 + 0.12
  assert.equal(audit.totalUsd, 2.65) // 0.80 + 1.325 + 0.405 + 0.12
  assert.equal(summarizeSpend({ days: 7 }).totalUsd, 2.65)
  assert.deepEqual(audit.byBucket, {
    input: 0.86, // 0.50 + 0.25 + 0.06 + 0.05
    cacheWrite5m: 0,
    cacheWrite1h: 0.5,
    cacheRead: 0.265, // 0.05 + 0.075 + 0.12 + 0.02
    output: 1.025, // 0.25 + 0.50 + 0.225 + 0.05
  })
  assert.equal(audit.topSessions[0].maxContextTokens, 250_000)
  assert.equal(audit.topSessions[0].over200kTurns, 3)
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
      // Turn 3 (8m later > 5m): 250k standard-rated prompt with 100k 5m cache write ($0.625 > $0.02)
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
  assert.equal(audit.idleRewriteUsd, 0.625)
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
  assert.match(cliTop.stdout, /Idle >5m cache rewrites: 1 \(\$0\.63\)/)
  assert.match(cliTop.stdout, /Subagents: 1 session \(\$0\.15\)/)
  assert.match(cliTop.stdout, /Unpriced tokens: 10000 \(local-llama\)/)
  assert.match(cliTop.stdout, /Top sessions:/)
  assert.match(cliTop.stdout, /MAIN\s+alpha-repo\s+opus/)
  assert.match(
    cliTop.stdout,
    /Tip: Opus is \d+% of spend — use \/workdesk:plan \+ \/workdesk:build to run verified routine steps on Haiku while keeping Opus for complex work\./,
  )
  assert.doesNotMatch(cliTop.stdout, /avoids the 2x long-context tier/)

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
      // Turn 2: 220k prompt tokens at current Opus 4.6 pricing
      // 20k in ($0.10) + 180k read ($0.09) + 20k 5m ($0.125) + 10k out ($0.25) = $0.565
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
    totalUsd: 1.09,
    turns: 2,
    model: 'us.anthropic.claude-opus-4-6-v1:0',
    family: 'opus',
    cacheTtl: '5m',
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
  assert.match(cliText.stdout, /Current session sess-new-id: 220k ctx \(220000 tokens\), \$1\.09, 2 turns, us\.anthropic\.claude-opus-4-6-v1:0/)
})

test('the same Opus 5.5 long-context turn costs $0.465 for document, summary, audit and current session', () => {
  const sessionsDir = join(sandbox.claudeConfigDir, 'projects', encodeFolder(sandbox.repoDir))
  mkdirSync(sessionsDir, { recursive: true })
  const timestamp = new Date().toISOString()
  const docId = '2026-12-24-120000-pricing-plan'
  writeFileSync(join(sessionsDir, 'session.jsonl'), [
    JSON.stringify({ type: 'user', timestamp, cwd: sandbox.repoDir, sessionId: 'session', message: { role: 'user', content: `Run #plan:${docId}` } }),
    JSON.stringify({
      type: 'assistant', timestamp, cwd: sandbox.repoDir, sessionId: 'session',
      message: {
        id: 'message', model: 'claude-opus-5-5',
        usage: { input_tokens: 25_000, cache_creation_input_tokens: 25_000, cache_read_input_tokens: 200_000, output_tokens: 10_000 },
      },
    }),
  ].join('\n') + '\n')

  // $4/M input, $5/M cache write, $0.20/M cache read, $20/M output.
  assert.equal(summarizeSpend({ days: 7 }).totalUsd, 0.465)
  assert.equal(summarizeSpend({ documentId: docId }).totalUsd, 0.465)
  const audit = auditSpend({ days: 7 })
  assert.equal(audit.totalUsd, 0.465)
  assert.equal(audit.over200kTurns, 1)
  assert.equal(audit.over200kUsd, 0.465)
  assert.deepEqual(audit.byBucket, { input: 0.1, cacheWrite5m: 0.125, cacheWrite1h: 0, cacheRead: 0.04, output: 0.2 })
  assert.equal(readCurrentSessionHealth({ cwd: sandbox.repoDir })?.totalUsd, 0.465)
  const result = runWorkdesk(['spend', '--current', '--json'])
  assert.equal(result.status, 0, result.stderr)
  assert.equal(JSON.parse(result.stdout).totalUsd, 0.465)
})

test('historical 4.6 premium and Haiku 5.5 input tiers use their own boundaries', () => {
  const sessionsDir = join(sandbox.claudeConfigDir, 'projects', 'model-tiers')
  mkdirSync(sessionsDir, { recursive: true })
  const opusUsage = { input_tokens: 25_000, cache_creation_input_tokens: 25_000, cache_read_input_tokens: 200_000, output_tokens: 10_000 }
  const timestamp = new Date().toISOString()
  const entry = (id, model, usage, time = timestamp) => JSON.stringify({
    type: 'assistant', timestamp: time, message: { id, model, usage },
  })
  writeFileSync(join(sessionsDir, 'history.jsonl'), [
    entry('old', 'claude-opus-4-6', opusUsage, '2026-03-12T23:59:59Z'),
    entry('new', 'claude-opus-4-6', opusUsage, '2026-03-13T00:00:00Z'),
    // At exactly 100k prompt, $0.1/M input and $0.5/M output apply. At 101k the 5x tier applies.
    entry('haiku-low', 'claude-haiku-5-5', { input_tokens: 100_000, output_tokens: 10_000 }),
    entry('haiku-high', 'claude-haiku-5-5', { input_tokens: 100_000, cache_read_input_tokens: 1_000, output_tokens: 10_000 }),
    entry('unknown', 'local-opus-custom', { input_tokens: 2_000, output_tokens: 100 }),
  ].join('\n') + '\n')
  const days = Math.max(7, Math.ceil((Date.now() - Date.parse('2026-03-12T00:00:00Z')) / 86400000) + 1)
  const result = summarizeSpend({ days })
  assert.equal(result.byModel.opus.usd, 1.7688) // old $1.1375 + new $0.63125
  assert.equal(result.byModel.haiku.usd, 0.0901) // low $0.015 + high $0.07505
  assert.deepEqual(result.unpricedModels, ['local-opus-custom'])
  assert.equal(result.unpricedTokens, 2100)
  assert.equal(auditSpend({ days }).totalUsd, result.totalUsd)
})

test('diverging copies and resumed history count shared requests once and retain each unique charged turn', () => {
  const projectFolder = encodeFolder(sandbox.repoDir)
  const primaryDir = join(sandbox.claudeConfigDir, 'projects', projectFolder)
  const copiedDir = join(sandbox.env.LOCO_HOME, 'claude-code', 'projects', projectFolder)
  const timestamp = new Date().toISOString()
  const entry = (sessionId, requestId, id, input, output = 0) => ({
    type: 'assistant', timestamp, cwd: sandbox.repoDir, sessionId, requestId,
    message: { id, model: 'claude-sonnet-4-5', usage: { input_tokens: input, output_tokens: output } },
  })
  const writeSession = (dir, file, entries) => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, file), entries.map(value => JSON.stringify(value)).join('\n') + '\n')
  }

  const partialShared = entry('main', 'shared-request', 'shared-message', 10_000)
  const finalShared = entry('main', 'shared-request', 'shared-message', 10_000, 1000)
  writeSession(primaryDir, 'main.jsonl', [partialShared, entry('main', 'local-request', 'turn-a', 20_000)])
  writeSession(copiedDir, 'main.jsonl', [finalShared, entry('main', 'copy-request', 'turn-b', 30_000)])
  // A resumed transcript carries the old history and a distinct request with a repeated message ID.
  writeSession(copiedDir, 'fork.jsonl', [finalShared, entry('fork', 'fork-request', 'turn-a', 40_000)])

  for (const options of [{ days: 7 }, { days: 7, project: sandbox.repoDir }]) {
    const summary = summarizeSpend(options)
    assert.equal(summary.sessions, 2)
    assert.equal(summary.totalUsd, 0.315) // 0.045 shared + 0.06 + 0.09 + 0.12 unique requests
    assert.equal(summary.byModel.sonnet.inputTokens, 100_000)
    assert.equal(summary.byModel.sonnet.outputTokens, 1000)
    assert.equal(auditSpend(options).totalUsd, 0.315)
  }
})

test('the rolling estimate counts distinct requests, cumulative streamed chunks and all configured Claude roots', () => {
  const now = Date.now()
  const originalNow = Date.now
  Date.now = () => now
  try {
    const extraConfig = join(sandbox.homeDir, 'work-profile')
    process.env.CLAUDE_CONFIG_DIRS = `${extraConfig}:${sandbox.claudeConfigDir}`
    const entry = (requestId, uuid, messageId, input, output, timestamp = now) => ({
      type: 'assistant', uuid, requestId, timestamp, cwd: sandbox.repoDir, sessionId: 'session',
      message: { id: messageId, model: 'claude-opus-5-5', usage: { input_tokens: input, output_tokens: output } },
    })
    const dir = join(extraConfig, 'projects', encodeFolder(sandbox.repoDir))
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'session.jsonl'), [
      entry('old', 'old-1', 'repeated', 100_000, 0, now - 7 * 86400000 - 1),
      entry('old', 'old-2', 'repeated', 100_000, 1000, now - 7 * 86400000 + 1),
      entry('boundary', 'boundary', 'repeated', 100_000, 1000, now - 7 * 86400000),
      entry('new', 'new-1', 'repeated', 100_000, 100),
      entry('new', 'new-2', 'repeated', 100_000, 1000),
      entry('no-message-id', 'stream-1', undefined, 100_000, 100),
      entry('no-message-id', 'stream-2', 'final-message', 100_000, 1000),
      entry('future', 'future', 'future', 1_000_000, 0, now + 1),
    ].map(value => JSON.stringify(value)).join('\n') + '\n')

    const summary = summarizeSpend({ days: 7 })
    assert.equal(summary.totalUsd, 1.26)
    assert.equal(summary.byModel.opus.inputTokens, 300_000)
    assert.equal(summary.byModel.opus.outputTokens, 3_000)
    assert.deepEqual(summary.projects, ['api.v2'])
    assert.equal(summary.from, new Date(now - 7 * 86400000).toISOString())
    assert.equal(summary.to, new Date(now).toISOString())
    assert.equal(auditSpend({ days: 7 }).totalUsd, 1.26)
  } finally {
    Date.now = originalNow
  }
})

test('older cwd evidence restores recent worktree spend to the canonical project and discovers projects without documents', () => {
  const projectDir = join(sandbox.dir, 'project')
  const worktreeDir = join(projectDir, 'feature', 'nested')
  mkdirSync(projectDir)
  const git = (...args) => {
    const result = spawnSync('git', ['-C', projectDir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
  }
  git('init', '-q', '-b', 'main')
  git('commit', '-q', '--allow-empty', '-m', 'initial')
  git('clone', '-q', '--bare', projectDir, join(projectDir, '.bare'))
  rmSync(join(projectDir, '.git'), { recursive: true })
  writeFileSync(join(projectDir, '.git'), 'gitdir: ./.bare\n')
  git('worktree', 'add', '-q', '-b', 'feature', worktreeDir)

  const dir = join(sandbox.claudeConfigDir, 'projects', encodeFolder(worktreeDir))
  mkdirSync(dir, { recursive: true })
  const oldTime = new Date(Date.now() - 9 * 86400000)
  const old = join(dir, 'old.jsonl')
  const entry = (id, cwd, timestamp) => ({
    type: 'assistant', timestamp, cwd, sessionId: id,
    message: { id, model: 'claude-sonnet-5-5', usage: { input_tokens: 100_000, output_tokens: 1000 } },
  })
  writeFileSync(old, JSON.stringify(entry('old', worktreeDir, oldTime.toISOString())) + '\n')
  utimesSync(old, oldTime, oldTime)
  writeFileSync(join(dir, 'recent.jsonl'), JSON.stringify(entry('recent', undefined, new Date().toISOString())) + '\n')
  const global = summarizeSpend({ days: 7 })
  assert.equal(global.totalUsd, 0.21)
  assert.deepEqual(global.projects, ['project'])
  assert.equal(global.unknownProjectUsd, 0)
  assert.equal(summarizeSpend({ days: 7, project: 'project' }).totalUsd, 0.21)
  assert.equal(auditSpend({ days: 7, project: 'project' }).totalUsd, 0.21)
})

test('symlinked project folders and transcript files contribute once even when folders link back to the root', () => {
  const projectRoot = join(sandbox.claudeConfigDir, 'projects')
  const linkedDir = join(sandbox.dir, 'linked-transcripts')
  mkdirSync(projectRoot, { recursive: true })
  mkdirSync(linkedDir)
  symlinkSync(linkedDir, join(projectRoot, encodeFolder(sandbox.repoDir)))
  symlinkSync(linkedDir, join(projectRoot, 'duplicate'))
  symlinkSync(projectRoot, join(projectRoot, 'cycle'))
  const transcript = join(linkedDir, 'session.jsonl')
  writeFileSync(transcript, JSON.stringify({
    type: 'assistant', timestamp: new Date().toISOString(), cwd: sandbox.repoDir,
    message: { id: 'message', model: 'claude-opus-5-5', usage: { input_tokens: 100_000, output_tokens: 1000 } },
  }) + '\n')
  symlinkSync(transcript, join(linkedDir, 'alias.jsonl'))
  symlinkSync(join(linkedDir, 'does-not-exist'), join(linkedDir, 'broken.jsonl'))
  assert.equal(summarizeSpend({ days: 7 }).totalUsd, 0.42)
  assert.deepEqual(summarizeSpend({ days: 7 }).projects, ['api.v2'])
  assert.equal(auditSpend({ days: 7 }).totalUsd, 0.42)
})

test('recorded fast speed, US inference, split cache writes and web search contribute to the estimate', () => {
  const dir = join(sandbox.claudeConfigDir, 'projects', encodeFolder(sandbox.repoDir))
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'fast.jsonl'), JSON.stringify({
    type: 'assistant', timestamp: new Date().toISOString(), cwd: sandbox.repoDir,
    message: { id: 'fast', model: 'claude-opus-5-5', usage: {
      input_tokens: 100_000, output_tokens: 10_000, cache_read_input_tokens: 100_000,
      cache_creation_input_tokens: 50_000, cache_creation: { ephemeral_5m_input_tokens: 10_000, ephemeral_1h_input_tokens: 40_000 },
      speed: 'fast', inference_geo: 'us', server_tool_use: { web_search_requests: 4 },
    } },
  }) + '\n')

  // ($0.4 input + $0.2 output + $0.02 read + $0.05 5m + $0.32 1h) × 2 × 1.1 + $0.04 searches.
  const expected = 2.218
  assert.equal(summarizeSpend({ days: 7 }).totalUsd, expected)
  const audit = auditSpend({ days: 7 })
  assert.equal(audit.totalUsd, expected)
  assert.equal(audit.byBucket.webSearch, 0.04)
  assert.equal(audit.byBucket.cacheWrite1h, 0.704)
  assert.equal(readCurrentSessionHealth({ cwd: sandbox.repoDir })?.totalUsd, expected)
  const cli = runWorkdesk(['spend', '--top'])
  assert.match(cli.stdout, /Window \(UTC\):/)
  assert.match(cli.stdout, /web search \$0\.04/)
})

test('1h cache idle rewrites use a 1h threshold and spend --top prints 1h cache and over-200k tips', () => {
  const sessionsDir = join(sandbox.claudeConfigDir, 'projects', 'cache-1h-tips')
  mkdirSync(sessionsDir, { recursive: true })

  const now = Date.now()
  const t0 = new Date(now - 90 * 60 * 1000).toISOString()
  const t10m = new Date(now - 80 * 60 * 1000).toISOString() // +10m gap (<= 1h, NOT idle rewrite)
  const t75m = new Date(now - 15 * 60 * 1000).toISOString() // +65m gap (> 1h, IS 1h idle rewrite)

  writeFileSync(
    join(sessionsDir, 'session-1h.jsonl'),
    [
      // Turn 1: initial 1h cache write (first turn, never an idle rewrite)
      JSON.stringify({
        type: 'assistant',
        timestamp: t0,
        message: {
          id: 'c1',
          model: 'claude-opus-4-6',
          usage: {
            input_tokens: 1_000,
            cache_creation_input_tokens: 50_000,
            cache_creation: { ephemeral_1h_input_tokens: 50_000, ephemeral_5m_input_tokens: 0 },
            output_tokens: 1_000,
          },
        },
      }),
      // Turn 2 (+10m gap): 1h cache write of 50k ($0.50 > $0.02) — must NOT increment 5m or 1h idle rewrite counts
      JSON.stringify({
        type: 'assistant',
        timestamp: t10m,
        message: {
          id: 'c2',
          model: 'claude-opus-4-6',
          usage: {
            input_tokens: 1_000,
            cache_creation_input_tokens: 50_000,
            cache_creation: { ephemeral_1h_input_tokens: 50_000, ephemeral_5m_input_tokens: 0 },
            output_tokens: 1_000,
          },
        },
      }),
      // Turn 3 (+65m gap): 1h cache write of 100k ($1.00 > $0.02) at 250k prompt tokens (>200k!)
      // Opus 4.6: 50k in ($0.25) + 100k read ($0.05) + 100k 1h ($1.00) + 2k out ($0.05) = $1.35
      JSON.stringify({
        type: 'assistant',
        timestamp: t75m,
        message: {
          id: 'c3',
          model: 'claude-opus-4-6',
          usage: {
            input_tokens: 50_000,
            cache_read_input_tokens: 100_000,
            cache_creation_input_tokens: 100_000,
            cache_creation: { ephemeral_1h_input_tokens: 100_000, ephemeral_5m_input_tokens: 0 },
            output_tokens: 2_000,
          },
        },
      }),
    ].join('\n') + '\n',
  )

  const audit = auditSpend({ days: 7 })
  assert.equal(audit.idleRewriteCount, 0)
  assert.equal(audit.idleRewriteUsd, 0)
  assert.equal(audit.idleRewrite1hCount, 1)
  assert.equal(audit.idleRewrite1hUsd, 1)
  assert.ok(audit.byBucket.cacheWrite1h / audit.totalUsd >= 0.4)
  assert.ok(audit.over200kUsd / audit.totalUsd >= 0.25)

  const cliTop = runWorkdesk(['spend', '--top', '--days', '7'])
  assert.equal(cliTop.status, 0, cliTop.stderr)
  assert.match(cliTop.stdout, /Idle >1h cache rewrites: 1 \(\$1\.00\)/)
  assert.doesNotMatch(cliTop.stdout, /Idle >5m cache rewrites:/)
  assert.match(
    cliTop.stdout,
    /Tip: 1h cache writes are \d+% of spend — avoid \/clear while a 1h cache is warm, keep CLAUDE\.md compact, and run plans via \/workdesk:build on Haiku\./,
  )
  assert.match(
    cliTop.stdout,
    /Tip: Over-200k context turns are \d+% of spend — hand off earlier via \/workdesk:handoff or lower WORKDESK_AUTO_HANDOFF_TOKENS\./,
  )
  assert.match(cliTop.stdout, /\(\d+\.\d+% cache, 1h TTL\)/)
})

test('detects cacheTtl across readCurrentSessionHealth, auditSpend, and spend --top tips', () => {
  const projDir = join(sandbox.claudeConfigDir, 'projects', encodeFolder(sandbox.repoDir))
  mkdirSync(projDir, { recursive: true })
  const now = Date.now()
  const write = (name, events, ageMs = 0) => {
    const file = join(projDir, name)
    writeFileSync(file, events.map(e => JSON.stringify(e)).join('\n') + '\n')
    const stamp = new Date(now - ageMs)
    utimesSync(file, stamp, stamp)
  }

  // No cache writes -> cacheTtl omitted, detectedCacheTtl null
  write('none.jsonl', [
    { type: 'assistant', timestamp: new Date(now - 2000).toISOString(), message: { id: 'z1', model: 'claude-opus-4-6', usage: { input_tokens: 10_000, output_tokens: 1_000 } } },
  ], 2000)
  assert.equal(Object.hasOwn(readCurrentSessionHealth({ cwd: sandbox.repoDir }), 'cacheTtl'), false)
  assert.equal(auditSpend({ days: 7 }).detectedCacheTtl, null)

  // 1h cache write -> cacheTtl: '1h', detectedCacheTtl: '1h'
  write('one-hour.jsonl', [
    {
      type: 'assistant',
      timestamp: new Date(now - 1000).toISOString(),
      message: {
        id: 'h1',
        model: 'claude-opus-4-6',
        usage: {
          input_tokens: 1_000,
          cache_creation_input_tokens: 100_000,
          cache_creation: { ephemeral_1h_input_tokens: 100_000, ephemeral_5m_input_tokens: 0 },
          output_tokens: 1_000,
        },
      },
    },
  ], 1000)
  assert.equal(readCurrentSessionHealth({ cwd: sandbox.repoDir })?.cacheTtl, '1h')
  assert.equal(auditSpend({ days: 7 }).detectedCacheTtl, '1h')
  assert.match(runWorkdesk(['spend', '--current']).stdout, /, 1h cache\n$/)

  // Add equal-sized 5m cache write (160k * $6.25 = $1.00 vs 100k * $10 = $1.00) -> detectedCacheTtl: 'mixed'
  write('five-min.jsonl', [
    {
      type: 'assistant',
      timestamp: new Date(now).toISOString(),
      message: {
        id: 'm1',
        model: 'claude-opus-4-6',
        usage: {
          input_tokens: 1_000,
          cache_creation_input_tokens: 160_000,
          cache_creation: { ephemeral_5m_input_tokens: 160_000, ephemeral_1h_input_tokens: 0 },
          output_tokens: 1_000,
        },
      },
    },
  ])
  assert.equal(readCurrentSessionHealth({ cwd: sandbox.repoDir })?.cacheTtl, '5m')
  assert.equal(auditSpend({ days: 7 }).detectedCacheTtl, 'mixed')

  // Remove 1h session -> pure 5m session prints 5m TTL and 5m tip
  rmSync(join(projDir, 'one-hour.jsonl'))
  assert.equal(auditSpend({ days: 7 }).detectedCacheTtl, '5m')
  const cli5m = runWorkdesk(['spend', '--top', '--days', '7'])
  assert.equal(cli5m.status, 0, cli5m.stderr)
  assert.match(cli5m.stdout, /\(\d+\.\d+% cache, 5m TTL\)/)
  assert.match(
    cli5m.stdout,
    /Tip: 5m cache writes are \d+% of spend — hand off and \/clear before 5m\+ breaks on large sessions, keep CLAUDE\.md compact, and run plans via \/workdesk:build on Haiku\./,
  )
})

test('prices Bedrock -v1 (no :0), [1m], apac/us-gov/jp, inference-profile ARNs, regional multiplier, and Bedrock setup tips', () => {
  const projDir = join(sandbox.claudeConfigDir, 'projects', encodeFolder(sandbox.repoDir))
  mkdirSync(projDir, { recursive: true })
  const nowIso = new Date().toISOString()

  writeFileSync(
    join(projDir, 'bedrock-variants.jsonl'),
    [
      // us.anthropic.claude-opus-4-6-v1 (no :0): 100k in ($0.50) + 10k out ($0.25) = $0.75
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: { id: 'b1', model: 'us.anthropic.claude-opus-4-6-v1', usage: { input_tokens: 100_000, output_tokens: 10_000 } },
      }),
      // apac.anthropic.claude-opus-4-5-20251101-v1:0: 100k in ($0.50) + 10k out ($0.25) = $0.75
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: { id: 'b2', model: 'apac.anthropic.claude-opus-4-5-20251101-v1:0', usage: { input_tokens: 100_000, output_tokens: 10_000 } },
      }),
      // us-gov.anthropic.claude-sonnet-4-6-v1: 100k in ($0.30) + 10k out ($0.15) = $0.45
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: { id: 'b3', model: 'us-gov.anthropic.claude-sonnet-4-6-v1', usage: { input_tokens: 100_000, output_tokens: 10_000 } },
      }),
      // jp.anthropic.claude-opus-4-6-v1:0:200k + [1m]: 100k in ($0.50) + 10k out ($0.25) = $0.75
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: { id: 'b4', model: 'jp.anthropic.claude-opus-4-6-v1:0:200k[1m]', usage: { input_tokens: 100_000, output_tokens: 10_000 } },
      }),
      // inference-profile ARN for Haiku 5.5: 100k in ($0.01) + 100k out ($0.05) = $0.06
      JSON.stringify({
        type: 'assistant',
        timestamp: nowIso,
        message: {
          id: 'b5',
          model: 'arn:aws:bedrock:us-east-1:123456789012:inference-profile/global.anthropic.claude-haiku-5-5-v1',
          usage: { input_tokens: 100_000, output_tokens: 100_000 },
        },
      }),
    ].join('\n') + '\n',
  )

  const summary = summarizeSpend({ days: 7 })
  assert.equal(summary.unpricedTokens, 0)
  assert.deepEqual(summary.unpricedModels, [])
  // opus: 0.75 * 3 = 2.25; sonnet: 0.45; haiku: 0.06 -> total 2.76
  assert.equal(summary.totalUsd, 2.76)

  // WORKDESK_BEDROCK_REGIONAL=1 applies 1.1x to regional 4.5+ models ONLY (not global.* or legacy models):
  // regional (2.70) * 1.1 = 2.97 + global haiku 5.5 (0.06) = 3.03
  process.env.WORKDESK_BEDROCK_REGIONAL = '1'
  try {
    assert.equal(summarizeSpend({ days: 7 }).totalUsd, 3.03)
  } finally {
    delete process.env.WORKDESK_BEDROCK_REGIONAL
  }

  // CLI spend --top under CLAUDE_CODE_USE_BEDROCK=1 without model pins emits Bedrock tip
  const bedrockCli = runWorkdesk(['spend', '--top'], {
    env: {
      ...sandbox.env,
      CLAUDE_CODE_USE_BEDROCK: '1',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: '',
      ANTHROPIC_DEFAULT_OPUS_MODEL: '',
      ANTHROPIC_DEFAULT_SONNET_MODEL: '',
    },
  })
  assert.equal(bedrockCli.status, 0, bedrockCli.stderr)
  assert.match(bedrockCli.stdout, /Tip \(Bedrock\): pin ANTHROPIC_DEFAULT_HAIKU_MODEL/)
})
