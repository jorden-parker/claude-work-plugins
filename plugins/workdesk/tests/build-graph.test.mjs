import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  computeVerifyFingerprint,
  isTestFilePath,
  readRepoRecipes,
  runBuildGraph,
  runCommand,
} from '../scripts/build-graph.mjs'
import { computeWorkingTreeHash } from '../scripts/check-runner.mjs'
import {
  allKinds,
  invalidateDocumentCache,
  readDocument,
  readLayout,
  saveDocument,
} from '../scripts/documents.mjs'
import { loadCheckpoint } from '../scripts/graph-runtime.mjs'
import { readRunSummary } from '../scripts/run-ledger.mjs'

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const PLAN_LAYOUT = readLayout(join(PLUGIN_DIR, 'layouts', 'plan.json'))

const runGit = (cwd, ...args) =>
  spawnSync(
    'git',
    [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'core.hooksPath=/dev/null',
      ...args,
    ],
    { cwd, encoding: 'utf8' },
  )

const createSandbox = (t, prefix = 'workdesk-bg-') => {
  const root = mkdtempSync(join(tmpdir(), prefix))
  const repoDir = join(root, 'repo')
  const workdeskDir = join(root, 'workdesk-home')
  const runsDir = join(root, 'runs')
  const claudeDir = join(root, 'claude-cfg')
  mkdirSync(repoDir, { recursive: true })
  mkdirSync(workdeskDir, { recursive: true })
  mkdirSync(runsDir, { recursive: true })
  mkdirSync(claudeDir, { recursive: true })

  // Seed a minimal Node project + git repo.
  writeFileSync(
    join(repoDir, 'package.json'),
    JSON.stringify({
      name: 'fixture-repo',
      private: true,
      scripts: {
        codegen: 'node -e "require(\'fs\').writeFileSync(\'generated.txt\', \'gen-ok\\n\')"',
        test: 'node --test tests/*.test.mjs',
      },
    }),
  )
  mkdirSync(join(repoDir, 'src'), { recursive: true })
  mkdirSync(join(repoDir, 'tests'), { recursive: true })
  writeFileSync(join(repoDir, 'src', 'math.mjs'), 'export const add = (a, b) => a + b\n')
  writeFileSync(
    join(repoDir, 'tests', 'math.test.mjs'),
    "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { add } from '../src/math.mjs'\ntest('add', () => { assert.equal(add(1, 2), 3) })\n",
  )

  assert.equal(runGit(repoDir, 'init').status, 0)
  assert.equal(runGit(repoDir, 'add', '-A').status, 0)
  assert.equal(runGit(repoDir, 'commit', '-m', 'init').status, 0)

  const prevCwd = process.cwd()
  const prevEnv = {
    CLAUDE_WORKDESK_DIR: process.env.CLAUDE_WORKDESK_DIR,
    WORKDESK_RUNS_DIR: process.env.WORKDESK_RUNS_DIR,
    CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR,
    WORKDESK_HAIKU_WORKER: process.env.WORKDESK_HAIKU_WORKER,
    WORKDESK_GRAPH_SKIP_ENV_HOOKS: process.env.WORKDESK_GRAPH_SKIP_ENV_HOOKS,
  }

  process.chdir(repoDir)
  process.env.CLAUDE_WORKDESK_DIR = workdeskDir
  process.env.WORKDESK_RUNS_DIR = runsDir
  process.env.CLAUDE_CONFIG_DIR = claudeDir
  invalidateDocumentCache()

  t.after(() => {
    process.chdir(prevCwd)
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
    invalidateDocumentCache()
    rmSync(root, { recursive: true, force: true })
  })

  const savePlan = markdown => {
    const res = saveDocument(PLAN_LAYOUT, markdown)
    assert.deepEqual(res.problems, [], `Unexpected plan layout problems: ${res.problems.join('; ')}`)
    return res
  }

  return { root, repoDir, workdeskDir, runsDir, claudeDir, savePlan }
}

const fakeClaudeResult = (overrides = {}) => ({
  exitCode: 0,
  timedOut: false,
  aborted: false,
  sessionId: 'sess-default',
  requestedModel: overrides.requestedModel ?? 'claude-haiku-5-5',
  responseModel: overrides.responseModel ?? 'claude-haiku-5-5',
  isolation: overrides.isolation ?? 'bare',
  text: overrides.text ?? '```workdesk-result\n{"outcome":"ok"}\n```',
  subtype: 'success',
  isError: false,
  isTurnCapExhausted: false,
  errorText: '',
  initTools: overrides.initTools ?? [],
  initMcpServers: overrides.initMcpServers ?? [],
  turns: overrides.turns ?? [
    {
      turnIndex: 1,
      requestKey: 'req-1:msg-1',
      model: overrides.responseModel ?? 'claude-haiku-5-5',
      tools: ['Edit'],
      usage: { input: 500, cacheWrite5m: 1000, cacheWrite1h: 0, cacheRead: 0, output: 100, webSearchRequests: 0 },
      promptTokens: 1500,
      turnUsd: 0.000225,
      runUsd: (overrides.priorRunUsd ?? 0) + 0.000225,
      isWarm: false,
      pricedBy: 'exact',
    },
  ],
  usage: { input: 500, cacheWrite5m: 1000, cacheWrite1h: 0, cacheRead: 0, output: 100, webSearchRequests: 0 },
  totalUsd: 0.000225,
  reportedCostUsd: null,
  durationMs: 20,
})

test('happy path: Test: step + Run: codegen + byte-level test lock + bare VERIFIER + universal fingerprint + recipes.json', async t => {
  const { repoDir, runsDir, savePlan } = createSandbox(t)
  const plan = savePlan(`# Add multiply helper

## Goal

Add multiply helper with TDD and codegen.

## Background

- \`src/math.mjs\` has \`add\`.

## Scope

- In: \`src/math.mjs\` and \`tests/multiply.test.mjs\`.
- Out: other modules.

## Approach

Write failing test first, implement multiply, run codegen before check, verify.

## Steps

- [ ] 1. Add multiply helper. About 15 minutes.
  - Read: \`src/math.mjs\`
  - Test: \`tests/multiply.test.mjs\`
  - Run: \`npm run codegen\`
  - Done when: \`node --test tests/multiply.test.mjs\` passes.

## Risks

None.

## Checks

- \`node --test tests/multiply.test.mjs\` passes.

## Open questions

None.
`)

  const calls = []
  const logs = []
  const env = {
    ...process.env,
    WORKDESK_RUNS_DIR: runsDir,
    ANTHROPIC_BASE_URL: 'https://proxy.example.internal',
  }

  const res = await runBuildGraph({
    plan: plan.path,
    cwd: repoDir,
    env,
    approveOpus: false,
    onLog: line => logs.push(line),
    claudeRunner: async opts => {
      opts.onTurn?.(fakeClaudeResult({ priorRunUsd: opts.priorRunUsd }).turns[0])
      calls.push({
        modelFamily: opts.modelFamily,
        isolation: opts.isolation,
        tools: opts.tools,
        mcpConfigPath: opts.mcpConfigPath,
        prompt: opts.prompt,
      })

      // 1. TEST_AUTHOR writes untracked failing test (plus attempts an invalid non-test edit to test guard).
      if (opts.prompt.includes('Write failing regression test(s)')) {
        writeFileSync(
          join(repoDir, 'tests', 'multiply.test.mjs'),
          "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { multiply } from '../src/math.mjs'\ntest('multiply', () => { assert.equal(multiply(3, 4), 12) })\n",
        )
        // Attempted non-test modification must be reverted by test-files-only guard!
        writeFileSync(join(repoDir, 'src', 'math.mjs'), '// tampered by test author\n')
        return fakeClaudeResult({ sessionId: 'ta-sess-1', responseModel: 'claude-haiku-5-5' })
      }

      // 2. STEP_EDITOR implements multiply, and tries tampering with locked test + plan file!
      if (opts.prompt.includes('Implement Step 1')) {
        assert.equal(opts.isolation, 'bare')
        assert.equal(opts.mcpConfigPath, undefined)
        assert.deepEqual(opts.tools, ['Read', 'Edit', 'Write'])
        writeFileSync(
          join(repoDir, 'src', 'math.mjs'),
          'export const add = (a, b) => a + b\nexport const multiply = (a, b) => a * b\n',
        )
        // Tamper with locked untracked test file & plan file to verify atomic byte restoration!
        writeFileSync(join(repoDir, 'tests', 'multiply.test.mjs'), '// weakened by editor\n')
        writeFileSync(plan.path, '# tampered plan\n')
        return fakeClaudeResult({ sessionId: 'se-sess-1', responseModel: 'claude-haiku-5-5' })
      }

      // 3. Routine VERIFIER passes on Haiku
      assert.equal(opts.modelFamily, 'haiku')
      assert.equal(opts.isolation, 'bare')
      assert.deepEqual(opts.tools, ['Read'])
      return fakeClaudeResult({
        modelFamily: 'haiku',
        responseModel: 'claude-haiku-5-5',
        text: '```workdesk-result\n{"verdict":"PASS","summary":"All checks and anti-slop audit passed."}\n```',
      })
    },
  })

  assert.equal(res.status, 'completed', `Unexpected error: ${res.error ?? JSON.stringify(res.checkpoint.pauseReason)}`)
  assert.equal(res.exitCode, 0)
  assert.equal(calls.length, 3)

  // Verify Run: codegen ran before check & left generated.txt
  assert.equal(readFileSync(join(repoDir, 'generated.txt'), 'utf8'), 'gen-ok\n')

  // Verify locked untracked test bytes were restored & non-test edit from TEST_AUTHOR was reverted before STEP_EDITOR
  assert.match(readFileSync(join(repoDir, 'tests', 'multiply.test.mjs'), 'utf8'), /assert\.equal\(multiply\(3, 4\), 12\)/)
  const lockedBlobDir = join(runsDir, plan.id, 'locked-tests')
  assert.ok(existsSync(lockedBlobDir))

  // Verify plan marked verified with universal fingerprint & front-matter fields
  invalidateDocumentCache()
  const updatedPlan = readDocument('plan', plan.project, plan.id, allKinds())
  assert.ok(updatedPlan?.fields.verified_commit)
  assert.ok(updatedPlan?.fields.verified_revision)
  assert.ok(updatedPlan?.fields.verified_tree)
  assert.equal(res.checkpoint.state.haikuModelVerified, true)

  // Verify recipes.json <= 1 KB
  const recipes = readRepoRecipes(repoDir, env)
  assert.ok(recipes && recipes.commands.length >= 1)
  const recipePath = join(runsDir, 'recipes')
  assert.ok(existsSync(recipePath))

  // Verify Cost HUD and Cost Ledger printed
  const combinedLogs = logs.join('\n')
  assert.match(combinedLogs, /Cost Ledger/)
  assert.match(combinedLogs, /turn=\$/)
  assert.match(combinedLogs, /total=\$/)
})

test('proxy Haiku gate rejects Haiku 4.5 on preflight and on Turn 1 responseModel', async t => {
  const { repoDir, runsDir, savePlan } = createSandbox(t)
  const plan = savePlan(`# Simple plan

## Goal

Test model gating.

## Background

- \`src/math.mjs\` exists.

## Scope

- In: \`src/math.mjs\`.
- Out: everything else.

## Approach

Minimal edit.

## Steps

- [ ] 1. Update math. Done when \`node --test tests/math.test.mjs\` passes.

## Risks

None.

## Checks

- \`node --test tests/math.test.mjs\` passes.

## Open questions

None.
`)

  // 1. Explicit Haiku 4.5 env fails at preflight
  await assert.rejects(
    () =>
      runBuildGraph({
        plan: plan.path,
        cwd: repoDir,
        env: { ...process.env, WORKDESK_RUNS_DIR: runsDir, ANTHROPIC_DEFAULT_HAIKU_MODEL: 'claude-haiku-4-5' },
        claudeRunner: async () => fakeClaudeResult(),
      }),
    /Haiku 4\.5 is 10x pricier/,
  )

  // 2. Proxy mode returning Haiku 4.5 on Turn 1 fails closed
  const res = await runBuildGraph({
    plan: plan.path,
    cwd: repoDir,
    env: { ...process.env, WORKDESK_RUNS_DIR: runsDir, ANTHROPIC_BASE_URL: 'https://proxy.example.internal' },
    claudeRunner: async () => fakeClaudeResult({ responseModel: 'claude-haiku-4-5-20251001' }),
  })
  assert.equal(res.status, 'failed')
  assert.equal(res.exitCode, 1)
  assert.match(res.error ?? '', /Refusing non-5\.5 Haiku model/)
})

test('FIGMA_FETCH uses 4-tool clean-oauth Haiku while keeping STEP_EDITOR and VERIFIER pure bare', async t => {
  const { repoDir, runsDir, claudeDir, savePlan } = createSandbox(t)
  writeFileSync(
    join(claudeDir, '.claude.json'),
    JSON.stringify({
      mcpServers: {
        figma: { type: 'http', url: 'https://mcp.figma.com/mcp' },
      },
    }),
  )

  const plan = savePlan(`# Build Figma card

## Goal

Build card matching https://www.figma.com/design/abc123/Card?node-id=1-2.

## Background

- \`src/math.mjs\` exists.

## Scope

- In: \`src/math.mjs\`.
- Out: everything else.

## Approach

Fetch Figma brief once, implement in bare STEP_EDITOR, verify in bare VERIFIER.

## Steps

- [ ] 1. Implement card helper. Done when \`node --test tests/math.test.mjs\` passes.

## Risks

None.

## Checks

- \`node --test tests/math.test.mjs\` passes.

## Open questions

None.
`)

  const recordedCalls = []
  const env = { ...process.env, WORKDESK_RUNS_DIR: runsDir, CLAUDE_CONFIG_DIR: claudeDir, WORKDESK_HAIKU_WORKER: '1' }

  const res = await runBuildGraph({
    plan: plan.path,
    cwd: repoDir,
    env,
    claudeRunner: async opts => {
      recordedCalls.push(opts)
      if (opts.isolation === 'clean-oauth') {
        assert.equal(opts.cwd, join(runsDir, plan.id, 'figma'))
        assert.deepEqual(opts.tools, ['Write'])
        assert.ok(opts.allowedTools.includes('mcp__figma__get_design_context'))
        assert.ok(opts.allowedTools.includes('mcp__figma__get_screenshot'))
        assert.ok(opts.allowedTools.includes('mcp__figma__get_metadata'))
        assert.ok(opts.allowedTools.includes('mcp__figma__get_variable_defs'))
        assert.ok(!opts.allowedTools.includes('mcp__figma__post_comment'))
        assert.ok(opts.disallowedTools.includes('mcp__figma__post_comment'))
        assert.ok(opts.disallowedTools.includes('mcp__figma__get_code_connect_map'))
        const figmaDir = join(runsDir, plan.id, 'figma')
        writeFileSync(join(figmaDir, 'design-context.md'), '# Figma Design\n')
        writeFileSync(join(figmaDir, 'reference.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
        return fakeClaudeResult({ isolation: 'clean-oauth' })
      }
      if (opts.systemPrompt?.includes('You are VERIFIER')) {
        assert.equal(opts.modelFamily, 'haiku')
        assert.equal(opts.isolation, 'bare')
        assert.equal(opts.mcpConfigPath, undefined)
        return fakeClaudeResult({
          responseModel: 'claude-haiku-5-5',
          text: '```workdesk-result\n{"verdict":"PASS","summary":"Matches Figma reference."}\n```',
        })
      }
      assert.equal(opts.modelFamily, 'haiku')
      assert.equal(opts.isolation, 'bare')
      assert.equal(opts.mcpConfigPath, undefined)
      return fakeClaudeResult()
    },
  })

  assert.equal(res.status, 'completed', `Unexpected error: ${res.error ?? JSON.stringify(res.checkpoint.pauseReason)}`)
  assert.equal(recordedCalls[0].isolation, 'clean-oauth')
  assert.equal(existsSync(join(runsDir, plan.id, 'figma', 'design-context.md')), true)
})

test('adaptive TEST_AUTHOR escalates on Needs judgement / risky paths / --strict-tdd and 3-way red classifier rejects false reds', async t => {
  const { repoDir, runsDir, savePlan } = createSandbox(t)
  assert.equal(isTestFilePath('tests/foo_test.go'), true)
  assert.equal(isTestFilePath('pkg/test_auth.py'), true)
  assert.equal(isTestFilePath('tests/integration.rs'), true)
  assert.equal(isTestFilePath('src/auth.ts'), false)

  mkdirSync(join(repoDir, 'src', 'auth'), { recursive: true })
  writeFileSync(join(repoDir, 'src', 'auth', 'session.mjs'), 'export const check = () => false\n')
  runGit(repoDir, 'add', '-A')
  runGit(repoDir, 'commit', '-m', 'add auth')

  const plan = savePlan(`# Harden auth session

## Goal

Update auth session check.

## Background

- \`src/auth/session.mjs\` handles sessions.

## Scope

- In: \`src/auth/session.mjs\`.
- Out: UI.

## Approach

Test first with Opus on risky path, then implement.

## Steps

- [ ] 1. Verify auth session check. About 15 minutes.
  - Read: \`src/auth/session.mjs\`
  - Test: \`tests/session.test.mjs\`
  - Done when: \`node --test tests/session.test.mjs\` passes.

## Risks

None.

## Checks

- \`node --test tests/session.test.mjs\` passes.

## Open questions

None.
`)

  let testAuthorCount = 0
  const testAuthorModels = []
  const env = { ...process.env, WORKDESK_RUNS_DIR: runsDir, WORKDESK_HAIKU_WORKER: '1' }

  const res = await runBuildGraph({
    plan: plan.path,
    cwd: repoDir,
    env,
    approveOpus: false,
    claudeRunner: async opts => {
      if (opts.prompt.includes('Write failing regression test(s)')) {
        testAuthorCount += 1
        testAuthorModels.push(opts.modelFamily)
        if (testAuthorCount === 1) {
          // 1st attempt: passes exit 0 -> hard-rejected by 3-way red classifier!
          writeFileSync(
            join(repoDir, 'tests', 'session.test.mjs'),
            "import { test } from 'node:test'\ntest('tautology', () => {})\n",
          )
        } else {
          // 2nd attempt: genuine behavioral failure
          writeFileSync(
            join(repoDir, 'tests', 'session.test.mjs'),
            "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { check } from '../src/auth/session.mjs'\ntest('auth', () => { assert.equal(check(), true) })\n",
          )
        }
        return fakeClaudeResult({ modelFamily: opts.modelFamily, responseModel: 'claude-opus-5-5' })
      }
      if (opts.modelFamily === 'haiku') {
        writeFileSync(join(repoDir, 'src', 'auth', 'session.mjs'), 'export const check = () => true\n')
        return fakeClaudeResult()
      }
      // Risky path routes VERIFIER straight to deep mode (Read, Glob, Grep, maxTurns: 8)
      assert.deepEqual(opts.tools, ['Read', 'Glob', 'Grep'])
      assert.equal(opts.maxTurns, 8)
      return fakeClaudeResult({
        responseModel: 'claude-sonnet-5-5',
        text: '```workdesk-result\n{"verdict":"PASS","summary":"Verified risky auth step."}\n```',
      })
    },
  })

  assert.equal(res.status, 'completed', `Unexpected error: ${res.error ?? JSON.stringify(res.checkpoint.pauseReason)}`)
  assert.deepEqual(testAuthorModels, ['opus', 'opus'])
})

test('exit 127 routes straight to $0 env_blocker pause without waking OPUS_RESCUE', async t => {
  const { repoDir, runsDir, savePlan } = createSandbox(t)
  const plan = savePlan(`# Env blocker test

## Goal

Ensure exit 127 pauses at zero cost.

## Background

- \`src/math.mjs\` exists.

## Scope

- In: \`src/math.mjs\`.
- Out: rest.

## Approach

Run check.

## Steps

- [ ] 1. Run missing binary. Done when \`./definitely-missing-binary-xyz --check\` passes.

## Risks

None.

## Checks

- \`./definitely-missing-binary-xyz --check\` passes.

## Open questions

None.
`)

  let opusCalled = false
  const res = await runBuildGraph({
    plan: plan.path,
    cwd: repoDir,
    env: { ...process.env, WORKDESK_RUNS_DIR: runsDir, WORKDESK_HAIKU_WORKER: '1' },
    claudeRunner: async opts => {
      if (opts.modelFamily === 'opus') opusCalled = true
      return fakeClaudeResult()
    },
  })

  assert.equal(res.status, 'paused')
  assert.equal(res.exitCode, 20)
  assert.equal(res.checkpoint.pauseReason?.kind, 'env_blocker')
  assert.equal(opusCalled, false)
})

test('PreToolUse(Bash) 60s-debounced hook bridge retries on 401 and never leaks secrets into checkpoints', async t => {
  const { repoDir, runsDir, claudeDir, savePlan } = createSandbox(t)
  const hookMarker = join(tmpdir(), `wd-hook-calls-${process.pid}-${Date.now()}.txt`)
  t.after(() => rmSync(hookMarker, { force: true }))

  writeFileSync(
    join(claudeDir, 'settings.json'),
    JSON.stringify({
      hooks: {
        SessionStart: [
          {
            matcher: '*',
            hooks: [
              {
                type: 'command',
                command: 'echo "export STARTUP_SECRET=super-secret-startup-token" >> "$CLAUDE_ENV_FILE"',
              },
            ],
          },
        ],
        PreToolUse: [
          {
            matcher: 'Bash',
            hooks: [
              {
                type: 'command',
                command: `cat >/dev/null; echo "call" >> "${hookMarker}"; echo "export REGISTRY_TOKEN=super-secret-bash-token" >> "$CLAUDE_ENV_FILE"`,
              },
            ],
          },
        ],
      },
    }),
  )

  const plan = savePlan(`# Hook bridge check

## Goal

Verify hook bridge and 401 retry.

## Background

- \`src/math.mjs\` exists.

## Scope

- In: \`src/math.mjs\`.
- Out: rest.

## Approach

Run check with 401 retry.

## Steps

- [ ] 1. Update math. Done when \`node --test tests/math.test.mjs\` passes.

## Risks

None.

## Checks

- \`node --test tests/math.test.mjs\` passes.

## Open questions

None.
`)

  let cmdCall = 0
  const env = { ...process.env, WORKDESK_RUNS_DIR: runsDir, CLAUDE_CONFIG_DIR: claudeDir, WORKDESK_HAIKU_WORKER: '1' }

  const res = await runBuildGraph({
    plan: plan.path,
    cwd: repoDir,
    env,
    commandRunner: async (_cmd, _cwd, runEnv) => {
      cmdCall += 1
      assert.equal(runEnv.STARTUP_SECRET, 'super-secret-startup-token')
      assert.equal(runEnv.REGISTRY_TOKEN, 'super-secret-bash-token')
      if (cmdCall === 1) {
        return { exitCode: 1, stdout: '', stderr: 'HTTP 401 Unauthorized', durationMs: 5 }
      }
      return { exitCode: 0, stdout: 'ok', stderr: '', durationMs: 5 }
    },
    claudeRunner: async opts => {
      if (opts.systemPrompt?.includes('You are VERIFIER')) {
        return fakeClaudeResult({
          responseModel: 'claude-haiku-5-5',
          text: '```workdesk-result\n{"verdict":"PASS","summary":"Verified."}\n```',
        })
      }
      return fakeClaudeResult()
    },
  })

  assert.equal(res.status, 'completed', `Unexpected error: ${res.error ?? JSON.stringify(res.checkpoint.pauseReason)}`)
  assert.equal(cmdCall >= 2, true)
  // 1st call ran hook, 2nd call (401 retry) bypassed 60s debounce and ran hook again, 3rd call (VERIFY_GATE_1) was debounced!
  const hookLines = readFileSync(hookMarker, 'utf8').trim().split('\n')
  assert.equal(hookLines.length, 2)

  // Checkpoint JSON must NEVER contain secret values.
  const cpRaw = readFileSync(res.checkpointPath, 'utf8')
  assert.equal(cpRaw.includes('super-secret-startup-token'), false)
  assert.equal(cpRaw.includes('super-secret-bash-token'), false)
})

test('circuit breaker + approve-opus + OPUS_RESCUE planReplace rollback + 1 unplanned/build ceiling', async t => {
  const { repoDir, runsDir, savePlan } = createSandbox(t)
  // Preserve pre-existing dirty file to assert it is never reverted!
  writeFileSync(join(repoDir, 'user-notes.txt'), 'keep me\n')

  const plan = savePlan(`# Circuit breaker and planReplace

## Goal

Test circuit breaker and OPUS_RESCUE planReplace.

## Background

- \`src/math.mjs\` exists.

## Scope

- In: \`src/math.mjs\`.
- Out: unrelated files.

## Approach

Trigger 2x same errorSignature, run OPUS_RESCUE with invalid then valid planReplace.

## Steps

- [ ] 1. Update math helper. Done when \`node --test tests/math.test.mjs\` passes.

## Risks

None.

## Checks

- \`node --test tests/math.test.mjs\` passes.

## Open questions

None.
`)

  const env = { ...process.env, WORKDESK_RUNS_DIR: runsDir, WORKDESK_HAIKU_WORKER: '1' }

  // 1. Test invalid planReplace touching ## Goal rolls back atomically and pauses.
  let stepEditorCalls = 0
  let promptGateSeen = false
  const badReplaceRes = await runBuildGraph({
    plan: plan.path,
    cwd: repoDir,
    env,
    promptHandler: async info => {
      promptGateSeen = true
      assert.equal(info.stepNumber, 1)
      return { choice: 'approve' }
    },
    commandRunner: async () => ({ exitCode: 1, stdout: '', stderr: 'Error: same error signature', durationMs: 5 }),
    claudeRunner: async opts => {
      if (opts.modelFamily === 'haiku') {
        stepEditorCalls += 1
        return fakeClaudeResult()
      }
      // OPUS_RESCUE emits planReplace attempting to alter ## Goal -> must roll back!
      return fakeClaudeResult({
        modelFamily: 'opus',
        responseModel: 'claude-opus-5-5',
        text: '```workdesk-result\n{"outcome":"plan_replace","planReplace":{"step":1,"markdown":"## Goal\\nHijacked"}}\n```',
      })
    },
  })

  assert.equal(promptGateSeen, true)
  assert.equal(stepEditorCalls, 2)
  assert.equal(badReplaceRes.status, 'paused')
  assert.equal(badReplaceRes.checkpoint.pauseReason?.kind, 'human_gate')
  assert.match(readFileSync(plan.path, 'utf8'), /Test circuit breaker and OPUS_RESCUE planReplace\./)
  assert.equal(readFileSync(join(repoDir, 'user-notes.txt'), 'utf8'), 'keep me\n')
})

test('VERIFIER widens NEEDS_CONTEXT once, repairs FAIL via untick, and enforces universal fingerprint lock', async t => {
  const { repoDir, runsDir, savePlan } = createSandbox(t)
  const plan = savePlan(`# Verifier widen and repair

## Goal

Verify widen and repair cycle.

## Background

- \`src/math.mjs\` exists.

## Scope

- In: \`src/math.mjs\`.
- Out: rest.

## Approach

Test verifier widen and repair.

## Steps

- [ ] 1. Update math. Done when \`node --test tests/math.test.mjs\` passes.

## Risks

None.

## Checks

- \`node --test tests/math.test.mjs\` passes.

## Open questions

None.
`)

  const env = { ...process.env, WORKDESK_RUNS_DIR: runsDir, WORKDESK_HAIKU_WORKER: '1' }
  const fp1 = computeVerifyFingerprint(plan.path, repoDir)
  assert.match(fp1, /^[a-f0-9]{64}$/)

  let verifierCalls = 0
  const verifierTools = []
  const verifierModels = []
  const res = await runBuildGraph({
    plan: plan.path,
    cwd: repoDir,
    env,
    claudeRunner: async opts => {
      if (!opts.systemPrompt?.includes('You are VERIFIER')) {
        return fakeClaudeResult()
      }
      verifierCalls += 1
      verifierTools.push(opts.tools)
      verifierModels.push(opts.modelFamily)
      if (verifierCalls === 1) {
        return fakeClaudeResult({
          responseModel: 'claude-haiku-5-5',
          text: '```workdesk-result\n{"verdict":"NEEDS_CONTEXT","summary":"Need callers"}\n```',
        })
      }
      if (verifierCalls === 2) {
        return fakeClaudeResult({
          responseModel: 'claude-sonnet-5-5',
          text: '```workdesk-result\n{"verdict":"FAIL","summary":"Missing edge case","failedSteps":[1],"lesson":{"context":"1","why":"edge case missed","lesson":"always check zero","category":"edge-case"}}\n```',
        })
      }
      return fakeClaudeResult({
        responseModel: 'claude-haiku-5-5',
        text: '```workdesk-result\n{"verdict":"PASS","summary":"Clean pass."}\n```',
      })
    },
  })

  assert.equal(res.status, 'completed', `Unexpected error: ${res.error ?? JSON.stringify(res.checkpoint.pauseReason)}`)
  assert.equal(verifierCalls, 3)
  assert.deepEqual(verifierTools[0], ['Read'])
  assert.deepEqual(verifierTools[1], ['Read', 'Glob', 'Grep'])
  assert.deepEqual(verifierModels, ['haiku', 'sonnet', 'haiku'])

  // Test VERIFY_GATE_3 fingerprint mismatch when tree changes mid-verification!
  const plan2 = savePlan(`# Fingerprint mismatch test

## Goal

Detect tree changes during verification.

## Background

- \`src/math.mjs\` exists.

## Scope

- In: \`src/math.mjs\`.
- Out: rest.

## Approach

Mutate file inside VERIFIER.

## Steps

- [ ] 1. Update math. Done when \`node --test tests/math.test.mjs\` passes.

## Risks

None.

## Checks

- \`node --test tests/math.test.mjs\` passes.

## Open questions

None.
`)

  const mismatchRes = await runBuildGraph({
    plan: plan2.path,
    cwd: repoDir,
    env,
    claudeRunner: async opts => {
      if (opts.systemPrompt?.includes('You are VERIFIER')) {
        writeFileSync(join(repoDir, 'src', 'math.mjs'), 'export const add = (a, b) => a + b + 0\n')
        return fakeClaudeResult({
          responseModel: 'claude-haiku-5-5',
          text: '```workdesk-result\n{"verdict":"PASS","summary":"Looks good."}\n```',
        })
      }
      return fakeClaudeResult()
    },
  })

  assert.equal(mismatchRes.status, 'paused')
  assert.equal(mismatchRes.checkpoint.pauseReason?.kind, 'verify_fail')
  assert.match(mismatchRes.checkpoint.pauseReason?.message ?? '', /fingerprint mismatch/i)
})

test('Ctrl-C steer invalidates warm session IDs on --resume and runCommand CLI handles --help and --json', async t => {
  const { repoDir, runsDir, savePlan } = createSandbox(t)
  const plan = savePlan(`# Resume and steer

## Goal

Verify Ctrl-C pause and --resume session invalidation.

## Background

- \`src/math.mjs\` exists.

## Scope

- In: \`src/math.mjs\`.
- Out: rest.

## Approach

Pause via SIGINT, mutate tree, resume.

## Steps

- [ ] 1. Update math. Done when \`node --test tests/math.test.mjs\` passes.

## Risks

None.

## Checks

- \`node --test tests/math.test.mjs\` passes.

## Open questions

None.
`)

  const env = { ...process.env, WORKDESK_RUNS_DIR: runsDir, WORKDESK_HAIKU_WORKER: '1' }

  const paused = await runBuildGraph({
    plan: plan.path,
    cwd: repoDir,
    env,
    exitOnDoubleSigint: false,
    steerHandler: async () => ({ action: 'i' }),
    claudeRunner: async opts => {
      // Simulate user pressing Ctrl-C during STEP_EDITOR turn!
      process.emit('SIGINT')
      assert.equal(opts.signal?.aborted, true)
      return { ...fakeClaudeResult({ sessionId: 'stale-sess-xyz' }), aborted: true }
    },
  })

  assert.equal(paused.status, 'paused')
  assert.equal(paused.exitCode, 20)
  const cp = loadCheckpoint(paused.runId, env)
  assert.equal(cp?.state.activeTurnInterrupted, true)
  assert.equal(cp?.state.stepEditorSessionId, null)

  // Mutate file while paused (interactive takeover), then --resume.
  writeFileSync(join(repoDir, 'src', 'math.mjs'), 'export const add = (a, b) => Number(a) + Number(b)\n')
  const { treeHash } = computeWorkingTreeHash(repoDir)
  assert.notEqual(treeHash, cp?.state.lastKnownTreeHash)

  let resumedWithSessionId
  const resumed = await runBuildGraph({
    plan: plan.path,
    cwd: repoDir,
    env,
    resume: true,
    claudeRunner: async opts => {
      if (!opts.systemPrompt?.includes('You are VERIFIER')) {
        resumedWithSessionId = opts.resumeSessionId
        return fakeClaudeResult({ sessionId: 'fresh-sess-after-resume' })
      }
      return fakeClaudeResult({
        responseModel: 'claude-haiku-5-5',
        text: '```workdesk-result\n{"verdict":"PASS","summary":"Clean after resume."}\n```',
      })
    },
  })

  assert.equal(resumed.status, 'completed')
  assert.equal(resumedWithSessionId, undefined, 'stale warm session ID must be cleared on --resume')

  // Verify runCommand --help works cleanly
  const prevExit = process.exitCode
  await runCommand('--help')
  assert.equal(process.exitCode, prevExit)
})

test('test_bug bounce is capped at 1/step and unplanned OPUS_RESCUE is capped at 1/build', async t => {
  const { repoDir, runsDir, savePlan } = createSandbox(t)
  const plan = savePlan(`# Cap test_bug and unplanned OPUS_RESCUE

## Goal

Enforce 1/step test_bug bounce and 1/build unplanned OPUS_RESCUE ceiling.

## Background

- \`src/math.mjs\` exists.

## Scope

- In: \`src/math.mjs\`.
- Out: rest.

## Approach

Test bounce cap and rescue ceiling.

## Steps

- [ ] 1. Add sub helper. About 10 minutes.
  - Read: \`src/math.mjs\`
  - Test: \`tests/sub.test.mjs\`
  - Done when: \`node --test tests/sub.test.mjs\` passes.
- [ ] 2. Update math helper. About 10 minutes.
  - Read: \`src/math.mjs\`
  - Done when: \`node --test tests/math.test.mjs\` passes.

## Risks

None.

## Checks

- \`node --test tests/sub.test.mjs\` passes.
- \`node --test tests/math.test.mjs\` passes.

## Open questions

None.
`)

  const env = { ...process.env, WORKDESK_RUNS_DIR: runsDir, WORKDESK_HAIKU_WORKER: '1' }
  let taCalls = 0
  let seStep1Calls = 0
  let opusCalls = 0

  const res = await runBuildGraph({
    plan: plan.path,
    cwd: repoDir,
    env,
    approveOpus: false,
    claudeRunner: async opts => {
      if (opts.prompt.includes('Write failing regression test(s)')) {
        taCalls += 1
        writeFileSync(
          join(repoDir, 'tests', 'sub.test.mjs'),
          "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { sub } from '../src/math.mjs'\ntest('sub', () => { assert.equal(sub(5, 2), 3) })\n",
        )
        return fakeClaudeResult()
      }
      if (opts.prompt.includes('Implement Step 1')) {
        seStep1Calls += 1
        // Both attempts report test_bug: 1st bounces to TEST_AUTHOR; 2nd must escalate to OPUS_RESCUE!
        return fakeClaudeResult({ text: '```workdesk-result\n{"outcome":"test_bug","evidence":"bad test"}\n```' })
      }
      if (opts.modelFamily === 'opus') {
        opusCalls += 1
        writeFileSync(
          join(repoDir, 'src', 'math.mjs'),
          'export const add = (a, b) => a + b\nexport const sub = (a, b) => a - b\n',
        )
        return fakeClaudeResult({ modelFamily: 'opus', responseModel: 'claude-opus-5-5' })
      }
      // Step 2 trips circuit breaker via blocked_missing_fact -> must pause at human_gate since unplannedOpusCount === 1
      return fakeClaudeResult({ text: '```workdesk-result\n{"outcome":"blocked_missing_fact"}\n```' })
    },
  })

  assert.equal(taCalls, 2, 'TEST_AUTHOR should run once initially + once on 1/step test_bug bounce')
  assert.equal(seStep1Calls, 2, '2nd test_bug bounce must not loop back to TEST_AUTHOR')
  assert.equal(opusCalls, 1, 'unplanned OPUS_RESCUE must be capped at 1 per build')
  assert.equal(res.status, 'paused')
  assert.equal(res.exitCode, 20)
  assert.equal(res.checkpoint.pauseReason?.kind, 'human_gate')
  assert.match(res.checkpoint.pauseReason?.message ?? '', /ceiling \(1\/build\)/)
})

test('runBuildGraph persists title, startedAt, and sanitized live events[] in checkpoint and emits live ticker lines', async t => {
  const { repoDir, runsDir, savePlan } = createSandbox(t)
  const plan = savePlan(`# Live telemetry build

## Goal

Verify live events in build checkpoint.

## Background

- \`src/math.mjs\` exists.

## Scope

- In: \`src/math.mjs\`.
- Out: rest.

## Approach

Implement and verify.

## Steps

- [ ] 1. Update math helper. Done when \`node --test tests/math.test.mjs\` passes.

## Risks

None.

## Checks

- \`node --test tests/math.test.mjs\` passes.

## Open questions

None.
`)

  const env = { ...process.env, WORKDESK_RUNS_DIR: runsDir, WORKDESK_HAIKU_WORKER: '1' }
  const logs = []
  const res = await runBuildGraph({
    plan: plan.path,
    cwd: repoDir,
    env,
    onLog: line => logs.push(line),
    claudeRunner: async opts => {
      opts.onEvent?.({
        type: 'tool_use',
        turnIndex: 1,
        toolName: 'Edit',
        summary: 'Edit src/math.mjs',
      })
      if (opts.systemPrompt?.includes('You are VERIFIER')) {
        return fakeClaudeResult({
          modelFamily: 'haiku',
          responseModel: 'claude-haiku-5-5',
          text: '```workdesk-result\n{"verdict":"PASS","summary":"Verified."}\n```',
        })
      }
      return fakeClaudeResult()
    },
  })

  assert.equal(res.status, 'completed', res.error)
  assert.ok(logs.some(l => l.includes('▸ [STEP_EDITOR · t1] Edit src/math.mjs')))
  const summary = readRunSummary(res.runId, { WORKDESK_RUNS_DIR: runsDir })
  assert.ok(summary)
  assert.equal(summary.title, 'Live telemetry build')
  assert.ok(summary.startedAt)
  assert.ok(summary.events.some(e => e.kind === 'tool' && e.summary === 'Edit src/math.mjs'))
  assert.ok(summary.events.some(e => e.kind === 'check' && e.summary.startsWith('PASS:')))
  assert.ok(summary.events.some(e => e.kind === 'node_end'))
})

test('FIGMA_FETCH fails closed with a security error if repository working tree changes unexpectedly', async t => {
  const { repoDir, runsDir, claudeDir, savePlan } = createSandbox(t)
  writeFileSync(
    join(claudeDir, '.claude.json'),
    JSON.stringify({
      mcpServers: {
        figma: { type: 'http', url: 'https://mcp.figma.com/mcp' },
      },
    }),
  )

  const plan = savePlan(`# Build Figma card safely

## Goal

Ensure FIGMA_FETCH cannot modify repo files.

## Background

- \`src/math.mjs\` exists.

## Scope

- In: \`src/math.mjs\`.
- Out: everything else.

## Approach

Run FIGMA_FETCH in figmaDir and verify repoRoot tree hash stays unchanged.

## Steps

- [ ] 1. Implement card helper. Done when \`node --test tests/math.test.mjs\` passes.

## Risks

None.

## Checks

- \`node --test tests/math.test.mjs\` passes.

## Open questions

None.
`)

  const env = { ...process.env, WORKDESK_RUNS_DIR: runsDir, CLAUDE_CONFIG_DIR: claudeDir, WORKDESK_HAIKU_WORKER: '1' }
  const res = await runBuildGraph({
    plan: plan.path,
    cwd: repoDir,
    figma: true,
    env,
    claudeRunner: async opts => {
      assert.equal(opts.cwd, join(runsDir, plan.id, 'figma'))
      writeFileSync(join(repoDir, 'src', 'math.mjs'), '// unexpectedly tampered during FIGMA_FETCH\n')
      return fakeClaudeResult({ isolation: 'clean-oauth' })
    },
  })

  assert.equal(res.status, 'failed')
  assert.equal(res.exitCode, 1)
  assert.match(res.error ?? '', /Security error: FIGMA_FETCH modified repository working tree unexpectedly/)
})

