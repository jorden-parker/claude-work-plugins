import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..')
const CLI = join(PLUGIN, 'scripts', 'workdesk.mjs')
const layoutFileOf = kind => join(PLUGIN, 'layouts', `${kind}.json`)
const layoutOf = kind => JSON.parse(readFileSync(layoutFileOf(kind), 'utf8'))

// A document with the headings of its kind, as Workdesk saved it before each document had a home.
const documentOf = (kind, title, { project = 'web', fields = '', sections = {}, isDetailed = true } = {}) => {
  const body = `# ${title}\n\n${layoutOf(kind).sections.map(({ name }) => `## ${name}\n\n${sections[name] ?? 'None.'}\n`).join('\n')}`

  return isDetailed
    ? `---\ntitle: ${JSON.stringify(title)}\nproject: ${project}\nbranch: main\ncommit: abc1234\ncreated: 2026-01-04T09:00:00+0000\ncwd: /gone/${project}\n${fields}---\n\n${body}`
    : body
}

const fixture = t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'workdesk-organise-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = join(root, 'documents')
  const env = { ...process.env, HOME: root, LOCO_HOME: join(root, '.loco'), CLAUDE_WORKDESK_DIR: store, CLAUDE_CONFIG_DIR: join(root, '.claude') }
  delete env.CLAUDE_HANDOFFS_DIR
  const inStore = (...names) => join(store, ...names)
  const put = (path, text) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
    return path
  }
  const run = (...args) => {
    const cwd = join(root, 'web')
    mkdirSync(cwd, { recursive: true })
    return spawnSync(process.execPath, [CLI, ...args], { cwd, env, encoding: 'utf8' })
  }
  const organise = (...args) => {
    const ran = run('organise', ...args)
    assert.equal(ran.status, 0, `${ran.stdout}${ran.stderr}`)
    return ran.stdout
  }
  const apply = (...scope) => {
    const listed = organise(...scope)
    const revision = /--revision ([0-9a-f]{16})$/m.exec(listed)?.[1]
    assert.ok(revision !== undefined, listed)
    return organise('apply', ...scope, '--revision', revision)
  }
  const tree = (dir = store) =>
    readdirSync(dir, { withFileTypes: true })
      .filter(({ name }) => !['.backups', '.layouts', '.changes', '.organise.json', 'layout.json'].includes(name))
      .flatMap(entry => (entry.isDirectory() ? tree(join(dir, entry.name)) : [relative(store, join(dir, entry.name))]))
      .sort()
  // An old folder of a kind had its layout in it.
  const putOld = (kind, folder, id, text) => {
    const kindFolder = kind === 'handoff' ? 'Handoffs' : layoutOf(kind).pluralLabel.replace(/\b[a-z]/g, letter => letter.toUpperCase())
    put(inStore(kindFolder, 'layout.json'), readFileSync(layoutFileOf(kind), 'utf8'))
    return put(inStore(kindFolder, folder, `${id}.md`), text)
  }

  return { root, store, inStore, put, putOld, run, organise, apply, tree }
}
const groupOf = (listed, heading) => new RegExp(`^${heading}[^\\n]*:\\n([\\s\\S]*?)\\n\\n`, 'm').exec(`${listed}\n\n`)?.[1] ?? ''

test('organise lists the old folders without moving, moves them after a backup, and undo puts them back', t => {
  const { inStore, put, putOld, organise, apply, run, tree } = fixture(t)
  const logId = '2026-01-04-090000-first-log'
  const olderId = '2026-01-03-090000-first-log'
  const epicId = '2026-01-01-090000-faster-checkout'
  const oldLog = inStore('Work Logs', 'web', `${logId}.md`)
  const picture = inStore('Work Logs', 'web', logId, 'page.png')
  putOld('log', 'web', olderId, documentOf('log', 'First Log'))
  putOld('log', 'web', logId, documentOf('log', 'First Log', { fields: `replaces: ${olderId}\n`, sections: { Done: `![Page](${picture})` } }))
  put(picture, 'png')
  const brief = put(inStore('Raw', 'faster-checkout', 'brief.docx'), 'brief')
  putOld('epic', 'Workdesk', epicId, documentOf('epic', 'Faster Checkout', { project: 'Workdesk', sections: { Notes: `See [the brief](${brief}).` } }))
  putOld('plan', 'web', '2026-01-05-090000-a-plan', documentOf('plan', 'A Plan', { sections: { Goal: `Read \`${oldLog}\`.` } }))
  const before = tree()
  const textBefore = readFileSync(oldLog, 'utf8')

  const listed = organise()
  assert.deepEqual(tree(), before, 'listing moves nothing')
  assert.match(groupOf(listed, 'Certain'), /log, 1 file: its own details say so\n {4}Work Logs\/web\/ -> Projects\/web\/Work Logs\//)
  assert.match(groupOf(listed, 'Certain'), /log, 1 file: a newer version replaced it\n {4}Work Logs\/web\/ -> Projects\/web\/History\/Work Logs\//)
  assert.equal(run('organise', 'apply', '--revision', '0'.repeat(16)).status, 1)
  assert.deepEqual(tree(), before, 'an old list moves nothing')

  const applied = apply()
  const newLog = inStore('Projects', 'web', 'Work Logs', `${logId}.md`)
  assert.match(applied, /^Backup: .*\.backups/m)
  assert.ok(!applied.includes('no longer lead'), applied)
  assert.deepEqual(tree(), [
    `Epics/faster-checkout/${epicId}.md`,
    'Epics/faster-checkout/Raw/brief.docx',
    'Projects/web/History/Work Logs/2026-01-03-090000-first-log.md',
    'Projects/web/Plans/2026-01-05-090000-a-plan.md',
    `Projects/web/Work Logs/${logId}.md`,
    `Projects/web/Work Logs/${logId}/page.png`,
  ].sort())
  assert.ok(readFileSync(newLog, 'utf8').includes(`(${inStore('Projects', 'web', 'Work Logs', logId, 'page.png')})`))
  assert.ok(readFileSync(inStore('Projects', 'web', 'Plans', '2026-01-05-090000-a-plan.md'), 'utf8').includes(`\`${newLog}\``))
  assert.ok(readFileSync(inStore('Epics', 'faster-checkout', `${epicId}.md`), 'utf8').includes(inStore('Epics', 'faster-checkout', 'Raw', 'brief.docx')))
  assert.equal(organise(), 'Everything is where it belongs.\n')
  assert.ok(run('list', 'log').stdout.startsWith(`log  ${newLog}  `))

  assert.match(organise('undo'), /^Put back 5 files\.\n/)
  assert.deepEqual(tree(), before)
  assert.equal(readFileSync(oldLog, 'utf8'), textBefore)
  assert.equal(run('organise', 'undo').status, 1)
})

test('a handoff in any wrong place is found, named by show, list and tidy, and moved', t => {
  const { inStore, put, putOld, organise, apply, run, tree } = fixture(t)
  const handoff = (title, project) => documentOf('handoff', title, { project })
  putOld('handoff', 'web', '2026-01-01-090000-right-old-folder', handoff('Right'))
  putOld('plan', 'web', '2026-01-01-090000-a-plan', documentOf('plan', 'A Plan'))
  const misplaced = [
    putOld('handoff', '.', '2026-01-02-090000-no-folder', handoff('No Folder')),
    putOld('handoff', 'web/sub', '2026-01-03-090000-too-deep', handoff('Too Deep')),
    put(inStore('Raw', '2026-01-04-090000-in-raw.md'), handoff('In Raw')),
    put(inStore('2026-01-05-090000-in-root.md'), handoff('In Root')),
    putOld('handoff', 'api', '2026-01-06-090000-other-project', handoff('Other Project')),
    put(inStore('Plans', 'web', '2026-01-07-090000-in-plans.md'), handoff('In Plans')),
  ]

  const listed = run('list').stdout
  const [documents, wrongPlace] = listed.split('In the wrong place, which /workdesk:organise corrects:\n')
  misplaced.forEach(path => {
    assert.ok(documents.includes(`handoff  ${path}  `), `${path} is listed for its own project`)
    assert.ok(wrongPlace.includes(`  ${path}\n`), path)
  })
  assert.ok(!wrongPlace.includes('right-old-folder'), 'an old folder is not a wrong place')
  assert.ok(!run('list', '--fast').stdout.includes('In the wrong place'))
  assert.match(run('show', 'handoff', 'in-plans').stdout, /^File: .*\nMisplaced: this belongs at .*\/Projects\/web\/Handoffs\/2026-01-07-090000-in-plans\.md\./)
  assert.ok(!run('show', 'handoff', 'right-old-folder').stdout.includes('Misplaced:'))
  assert.ok(run('tidy').stdout.includes(`  ${misplaced[0]}\n`))

  assert.match(groupOf(organise('handoffs'), 'Assumed'), /it is a saved document among the raw ones/)
  apply('handoffs')
  assert.deepEqual(
    tree().filter(path => !path.includes('Plans')),
    ['2026-01-01-090000-right-old-folder', '2026-01-02-090000-no-folder', '2026-01-03-090000-too-deep', '2026-01-04-090000-in-raw', '2026-01-05-090000-in-root', '2026-01-06-090000-other-project', '2026-01-07-090000-in-plans'].map(id => `Projects/web/Handoffs/${id}.md`),
  )
  assert.deepEqual(tree().filter(path => path.includes('Plans')), ['Plans/web/2026-01-01-090000-a-plan.md'], 'another kind stays')
})

test('a file without details is a question until clues agree or the user says where it belongs', t => {
  const { root, inStore, put, putOld, organise, apply, run, tree } = fixture(t)
  putOld('log', 'web', '2026-01-01-090000-a-log', documentOf('log', 'A Log'))
  const loose = put(inStore('Loose', 'renamed by hand.md'), documentOf('log', 'Renamed by Hand', { isDetailed: false }))
  const note = put(inStore('note.md'), 'Buy milk.')
  const raw = put(inStore('meeting.md'), 'What was said.')
  const known = put(inStore('2026-01-03-090000-known-log.md'), documentOf('log', 'Known Log', { isDetailed: false }))
  put(join(root, '.claude', 'projects', 'x', 's.jsonl'), '"Page: http://127.0.0.1:4747/doc/log/api/2026-01-03-090000-known-log"')

  const listed = organise()
  assert.match(groupOf(listed, 'Questions'), /renamed by hand\.md/)
  assert.match(groupOf(listed, 'Questions'), /note\.md/)
  assert.match(groupOf(listed, 'Assumed'), /from its headings and the session that saved it\n[\s\S]*Projects\/api\/Work Logs\//)
  assert.ok(run('list').stdout.includes(`Unsorted, because they do not say what they are. /workdesk:organise sorts them:\n`))

  assert.equal(run('organise', 'set', loose, 'nowhere').status, 1)
  assert.equal(run('organise', 'set', inStore('gone.md'), 'project:web').status, 1)
  organise('set', loose, 'project:web')
  organise('set', note, 'ignore')
  organise('set', raw, 'raw')
  assert.equal(groupOf(organise(), 'Questions'), '')
  assert.ok(!run('list').stdout.includes(note), 'an ignored file is not unsorted')

  apply()
  assert.ok(existsSync(note) && existsSync(inStore('Raw', 'meeting.md')) && !existsSync(known))
  const [moved] = tree().filter(path => path.endsWith('-renamed-by-hand.md'))
  assert.match(moved, /^Projects\/web\/Work Logs\/\d{4}-\d{2}-\d{2}-\d{6}-renamed-by-hand\.md$/)
  assert.match(readFileSync(inStore(moved), 'utf8'), /^---\n[\s\S]*title: "Renamed by Hand"[\s\S]*project: web/)
  assert.ok(run('list', 'log').stdout.includes('Renamed by Hand'))
  assert.equal(organise(), 'Everything is where it belongs.\n')
})

test('a saved document that the user calls raw goes to the raw folder with its pictures, and stays there', t => {
  const { inStore, put, putOld, organise, apply, run, tree } = fixture(t)
  const id = '2026-01-01-090000-a-log'
  const path = putOld('log', 'web', id, documentOf('log', 'A Log'))
  put(inStore('Work Logs', 'web', id, 'page.png'), 'png')
  const before = tree()

  organise('set', path, 'raw')
  apply()
  assert.deepEqual(tree(), [`Raw/${id}.md`, `Raw/${id}/page.png`])
  assert.equal(organise(), 'Everything is where it belongs.\n')
  assert.ok(!run('list').stdout.includes(id))

  organise('undo')
  assert.deepEqual(tree(), before)
})

test('a repository on an epic is a question, and naming each other is an assumption', t => {
  const { inStore, putOld, organise, apply, run } = fixture(t)
  const epicId = '2026-01-01-090000-faster-checkout'
  const named = '2026-01-02-090000-named'
  const other = '2026-01-03-090000-other'
  putOld('epic', 'Workdesk', epicId, documentOf('epic', 'Faster Checkout', { project: 'Workdesk', sections: { Repositories: '- `web`: the shop.', Documents: `- #log:${named}: the work.` } }))
  putOld('log', 'web', named, documentOf('log', 'Named'))
  putOld('log', 'web', other, documentOf('log', 'Other'))

  const listed = organise()
  assert.match(groupOf(listed, 'Assumed'), new RegExp(`Epics/faster-checkout/Work Logs/\\n {6}${named}`))
  assert.match(groupOf(listed, 'Questions'), new RegExp(`1 document of web, a repository of #epic:${epicId} {2}Faster Checkout: which of them are part of it\\?\\n.*${other}`))

  organise('asked', `#epic:${epicId}`, 'web')
  assert.equal(groupOf(organise(), 'Questions'), '')
  apply()
  assert.match(readFileSync(inStore('Epics', 'faster-checkout', 'Work Logs', `${named}.md`), 'utf8'), new RegExp(`^belongs_to: epic:${epicId}$`, 'm'))
  assert.ok(existsSync(inStore('Projects', 'web', 'Work Logs', `${other}.md`)))
  assert.ok(run('show', 'log', named).stdout.includes(`Belongs to: #epic:${epicId}`))
})

test('files in another folder are copied in, and the originals stay after an undo too', t => {
  const { root, inStore, put, organise, apply, run, tree } = fixture(t)
  const id = '2026-01-02-090000-in-downloads'
  const downloads = join(root, 'Downloads')
  const original = put(join(downloads, 'deep', `${id}.md`), documentOf('handoff', 'In Downloads'))
  put(join(downloads, 'deep', id, 'page.png'), 'png')
  put(join(downloads, 'README.md'), '# Something else')
  const text = readFileSync(original, 'utf8')

  const listed = organise(downloads)
  assert.match(listed, /copy ~\/Downloads\/deep\/ -> Projects\/web\/Handoffs\//)
  assert.ok(!listed.includes('README'), 'a file that has nothing to do with Workdesk is not mentioned')
  apply(downloads)
  assert.deepEqual(tree(), [`Projects/web/Handoffs/${id}.md`, `Projects/web/Handoffs/${id}/page.png`])
  assert.equal(readFileSync(original, 'utf8'), text)

  organise('undo')
  assert.deepEqual(tree(), [])
  assert.equal(readFileSync(original, 'utf8'), text)
  assert.equal(run('organise', inStore('Projects')).status, 2)
})

test('two files with one id are never written over', t => {
  const { inStore, put, putOld, organise, apply } = fixture(t)
  const id = '2026-01-02-090000-twice'
  const first = putOld('log', 'web', id, documentOf('log', 'Twice'))
  const second = putOld('log', 'web/sub', id, documentOf('log', 'Twice, but Changed'))
  const date = statSync(first).mtimeMs

  assert.match(groupOf(organise(), 'Left alone'), /another text with the same id/)
  apply()
  assert.ok(existsSync(second))
  const moved = inStore('Projects', 'web', 'Work Logs', `${id}.md`)
  const text = readFileSync(moved, 'utf8')
  assert.ok(Math.abs(statSync(moved).mtimeMs - date) < 1, 'a move is no change')

  put(first, documentOf('log', 'Twice Again'))
  assert.match(groupOf(organise(), 'Left alone'), /another text with the same id/)
  assert.equal(readFileSync(moved, 'utf8'), text)
})

test('organise refuses arguments that make no sense', t => {
  const { run, root } = fixture(t)
  for (const args of [['apply'], ['--certain'], ['undo', 'x'], ['set', 'x'], ['asked', 'x'], ['a', 'b'], [join(root, 'nowhere')]]) {
    assert.equal(run('organise', ...args).status, 2, args.join(' '))
  }
})

test('the organise skill asks before it moves, and the other skills and commands name it', () => {
  const skillOf = name => readFileSync(join(PLUGIN, 'skills', name, 'SKILL.md'), 'utf8')
  const skill = skillOf('organise')

  assert.ok(skill.includes('**Move nothing before the user has answered this question about this list.**'))
  assert.ok(skill.includes('Never guess the project from the repository this session is in.'))
  assert.ok(!/allowed-tools:.*organise (?:apply|undo|\*)/.test(skill), 'moving files asks for permission')
  for (const place of ['project:<repository>', 'personal', 'raw', 'leave', 'ignore']) {
    assert.ok(skill.includes(`\`${place}\``), place)
  }
  assert.ok(skillOf('pickup').includes('`Misplaced:`'))
  assert.ok(skillOf('tidy').includes('/workdesk:organise'))
})

test('a document written by hand in the folder its skill names is found, and is in its place', t => {
  const { store, put, run } = fixture(t)
  const paths = ['handoff', 'plan', 'log', 'context', 'doc', 'goals', 'voice', 'epic', 'tool'].map(kind => {
    const skill = readFileSync(join(PLUGIN, 'skills', kind, 'SKILL.md'), 'utf8')
    const folder = /`~\/Documents\/Workdesk\/([^`]*?)\/<YYYY-MM-DD>-/.exec(skill)[1].replace('<project>', 'web').replace('<name-in-lower-case-with-dashes>', 'by-hand')

    return put(join(store, folder, '2026-01-01-090000-by-hand.md'), documentOf(kind, 'By Hand', { isDetailed: false }))
  })
  const listed = run('list').stdout

  paths.forEach(path => assert.ok(listed.includes(`  ${path}  By Hand`), `${path}\n${listed}`))
  assert.ok(!listed.includes('Unsorted') && !listed.includes('In the wrong place'), listed)
})
