import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..')
const CLI = join(PLUGIN, 'scripts', 'workdesk.mjs')
const LAYOUT = join(PLUGIN, 'layouts', 'plan.json')

const fixture = t => {
  const scratch = mkdtempSync(join(tmpdir(), 'workdesk-stuck-packet-test-'))
  t.after(() => rmSync(scratch, { recursive: true, force: true }))
  const root = join(scratch, 'checkout')
  const home = join(scratch, 'home')
  const store = join(scratch, 'store')
  mkdirSync(root)
  mkdirSync(home)
  const env = {
    ...process.env,
    HOME: home,
    CLAUDE_WORKDESK_DIR: store,
    CLAUDE_HANDOFFS_DIR: join(store, 'Handoffs'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  }
  const git = (cwd, ...args) => {
    const ran = spawnSync('git', ['-C', cwd, ...args], { env, encoding: 'utf8' })
    assert.equal(ran.status, 0, ran.stderr)
    return ran.stdout.trim()
  }
  const runRaw = (cwd, args, input = '') =>
    spawnSync(process.execPath, [CLI, ...args], { cwd, input, env, encoding: 'utf8' })
  const run = (cwd, args, input = '') => {
    const ran = runRaw(cwd, args, input)
    assert.equal(ran.status, 0, ran.stderr)
    return ran.stdout
  }
  const put = (file, text, cwd = root) => {
    const path = join(cwd, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }

  git(root, 'init', '-qb', 'main')
  const longLines = Array.from({ length: 120 }, (_, i) => `export const line${i + 1} = ${i + 1}`).join('\n') + '\n'
  put('src/calc.mjs', longLines)
  put('src/other.mjs', 'export const other = true\n')
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'Baseline')
  const baseline = git(root, 'rev-parse', 'HEAD')

  const savePlan = () => {
    const md = [
      '# Fix calculation edge cases',
      '',
      '## Goal',
      '',
      'Fix edge cases in calculation.',
      '',
      '## Background',
      '',
      '- `src/calc.mjs` performs calculations.',
      '',
      '## Scope',
      '',
      '- Only `src/calc.mjs` and its tests.',
      '',
      '## Approach',
      '',
      'Update `src/calc.mjs` directly.',
      '',
      '## Steps',
      '',
      'About 20 minutes in all.',
      '- [ ] 1. **Fix line 60** in `src/calc.mjs` (about 10 minutes)',
      '  - Read: `src/calc.mjs`',
      '  - Done when: `node --test tests/calc.test.mjs` ends with `0 failed`',
      '- [ ] 2. **Add test** in `tests/calc.test.mjs` (about 10 minutes)',
      '  - Depends on: step 1',
      '  - Done when: `node --test tests/calc.test.mjs` ends with `0 failed`',
      '',
      '## Risks',
      '',
      'None.',
      '',
      '## Checks',
      '',
      '- `node --test tests/calc.test.mjs` ends with `0 failed`.',
      '',
      '## Open questions',
      '',
      'None.',
      '',
    ].join('\n')
    const out = run(root, ['save', '--no-open', LAYOUT], md)
    return /^Saved plan: (.+)$/m.exec(out)[1]
  }

  const logsDir = mkdtempSync(join(tmpdir(), 'workdesk-stuck-logs-'))
  t.after(() => rmSync(logsDir, { recursive: true, force: true }))

  return { root, git, run, runRaw, put, baseline, savePlan, logsDir }
}

test('stuck-packet builds a <=48 KB private packet for an unticked step with diff, untracked files, redacted log, and +-40 slices', t => {
  const { root, put, savePlan, run, logsDir } = fixture(t)
  const planFile = savePlan()

  // Modify tracked file and create an untracked test file (never requires git stash create)
  const updated = readFileSync(join(root, 'src/calc.mjs'), 'utf8').replace('line60 = 60', 'line60 = 999')
  put('src/calc.mjs', updated)
  put('tests/calc.test.mjs', 'import assert from "node:assert/strict"\nassert.equal(1, 2)\n')

  const logPath = join(logsDir, 'fail.log')
  const rawLog = [
    '\u001b[31mFAIL\u001b[0m tests/calc.test.mjs',
    `Error: boom at ${join(root, 'src/calc.mjs')}:60:14`,
    '  at tests/calc.test.mjs:2:8',
    '  secret api_key="supersecretvalue12345" and ghp_1234567890abcdef1234',
  ].join('\n')
  writeFileSync(logPath, rawLog)

  const out = run(root, [
    'stuck-packet',
    planFile,
    '--step',
    '1',
    '--command',
    'node --test tests/calc.test.mjs',
    '--exit-code',
    '1',
    '--log',
    logPath,
  ])
  const packetPath = /^Packet: (.+)$/m.exec(out)?.[1]
  assert.ok(packetPath, out)
  t.after(() => rmSync(dirname(packetPath), { recursive: true, force: true }))

  assert.equal(lstatSync(packetPath).mode & 0o777, 0o600)
  assert.equal(lstatSync(dirname(packetPath)).mode & 0o777, 0o700)

  const content = readFileSync(packetPath, 'utf8')
  assert.ok(Buffer.byteLength(content, 'utf8') <= 48 * 1024)
  assert.ok(content.split('\n').length <= 1400)

  // Focused step projection
  assert.match(content, /# Stuck diagnostic packet \(Step 1\)/)
  assert.match(content, /Fix line 60/)

  // Diff includes both tracked modification and untracked file
  assert.match(content, /\+export const line60 = 999/)
  assert.match(content, /\+\+\+ b\/tests\/calc\.test\.mjs/)

  // ANSI codes stripped and secrets redacted instead of failing
  assert.doesNotMatch(content, /\u001b\[31m/)
  assert.doesNotMatch(content, /supersecretvalue12345/)
  assert.doesNotMatch(content, /ghp_1234567890abcdef1234/)
  assert.match(content, /\[REDACTED\]/)

  // Auto-sliced +-40 line window around src/calc.mjs:60 with >>> marker on line 60
  assert.match(content, /## src\/calc\.mjs \(lines 20-100\)/)
  assert.match(content, />>>\s+60: export const line60 = 999/)
  assert.match(content, /## tests\/calc\.test\.mjs \(lines 1-/)
})

test('stuck-packet supports --review mode with verifier findings and tsc/Python file:line formats, enforcing 48 KB cap', t => {
  const { root, put, savePlan, run, logsDir } = fixture(t)
  const planFile = savePlan()

  // Write a huge untracked file and huge log to prove hard 48 KB / 1400 line caps hold
  put('src/huge.mjs', Array.from({ length: 2500 }, (_, i) => `export const v${i} = "${'x'.repeat(40)}"`).join('\n') + '\n')
  const logPath = join(logsDir, 'big.log')
  const bigLog = `HEAD_MARKER src/calc.mjs(12,5): error TS2322\n${'noise line\n'.repeat(2000)}TAIL_MARKER File "src/other.mjs", line 1\n`
  writeFileSync(logPath, bigLog)

  const out = run(root, [
    'stuck-packet',
    planFile,
    '--review',
    '--command',
    'npm run typecheck',
    '--exit-code',
    '2',
    '--log',
    logPath,
    '--finding',
    'FAIL\n- review: src/calc.mjs:12 type mismatch on line12',
  ])
  const packetPath = /^Packet: (.+)$/m.exec(out)?.[1]
  assert.ok(packetPath, out)
  t.after(() => rmSync(dirname(packetPath), { recursive: true, force: true }))

  const content = readFileSync(packetPath, 'utf8')
  assert.ok(Buffer.byteLength(content, 'utf8') <= 48 * 1024)
  assert.ok(content.split('\n').length <= 1400)
  assert.match(content, /# Stuck diagnostic packet \(Review\)/)
  assert.match(content, /Verifier \/ review finding:/)
  assert.match(content, /HEAD_MARKER/)
  assert.match(content, /TAIL_MARKER/)
  assert.match(content, />>>\s+12: export const line12 = 12/)
  assert.match(content, />>>\s+1: export const other = true/)
})

test('stuck-packet rejects invalid CLI combinations and never runs git clean filters', t => {
  const { root, git, put, savePlan, run, runRaw } = fixture(t)
  const planFile = savePlan()

  assert.equal(runRaw(root, ['stuck-packet', planFile]).status, 2)
  assert.equal(runRaw(root, ['stuck-packet', planFile, '--step', '1', '--review']).status, 2)
  assert.equal(runRaw(root, ['stuck-packet', planFile, '--step', '0']).status, 2)
  assert.equal(runRaw(root, ['stuck-packet', planFile, '--step', '1', '--exit-code', '999']).status, 2)

  // Configured git clean filter must NOT run
  put('.gitattributes', 'src/calc.mjs filter=stuck-test\n')
  git(root, 'add', '.gitattributes')
  git(root, 'commit', '-qm', 'Add filter attr')
  git(root, 'config', 'filter.stuck-test.clean', 'touch ran-filter; cat')
  put('src/calc.mjs', 'export const changed = 1\n')

  const out = run(root, ['stuck-packet', planFile, '--step', '1'])
  const packetPath = /^Packet: (.+)$/m.exec(out)?.[1]
  assert.ok(packetPath, out)
  t.after(() => rmSync(dirname(packetPath), { recursive: true, force: true }))
  assert.equal(existsSync(join(root, 'ran-filter')), false)
})
