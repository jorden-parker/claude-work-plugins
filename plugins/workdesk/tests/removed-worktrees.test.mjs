import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..')
const CLI = join(PLUGIN, 'scripts', 'workdesk.mjs')
const PLAN = join(PLUGIN, 'layouts', 'plan.json')
const LESSON = JSON.stringify({ why: 'The null case was missing.', lesson: 'State the null case.' })

const planThatReads = (path = 'src/a.mjs') => `# Improve Null Handling

## Goal

Handle null values.

## Background

None.

## Scope

Null values only.

## Approach

Keep the contract.

## Steps

- [ ] 1. Handle null values (about 10 minutes)
  - Read: \`${path}\`
  - Done when: the null check passes.

## Risks

None.

## Checks

The null check passes.

## Open questions

None.
`

const fixture = t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'workdesk-removed-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = join(root, 'home')
  mkdirSync(home)
  const env = {
    ...process.env,
    HOME: home,
    CLAUDE_WORKDESK_DIR: join(root, 'documents'),
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  }
  delete env.CLAUDE_HANDOFFS_DIR
  const git = (cwd, ...args) => {
    const ran = spawnSync('git', ['-C', cwd, ...args], { env, encoding: 'utf8' })
    assert.equal(ran.status, 0, ran.stderr)
    return ran.stdout.trim()
  }
  const run = (cwd, args, input = '') => spawnSync(process.execPath, [CLI, ...args], { cwd, env, input, encoding: 'utf8' })
  // The shell stands in the folder while it is removed, as a session does.
  const runAfterRemoving = (cwd, args, input = '') =>
    spawnSync(
      '/bin/sh',
      ['-c', 'cd "$1" && rm -rf "$1" && shift && exec "$@"', 'sh', cwd, process.execPath, CLI, ...args],
      { cwd: root, env, input, encoding: 'utf8' },
    )
  const save = (cwd, extra = [], text = planThatReads()) => {
    const saved = run(cwd, ['save', '--no-open', ...extra, PLAN], text)
    assert.equal(saved.status, 0, saved.stderr)
    return /^Saved plan: (.+)$/m.exec(saved.stdout)[1]
  }
  const repository = join(root, 'acme')
  mkdirSync(join(repository, 'src'), { recursive: true })
  git(repository, 'init', '-qb', 'main')
  writeFileSync(join(repository, 'src', 'a.mjs'), 'export const a = 1\n')
  git(repository, 'add', '.')
  git(repository, 'commit', '-qm', 'Initial')

  return { root, home, env, git, run, runAfterRemoving, save, repository }
}

const fieldOf = (path, name) => new RegExp(`^${name}: (.*)$`, 'm').exec(readFileSync(path, 'utf8'))?.[1]
const idOf = path => path.split('/').at(-1).replace(/\.md$/, '')

test('commands work from a removed worktree inside, beside and in a .bare repository', t => {
  const { root, git, runAfterRemoving, save, repository } = fixture(t)
  const bare = join(root, 'bare-acme')
  mkdirSync(bare)
  git(bare, 'clone', '-q', '--bare', repository, '.bare')

  for (const [owner, worktree, branch] of [
    [repository, join(repository, '.claude', 'worktrees', 'inside'), 'inside'],
    [repository, join(root, 'acme-login'), 'beside'],
    [join(bare, '.bare'), join(bare, 'feature'), 'in-bare'],
  ]) {
    git(owner, 'worktree', 'add', '-q', '-b', branch, worktree)
    const saved = save(worktree)

    for (const args of [['tidy'], ['list'], ['raw'], ['show', 'plan', idOf(saved)], ['check', '--no-open', PLAN, saved]]) {
      const ran = runAfterRemoving(worktree, args)
      assert.equal(ran.status, 0, `${branch} ${args[0]}: ${ran.stderr}`)
      git(owner, 'worktree', 'prune')
      git(owner, 'worktree', 'add', '-q', worktree, branch)
    }
    const listed = runAfterRemoving(worktree, ['list', 'plan'])
    assert.ok(listed.stdout.includes(saved), branch)
  }
})

test('a removed folder that nothing is known about stops only the commands that need a project', t => {
  const { root, git, runAfterRemoving, repository } = fixture(t)
  const worktree = join(root, 'acme-unknown')
  const again = () => {
    git(repository, 'worktree', 'prune')
    git(repository, 'worktree', 'add', '-q', '--detach', worktree)
  }

  again()
  assert.equal(runAfterRemoving(worktree, ['tidy']).status, 0)
  again()
  assert.equal(runAfterRemoving(worktree, ['list', '--all']).status, 0)
  again()
  const listed = runAfterRemoving(worktree, ['list'])
  assert.equal(listed.status, 1)
  assert.equal(listed.stderr.trim().split('\n').length, 1)
  assert.match(listed.stderr, /acme-unknown was removed/)
  again()
  const saved = runAfterRemoving(worktree, ['save', '--no-open', '--in', repository, PLAN], planThatReads())
  assert.equal(saved.status, 0, saved.stderr)
  assert.equal(fieldOf(/^Saved plan: (.+)$/m.exec(saved.stdout)[1], 'branch'), 'main')
})

test('a home folder that is a repository does not claim a removed folder', t => {
  const { home, git, runAfterRemoving } = fixture(t)
  git(home, 'init', '-qb', 'main')
  const folder = join(home, 'gone')
  mkdirSync(folder)

  assert.match(runAfterRemoving(folder, ['list']).stderr, /was removed, and no saved document says/)
})

test('a save from a removed worktree does not record the branch of the main folder', t => {
  const { git, runAfterRemoving, repository } = fixture(t)
  const worktree = join(repository, '.claude', 'worktrees', 'gone')
  git(repository, 'worktree', 'add', '-q', '-b', 'gone', worktree)
  const saved = runAfterRemoving(worktree, ['save', '--no-open', PLAN], planThatReads())
  assert.equal(saved.status, 0, saved.stderr)
  const path = /^Saved plan: (.+)$/m.exec(saved.stdout)[1]

  assert.match(path, /\/Projects\/acme\/Plans\//)
  assert.equal(fieldOf(path, 'branch'), 'unknown')
  assert.equal(fieldOf(path, 'commit'), 'unknown')
  assert.equal(fieldOf(path, 'cwd'), worktree)
  assert.equal(fieldOf(path, 'main_folder'), repository)
})

test('--keep-checkout keeps where a document was saved, and finds its files on the branch or the commit', t => {
  const { root, git, run, save, repository } = fixture(t)
  const worktree = join(root, 'acme-login')
  git(repository, 'worktree', 'add', '-q', '-b', 'login', worktree)
  writeFileSync(join(worktree, 'src', 'only-here.mjs'), '')
  git(worktree, 'add', '.')
  git(worktree, 'commit', '-qm', 'Only here')
  const text = planThatReads('src/only-here.mjs')
  const first = save(worktree, [], text)
  git(repository, 'worktree', 'remove', worktree)

  const plain = run(repository, ['save', '--no-open', '--replaces', idOf(first), PLAN], text)
  assert.equal(plain.status, 1)
  assert.match(plain.stderr, /which is not there/)

  const second = save(repository, ['--replaces', idOf(first), '--keep-checkout'], text)
  const earlier = first.replace('/Plans/', '/History/Plans/')
  for (const name of ['branch', 'commit', 'cwd', 'repo', 'main_folder']) {
    assert.equal(fieldOf(second, name), fieldOf(earlier, name), name)
  }
  assert.equal(fieldOf(second, 'replaces'), idOf(first))

  git(repository, 'branch', '-qD', 'login')
  assert.doesNotMatch(run(repository, ['check', '--no-open', PLAN, second]).stdout, /Not checked/)

  // With the branch and the commit gone, nothing can say whether the file was there.
  writeFileSync(second, readFileSync(second, 'utf8').replace(/^commit: .*$/m, 'commit: 0123456'))
  const unchecked = run(repository, ['check', '--no-open', PLAN, second])
  assert.equal(unchecked.status, 0, unchecked.stderr)
  assert.match(unchecked.stdout, /^Not checked: step 1 .*only-here\.mjs/m)

  // A file that the branch itself no longer has is still a mistake.
  const onMain = save(repository)
  git(repository, 'rm', '-q', 'src/a.mjs')
  git(repository, 'commit', '-qm', 'Remove it')
  assert.match(run(repository, ['check', '--no-open', PLAN, onMain]).stderr, /which is not there/)

  assert.equal(run(repository, ['save', '--no-open', '--keep-checkout', PLAN], text).status, 2)
})

test('build lessons and build packets accept a plan whose worktree was removed, and no plan of another repository', t => {
  const { root, git, run, save, repository } = fixture(t)
  const worktree = join(root, 'acme-login')
  git(repository, 'worktree', 'add', '-q', '-b', 'login', worktree)
  const plan = save(worktree)
  git(repository, 'worktree', 'remove', worktree)
  assert.equal(existsSync(worktree), false)

  const recorded = run(repository, ['build-lessons', 'record', plan, '1', 'haiku', 'sonnet'], LESSON)
  assert.equal(recorded.status, 0, recorded.stderr)
  assert.match(run(repository, ['build-lessons', plan]).stdout, /State the null case/)

  const baseline = git(repository, 'rev-parse', 'HEAD')
  const revision = /^Revision: (\S+)$/m.exec(run(repository, ['show', 'plan', idOf(plan)]).stdout)?.[1]
  const packet = run(repository, ['build-packet', plan, '--revision', revision ?? 'none', '--baseline', baseline, '--fingerprint'])
  assert.doesNotMatch(packet.stdout + packet.stderr, /no matching repository worktree|collected safely/)

  const other = join(root, 'other', 'acme')
  mkdirSync(other, { recursive: true })
  git(other, 'init', '-qb', 'main')
  assert.notEqual(run(other, ['build-lessons', plan]).status, 0)
})
