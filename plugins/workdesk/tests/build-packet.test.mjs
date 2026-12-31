import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..')
const CLI = join(PLUGIN, 'scripts', 'workdesk.mjs')
const LAYOUT = join(PLUGIN, 'layouts', 'plan.json')
const COMMAND = 'node --test "tests/check result.test.mjs"'
const TEST = 'tests/check result.test.mjs'
const nodeResult = (name = 'result', failed = false) =>
  `${failed ? '✖' : '✔'} ${name} (1ms)\nℹ tests 1\nℹ suites 0\nℹ pass ${failed ? 0 : 1}\nℹ fail ${failed ? 1 : 0}\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\nℹ duration_ms 2\n`

const fixture = t => {
  const scratch = mkdtempSync(join(tmpdir(), 'workdesk-packet-test-'))
  t.after(() => rmSync(scratch, { recursive: true, force: true }))
  const root = join(scratch, 'checkout')
  const home = join(scratch, 'home')
  const store = join(scratch, 'store')
  mkdirSync(root)
  mkdirSync(home)
  const env = {
    ...process.env, HOME: home, CLAUDE_WORKDESK_DIR: store, CLAUDE_HANDOFFS_DIR: join(store, 'Handoffs'),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
  }
  const git = (cwd, ...args) => {
    const ran = spawnSync('git', ['-C', cwd, ...args], { env, encoding: 'utf8' })
    assert.equal(ran.status, 0, ran.stderr)
    return ran.stdout.trim()
  }
  const run = (cwd, args, input = '') => {
    const ran = spawnSync(process.execPath, [CLI, ...args], { cwd, input, env, encoding: 'utf8' })
    assert.equal(ran.status, 0, ran.stderr)
    return ran.stdout
  }
  const put = (file, text, cwd = root) => {
    const path = join(cwd, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  git(root, 'init', '-qb', 'main')
  put('src/source.mjs', 'export const result = 1\n')
  put('src/helper.mjs', 'export const helper = 2\n')
  put('.gitignore', 'ignored.txt\n')
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'Baseline')
  const baseline = git(root, 'rev-parse', 'HEAD')
  const save = ({ cwd = root, steps, background = '`src/helper.mjs` is the unchanged helper.', checks, questions = 'None.' } = {}) => {
    const planSteps = steps ?? '- [ ] 1. Change `src/source.mjs` (about 5 minutes)\n  - Done when: `' + COMMAND + '` passes.\n' +
      '- [ ] 2. Add `' + TEST + '` (about 5 minutes)\n  - Done when: `' + COMMAND + '` passes.'
    const text = `# Improve result\n\n## Goal\n\nMake the result correct.\n\n## Background\n\n${background}\n\n## Scope\n\nResult and regression test.\n\n## Approach\n\nKeep the existing helper.\n\n## Steps\n\n${planSteps.replace(/^ -/gm, '-')}\n\n## Risks\n\nNone.\n\n## Checks\n\n${checks ?? '- `' + COMMAND + '` passes.'}\n\n## Open questions\n\n${questions}\n`
    const file = /^Saved plan: (.+)$/m.exec(run(cwd, ['save', '--no-open', LAYOUT], text))[1]
    writeFileSync(file, readFileSync(file, 'utf8').replace(/^- \[ \]/gm, '- [x]'))
    return file
  }
  const revision = path => createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 16)
  const logs = mkdtempSync(join(tmpdir(), 'workdesk-build-checks.'))
  t.after(() => rmSync(logs, { recursive: true, force: true }))
  const log = (output, command = COMMAND, exitCode = 0) => {
    const path = join(logs, `log-${Math.random().toString(16).slice(2)}.txt`)
    writeFileSync(path, output, { mode: 0o600 })
    return { command, exitCode, outputFile: path }
  }
  const packet = (file, checks = [log(nodeResult())], { cwd = root, rev = revision(file), base = baseline, fingerprint = false } = {}) => {
    const output = run(cwd, ['build-packet', file, '--revision', rev, '--baseline', base, ...(fingerprint ? ['--fingerprint'] : [])], JSON.stringify({ checks }))
    const path = /^Packet: (.+)$/m.exec(output)?.[1]
    if (path) t.after(() => rmSync(dirname(path), { recursive: true, force: true }))
    return { output, path, content: path === undefined ? undefined : readFileSync(path, 'utf8'), fingerprint: /^Fingerprint: (.+)$/m.exec(output)?.[1] }
  }
  return { root, git, run, put, baseline, save, packet, log, revision, scratch }
}

test('focused packets retain committed, staged, unstaged and untracked changes including paths with spaces', t => {
  const { root, git, put, save, packet } = fixture(t)
  const file = save()
  put('src/source.mjs', 'export const result = 2\n')
  git(root, 'commit', '-qam', 'First implementation')
  put('src/source.mjs', 'export const result = 3\n')
  git(root, 'add', 'src/source.mjs')
  put('src/source.mjs', 'export const result = 4\n')
  put(TEST, 'test("result", () => result === 4)\n')
  const made = packet(file)
  assert.match(made.output, /^Mode: focused/m)
  assert.match(made.content, /export const result = 4/)
  assert.match(made.content, /export const result = 3/)
  assert.match(made.content, /export const result = 2/)
  assert.match(made.content, /test\("result",/)
  assert.match(made.content, /src\/helper\.mjs \(complete baseline source\)/)
  assert.match(made.content, /test result|check result/)
  assert.equal(lstatSync(made.path).mode & 0o777, 0o600)
  assert.equal(lstatSync(dirname(made.path)).mode & 0o777, 0o700)
  assert.equal(packet(file, [], { fingerprint: true }).fingerprint, made.fingerprint)
  // Staging an already-reviewed working file changes the state as well.
  git(root, 'add', TEST)
  assert.notEqual(packet(file, [], { fingerprint: true }).fingerprint, made.fingerprint)
  assert.match(packet(file).output, /^Mode: focused/m)
})

test('focused packets reject unrelated, unsafe, stale and incomplete evidence', t => {
  const { root, put, save, packet, log, revision } = fixture(t)
  const file = save()
  put('src/source.mjs', 'export const result = 2\n')
  put(TEST, 'test("result", () => true)\n')
  const initial = packet(file)
  assert.ok(initial.path, initial.output)
  put('other.mjs', 'unrelated\n')
  assert.match(packet(file).output, /outside the explicit step scope/)
  rmSync(join(root, 'other.mjs'))
  put('ignored.txt', 'unrelated ignored text\n')
  assert.doesNotMatch(packet(file).content, /unrelated ignored text/)
  assert.match(packet(file, []).output, /^Mode: full/)
  assert.match(packet(file, [log('bad result', COMMAND, 1)]).output, /^Mode: full/)
  assert.match(packet(file, [log('x'.repeat(9000))]).output, /^Mode: full/)
  assert.match(packet(file, [log('password="example-password"')]).output, /^Mode: full/)
  assert.match(packet(file, [{ command: COMMAND, exitCode: 0, output: 'fabricated' }]).output, /^Mode: full/)
  assert.match(packet(file, [{ command: COMMAND, exitCode: 0, outputFile: join(root, 'src/source.mjs') }]).output, /^Mode: full/)
  const oldRevision = revision(file)
  writeFileSync(file, readFileSync(file, 'utf8').replace('Make the result correct.', 'Make the result stable.'))
  assert.match(packet(file, undefined, { rev: oldRevision }).output, /plan changed/)
  rmSync(join(root, TEST))
  symlinkSync(join(root, 'src/source.mjs'), join(root, TEST))
  assert.match(packet(file).output, /^Mode: full/)
})

test('focused review requires the planned red evidence and never executes a check from the plan', t => {
  const { root, put, save, packet, log } = fixture(t)
  const command = 'node -e "require(\'fs\').writeFileSync(\'ran-check\',\'yes\')"'
  const file = save({
    steps: '- [ ] 1. Correct `src/source.mjs` (about 5 minutes)\n  - Done when: `' + command + '` fails before the fix and passes afterwards.',
    checks: '`' + command + '` passes.',
  })
  put('src/source.mjs', 'export const result = 2\n')
  assert.match(packet(file, [log('pass', command)]).output, /earlier failing regression-check/)
  const result = packet(file, [log('expected failure', command, 1), log('pass', command)])
  assert.match(result.output, /^Mode: focused/)
  assert.match(result.content, /Exit code: 1/)
  assert.match(result.content, /Exit code: 0/)
  assert.equal(existsSync(join(root, 'ran-check')), false)
})

test('focused review rejects empty or skipped Node test runs and file-level failures', t => {
  const { root, put, save, packet, log } = fixture(t)
  const makePlan = command => save({
    steps: '- [ ] 1. Change `src/source.mjs` (about 5 minutes)\n  - Done when: `' + command + '` fails before the fix and passes afterwards.\n' +
      '- [ ] 2. Add `' + TEST + '` (about 5 minutes)\n  - Done when: `' + command + '` passes.',
    checks: '`' + command + '` passes.',
  })
  const actualCheck = (pattern, reporter = 'spec') => {
    const command = `node --test --test-reporter=${reporter} --test-name-pattern="${pattern}" "${TEST}"`
    const env = { ...process.env }
    delete env.NODE_TEST_CONTEXT
    const ran = spawnSync(process.execPath, ['--test', `--test-reporter=${reporter}`, `--test-name-pattern=${pattern}`, TEST], {
      cwd: root, env, encoding: 'utf8',
    })
    return { command, status: ran.status, report: log(ran.stdout + ran.stderr, command, ran.status) }
  }
  const old = 'import { test } from "node:test"\nimport assert from "node:assert/strict"\ntest("result", () => assert.equal(1, 2))\n'
  const fixed = old.replace('1, 2', '2, 2')
  put('src/source.mjs', 'export const result = 2\n')

  for (const reporter of ['spec', 'tap']) {
    put(TEST, old)
    const red = actualCheck('^result$', reporter)
    const file = makePlan(red.command)
    assert.equal(red.status, 1)
    put(TEST, fixed)
    const green = actualCheck('^result$', reporter)
    assert.equal(green.status, 0)
    assert.match(packet(file, [red.report, green.report]).output, /^Mode: focused/)

    // Same real red check, but the new test was renamed so the final selection may appear green.
    put(TEST, fixed.replace('"result"', '"different result"'))
    const empty = actualCheck('^result$', reporter)
    assert.ok([0, 1].includes(empty.status))
    assert.match(packet(file, [red.report, empty.report]).output, /^Mode: full[\s\S]*Node test/)
  }

  put(TEST, old)
  const red = actualCheck('^result$')
  assert.equal(red.status, 1)
  put(TEST, 'import { test } from "node:test"\ntest("result", { skip: true }, () => {})\n')
  const skipped = actualCheck('^result$')
  assert.equal(skipped.status, 0)
  assert.match(packet(makePlan(skipped.command), [red.report, skipped.report]).output, /^Mode: full[\s\S]*Node test/)

  put(TEST, 'import "./missing.mjs"\n')
  const crash = actualCheck('^result$')
  assert.equal(crash.status, 1)
  put(TEST, fixed)
  const green = actualCheck('^result$')
  assert.match(packet(makePlan(crash.command), [crash.report, green.report]).output, /^Mode: full[\s\S]*Node test/)
})

test('a Test detail requires a preceding failure and an expected output literal is not a check command', t => {
  const { root, put, save, packet, log } = fixture(t)
  const command = 'pytest'
  const file = save({
    steps: '- [ ] 1. Correct `src/source.mjs` (about 5 minutes)\n  - Test: assert the correct result.\n  - Done when: `pytest` ends with `0 failed`.',
    checks: '`pytest` ends with `0 failed`.',
  })
  put('src/source.mjs', 'export const result = 2\n')
  assert.match(packet(file, [log('0 failed', command)]).output, /earlier failing regression-check/)
  const result = packet(file, [log('1 failed', command, 1), log('0 failed', command)])
  assert.match(result.output, /^Mode: focused/)
  assert.match(result.content, /Exit code: 1/)
  assert.match(result.content, /Exit code: 0/)
})

test('Git evidence collection does not execute configured clean filters', t => {
  const { root, git, put, save, packet } = fixture(t)
  put('.gitattributes', 'src/source.mjs filter=packet-test\n')
  git(root, 'add', '.gitattributes')
  git(root, 'commit', '-qm', 'Declare attribute')
  const base = git(root, 'rev-parse', 'HEAD')
  const file = save()
  git(root, 'config', 'filter.packet-test.clean', 'touch ran-filter; cat')
  put('src/source.mjs', 'export const result = 2\n')
  put(TEST, 'test("result", () => true)\n')
  assert.match(packet(file, undefined, { base }).output, /Git filter or special diff driver/)
  assert.equal(existsSync(join(root, 'ran-filter')), false)
})

test('a real-size plan can include the existing Workdesk name-history scripts and regression test diff', t => {
  const { root, git, put, save, packet, log } = fixture(t)
  const people = 'plugins/workdesk/scripts/people.mjs'
  const changes = 'plugins/workdesk/scripts/changes.mjs'
  const tests = 'plugins/workdesk/tests/tidy-and-names.test.mjs'
  for (const path of [people, changes, tests]) put(path, readFileSync(join(PLUGIN, '..', '..', path), 'utf8'))
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'Name-history baseline')
  const base = git(root, 'rev-parse', 'HEAD')
  const command = 'node --test --test-name-pattern=names ' + tests
  const file = save({
    background: '`' + people + '` and `' + changes + '` hold name-history logic. `' + tests + '` contains tests.',
    steps: '- [ ] 1. Add a regression test to `' + tests + '` (about 5 minutes)\n  - Done when: `' + command + '` fails before the fix and passes afterwards.\n- [ ] 2. Correct `' + people + '` (about 5 minutes)\n  - Read: `' + changes + '`.\n  - Done when: `' + command + '` passes.',
    checks: '`' + command + '` passes.',
  })
  for (const path of [people, tests]) put(path, readFileSync(join(root, path), 'utf8') + '\n// A bounded change to the existing file.\n')
  const result = packet(file, [log(nodeResult('result', true), command, 1), log(nodeResult(), command)], { base })
  assert.match(result.output, /^Mode: focused/, result.output)
  assert.match(result.content, /baseline lines 1-90/)
  assert.match(result.content, /complete baseline source/)
  assert.ok(Buffer.byteLength(result.content) < 56 * 1024)
  assert.ok(result.content.split('\n').length < 1600)
})

test('a bare repository with two linked worktrees can create and review a packet', t => {
  const { root, scratch, git, put, save, packet, baseline } = fixture(t)
  const project = join(scratch, 'project')
  mkdirSync(project)
  git(project, 'clone', '--bare', root, '.bare')
  put('.git', 'gitdir: .bare\n', project)
  const main = join(project, 'main')
  const feature = join(project, 'feature space')
  git(project, 'worktree', 'add', main, 'main')
  git(project, 'worktree', 'add', '-b', 'feature', feature, 'main')
  const file = save({ cwd: main })
  put('src/source.mjs', 'export const result = 2\n', feature)
  put(TEST, 'test("result", () => true)\n', feature)
  assert.match(packet(file, undefined, { cwd: feature, base: baseline }).output, /^Mode: focused/)
  assert.match(packet(file, undefined, { cwd: root }).output, /^Mode: full/)
})

test('focused review validates workdesk browser verify summaries and rejects failing or dirty runs', t => {
  const { put, save, packet, log } = fixture(t)
  const cmd = 'workdesk browser verify http://127.0.0.1:4747/'
  const file = save({
    steps: `- [ ] 1. Update \`src/source.mjs\` (about 5 minutes)\n  - Done when: \`${cmd}\` passes.`,
    checks: `- \`${cmd}\` passes.`,
  })
  put('src/source.mjs', 'export const result = 2\n')
  const passLog = 'Browser verification: PASS\nURL: http://127.0.0.1:4747/\nViewport: 1280x800 (light)\nChecks: 6/6 passed (consoleErrors=0, pageErrors=0, networkErrors=0, blockedExternal=0, overflowX=0, brokenImages=0, nonBlank=yes)\n'
  const made = packet(file, [log(passLog, cmd, 0)])
  assert.match(made.output, /^Mode: focused/m, made.output)

  const dirtyLog = passLog.replace('consoleErrors=0', 'consoleErrors=1').replace('6/6', '5/6')
  assert.match(packet(file, [log(dirtyLog, cmd, 0)]).output, /^Mode: full[\s\S]*browser verification/)

  const mismatchedLog = passLog.replace('PASS', 'FAIL')
  assert.match(packet(file, [log(mismatchedLog, cmd, 0)]).output, /^Mode: full[\s\S]*browser verification/)

  assert.match(packet(file, [log('Browser verification: PASS\n', cmd, 0)]).output, /^Mode: full[\s\S]*browser verification/)

  // A log containing Screenshot: forces full visual review even if no ![ is embedded in the plan yet
  const passWithShot = `${passLog}Screenshot: /tmp/workdesk-browser-shots-abc/after.png\n`
  assert.match(packet(file, [log(passWithShot, cmd, 0)]).output, /^Mode: full[\s\S]*screenshot/i)

  // A plan requiring workdesk browser verify --screenshot forces full visual review even before screenshots are embedded
  const shotCmd = 'workdesk browser verify http://127.0.0.1:4747/ --viewport 1280x800 --screenshot'
  const shotFile = save({
    steps: `- [ ] 1. Update \`src/source.mjs\` (about 5 minutes)\n  - Done when: \`${shotCmd}\` passes.`,
    checks: `- \`${shotCmd}\` passes.`,
  })
  assert.match(packet(shotFile, [log(passLog, shotCmd, 0)]).output, /^Mode: full[\s\S]*visual review/i)
})

test('focused packets allow linked document IDs, assumptions-only open questions, and benign filenames', t => {
  const { root, git, put, save, packet } = fixture(t)

  // Linked document IDs stay focused
  const linkedFile = save({
    background: '`src/helper.mjs` supports #epic:2026-12-20-100000-sample and #doc:2026-12-20-100001-sample.',
  })
  put('src/source.mjs', 'export const result = 2\n')
  put(TEST, 'test("result", () => true)\n')
  assert.match(packet(linkedFile).output, /^Mode: focused/m)

  // Assumptions-only Open questions stay focused, while real questions fall back to full
  const assumptionsFile = save({
    questions: '### Assumptions\n\n- Existing callers keep default options.',
  })
  assert.match(packet(assumptionsFile).output, /^Mode: focused/m)

  const needsAnswerFile = save({
    questions: '### Needs an answer\n\n- Which region?',
  })
  assert.match(packet(needsAnswerFile).output, /^Mode: full[\s\S]*open questions/m)

  const mixedQuestionsFile = save({
    questions: '### Assumptions\n\n- Existing callers keep default options.\n\n### Needs an answer\n\n- Which region?',
  })
  assert.match(packet(mixedQuestionsFile).output, /^Mode: full[\s\S]*open questions/m)

  const bareQuestionFile = save({
    questions: '- Which region?',
  })
  assert.match(packet(bareQuestionFile).output, /^Mode: full[\s\S]*open questions/m)

  // Reset earlier edits so filename checks isolate only the named file
  git(root, 'checkout', '--', 'src/source.mjs')
  rmSync(join(root, TEST))

  // Benign filenames (package.json, src/token-budget.mjs) stay focused
  for (const path of ['package.json', 'src/token-budget.mjs']) {
    const file = save({
      steps: `- [ ] 1. Update \`${path}\` (about 5 minutes)\n  - Done when: \`${COMMAND}\` passes.`,
    })
    put(path, path.endsWith('.json') ? '{"name":"sample"}\n' : 'export const budget = 100\n')
    const made = packet(file)
    assert.match(made.output, /^Mode: focused/m, `${path}: ${made.output}`)
    rmSync(join(root, path))
  }

  // Risky filenames (package-lock.json, src/auth-token.mjs) still fall back to full
  for (const path of ['package-lock.json', 'src/auth-token.mjs']) {
    const file = save({
      steps: `- [ ] 1. Update \`${path}\` (about 5 minutes)\n  - Done when: \`${COMMAND}\` passes.`,
    })
    put(path, path.endsWith('.json') ? '{"lockfileVersion":3}\n' : 'export const token = "x"\n')
    const made = packet(file)
    assert.match(made.output, /^Mode: full[\s\S]*sensitive, high-risk or unsupported/m, `${path}: ${made.output}`)
    rmSync(join(root, path))
  }
})

test('focused review accepts persistent per-plan check log directories, scans risky diff lines, and allows benign prose words', t => {
  const { root, put, save, packet, revision } = fixture(t)
  const persistentDir = join(tmpdir(), `workdesk-build-checks-0123456789abcdef`)
  mkdirSync(persistentDir, { recursive: true, mode: 0o700 })
  t.after(() => rmSync(persistentDir, { recursive: true, force: true }))
  const persistentLog = join(persistentDir, 'check-1.log')
  writeFileSync(persistentLog, nodeResult(), { mode: 0o600 })

  // Benign prose mentioning "permissions" or "deployment" stays focused when diff is clean
  const benignFile = save({
    steps: `- [ ] 1. Update \`src/source.mjs\` docs about deployment notes and permissions UI label (about 5 minutes)\n  - Done when: \`${COMMAND}\` passes.`,
  })
  put('src/source.mjs', 'export const result = 2\n')
  const ok = packet(benignFile, [{ command: COMMAND, exitCode: 0, outputFile: persistentLog }], { rev: revision(benignFile) })
  assert.match(ok.output, /^Mode: focused/m, ok.output)

  // Added risky code in diff (DROP TABLE / rejectUnauthorized: false) forces full review even with benign prose
  put('src/source.mjs', 'export const tls = { rejectUnauthorized: false }\n')
  const riskyDiff = packet(benignFile, [{ command: COMMAND, exitCode: 0, outputFile: persistentLog }], { rev: revision(benignFile) })
  assert.match(riskyDiff.output, /^Mode: full[\s\S]*high-risk/m, riskyDiff.output)
})

test('focused review rejects a plan with an unticked indented subtask under a ticked step', t => {
  const { put, save, packet, revision } = fixture(t)
  const file = save({
    steps: `- [ ] 1. Update \`src/source.mjs\` (about 5 minutes)\n  - [ ] Confirm edge case\n  - Done when: \`${COMMAND}\` passes.`,
  })
  // save()'s helper only ticks top-level `- [ ]`, leaving the indented subtask unticked.
  put('src/source.mjs', 'export const result = 2\n')
  const result = packet(file, undefined, { rev: revision(file) })
  assert.match(result.output, /^Mode: full[\s\S]*step and subtask to be completed/m, result.output)
})

test('focused review extracts env-prefixed, cd, .bin and fenced ## Checks commands and rejects manual checks', t => {
  const { put, save, packet, log, revision } = fixture(t)
  const envCmd = 'CI=1 npm test'
  const cdCmd = 'cd sub && npm run lint'
  const binCmd = 'plugins/workdesk/app/node_modules/.bin/tsc --noEmit'
  const fencedCmd = 'oxlint src'
  const file = save({
    steps: `- [ ] 1. Update \`src/source.mjs\` (about 5 minutes)\n  - Done when: \`${envCmd}\` passes.`,
    checks: `Run these:\n\n\`\`\`sh\n${cdCmd}\n${fencedCmd}\n\`\`\`\n\n- \`${binCmd}\` passes.`,
  })
  put('src/source.mjs', 'export const result = 2\n')

  // Omitting any one extracted check falls back to full review
  const partialLogs = [log('ok', envCmd), log('ok', cdCmd), log('ok', fencedCmd)]
  assert.match(packet(file, partialLogs, { rev: revision(file) }).output, /^Mode: full[\s\S]*missing or has no final successful result/m)

  // Providing all 4 extracted checks stays focused
  const allLogs = [...partialLogs, log('ok', binCmd)]
  const focused = packet(file, allLogs, { rev: revision(file) })
  assert.match(focused.output, /^Mode: focused/m, focused.output)

  // Manual/unrecognized bullet in ## Checks falls back to full review instead of being dropped
  const manualFile = save({
    steps: `- [ ] 1. Update \`src/source.mjs\` (about 5 minutes)\n  - Done when: \`${COMMAND}\` passes.`,
    checks: `- \`${COMMAND}\` passes.\n- Visually confirm spacing matches the design spec.`,
  })
  const manualRes = packet(manualFile, [log(nodeResult())], { rev: revision(manualFile) })
  assert.match(manualRes.output, /^Mode: full[\s\S]*manual or unrecognized verification/m, manualRes.output)
})

test('focused review validates 64 KB logs before excerpting, allows safe dotfiles and paired scripts outputs, and exempts test files from RISKY_PATH with risk checklist', t => {
  const { root, git, put, save, packet, log, revision } = fixture(t)

  // Large valid Node log (>8 KB, <64 KB) stays focused and excerpts to <=8 KB in packet
  const bigOutput = `${'ok - filler line for realistic test log\n'.repeat(300)}${nodeResult('big suite')}`
  assert.ok(Buffer.byteLength(bigOutput, 'utf8') > 9000)
  const file = save()
  put('src/source.mjs', 'export const result = 2\n')
  put(TEST, 'test("result", () => true)\n')
  const bigRes = packet(file, [log(bigOutput)], { rev: revision(file) })
  assert.match(bigRes.output, /^Mode: focused/m, bigRes.output)
  assert.match(bigRes.content, /\[\.\.\.truncated|truncated \d+ bytes/)

  // Safe dotfile (.github/workflows/ci.yml) and paired scripts/*.mjs stay focused
  git(root, 'checkout', '--', 'src/source.mjs')
  rmSync(join(root, TEST))
  const pairedPlan = save({
    steps: [
      '- [ ] 1. Update `plugins/workdesk/src/helper.mts` (about 5 minutes)',
      `  - Done when: \`${COMMAND}\` passes.`,
      '- [ ] 2. Update `.github/workflows/ci.yml` (about 5 minutes)',
      `  - Done when: \`${COMMAND}\` passes.`,
    ].join('\n'),
  })
  put('plugins/workdesk/src/helper.mts', 'export const a = 1\n')
  put('plugins/workdesk/scripts/helper.mjs', 'export const a = 1\n')
  put('.github/workflows/ci.yml', 'name: ci\n')
  const pairedRes = packet(pairedPlan, [log(nodeResult())], { rev: revision(pairedPlan) })
  assert.match(pairedRes.output, /^Mode: focused/m, pairedRes.output)

  // Test file matching RISKY_PATH stays focused and adds Risk focus checklist
  rmSync(join(root, 'plugins/workdesk/src/helper.mts'))
  rmSync(join(root, 'plugins/workdesk/scripts/helper.mjs'))
  rmSync(join(root, '.github/workflows/ci.yml'))
  const authTestPlan = save({
    steps: `- [ ] 1. Add \`src/auth.test.mjs\` (about 5 minutes)\n  - Done when: \`${COMMAND}\` passes.`,
  })
  put('src/auth.test.mjs', 'import { test } from "node:test"\ntest("auth", () => {})\n')
  const authTestRes = packet(authTestPlan, [log(nodeResult())], { rev: revision(authTestPlan) })
  assert.match(authTestRes.output, /^Mode: focused/m, authTestRes.output)
  assert.match(authTestRes.content, /# Risk focus checklist/)
})

test('extractPlanChecks ignores bare backticked prose words like diff, find, env, node, git, and test', t => {
  const { put, save, run, packet, log, revision } = fixture(t)
  const file = save({
    steps: [
      `- [ ] 1. Update \`src/source.mjs\` (about 5 minutes)`,
      `  - Done when: \`${COMMAND}\` passes with clean \`diff\`, \`git\`, \`node\`, \`env\`, \`find\`, and \`test\` handling.`,
    ].join('\n'),
    checks: `- \`${COMMAND}\` passes (uses \`node\` and \`test\` runner, no \`rg\` errors).`,
  })
  const shown = run(dirname(file), ['show', 'plan', basename(file, '.md'), '--checks'])
  assert.match(shown, /Required checks \(1\):/)
  assert.doesNotMatch(shown, /^\s+\d+\.\s+`(?:diff|git|node|env|find|test|rg)`/m)

  put('src/source.mjs', 'export const result = 2\n')
  const res = packet(file, [log(nodeResult())], { rev: revision(file) })
  assert.match(res.output, /^Mode: focused/m, res.output)
})
