import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { checkLedgerDirOf, computeErrorSignature, extractBrowserScreenshots, readCheckLedger } from '../scripts/check-runner.mjs'

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..')
const CLI = join(PLUGIN, 'scripts', 'workdesk.mjs')
const PLAN_LAYOUT = join(PLUGIN, 'layouts', 'plan.json')
const HANDOFF_LAYOUT = join(PLUGIN, 'layouts', 'handoff.json')

const fixture = t => {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'workdesk-check-runner-test-')))
  t.after(() => rmSync(scratch, { recursive: true, force: true }))
  const root = join(scratch, 'repo')
  const home = join(scratch, 'home')
  const store = join(scratch, 'store')
  mkdirSync(root)
  mkdirSync(home)
  const env = {
    ...process.env,
    HOME: home,
    CLAUDE_WORKDESK_DIR: store,
    CLAUDE_HANDOFFS_DIR: join(store, 'Handoffs'),
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  }
  delete env.NODE_TEST_CONTEXT
  const git = (cwd, ...args) => {
    const ran = spawnSync('git', ['-C', cwd, ...args], { env, encoding: 'utf8' })
    assert.equal(ran.status, 0, ran.stderr)
    return ran.stdout.trim()
  }
  const put = (rel, text) => {
    const full = join(root, rel)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, text)
  }
  const runRaw = (args, input = '', cwd = root) =>
    spawnSync(process.execPath, [CLI, ...args], { cwd, env, input, encoding: 'utf8' })
  const run = (args, input = '', cwd = root) => {
    const ran = runRaw(args, input, cwd)
    assert.equal(ran.status, 0, `${args.join(' ')}: ${ran.stderr}${ran.stdout}`)
    return ran.stdout
  }

  git(root, 'init', '-qb', 'main')
  put('package.json', JSON.stringify({ name: 'sample', scripts: { test: 'node --test' } }, null, 2))
  put('src/app.mjs', 'export const value = 1\n')
  put('tests/app.test.mjs', 'import { test } from "node:test"\nimport assert from "node:assert/strict"\nimport { value } from "../src/app.mjs"\ntest("value", () => assert.equal(value, 2))\n')
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'Baseline')
  const baseline = git(root, 'rev-parse', 'HEAD')

  const savePlan = (steps, checks = '- `node --test tests/app.test.mjs` passes.') => {
    const text = `# Update App Value\n\n## Goal\n\nUpdate app value to 2.\n\n## Background\n\n\`src/app.mjs\` exports \`value\`.\n\n## Scope\n\nSingle file and test.\n\n## Approach\n\nChange value to 2.\n\n## Steps\n\n${steps}\n\n## Risks\n\nNone.\n\n## Checks\n\n${checks}\n\n## Open questions\n\nNone.\n`
    const file = /^Saved plan: (.+)$/m.exec(run(['save', '--no-open', PLAN_LAYOUT], text))[1]
    const ledgerDir = checkLedgerDirOf(file)
    t.after(() => rmSync(ledgerDir, { recursive: true, force: true }))
    return file
  }
  const revOf = file => createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16)
  return { root, git, put, run, runRaw, baseline, savePlan, revOf }
}

test('run-check records redacted receipts with bounded summaries, stable error signatures, and build-packet/stuck-packet --from-ledger integration', t => {
  const { root, put, run, runRaw, baseline, savePlan, revOf } = fixture(t)
  const planFile = savePlan(
    [
      '- [ ] 1. Update `src/app.mjs` (about 5 minutes)',
      '  - Done when: `node --test tests/app.test.mjs` fails before the fix and passes afterwards.',
      '- [ ] 2. Confirm `tests/app.test.mjs` (about 5 minutes)',
      '  - Depends on: step 1',
      '  - Done when: `node --test tests/app.test.mjs` passes.',
    ].join('\n'),
  )

  // Step 1 fails before fix (red check) and emits bounded summary + ANSI/secret redaction
  const red = runRaw(['run-check', planFile, '--step', '1', '--red', '--', 'node', '--test', 'tests/app.test.mjs'])
  assert.equal(red.status, 1)
  assert.match(red.stdout, /^Receipt: #1 \(FAIL, exit 1/m)
  assert.match(red.stdout, /^Error signature: [a-f0-9]{16}$/m)
  assert.ok(red.stdout.split('\n').length <= 42)

  // Noisy check redacts secrets & ANSI and bounds stdout
  const noisy = runRaw([
    'run-check',
    planFile,
    '--step',
    '1',
    '--command',
    'node -e "console.log(\'\\u001b[31msk-secretvalue123456\\u001b[0m\'); for (let i = 0; i < 120; i++) console.log(\'line \' + i)"',
  ])
  assert.equal(noisy.status, 0)
  assert.ok(noisy.stdout.split('\n').length <= 42)
  assert.doesNotMatch(noisy.stdout, /sk-secretvalue123456/)
  const ledger = readCheckLedger(planFile)
  assert.ok(ledger !== undefined && ledger.receipts.length === 2)
  assert.match(readFileSync(ledger.receipts[1].logFile, 'utf8'), /\[REDACTED\]/)
  const ledgerDir = checkLedgerDirOf(planFile)
  assert.equal(lstatSync(ledgerDir).mode & 0o077, 0)

  // Stable error signature across timestamps/durations
  const sigA = computeErrorSignature('AssertionError at 2026-12-30T10:00:00Z (12.3ms) pid=101 /tmp/a/foo.js')
  const sigB = computeErrorSignature('AssertionError at 2026-12-30T11:22:33Z (999.1ms) pid=202 /tmp/b/bar.js')
  assert.equal(sigA, sigB)

  // stuck-packet --from-ledger ignores --red receipts; run a non-red failure for step 1
  const failForStuck = runRaw(['run-check', planFile, '--step', '1', '--', 'node', '--test', 'tests/app.test.mjs'])
  assert.equal(failForStuck.status, 1)
  const stuckOut = run(['stuck-packet', planFile, '--step', '1', '--from-ledger'])
  const stuckPath = /^Packet: (.+)$/m.exec(stuckOut)[1]
  t.after(() => rmSync(dirname(stuckPath), { recursive: true, force: true }))
  const stuckText = readFileSync(stuckPath, 'utf8')
  assert.match(stuckText, /Exit code: 1/)
  assert.match(stuckText, /node --test tests\/app\.test\.mjs/)

  // Dependent step 2 cannot be ticked before step 1 unless --force is passed
  const blockedTick = runRaw(['tick', planFile, '2'])
  assert.equal(blockedTick.status, 1)
  assert.match(blockedTick.stderr, /before prerequisite step 1 is ticked/)

  // --require-receipt rejects step 1 before a passing receipt on the current working tree
  put('src/app.mjs', 'export const value = 2\n')
  const missingReceiptTick = runRaw(['tick', planFile, '1', '--require-receipt'])
  assert.equal(missingReceiptTick.status, 1)
  assert.match(missingReceiptTick.stderr, /no passing run-check receipt/)

  // Pass check on updated tree -> --require-receipt succeeds and saves private checkpoint
  const pass = runRaw(['run-check', planFile, '--step', '1', '--', 'node', '--test', 'tests/app.test.mjs'])
  assert.equal(pass.status, 0, pass.stdout + pass.stderr)
  assert.match(pass.stdout, /^Receipt: #4 \(PASS, exit 0/m)

  const ticked1 = run(['tick', planFile, '1', '--require-receipt'])
  assert.match(ticked1, /Ticked step 1/)
  const cpPath = join(ledgerDir, 'checkpoints.json')
  const checkpoints = JSON.parse(readFileSync(cpPath, 'utf8'))
  assert.equal(checkpoints.length, 1)
  assert.equal(checkpoints[0].step, 1)

  // show --next focuses step 2 and prints Check ledger count
  const showNext = run(['show', 'plan', basename(planFile, '.md'), '--next'])
  assert.match(showNext, /^Check ledger: .+ \(4 receipts\)$/m)
  assert.match(showNext, /2\. Confirm `tests\/app\.test\.mjs`/)
  assert.match(showNext, /^- \[x\] 1\. Update `src\/app\.mjs`/m)

  // Tick step 2 with --manual attestation
  run(['tick', planFile, '2', '--manual', 'Already verified in receipt #3'])
  const packetOut = run(['build-packet', planFile, '--revision', revOf(planFile), '--baseline', baseline, '--from-ledger'])
  assert.match(packetOut, /^Mode: focused/m, packetOut)
  const packetPath = /^Packet: (.+)$/m.exec(packetOut)[1]
  t.after(() => rmSync(dirname(packetPath), { recursive: true, force: true }))
  const packetText = readFileSync(packetPath, 'utf8')
  assert.match(packetText, /Exit code: 1/)
  assert.match(packetText, /Exit code: 0/)

  // mark-verified records verified_tree and --clear removes it
  run(['mark-verified', planFile, '--revision', revOf(planFile)])
  assert.match(readFileSync(planFile, 'utf8'), /^verified_tree: [a-f0-9]{16}$/m)
  run(['mark-verified', planFile, '--clear'])
  assert.doesNotMatch(readFileSync(planFile, 'utf8'), /^verified_tree:/m)
})

test('findMissingNpmScripts rejects unknown npm run scripts, Haiku-ready rejects prose Check commands, and build-lessons accepts generics/category/--files/handoffs', t => {
  const { root, put, run, runRaw } = fixture(t)

  const badPlan = `# Bad Script Plan\n\n## Goal\n\nRun a missing script.\n\n## Background\n\n\`package.json\` has only \`test\`.\n\n## Scope\n\nCheck validation.\n\n## Approach\n\nUse npm scripts.\n\n## Steps\n\n- [ ] 1. Update \`src/app.mjs\` (about 5 minutes)\n  - Done when: \`npm run nonexistent\` passes.\n\n## Risks\n\nNone.\n\n## Checks\n\n- \`npm run nonexistent\` passes.\n\n## Open questions\n\nNone.\n`
  const rejected = runRaw(['save', '--no-open', PLAN_LAYOUT], badPlan)
  assert.notEqual(rejected.status, 0)
  assert.match(rejected.stderr, /npm run nonexistent.*not defined in package\.json scripts/)

  // Tightened Haiku-ready count rejects prose `Check:` and fake slash route `/api/users`
  put('src/real.mjs', 'export const real = 1\n')
  const handoffText = `# Tight Ready Check\n\n## Goal\n\nVerify Haiku-ready validation.\n\n## Current state\n\n- **Checks:** passing\n\n## Done\n\nNone.\n\n## Next steps\n\n- [ ] 1. Check \`/api/users\` endpoint. Check: \`looks good\`\n- [ ] 2. Update \`src/real.mjs\` export. Check: \`node --test\`\n\n## User instructions and constraints\n\nNone.\n\n## Decisions and dead ends\n\nNone.\n\n## Files, commands and checks\n\nNone.\n\n## Open questions\n\nNone.\n`
  const savedHandoff = run(['save', '--no-open', HANDOFF_LAYOUT], handoffText)
  assert.match(savedHandoff, /^Haiku-ready: 1\/2$/m)
  const handoffFile = /^Saved handoff: (.+)$/m.exec(savedHandoff)[1]

  // stuck-packet supports handoffs
  const handoffPacket = run(['stuck-packet', handoffFile, '--step', '2'])
  const handoffPacketPath = /^Packet: (.+)$/m.exec(handoffPacket)[1]
  t.after(() => rmSync(dirname(handoffPacketPath), { recursive: true, force: true }))
  assert.match(readFileSync(handoffPacketPath, 'utf8'), /src\/real\.mjs/)

  // build-lessons accepts generics/arrows, optional category, handoffs, --files ranking, and recurrence counts
  const lessonJson = JSON.stringify({
    why: 'Function returns Promise<void> and caller checked > 100 -> wrong branch.',
    lesson: 'Document Promise<void> return contract in src/real.mjs before editing.',
    category: 'edge-case',
  })
  assert.match(run(['build-lessons', 'record', handoffFile, '2', 'haiku', 'opus'], lessonJson), /Recorded build lesson/)
  const listed = run(['build-lessons', '--files', 'src/real.mjs'])
  assert.match(listed, /category edge-case/)
  assert.match(listed, /Promise<void>/)

  // #8: workspace flags and scripts introduced in an earlier step touching package.json are allowed
  const workspacePlan = `# Workspace Script Plan\n\n## Goal\n\nAdd and run a script.\n\n## Background\n\n\`package.json\` has only \`test\`.\n\n## Scope\n\nCheck validation.\n\n## Approach\n\nAdd script first.\n\n## Steps\n\n- [ ] 1. Update \`package.json\` to add \`lint\` script (about 5 minutes)\n  - Done when: \`npm run test\` passes.\n- [ ] 2. Run \`src/app.mjs\` lint (about 5 minutes)\n  - Depends on: step 1\n  - Done when: \`npm run lint\` and \`npm run build --workspace=app\` and \`npm run dev -w web\` pass.\n\n## Risks\n\nNone.\n\n## Checks\n\n- \`npm run lint\` passes.\n\n## Open questions\n\nNone.\n`
  const wsSaved = runRaw(['save', '--no-open', PLAN_LAYOUT], workspacePlan)
  assert.equal(wsSaved.status, 0, wsSaved.stderr)
})

test('run-check executes argv directly without shell mangling, rejects stale/superseded receipts, redacts env secrets, streams >4MB, and selects best red/failing receipts', t => {
  const { root, put, run, runRaw, baseline, savePlan, revOf } = fixture(t)
  put('src/app.mjs', 'export const value = 1\n')
  const planFile = savePlan(
    [
      '- [ ] 1. Update `src/app.mjs` (about 5 minutes)',
      '  - Done when: `node --test tests/app.test.mjs` fails before the fix and passes afterwards.',
      '- [ ] 2. Check `src/app.mjs` (about 5 minutes)',
      '  - Depends on: step 1',
      '  - Done when: `node -e \'console.log(1)\'` passes.',
    ].join('\n'),
  )

  // #1 P0: combining --command and -- exits 2
  const mixed = runRaw(['run-check', planFile, '--command', 'node -v', '--', 'node', '-v'])
  assert.equal(mixed.status, 2)

  // #1 P0: metacharacters and env assignments run directly without shell splitting or truncation
  const directQuote = runRaw(['run-check', planFile, '--step', '2', '--', 'node', '-e', 'console.log(1)'])
  assert.equal(directQuote.status, 0, directQuote.stdout + directQuote.stderr)
  assert.match(directQuote.stdout, /console\.log\(1\)|PASS/)

  const directPipe = runRaw(['run-check', planFile, '--step', '2', '--', 'node', '-e', 'console.log("a|b>limit")'])
  assert.equal(directPipe.status, 0, directPipe.stdout + directPipe.stderr)
  assert.equal(lstatSync(join(root, 'limit'), { throwIfNoEntry: false }), undefined)

  const directEnv = runRaw([
    'run-check',
    planFile,
    '--step',
    '2',
    '--',
    'FOO=hello',
    'node',
    '-e',
    'if (process.env.FOO !== "hello") process.exit(1); console.log(process.env.FOO)',
  ])
  assert.equal(directEnv.status, 0, directEnv.stdout + directEnv.stderr)

  // #19: unquoted AWS/OpenAI secrets and command secrets are redacted
  const secretRun = runRaw([
    'run-check',
    planFile,
    '--step',
    '1',
    '--command',
    'node -e "console.log(\'AWS_SECRET_ACCESS_KEY=abcdef1234567890 AWS_BEARER_TOKEN_BEDROCK=tok1234567890 OPENAI_API_KEY=\\"key1234567890\\" password: \\"supersecret123\\"\')"',
  ])
  assert.equal(secretRun.status, 0)
  const secretCmdRun = runRaw([
    'run-check',
    planFile,
    '--step',
    '1',
    '--command',
    'AWS_SECRET_ACCESS_KEY=cmdsecret1234567890 node -e "console.log(\'ok\')"',
  ])
  assert.equal(secretCmdRun.status, 0)
  const ledgerAfterSecret = readCheckLedger(planFile)
  const secretLog = readFileSync(ledgerAfterSecret.receipts.at(-2).logFile, 'utf8')
  assert.doesNotMatch(secretLog, /abcdef1234567890|tok1234567890|key1234567890|supersecret123/)
  assert.doesNotMatch(ledgerAfterSecret.receipts.at(-1).command, /cmdsecret1234567890/)

  // #20: >5 MB stdout succeeds without maxBuffer failure
  const bigRun = runRaw([
    'run-check',
    planFile,
    '--step',
    '1',
    '--command',
    'node -e "process.stdout.write(\'x\'.repeat(5 * 1024 * 1024))"',
  ])
  assert.equal(bigRun.status, 0, bigRun.stdout + bigRun.stderr)

  // #22: syntax-error failure (#1) followed by valid red test failure (#2) then green pass (#3) still builds focused packet
  const badSyntax = runRaw(['run-check', planFile, '--step', '1', '--', 'node', '--test', 'tests/app.test.mjs'])
  assert.equal(badSyntax.status, 1)
  const realRed = runRaw(['run-check', planFile, '--step', '1', '--red', '--', 'node', '--test', 'tests/app.test.mjs'])
  assert.equal(realRed.status, 1)

  // #21: step 2 has no non-red failure, so stuck-packet --step 2 --from-ledger must NOT grab step 1's failure
  const step2Stuck = run(['stuck-packet', planFile, '--step', '2', '--from-ledger'])
  const step2StuckPath = /^Packet: (.+)$/m.exec(step2Stuck)[1]
  t.after(() => rmSync(dirname(step2StuckPath), { recursive: true, force: true }))
  assert.match(readFileSync(step2StuckPath, 'utf8'), /No failing command or log supplied\./)

  // #18: redacted password assignment log in plan check does not trigger sensitive-output full review
  put('src/app.mjs', 'export const value = 2\n')
  const passTest = runRaw(['run-check', planFile, '--step', '1', '--', 'node', '--test', 'tests/app.test.mjs'])
  assert.equal(passTest.status, 0)
  const passDirectCurrentTree = runRaw(['run-check', planFile, '--step', '2', '--', 'node', '-e', 'console.log(1)'])
  assert.equal(passDirectCurrentTree.status, 0)
  run(['tick', planFile, '1', '--require-receipt'])
  run(['tick', planFile, '2', '--require-receipt'])
  const focused = run(['build-packet', planFile, '--revision', revOf(planFile), '--baseline', baseline, '--from-ledger'])
  assert.match(focused, /^Mode: focused/m, focused)

  // #6: newer failure on the SAME tree cancels the earlier pass for both tick --require-receipt and build-packet --from-ledger
  const laterFail = runRaw(['run-check', planFile, '--step', '1', '--command', 'node --test tests/app.test.mjs && exit 1'])
  assert.equal(laterFail.status, 1)
  // Record failure under the exact normalized command to test superseding
  put('tests/app.test.mjs', 'import { test } from "node:test"\nimport assert from "node:assert/strict"\nimport { value } from "../src/app.mjs"\ntest("value", () => assert.equal(value, 2))\n')
  const passOnTree = runRaw(['run-check', planFile, '--step', '2', '--', 'node', '-e', 'console.log(1)'])
  assert.equal(passOnTree.status, 0)
  run(['tick', planFile, '2', '--undo'])
  const passFirst = runRaw(['run-check', planFile, '--step', '2', '--command', 'node -e \'console.log(1)\''])
  assert.equal(passFirst.status, 0)
  const failSameTree = runRaw(['run-check', planFile, '--step', '2', '--command', 'node -e \'console.log(1)\'; false'])
  assert.equal(failSameTree.status, 1)
  // Also verify exact command supersede directly via ledger
  const ledgerNow = readCheckLedger(planFile)
  ledgerNow.receipts.push({
    ...ledgerNow.receipts.at(-2),
    seq: ledgerNow.receipts.at(-1).seq + 1,
    exitCode: 1,
  })
  writeFileSync(join(checkLedgerDirOf(planFile), 'receipts.json'), `${JSON.stringify(ledgerNow, null, 2)}\n`)
  const blockedByNewFail = runRaw(['tick', planFile, '2', '--require-receipt'])
  assert.equal(blockedByNewFail.status, 1)
  assert.match(blockedByNewFail.stderr, /no passing run-check receipt/)
  const packetAfterFail = run(['build-packet', planFile, '--revision', revOf(planFile), '--baseline', baseline, '--from-ledger'])
  assert.match(packetAfterFail, /^Mode: full/m)
})

const SAMPLE_PNG_A = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0ioAAAAASUVORK5CYII=',
  'base64',
)
const SAMPLE_PNG_B = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)
const SAMPLE_PNG_C = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

test('browser verify screenshots are preserved by run-check, auto-attached by tick and check, ignored by extractPlanChecks, and gated by mark-verified', t => {
  const { root, put, run, runRaw, savePlan, revOf } = fixture(t)
  const shotsDir = realpathSync(mkdtempSync(join(tmpdir(), 'workdesk-browser-shots-test-')))
  t.after(() => rmSync(shotsDir, { recursive: true, force: true }))
  const stepShot = join(shotsDir, 'after-header-desktop.png')
  const directShot = join(shotsDir, 'after-direct-modal.png')
  const checkShot = join(shotsDir, 'after-mobile.png')
  const failShot = join(shotsDir, 'failed-shot.png')
  writeFileSync(stepShot, SAMPLE_PNG_A)
  writeFileSync(directShot, SAMPLE_PNG_B)
  writeFileSync(checkShot, SAMPLE_PNG_C)
  writeFileSync(failShot, SAMPLE_PNG_A)

  // extractBrowserScreenshots skips FAIL blocks and pairs URL/Viewport with PASS blocks
  const parsedShots = extractBrowserScreenshots(
    [
      'Browser verification: FAIL',
      'URL: http://127.0.0.1:4747/broken',
      'Viewport: 1280x800 (light)',
      `Screenshot: ${failShot}`,
      'Browser verification: PASS',
      'URL: http://127.0.0.1:4747/settings',
      'Viewport: 390x844 (dark)',
      `Screenshot: ${checkShot}`,
    ].join('\n'),
  )
  assert.equal(parsedShots.length, 1)
  assert.equal(parsedShots[0].path, checkShot)
  assert.equal(parsedShots[0].viewport, '390x844 (dark)')
  assert.match(parsedShots[0].label, /^After: mobile \(390x844 dark\)$/)

  const planFile = savePlan(
    [
      '- [ ] 1. Redesign header in `src/app.mjs` (about 10 minutes)',
      '  - Done when: `workdesk browser verify http://127.0.0.1:4747/ --viewport 1280x800 --screenshot --name after-header-desktop` passes.',
      '- [ ] 2. Update modal in `src/app.mjs` (about 10 minutes)',
      '  - Depends on: step 1',
      '  - Done when: `node --test tests/app.test.mjs` passes.',
    ].join('\n'),
    [
      '- `workdesk browser verify http://127.0.0.1:4747/ --viewport 390x844 --theme dark --screenshot --name after-mobile` passes.',
      '- `node --test tests/app.test.mjs` passes.',
    ].join('\n'),
  )
  const planId = basename(planFile, '.md')
  const planImagesDir = planFile.replace(/\.md$/, '')

  put('src/app.mjs', 'export const value = 2\n')

  // Failing check screenshot must NOT be recorded or attached
  const failRun = runRaw([
    'run-check',
    planFile,
    '--step',
    '1',
    '--command',
    `node -e "console.log('Browser verification: FAIL\\nURL: http://127.0.0.1:4747/\\nViewport: 1280x800 (light)\\nScreenshot: ${failShot}'); process.exit(1)"`,
  ])
  assert.equal(failRun.status, 1)

  // Passing compound run-check with >20 trailing lines MUST still preserve Screenshot: in stdout and receipt
  const passStep1 = runRaw([
    'run-check',
    planFile,
    '--step',
    '1',
    '--command',
    `node -e "console.log('Browser verification: PASS\\nURL: http://127.0.0.1:4747/\\nViewport: 1280x800 (light)\\nChecks: 6/6 passed (consoleErrors=0, pageErrors=0, nonBlank=yes)\\nScreenshot: ${stepShot}'); for (let i = 0; i < 25; i++) console.log('trailing line ' + i)"`,
  ])
  assert.equal(passStep1.status, 0, passStep1.stdout + passStep1.stderr)
  assert.match(passStep1.stdout, new RegExp(`Screenshot: ${stepShot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
  const ledgerAfterStep1 = readCheckLedger(planFile)
  assert.equal(ledgerAfterStep1.receipts.at(-1).screenshots?.length, 1)
  assert.equal(ledgerAfterStep1.receipts.at(-1).screenshots[0].path, stepShot)

  // workdesk tick step 1 auto-attaches and copies the passing ledger screenshot under step 1
  const ticked1 = run(['tick', planFile, '1'])
  assert.match(ticked1, /Attached screenshot \(step 1\):/)
  const textAfterStep1 = readFileSync(planFile, 'utf8')
  assert.match(textAfterStep1, new RegExp(`  !\\[After: header desktop \\(1280x800 light\\)\\]\\(${planId}/after-header-desktop\\.png\\)`))
  assert.deepEqual(readFileSync(join(planImagesDir, 'after-header-desktop.png')), SAMPLE_PNG_A)

  // Re-ticking step 1 is idempotent (no duplicate screenshot)
  const reticked1 = run(['tick', planFile, '1'])
  assert.doesNotMatch(reticked1, /Attached screenshot/)
  assert.equal(readFileSync(planFile, 'utf8'), textAfterStep1)

  // workdesk tick --screenshot rejects a missing image atomically without ticking step 2
  const badShotTick = runRaw(['tick', planFile, '2', '--screenshot', '/no/such/file.png'])
  assert.equal(badShotTick.status, 1)
  assert.match(badShotTick.stderr, /--screenshot must name a readable image file/)
  assert.match(readFileSync(planFile, 'utf8'), /^- \[ \] 2\./m)

  // workdesk tick step 2 with explicit --screenshot attaches and copies it under step 2
  const ticked2 = run(['tick', planFile, '2', '--screenshot', directShot])
  assert.match(ticked2, /Attached screenshot \(step 2\):/)
  assert.deepEqual(readFileSync(join(planImagesDir, 'after-direct-modal.png')), SAMPLE_PNG_B)

  // Section 3 final ## Checks browser verify produces a screenshot in the ledger (untagged step)
  const passFinal = runRaw([
    'run-check',
    planFile,
    '--command',
    `node -e "console.log('Browser verification: PASS\\nURL: http://127.0.0.1:4747/\\nViewport: 390x844 (dark)\\nChecks: 6/6 passed (consoleErrors=0, pageErrors=0, nonBlank=yes)\\nScreenshot: ${checkShot}')"`,
  ])
  assert.equal(passFinal.status, 0)

  // Before workdesk check: show --checks reports Unattached screenshots: 1 and mark-verified refuses
  const checksBefore = run(['show', 'plan', planId, '--checks'])
  assert.match(checksBefore, /^Unattached screenshots: 1$/m)
  const blockedMark = runRaw(['mark-verified', planFile, '--revision', revOf(planFile)])
  assert.notEqual(blockedMark.status, 0)
  assert.match(blockedMark.stderr, /not yet added to the plan/i)

  // workdesk check auto-attaches the ## Checks screenshot, copies it, and is idempotent on repeat runs
  const checked1 = run(['check', '--no-open', PLAN_LAYOUT, planFile])
  assert.match(checked1, /Attached screenshot \(## Checks\):/)
  const textAfterCheck = readFileSync(planFile, 'utf8')
  assert.match(textAfterCheck, new RegExp(`^!\\[After: mobile \\(390x844 dark\\)\\]\\(${planId}/after-mobile\\.png\\)$`, 'm'))
  assert.deepEqual(readFileSync(join(planImagesDir, 'after-mobile.png')), SAMPLE_PNG_C)

  const checked2 = run(['check', '--no-open', PLAN_LAYOUT, planFile])
  assert.doesNotMatch(checked2, /Attached screenshot/)
  assert.equal(readFileSync(planFile, 'utf8'), textAfterCheck)

  // extractPlanChecks / show --checks must NOT treat embedded screenshots in ## Checks as [manual] checks
  const checksAfter = run(['show', 'plan', planId, '--checks'])
  assert.doesNotMatch(checksAfter, /Unattached screenshots:|Uncopied screenshots:|Missing screenshots:/)
  assert.doesNotMatch(checksAfter, /\[manual\]/)
  assert.match(checksAfter, /^Required checks \(3\):$/m)

  // workdesk show prints all three Image: paths for build-verifier / ui-critic
  const shown = run(['show', 'plan', planId])
  assert.match(shown, /after-header-desktop\.png/)
  assert.match(shown, /after-direct-modal\.png/)
  assert.match(shown, /after-mobile\.png/)

  // Now mark-verified succeeds cleanly
  const verified = run(['mark-verified', planFile, '--revision', revOf(planFile)])
  assert.match(verified, /^Verified:/m)
})

test('mark-verified rejects uncopied external screenshots and missing required browser verify screenshots', t => {
  const { run, runRaw, savePlan, revOf } = fixture(t)
  const shotsDir = realpathSync(mkdtempSync(join(tmpdir(), 'workdesk-browser-shots-gate-')))
  t.after(() => rmSync(shotsDir, { recursive: true, force: true }))
  const extShot = join(shotsDir, 'after-page.png')
  writeFileSync(extShot, SAMPLE_PNG_A)

  const planFile = savePlan(
    [
      '- [ ] 1. Update page styles in `src/app.mjs` (about 10 minutes)',
      '  - Done when: `workdesk browser verify http://127.0.0.1:4747/ --viewport 1280x800 --screenshot` passes.',
    ].join('\n'),
    '- `workdesk browser verify http://127.0.0.1:4747/ --viewport 1280x800 --screenshot` passes.',
  )
  const planId = basename(planFile, '.md')
  run(['tick', planFile, '1'])

  // Missing required screenshots -> show --checks flags Missing screenshots: yes and mark-verified refuses
  assert.match(run(['show', 'plan', planId, '--checks']), /^Missing screenshots: yes$/m)
  const missingBlocked = runRaw(['mark-verified', planFile, '--revision', revOf(planFile)])
  assert.notEqual(missingBlocked.status, 0)
  assert.match(missingBlocked.stderr, /requires browser verification screenshots/i)

  // Raw uncopied external image hand-edited into the plan -> show --checks flags Uncopied and mark-verified refuses
  writeFileSync(
    planFile,
    readFileSync(planFile, 'utf8').replace('## Risks', `  ![After: page](${extShot})\n\n## Risks`),
  )
  assert.match(run(['show', 'plan', planId, '--checks']), /^Uncopied screenshots: 1$/m)
  const uncopiedBlocked = runRaw(['mark-verified', planFile, '--revision', revOf(planFile)])
  assert.notEqual(uncopiedBlocked.status, 0)
  assert.match(uncopiedBlocked.stderr, /not yet copied into Workdesk/i)

  // Running workdesk check copies the screenshot beside the plan and unblocks mark-verified
  run(['check', '--no-open', PLAN_LAYOUT, planFile])
  assert.doesNotMatch(run(['show', 'plan', planId, '--checks']), /Uncopied|Unattached|Missing/)
  assert.match(run(['mark-verified', planFile, '--revision', revOf(planFile)]), /^Verified:/m)
})
