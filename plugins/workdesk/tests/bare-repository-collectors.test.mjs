import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const WORKDESK_SCRIPT = join(PLUGIN_DIR, 'scripts', 'workdesk.mjs')

test('collect-day counts each commit once across a bare repository and its worktrees', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'workdesk-bare-collectors-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const project = join(root, 'internal-tools')
  const bare = join(project, '.bare')
  const main = join(project, 'main')
  const feature = join(project, 'feature checkout')
  const detached = join(project, 'detached')
  const unrelated = join(root, 'unrelated-repo')
  const seed = join(root, 'seed')
  const workdeskDir = join(root, 'workdesk')
  const homeDir = join(root, 'home')
  const day = '2026-11-23'
  const email = 'developer@example.invalid'

  for (const dir of [project, seed, unrelated, workdeskDir, homeDir]) {
    mkdirSync(dir, { recursive: true })
  }

  const env = {
    ...process.env,
    HOME: homeDir,
    CLAUDE_WORKDESK_DIR: workdeskDir,
    CLAUDE_HANDOFFS_DIR: join(root, 'handoffs'),
    WORKDESK_NO_GH: '1',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Example Developer',
    GIT_AUTHOR_EMAIL: email,
    GIT_COMMITTER_NAME: 'Example Developer',
    GIT_COMMITTER_EMAIL: email,
    GIT_AUTHOR_DATE: day + 'T12:00:00Z',
    GIT_COMMITTER_DATE: day + 'T12:00:00Z',
    TZ: 'UTC',
  }

  const git = (cwd, ...args) => {
    const result = spawnSync('git', ['-C', cwd, ...args], { env, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
  }

  git(seed, 'init', '--initial-branch=main')
  git(seed, 'commit', '--allow-empty', '-m', 'Initial implementation')
  git(project, 'clone', '--bare', seed, bare)
  writeFileSync(join(project, '.git'), 'gitdir: .bare\n')
  git(project, 'config', 'user.email', email)
  git(project, 'worktree', 'add', main, 'main')
  git(project, 'worktree', 'add', '-b', 'feature', feature, 'main')
  git(project, 'worktree', 'add', '--detach', detached, 'main')
  git(main, 'commit', '--allow-empty', '-m', 'Main checkout change')
  git(main, 'commit', '--allow-empty', '--author=Other Developer <otherdeveloper@example.invalid>', '-m', 'Other author change')
  git(feature, 'commit', '--allow-empty', '-m', 'Feature checkout change')
  git(detached, 'commit', '--allow-empty', '-m', 'Detached checkout change')
  git(unrelated, 'init', '--initial-branch=main')
  git(unrelated, 'config', 'user.email', email)
  git(unrelated, 'commit', '--allow-empty', '-m', 'Unrelated repository change')

  const logsDir = join(workdeskDir, 'Work Logs')
  mkdirSync(logsDir, { recursive: true })
  writeFileSync(join(logsDir, 'layout.json'), readFileSync(join(PLUGIN_DIR, 'layouts', 'log.json')))

  const savedLog = (cwd, folder, time) => {
    const docDir = join(logsDir, folder)
    mkdirSync(docDir, { recursive: true })
    writeFileSync(join(docDir, `${day}-${time}-work.md`), [
      '---',
      'title: "Development Work"',
      `project: ${folder}`,
      'branch: none',
      'commit: none',
      `created: ${day}T10:00:00Z`,
      `cwd: ${cwd}`,
      '---',
      '',
      '# Development Work',
      '',
      '## Summary',
      '',
      'Project work.',
      '',
    ].join('\n'))
  }

  savedLog(main, 'internal-tools', '090100')
  savedLog(feature, 'internal-tools', '090200')
  savedLog(detached, 'internal-tools', '090300')
  savedLog(unrelated, 'unrelated-repo', '090400')

  const verifyCollection = cwd => {
    const result = spawnSync(process.execPath, [WORKDESK_SCRIPT, 'collect-day', day], {
      cwd, env, encoding: 'utf8',
    })
    assert.equal(result.status, 0, result.stderr)
    const commits = result.stdout.match(/\n## Git commits\n\n([\s\S]*?)(?:\n\n##|$)/)?.[1]
    assert.ok(commits, result.stdout)
    assert.equal(commits.split('\n').filter(line => line.startsWith('- [internal-tools]')).length, 4, commits)
    assert.equal(commits.split('\n').filter(line => line.startsWith('- [unrelated-repo]')).length, 1, commits)
    assert.ok(!commits.includes('Other author change'), commits)
    for (const subject of ['Initial implementation', 'Main checkout change', 'Feature checkout change', 'Detached checkout change', 'Unrelated repository change']) {
      assert.equal(commits.split('\n').filter(line => line.endsWith(subject)).length, 1, commits)
    }
  }

  for (const cwd of [project, bare, main, feature, detached]) {
    verifyCollection(cwd)
  }

  rmSync(join(project, '.git'))
  verifyCollection(project)
})
