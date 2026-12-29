import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..')
const CLI = join(PLUGIN, 'scripts', 'workdesk.mjs')
const layoutOf = kind => join(PLUGIN, 'layouts', `${kind}.json`)
const KINDS_THAT_BELONG = ['handoff', 'plan', 'log', 'ticket', 'review', 'pr-guide', 'doc', 'context', 'draft']

const epicNamed = (title, ...repositories) => `# ${title}

## Epic link

None.

## Goal

Make it better.

## Background

None.

## Repositories

${repositories.map(name => `- \`${name}\`: takes part.`).join('\n')}

## Documents

None.

## Notes

None.

## Open questions

None.
`
const logNamed = (title, references = 'None.') => `# ${title}

## Summary

It works.

## Done

- The work.

## To do

- [ ] 1. Deploy it.

## Decisions

None.

## Blockers and open questions

None.

## References

${references}
`

const fixture = t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'workdesk-owners-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const env = { ...process.env, HOME: root, CLAUDE_WORKDESK_DIR: join(root, 'documents'), CLAUDE_CONFIG_DIR: join(root, '.claude') }
  delete env.CLAUDE_HANDOFFS_DIR
  const run = (repository, args, input = '') => {
    const cwd = join(root, repository)
    mkdirSync(cwd, { recursive: true })
    return spawnSync(process.execPath, [CLI, ...args], { cwd, env, input, encoding: 'utf8' })
  }
  const save = (repository, kind, text, ...options) => {
    const saved = run(repository, ['save', '--no-open', ...options, layoutOf(kind)], text)
    assert.equal(saved.status, 0, saved.stderr)
    const path = /^Saved \S+: (.+)$/m.exec(saved.stdout)[1]
    return { path, id: path.split('/').at(-1).replace(/\.md$/, ''), stdout: saved.stdout }
  }
  return { run, save }
}
const ownerIn = path => /^belongs_to: (.*)$/m.exec(readFileSync(path, 'utf8'))?.[1]

test('a document belongs to an epic only when the save says so, and what replaces it belongs there too', t => {
  const { run, save } = fixture(t)
  const epic = save('web', 'epic', epicNamed('Faster Checkout', 'web', 'api'))
  const reference = `epic:${epic.id}`

  assert.equal(ownerIn(save('web', 'log', logNamed('Other work')).path), undefined, 'the repository alone decides nothing')

  const log = save('web', 'log', logNamed('Checkout work'), '--for', `#${reference}`)
  assert.equal(ownerIn(log.path), reference)
  assert.ok(log.stdout.includes(`Belongs to: #${reference}  Faster Checkout\n`))
  assert.ok(run('web', ['show', 'log', log.id]).stdout.includes(`Belongs to: #${reference}  Faster Checkout\n`))

  assert.equal(ownerIn(save('web', 'log', logNamed('Checkout again'), '--replaces', log.id).path), reference)
  assert.equal(ownerIn(save('web', 'log', logNamed('By title'), '--for', 'faster checkout').path), reference)
  assert.equal(run('web', ['save', '--no-open', '--for', 'nothing-like-it', layoutOf('log')], logNamed('A')).status, 1)
  assert.equal(run('web', ['save', '--no-open', '--for', reference, layoutOf('epic')], epicNamed('Inner', 'web')).status, 2)
})

test('documents of an epic from another repository are listed apart and never picked', t => {
  const { run, save } = fixture(t)
  const epic = save('web', 'epic', epicNamed('Faster Checkout', 'web', 'api'))
  const own = save('api', 'log', logNamed('Own work'))
  const other = save('web', 'log', logNamed('Checkout work'), '--for', `epic:${epic.id}`)
  const unrelated = save('web', 'log', logNamed('Unrelated work'))

  const listed = run('api', ['list', 'log']).stdout
  const [before, after] = listed.split('From other repositories of an epic or tool that lists this one:\n')
  assert.ok(before.includes(own.path) && !before.includes(other.path))
  assert.ok(after.includes(other.path) && !listed.includes(unrelated.path))
  assert.ok(run('api', ['show', 'log']).stdout.includes(own.path))
  assert.ok(run('api', ['show', 'log', other.id]).stdout.includes(other.path))
  assert.ok(!run('elsewhere', ['list', 'log']).stdout.includes(other.path))

  const ofEpic = run('elsewhere', ['list', '--for', 'Faster Checkout']).stdout
  assert.ok(ofEpic.includes(other.path) && !ofEpic.includes(own.path))
})

test('assign changes the owner, a newer epic takes over, and a named document is only a suggestion', t => {
  const { run, save } = fixture(t)
  const epic = save('web', 'epic', epicNamed('Faster Checkout', 'web'))
  const log = save('web', 'log', logNamed('Checkout work'))
  assert.equal(run('elsewhere', ['assign', 'log', log.id, epic.id]).status, 0)
  const ownedPath = log.path.replace('/Personal/', '/Epics/faster-checkout/')
  assert.equal(ownerIn(ownedPath), `epic:${epic.id}`)
  assert.ok(!existsSync(log.path), 'it moved to the folder of its epic')

  const newer = save('web', 'epic', epicNamed('Quicker Checkout', 'web'), '--replaces', epic.id)
  assert.ok(run('web', ['show', 'log', log.id]).stdout.includes(`Belongs to: #epic:${newer.id}  Quicker Checkout\n`))

  const hinted = save('web', 'log', logNamed('Follow-up', `- #log:${log.id}`))
  assert.equal(ownerIn(hinted.path), undefined)
  assert.ok(hinted.stdout.includes(`run: workdesk assign log ${hinted.id} epic:${newer.id}\n`), hinted.stdout)

  assert.equal(run('web', ['assign', 'log', log.id, 'none']).status, 0)
  assert.ok(!existsSync(ownedPath))
  assert.equal(ownerIn(log.path), undefined)
  assert.equal(run('web', ['assign', 'epic', newer.id, 'none']).status, 2)
})

test('every kind that can belong to an epic or a tool holds the same rule, and no other does', () => {
  const ruleOf = kind =>
    /### Where the document belongs\n[\s\S]*?(?=\n### Names, spelling and grammar\n)/.exec(
      readFileSync(join(PLUGIN, 'skills', kind, 'SKILL.md'), 'utf8'),
    )?.[0]
  const canBelong = kind => {
    const layout = JSON.parse(readFileSync(layoutOf(kind), 'utf8'))
    return layout.isPersonal !== true && layout.hasRawFolder !== true
  }

  for (const kind of [...KINDS_THAT_BELONG, 'epic', 'tool', 'day', 'goals', 'progress', 'voice']) {
    assert.equal(canBelong(kind), KINDS_THAT_BELONG.includes(kind), kind)
    assert.equal(ruleOf(kind), canBelong(kind) ? ruleOf('plan') : undefined, kind)
  }
  assert.ok(ruleOf('plan').includes('only a hint'))
})
