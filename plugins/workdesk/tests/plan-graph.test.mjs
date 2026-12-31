import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { loadClaudeAuthConfig } from '../scripts/claude-driver.mjs'
import {
  ANTI_SLOP_RUBRIC,
  DEFAULT_MAX_RUN_USD,
  MAX_CLARIFY_ROUNDS,
  MAX_DRAFT_VALIDATION_RETRIES,
  MAX_SKEPTIC_CYCLES_DEFAULT,
  MAX_SUPERSTEPS,
  PLAN_GRAPH_LOOP_CAPS,
  applyPlanJsonPatch,
  chooseScoutPartitions,
  gatherContextPack,
  planGraphCommand,
  readCheckpoint,
  runPlanGraph,
  validatePlanDraft,
  validateScoutBrief,
} from '../scripts/plan-graph.mjs'
import { readRunSummary } from '../scripts/run-ledger.mjs'

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')

const makeSandbox = (t, prefix = 'workdesk-plan-graph-') => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const repoDir = join(root, 'acme-api')
  const storeDir = join(root, 'workdesk-store')
  const runsDir = join(root, 'runs')
  mkdirSync(repoDir, { recursive: true })
  mkdirSync(storeDir, { recursive: true })
  mkdirSync(runsDir, { recursive: true })

  const git = (...args) => {
    const res = spawnSync(
      'git',
      [
        '-C',
        repoDir,
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'core.hooksPath=/dev/null',
        ...args,
      ],
      { encoding: 'utf8' },
    )
    assert.equal(res.status, 0, res.stderr)
    return res.stdout.trim()
  }

  git('init', '-q', '-b', 'main')
  mkdirSync(join(repoDir, 'src'), { recursive: true })
  mkdirSync(join(repoDir, 'tests'), { recursive: true })
  writeFileSync(
    join(repoDir, 'package.json'),
    JSON.stringify({ name: 'acme-api', scripts: { test: 'node --test tests/*.test.mjs', lint: 'oxlint src' } }, null, 2),
  )
  writeFileSync(join(repoDir, 'src', 'auth.ts'), 'export const checkSession = (token: string) => token.length > 0\n')
  writeFileSync(join(repoDir, 'src', 'router.ts'), 'import { checkSession } from "./auth.js"\nexport const route = () => checkSession("x")\n')
  writeFileSync(join(repoDir, 'tests', 'auth.test.mjs'), 'import assert from "node:assert/strict"\nassert.ok(true)\n')
  git('add', '.')
  git('commit', '-q', '-m', 'initial')

  const prevEnv = {
    CLAUDE_WORKDESK_DIR: process.env.CLAUDE_WORKDESK_DIR,
    WORKDESK_RUNS_DIR: process.env.WORKDESK_RUNS_DIR,
    XDG_DATA_HOME: process.env.XDG_DATA_HOME,
  }
  process.env.CLAUDE_WORKDESK_DIR = storeDir
  process.env.WORKDESK_RUNS_DIR = runsDir
  t.after(() => {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })

  const authConfig = loadClaudeAuthConfig(repoDir, {
    CLAUDE_CONFIG_DIR: join(root, 'missing-claude-config'),
    ANTHROPIC_DEFAULT_HAIKU_MODEL: 'global.anthropic.claude-haiku-5-5',
    ANTHROPIC_DEFAULT_SONNET_MODEL: 'global.anthropic.claude-sonnet-5-5',
    ANTHROPIC_DEFAULT_OPUS_MODEL: 'global.anthropic.claude-opus-5-5',
  })

  return { root, repoDir, storeDir, runsDir, git, authConfig }
}

const makeRunResult = ({
  model = 'global.anthropic.claude-haiku-5-5',
  sessionId = 'sess-1',
  text = '',
  tools = [],
  isError = false,
  exitCode = 0,
  aborted = false,
  usd = 0.002,
  cacheRead = 1000,
  cacheWrite5m = 500,
  input = 200,
  output = 150,
} = {}) => ({
  exitCode,
  timedOut: false,
  aborted,
  sessionId,
  requestedModel: model,
  responseModel: model,
  isolation: 'bare',
  text,
  subtype: isError ? 'error' : 'success',
  isError,
  isTurnCapExhausted: false,
  errorText: isError ? 'mock failure' : '',
  initTools: ['Read', 'Glob', 'Grep'],
  initMcpServers: [],
  turns: [
    {
      turnIndex: 1,
      requestKey: 'req-1:msg-1',
      model,
      tools,
      usage: { input, cacheWrite5m, cacheWrite1h: 0, cacheRead, output, webSearchRequests: 0 },
      promptTokens: input + cacheWrite5m + cacheRead,
      turnUsd: usd,
      runUsd: usd,
      isWarm: cacheRead > 0,
      pricedBy: 'exact',
    },
  ],
  usage: { input, cacheWrite5m, cacheWrite1h: 0, cacheRead, output, webSearchRequests: 0 },
  totalUsd: usd,
  reportedCostUsd: usd,
  durationMs: 12,
})

const VALID_DRAFT_MD = `# Add Session Expiry Check

## Goal

Reject expired tokens in the auth middleware so stale sessions fail cleanly.

## Background

- \`src/auth.ts\` defines \`checkSession\` today.
- \`src/router.ts\` calls \`checkSession\`.

## Scope

### In scope
- Token expiry validation in \`src/auth.ts\`.

### Out of scope
- Token minting and UI login form.

## Approach

Validate expiry timestamps inside \`checkSession\` rather than adding a second middleware.

## Steps

About 30 minutes in all.
- [ ] 1. **Reject expired tokens** in \`src/auth.ts\` (about 20 minutes)
  - Read: \`src/auth.ts\`
  - Test: \`tests/expiry.test.mjs\` rejects expired tokens
  - Done when: \`npm test\` passes with 0 failed
- [ ] 2. **Verify router propagation** in \`src/router.ts\` (about 10 minutes)
  - Depends on: step 1
  - Read: \`src/router.ts\`
  - Done when: \`npm run lint\` exits 0

## Risks

| Risk | Step | Signal | Mitigation |
| --- | --- | --- | --- |
| Clock skew | Step 1 | Valid tokens fail | Allow 30s leeway |

## Checks

- \`npm test\` passes all tests.
- \`npm run lint\` reports 0 errors.

## Open questions

None.
`

test('plan-graph.mts is decoupled from Phase 1A files and exports pinned loop-cap constants', () => {
  const src = readFileSync(join(PLUGIN_DIR, 'src', 'plan-graph.mts'), 'utf8')
  const imports = [...src.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(m => m[1])
  for (const forbidden of ['./graph-runtime.mjs', './build-graph.mjs', './workdesk.mjs', './api.mjs']) {
    assert.ok(!imports.includes(forbidden), `plan-graph.mts must not import ${forbidden}`)
  }
  assert.doesNotMatch(src, /\/Users\//, 'repo file must not contain /Users/ paths')
  assert.equal(MAX_CLARIFY_ROUNDS, 1)
  assert.equal(MAX_DRAFT_VALIDATION_RETRIES, 2)
  assert.equal(MAX_SKEPTIC_CYCLES_DEFAULT, 1)
  assert.equal(MAX_SUPERSTEPS, 60)
  assert.equal(DEFAULT_MAX_RUN_USD, 2.5)
  assert.equal(PLAN_GRAPH_LOOP_CAPS.maxClarifyRounds, 1)
  assert.equal(ANTI_SLOP_RUBRIC.length, 4)
})

test('gatherContextPack bounds CLAUDE.md <=4KB, recipes.json <=1KB, git ls-files, scripts, and extracts Figma URLs', t => {
  const { repoDir, runsDir } = makeSandbox(t)
  writeFileSync(join(repoDir, 'CLAUDE.md'), `# Guidance\n${'Rule line for testing truncation.\n'.repeat(300)}`)
  writeFileSync(join(runsDir, 'recipes.json'), JSON.stringify({ test: 'npm test', pad: 'x'.repeat(2500) }))

  const pack = gatherContextPack(
    repoDir,
    'Implement checkout card matching https://www.figma.com/design/abc123/Checkout?node-id=1-2',
    runsDir,
  )

  assert.ok(Buffer.byteLength(pack.claudeMdExcerpt, 'utf8') <= 4096)
  assert.ok(Buffer.byteLength(pack.recipesSnippet, 'utf8') <= 1024)
  assert.equal(pack.packageScripts.test, 'node --test tests/*.test.mjs')
  assert.ok(pack.allTrackedFiles.includes('src/auth.ts'))
  assert.deepEqual(pack.figmaUrls, ['https://www.figma.com/design/abc123/Checkout?node-id=1-2'])
})

test('chooseScoutPartitions deterministically selects 1 focused vs 2 parallel and validateScoutBrief catches hallucinated paths', () => {
  assert.deepEqual(chooseScoutPartitions('tiny fix', ['src/a.ts', 'package.json']), ['focused'])
  const manyFiles = [
    ...Array.from({ length: 12 }, (_, i) => `src/mod${i}.ts`),
    ...Array.from({ length: 4 }, (_, i) => `tests/mod${i}.test.mjs`),
    'package.json',
  ]
  assert.deepEqual(chooseScoutPartitions('refactor module wiring', manyFiles), ['impl+callers', 'tests+config'])

  const known = ['src/auth.ts', 'tests/auth.test.mjs', 'package.json']
  const ok = validateScoutBrief(
    {
      partition: 'impl+callers',
      summary: 'Auth middleware checks session tokens.',
      relevantFiles: [{ path: 'src/auth.ts:1-20', fact: 'Exports checkSession' }],
      callersOrConfig: ['src/router.ts calls checkSession'],
      checkCommands: ['npm test'],
      gaps: [],
    },
    known,
  )
  assert.equal(ok.valid, true)

  const bad = validateScoutBrief(
    {
      partition: 'impl+callers',
      summary: 'Auth middleware checks session tokens.',
      relevantFiles: [{ path: 'src/ghost-file.ts', fact: 'Hallucinated' }],
      callersOrConfig: ['caller'],
      checkCommands: [],
      gaps: [],
    },
    known,
  )
  assert.equal(bad.valid, false)
  assert.deepEqual(bad.missingPaths, ['src/ghost-file.ts'])

  const emptySection = validateScoutBrief(
    {
      partition: 'focused',
      summary: '',
      relevantFiles: [],
      callersOrConfig: [],
      checkCommands: [],
      gaps: [],
    },
    known,
  )
  assert.equal(emptySection.valid, false)
  assert.ok(emptySection.errors.length >= 3)
})

test('validatePlanDraft exempts brand-new Test: files and earlier-step creations, rejects missing Read: and dropped Figma URLs', t => {
  const { repoDir } = makeSandbox(t)
  const known = ['src/auth.ts', 'src/router.ts', 'tests/auth.test.mjs', 'package.json']

  // Brand-new Test: file (`tests/expiry.test.mjs`) must NEVER be rejected.
  const ok = validatePlanDraft(VALID_DRAFT_MD, repoDir, known)
  assert.equal(ok.valid, true, ok.problems.join('\n'))

  // Step 2 reading a file created by Step 1 is exempt.
  const createdEarlier = VALID_DRAFT_MD.replace(
    '- [ ] 2. **Verify router propagation** in `src/router.ts` (about 10 minutes)\n  - Depends on: step 1\n  - Read: `src/router.ts`',
    '- [ ] 1b. **Create helper** in `src/expiry-helper.ts` (about 10 minutes)\n  - Read: `src/auth.ts`\n  - Done when: `npm run lint` exits 0\n- [ ] 3. **Verify router propagation** in `src/router.ts` (about 10 minutes)\n  - Depends on: step 1\n  - Read: `src/expiry-helper.ts`',
  )
  assert.equal(validatePlanDraft(createdEarlier, repoDir, known).valid, true)

  // Missing Read: file is rejected at 0 tokens.
  const missingRead = VALID_DRAFT_MD.replace('- Read: `src/auth.ts`', '- Read: `src/does-not-exist.ts`')
  const badRead = validatePlanDraft(missingRead, repoDir, known)
  assert.equal(badRead.valid, false)
  assert.ok(badRead.problems.some(p => p.includes('src/does-not-exist.ts')))

  // Dropped Figma URL is rejected.
  const badFigma = validatePlanDraft(VALID_DRAFT_MD, repoDir, known, ['https://www.figma.com/design/abc/UI'])
  assert.equal(badFigma.valid, false)
  assert.ok(badFigma.problems.some(p => p.includes('figma.com/design/abc/UI')))
})

test('applyPlanJsonPatch applies targeted section/step patches, renumbers steps, and falls back to fullMarkdown', () => {
  const patched = applyPlanJsonPatch(VALID_DRAFT_MD, {
    ops: [
      { op: 'set_title', title: 'Enforce Session Expiry Check' },
      { op: 'replace_section', section: 'Open questions', content: '- Confirm 30s leeway with security.' },
      {
        op: 'insert_step',
        step: 1,
        content: '- [ ] **Add expiry config** in `src/config.ts` (about 5 minutes)\n  - Done when: `npm run lint` exits 0',
      },
      { op: 'delete_step', step: 3 },
    ],
  })
  assert.equal(patched.ok, true, patched.errors.join('; '))
  assert.equal(patched.usedFallback, false)
  assert.equal(patched.appliedOps, 4)
  assert.match(patched.markdown, /^# Enforce Session Expiry Check/m)
  assert.match(patched.markdown, /- \[ \] 1\. \*\*Add expiry config\*\*/)
  assert.match(patched.markdown, /- \[ \] 2\. \*\*Reject expired tokens\*\*/)
  assert.doesNotMatch(patched.markdown, /Verify router propagation/)
  assert.match(patched.markdown, /- Confirm 30s leeway with security\./)

  const fallback = applyPlanJsonPatch(VALID_DRAFT_MD, {
    fullMarkdown: VALID_DRAFT_MD.replace('# Add Session Expiry Check', '# Fallback Plan Title'),
  })
  assert.equal(fallback.ok, true)
  assert.equal(fallback.usedFallback, true)
  assert.match(fallback.markdown, /^# Fallback Plan Title/m)

  const badOp = applyPlanJsonPatch(VALID_DRAFT_MD, {
    ops: [{ op: 'delete_step', step: 99 }],
  })
  assert.equal(badOp.ok, false)
  assert.equal(badOp.markdown, VALID_DRAFT_MD)
})

test('fail-closed Scout barrier retries failed branch 1x, aborts before Opus if still missing, and supports DEGRADED_SCOUT', async t => {
  const { repoDir, runsDir, authConfig } = makeSandbox(t)

  // Case 1: tests+config fails once, succeeds on 1x single-branch retry -> Opus wakes
  let calls = []
  const retryPass = await runPlanGraph({
    goal: 'Add session expiry check',
    cwd: repoDir,
    runsDir,
    authConfig,
    scoutMode: 'parallel',
    autoApprove: true,
    claudeRunner: async opts => {
      calls.push({ modelFamily: opts.modelFamily, isolation: opts.isolation, tools: opts.tools, mcp: opts.mcpConfigPath })
      if (opts.modelFamily === 'haiku' && opts.systemPrompt?.includes('CODE_SCOUT (impl+callers)')) {
        return makeRunResult({
          text: '```workdesk-result\n{"partition":"impl+callers","summary":"Auth module","relevantFiles":[{"path":"src/auth.ts","fact":"checkSession"}],"callersOrConfig":["src/router.ts"],"checkCommands":[],"gaps":[]}\n```',
        })
      }
      if (opts.modelFamily === 'haiku' && opts.systemPrompt?.includes('CODE_SCOUT (tests+config)')) {
        const isRetry = opts.prompt.includes('PRIOR ATTEMPT FAILED VALIDATION')
        if (!isRetry) {
          return makeRunResult({ isError: true, exitCode: 1 })
        }
        return makeRunResult({
          text: '```workdesk-result\n{"partition":"tests+config","summary":"Test suite","relevantFiles":[{"path":"tests/auth.test.mjs","fact":"auth test"}],"callersOrConfig":[],"checkCommands":["npm test"],"gaps":[]}\n```',
        })
      }
      if (opts.modelFamily === 'opus') {
        return makeRunResult({ model: 'global.anthropic.claude-opus-5-5', sessionId: 'opus-1', text: VALID_DRAFT_MD, usd: 0.12 })
      }
      return makeRunResult({
        model: 'global.anthropic.claude-haiku-5-5',
        text: '```workdesk-result\n{"verdict":"PASS","summary":"Clean","tradeoffs":[],"critiques":[]}\n```',
      })
    },
  })

  assert.equal(retryPass.status, 'saved')
  assert.equal(retryPass.exitCode, 0)
  // 2 initial scouts + 1 single-branch retry + 1 opus + 1 skeptic (<=2 steps -> haiku teach-back) = 5 calls
  assert.equal(calls.length, 5)
  for (const c of calls) {
    assert.equal(c.isolation, 'bare')
    assert.deepEqual(c.tools, ['Read', 'Glob', 'Grep'])
    assert.equal(c.mcp, undefined)
  }

  // Case 2: tests+config fails twice -> fail-closed BEFORE cold Opus wakes
  let opusWoke = false
  const failClosed = await runPlanGraph({
    goal: 'Add session expiry check',
    cwd: repoDir,
    runsDir,
    authConfig,
    scoutMode: 'parallel',
    autoApprove: true,
    claudeRunner: async opts => {
      if (opts.modelFamily === 'opus') opusWoke = true
      if (opts.systemPrompt?.includes('CODE_SCOUT (impl+callers)')) {
        return makeRunResult({
          text: '```workdesk-result\n{"partition":"impl+callers","summary":"Auth module","relevantFiles":[{"path":"src/auth.ts","fact":"checkSession"}],"callersOrConfig":["src/router.ts"],"checkCommands":[],"gaps":[]}\n```',
        })
      }
      return makeRunResult({
        text: '```workdesk-result\n{"partition":"tests+config","summary":"Bad","relevantFiles":[{"path":"tests/missing.test.mjs","fact":"ghost"}],"callersOrConfig":[],"checkCommands":["npm test"],"gaps":[]}\n```',
      })
    },
  })
  assert.equal(opusWoke, false, 'cold Opus must NOT wake when fail-closed barrier fails')
  assert.equal(failClosed.status, 'failed')
  assert.equal(failClosed.exitCode, 1)
  assert.ok(failClosed.warnings.some(w => w.includes('DEGRADED_SCOUT')))

  // Case 3: allowDegradedScout injects DEGRADED_SCOUT warning header into PLAN_DRAFTER
  let drafterSawDegradedHeader = false
  const degradedAllowed = await runPlanGraph({
    goal: 'Add session expiry check',
    cwd: repoDir,
    runsDir,
    authConfig,
    scoutMode: 'parallel',
    allowDegradedScout: true,
    autoApprove: true,
    claudeRunner: async opts => {
      if (opts.systemPrompt?.includes('CODE_SCOUT (impl+callers)')) {
        return makeRunResult({
          text: '```workdesk-result\n{"partition":"impl+callers","summary":"Auth module","relevantFiles":[{"path":"src/auth.ts","fact":"checkSession"}],"callersOrConfig":["src/router.ts"],"checkCommands":[],"gaps":[]}\n```',
        })
      }
      if (opts.systemPrompt?.includes('CODE_SCOUT (tests+config)')) {
        return makeRunResult({ isError: true, exitCode: 1 })
      }
      if (opts.modelFamily === 'opus') {
        drafterSawDegradedHeader = opts.prompt.includes('DEGRADED_SCOUT WARNING')
        return makeRunResult({ model: 'global.anthropic.claude-opus-5-5', text: VALID_DRAFT_MD })
      }
      return makeRunResult({
        text: '```workdesk-result\n{"verdict":"PASS","summary":"OK","tradeoffs":[],"critiques":[]}\n```',
      })
    },
  })
  assert.equal(degradedAllowed.status, 'saved')
  assert.equal(drafterSawDegradedHeader, true)
})

test('full Stage 1 run: Clarify Gate, 0-token validation retry, Sonnet Skeptic anti-slop critique -> warm JSON-patch -> Approval save & linked 0600 checkpoint', async t => {
  const { repoDir, runsDir, authConfig } = makeSandbox(t)
  const figmaUrl = 'https://www.figma.com/design/xyz999/AuthCard'
  const goal = `Add session expiry check matching ${figmaUrl}`
  const turnEvents = []
  const callLog = []
  let drafterTurn = 0
  let skepticTurn = 0

  const result = await runPlanGraph({
    goal,
    cwd: repoDir,
    runsDir,
    authConfig,
    scoutMode: 'single',
    strictPlan: true,
    onTurn: (node, turn) => turnEvents.push({ node, turnUsd: turn.turnUsd, runUsd: turn.runUsd }),
    onClarify: async questions => {
      assert.equal(questions.length, 1)
      return 'Use 30s leeway'
    },
    onApproval: async summary => {
      assert.equal(summary.skeptic?.verdict, 'PASS')
      assert.ok(summary.markdown.includes(figmaUrl))
      return { action: 'approve' }
    },
    claudeRunner: async opts => {
      callLog.push(opts)
      if (opts.systemPrompt?.includes('You are CODE_SCOUT')) {
        return makeRunResult({
          model: 'global.anthropic.claude-haiku-5-5',
          usd: 0.004,
          text: '```workdesk-result\n{"partition":"focused","summary":"Auth and router files","relevantFiles":[{"path":"src/auth.ts","fact":"checkSession"},{"path":"tests/auth.test.mjs","fact":"existing test"}],"callersOrConfig":["src/router.ts"],"checkCommands":["npm test"],"gaps":[]}\n```',
        })
      }
      if (opts.modelFamily === 'opus') {
        drafterTurn += 1
        assert.equal(opts.keepWarm, true)
        assert.equal(opts.systemPromptSnapshot, 'on')
        assert.equal(opts.maxTurns <= 5, true)
        if (drafterTurn === 1) {
          return makeRunResult({
            model: 'global.anthropic.claude-opus-5-5',
            sessionId: 'opus-warm-1',
            usd: 0.08,
            text: '```workdesk-result\n{"outcome":"clarify","questions":[{"question":"Allow clock leeway?","options":["30s","0s"],"recommendation":"30s"}]}\n```',
          })
        }
        if (drafterTurn === 2) {
          assert.equal(opts.resumeSessionId, 'opus-warm-1')
          // Intentionally emit a bad Read: path so 0-token Draft Validator triggers warm retry!
          return makeRunResult({
            model: 'global.anthropic.claude-opus-5-5',
            sessionId: 'opus-warm-1',
            usd: 0.11,
            text: VALID_DRAFT_MD.replace(
              '- `src/auth.ts` defines `checkSession` today.',
              `- \`src/auth.ts\` defines \`checkSession\` today.\n- Reference design: ${figmaUrl}`,
            ).replace('- Read: `src/auth.ts`', '- Read: `src/nonexistent.ts`'),
          })
        }
        if (drafterTurn === 3) {
          assert.equal(opts.resumeSessionId, 'opus-warm-1')
          // JSON patch fixing Read: path
          return makeRunResult({
            model: 'global.anthropic.claude-opus-5-5',
            sessionId: 'opus-warm-1',
            usd: 0.02,
            text: '```workdesk-result\n{"ops":[{"op":"replace_step","step":1,"content":"- [ ] **Reject expired tokens** in `src/auth.ts` (about 20 minutes)\\n  - Read: `src/auth.ts`\\n  - Test: `tests/expiry.test.mjs` rejects expired tokens\\n  - Done when: `npm test` passes with 0 failed"}]}\n```',
          })
        }
        // drafterTurn === 4: Skeptic critique JSON-patch revision
        assert.equal(opts.resumeSessionId, 'opus-warm-1')
        return makeRunResult({
          model: 'global.anthropic.claude-opus-5-5',
          sessionId: 'opus-warm-1',
          usd: 0.025,
          text: '```workdesk-result\n{"sections":{"Checks":"- `npm test` passes all tests including expired token test.\\n- `npm run lint` reports 0 errors."}}\n```',
        })
      }

      // PLAN_SKEPTIC — strictPlan=true forces Sonnet 5.5 + 4-bullet anti-slop rubric
      assert.equal(opts.modelFamily, 'sonnet')
      assert.ok(opts.systemPrompt?.includes('No tautological checks'))
      assert.ok(opts.systemPrompt?.includes('No unverified callers'))
      assert.ok(opts.systemPrompt?.includes('No oversized steps'))
      assert.ok(opts.systemPrompt?.includes('No skipped edge cases'))
      skepticTurn += 1
      if (skepticTurn === 1) {
        return makeRunResult({
          model: 'global.anthropic.claude-sonnet-5-5',
          usd: 0.02,
          text: '```workdesk-result\n{"verdict":"CRITIQUE","summary":"Check needs expiry mention","tradeoffs":["30s leeway"],"critiques":[{"severity":"blocking","location":"## Checks","issue":"Clarify expired token test assertion","fix":"Name expired token test"}]}\n```',
        })
      }
      return makeRunResult({
        model: 'global.anthropic.claude-sonnet-5-5',
        usd: 0.02,
        text: '```workdesk-result\n{"verdict":"PASS","summary":"Verified against repo","tradeoffs":["30s leeway"],"critiques":[]}\n```',
      })
    },
  })

  assert.equal(result.status, 'saved', result.error)
  assert.equal(result.exitCode, 0)
  assert.ok(result.docId)
  assert.ok(result.docPath && existsSync(result.docPath))
  assert.ok(readFileSync(result.docPath, 'utf8').includes(figmaUrl))

  // Checkpoint permissions, schema, docId link, and zero secrets
  assert.ok(existsSync(result.checkpointPath))
  assert.ok(result.linkedDocCheckpointPath && existsSync(result.linkedDocCheckpointPath))
  assert.equal(statSync(result.checkpointPath).mode & 0o777, 0o600)
  assert.equal(statSync(result.linkedDocCheckpointPath).mode & 0o777, 0o600)

  const cp = readCheckpoint(runsDir, result.runId)
  assert.equal(cp.version, 1)
  assert.equal(cp.graphName, 'plan')
  assert.match(cp.runId, /^plan-\d{8}-\d{6}-/)
  assert.equal(cp.docId, result.docId)
  assert.equal(cp.counters.clarifyRounds, 1)
  assert.equal(cp.counters.draftValidationRetries, 1)
  assert.equal(cp.counters.skepticCycles, 1)
  const rawCpText = readFileSync(result.checkpointPath, 'utf8')
  assert.ok(!rawCpText.includes('apiKeyHelper'))

  // Live per-turn HUD telemetry accumulated monotonically
  assert.ok(turnEvents.length >= 6)
  for (let i = 1; i < turnEvents.length; i += 1) {
    assert.ok(turnEvents[i].runUsd >= turnEvents[i - 1].runUsd)
  }
  assert.ok(Math.abs(result.totalUsd - 0.279) < 1e-6)
})

test('Human Approval [e] tweak, [q] checkpoint exit 20, and --resume completion', async t => {
  const { repoDir, runsDir, authConfig } = makeSandbox(t)
  let approvalCalls = 0
  let drafterCalls = 0

  const paused = await runPlanGraph({
    goal: 'Add session expiry check',
    cwd: repoDir,
    runsDir,
    authConfig,
    scoutMode: 'single',
    onApproval: async () => {
      approvalCalls += 1
      if (approvalCalls === 1) return { action: 'tweak', note: 'Add note about 30s clock leeway in Risks' }
      return { action: 'quit' }
    },
    claudeRunner: async opts => {
      if (opts.systemPrompt?.includes('You are CODE_SCOUT')) {
        return makeRunResult({
          text: '```workdesk-result\n{"partition":"focused","summary":"Auth module summary","relevantFiles":[{"path":"src/auth.ts","fact":"auth"}],"callersOrConfig":["src/router.ts"],"checkCommands":["npm test"],"gaps":[]}\n```',
        })
      }
      if (opts.modelFamily === 'opus') {
        drafterCalls += 1
        if (drafterCalls === 1) {
          return makeRunResult({ model: 'global.anthropic.claude-opus-5-5', sessionId: 'opus-tweak-1', text: VALID_DRAFT_MD })
        }
        assert.equal(opts.resumeSessionId, 'opus-tweak-1')
        return makeRunResult({
          model: 'global.anthropic.claude-opus-5-5',
          sessionId: 'opus-tweak-1',
          text: '```workdesk-result\n{"sections":{"Open questions":"- Assumes 30s clock skew leeway."}}\n```',
        })
      }
      return makeRunResult({
        text: '```workdesk-result\n{"verdict":"PASS","summary":"OK","tradeoffs":[],"critiques":[]}\n```',
      })
    },
  })

  assert.equal(paused.status, 'paused', paused.error)
  assert.equal(paused.exitCode, 20)
  assert.equal(paused.docId, undefined)
  assert.match(paused.markdown ?? '', /Assumes 30s clock skew leeway/)

  // Resume should NOT re-run scout/drafter/skeptic — goes straight to Approval Gate!
  let llmCallsOnResume = 0
  const resumed = await runPlanGraph({
    goal: 'Add session expiry check',
    cwd: repoDir,
    runsDir,
    authConfig,
    resumeRunId: paused.runId,
    autoApprove: true,
    claudeRunner: async () => {
      llmCallsOnResume += 1
      return makeRunResult()
    },
  })

  assert.equal(llmCallsOnResume, 0)
  assert.equal(resumed.status, 'saved')
  assert.equal(resumed.exitCode, 0)
  assert.ok(resumed.docId)
})

test('budget rail, AbortController interrupt, and planGraphCommand CLI with mock claude binary', async t => {
  const { root, repoDir, runsDir, authConfig } = makeSandbox(t)

  // Budget rail pause
  const overBudget = await runPlanGraph({
    goal: 'Add session expiry check',
    cwd: repoDir,
    runsDir,
    authConfig,
    scoutMode: 'single',
    maxBudgetUsd: 0.01,
    claudeRunner: async () =>
      makeRunResult({
        usd: 0.05,
        text: '```workdesk-result\n{"partition":"focused","summary":"Auth module summary","relevantFiles":[{"path":"src/auth.ts","fact":"auth"}],"callersOrConfig":["src/router.ts"],"checkCommands":["npm test"],"gaps":[]}\n```',
      }),
  })
  assert.equal(overBudget.status, 'paused', overBudget.error)
  assert.equal(overBudget.exitCode, 20)
  assert.match(overBudget.error ?? '', /Budget cap exceeded/)

  // AbortController signal kills parallel scouts cleanly
  const controller = new AbortController()
  const aborted = await runPlanGraph({
    goal: 'Add session expiry check',
    cwd: repoDir,
    runsDir,
    authConfig,
    scoutMode: 'parallel',
    signal: controller.signal,
    claudeRunner: async opts => {
      controller.abort()
      return makeRunResult({ aborted: opts.signal?.aborted ?? true, exitCode: null })
    },
  })
  assert.equal(aborted.status, 'paused')
  assert.equal(aborted.exitCode, 20)

  // End-to-end planGraphCommand with mock executable claude binary on PATH
  const binDir = join(root, 'bin')
  mkdirSync(binDir, { recursive: true })
  const fakeClaude = join(binDir, 'claude')
  const countFile = join(root, 'claude-calls.txt')
  writeFileSync(
    fakeClaude,
    `#!/usr/bin/env node
import { appendFileSync, readFileSync } from 'node:fs'
const prompt = readFileSync(0, 'utf8')
appendFileSync(${JSON.stringify(countFile)}, prompt.split('\\n')[0] + '\\n')
const emit = (text, model) => {
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'cli-sess', model, tools: ['Read','Glob','Grep'], mcp_servers: [] }))
  console.log(JSON.stringify({ type: 'assistant', requestId: 'r1', message: { id: 'm1', model, content: [{ type: 'text', text }], usage: { input_tokens: 100, cache_creation_input_tokens: 200, output_tokens: 50 } } }))
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 'cli-sess', result: text }))
}
if (prompt.includes('Partition: focused') || prompt.includes('Tracked files')) {
  emit('\`\`\`workdesk-result\\n{"partition":"focused","summary":"Auth module summary","relevantFiles":[{"path":"src/auth.ts","fact":"auth"}],"callersOrConfig":["src/router.ts"],"checkCommands":["npm test"],"gaps":[]}\\n\`\`\`', 'global.anthropic.claude-haiku-5-5')
} else if (prompt.includes('# Planning Goal')) {
  emit(${JSON.stringify(VALID_DRAFT_MD)}, 'global.anthropic.claude-opus-5-5')
} else {
  emit('\`\`\`workdesk-result\\n{"verdict":"PASS","summary":"Clean","tradeoffs":[],"critiques":[]}\\n\`\`\`', 'global.anthropic.claude-haiku-5-5')
}
`,
  )
  chmodSync(fakeClaude, 0o755)

  const prevPath = process.env.PATH
  const prevExitCode = process.exitCode
  process.env.PATH = `${binDir}:${prevPath ?? ''}`
  try {
    await planGraphCommand('--in', repoDir, '--yes', '--json', 'Add session expiry check')
    assert.equal(process.exitCode, 0)
    const logged = readFileSync(countFile, 'utf8').trim().split('\n')
    assert.equal(logged.length, 3)
  } finally {
    process.env.PATH = prevPath
    process.exitCode = prevExitCode
  }
})

test('PLAN_SKEPTIC 1-turn warm format-repair retry and maxSkepticCycles cap surface both views at Human Approval', async t => {
  const { repoDir, runsDir, authConfig } = makeSandbox(t)
  let skepticCalls = 0
  let surfacedCritique = false

  const res = await runPlanGraph({
    goal: 'Add session expiry check',
    cwd: repoDir,
    runsDir,
    authConfig,
    scoutMode: 'single',
    maxSkepticCycles: 1,
    onApproval: async summary => {
      surfacedCritique =
        summary.skeptic?.verdict === 'CRITIQUE' && summary.skeptic.critiques.some(c => c.issue.includes('Remaining'))
      return { action: 'approve' }
    },
    claudeRunner: async opts => {
      if (opts.systemPrompt?.includes('You are CODE_SCOUT')) {
        return makeRunResult({
          text: '```workdesk-result\n{"partition":"focused","summary":"Auth module summary","relevantFiles":[{"path":"src/auth.ts","fact":"auth"}],"callersOrConfig":["src/router.ts"],"checkCommands":["npm test"],"gaps":[]}\n```',
        })
      }
      if (opts.modelFamily === 'opus') {
        if (!opts.resumeSessionId) {
          return makeRunResult({ model: 'global.anthropic.claude-opus-5-5', sessionId: 'opus-cap-1', text: VALID_DRAFT_MD })
        }
        return makeRunResult({
          model: 'global.anthropic.claude-opus-5-5',
          sessionId: 'opus-cap-1',
          text: '```workdesk-result\n{"sections":{"Risks":"- Clock skew handled with 30s leeway."}}\n```',
        })
      }
      skepticCalls += 1
      if (skepticCalls === 1) {
        // Missing fenced JSON -> triggers 1-turn warm format-repair retry
        return makeRunResult({
          sessionId: 'skeptic-sess-1',
          text: 'Plan has a minor issue without fenced JSON.',
        })
      }
      if (skepticCalls === 2) {
        assert.equal(opts.resumeSessionId, 'skeptic-sess-1')
        assert.equal(opts.maxTurns, 1)
        return makeRunResult({
          sessionId: 'skeptic-sess-1',
          text: '```workdesk-result\n{"verdict":"CRITIQUE","summary":"First critique","tradeoffs":[],"critiques":[{"severity":"blocking","location":"## Risks","issue":"First issue","fix":"Fix risks"}]}\n```',
        })
      }
      // Second skeptic pass after 1 revision still emits CRITIQUE -> hits maxSkepticCycles=1 cap
      return makeRunResult({
        sessionId: 'skeptic-sess-2',
        text: '```workdesk-result\n{"verdict":"CRITIQUE","summary":"Still open","tradeoffs":["Simplicity vs strictness"],"critiques":[{"severity":"minor","location":"## Checks","issue":"Remaining edge case","fix":"Note in Checks"}]}\n```',
      })
    },
  })

  assert.equal(res.status, 'saved', res.error)
  assert.equal(skepticCalls, 3)
  assert.equal(surfacedCritique, true)
})

test('runPlanGraph records title, startedAt, and sanitized live events[] in checkpoint and emits ticker lines', async t => {
  const { repoDir, runsDir, authConfig } = makeSandbox(t)
  const logs = []

  const res = await runPlanGraph({
    goal: 'Add session expiry check',
    cwd: repoDir,
    runsDir,
    authConfig,
    scoutMode: 'single',
    autoApprove: true,
    log: line => logs.push(line),
    claudeRunner: async opts => {
      opts.onEvent?.({
        type: 'tool_use',
        turnIndex: 1,
        toolName: 'Read',
        summary: 'Read src/auth.ts',
      })
      if (opts.systemPrompt?.includes('You are CODE_SCOUT')) {
        return makeRunResult({
          text: '```workdesk-result\n{"partition":"focused","summary":"Auth module summary","relevantFiles":[{"path":"src/auth.ts","fact":"auth"}],"callersOrConfig":["src/router.ts"],"checkCommands":["npm test"],"gaps":[]}\n```',
        })
      }
      if (opts.modelFamily === 'opus') {
        return makeRunResult({ model: 'global.anthropic.claude-opus-5-5', sessionId: 'opus-live-1', text: VALID_DRAFT_MD })
      }
      return makeRunResult({
        text: '```workdesk-result\n{"verdict":"PASS","summary":"OK","tradeoffs":[],"critiques":[]}\n```',
      })
    },
  })

  assert.equal(res.status, 'saved', res.error)
  assert.ok(logs.some(l => l.includes('▸ [CODE_SCOUT:focused · t1] Read src/auth.ts')))
  const summary = readRunSummary(res.runId, { WORKDESK_RUNS_DIR: runsDir })
  assert.ok(summary)
  assert.equal(summary.title, 'Add Session Expiry Check')
  assert.ok(summary.startedAt)
  assert.ok(summary.events.some(e => e.kind === 'tool' && e.summary === 'Read src/auth.ts'))
  assert.ok(summary.events.some(e => e.kind === 'node_end'))
})
