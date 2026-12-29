import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { get } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const WORKDESK_SCRIPT = join(PLUGIN_DIR, 'scripts', 'workdesk.mjs')
const KINDS = ['handoff', 'log', 'plan', 'ticket', 'review', 'pr-guide', 'day', 'goals', 'progress', 'epic', 'tool', 'doc', 'context', 'voice', 'draft']
const LAYOUT_FILES = Object.fromEntries(KINDS.map(kind => [kind, join(PLUGIN_DIR, 'layouts', `${kind}.json`)]))
const SKILL_FILES = Object.fromEntries(KINDS.map(kind => [kind, join(PLUGIN_DIR, 'skills', kind, 'SKILL.md')]))
const PICKUP_SKILL_FILE = join(PLUGIN_DIR, 'skills', 'pickup', 'SKILL.md')
const PLUGIN_VERSION = JSON.parse(
  readFileSync(join(PLUGIN_DIR, '.claude-plugin', 'plugin.json'), 'utf8'),
).version
const DOCUMENT_ID_PATTERN = /^\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+$/

const VALID_PLAN = `# Move sign-in to the gateway

## Goal

Sign-in runs in the gateway so every service shares one session check.

## Background

- \`src/auth.ts\` checks sessions today.

## Scope

- In: the session check.
- Out: the login page.

## Approach

Move the check behind the gateway's middleware.

## Steps

- [ ] Add the middleware. Done when \`npm test\` passes. About 30 minutes.
- [ ] Remove the old check. About 10 minutes.
  - Done when: \`npm test\` passes.

## Risks

None.

## Checks

- \`npm test\` passes.

## Open questions

None.
`

const VALID_LOG = `# Fixed the reset email queue

## Summary

The reset email was sent to a queue nobody read. It now goes to the mail queue.

## Done

- Renamed the queue in \`src/mail.ts\`: \`npm test\` passed.

## To do

- [ ] Deploy to staging.

## Decisions

None.

## Blockers and open questions

None.

## References

- https://example.com/pull/12
`

const VALID_TICKET = `# Reset password email is never sent

## Story type

bug

## Description

Asking for a reset shows a success message, but **no email** arrives.

### Steps to reproduce

1. Open \`/login\` and choose Forgot password.

## Team

None.

## Workflow state

None.

## Epic

None.

## Iteration

None.

## Estimate

2

## Owners

None.

## Requester

None.

## Followers

None.

## Labels

- backend
- email

## Custom fields

None.

## Due date

None.

## Tasks

- [ ] Reproduce with a test
- [ ] Fix the queue name

## Story links

None.

## External links

- https://example.com/logs/123
`

let sandbox

const runGit = (cwd, ...gitArguments) =>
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
      ...gitArguments,
    ],
    { cwd, encoding: 'utf8' },
  )

const createRepository = repositoryDir => {
  mkdirSync(repositoryDir, { recursive: true })
  runGit(repositoryDir, 'init', '-q', '-b', 'main')
  runGit(repositoryDir, 'commit', '-q', '--allow-empty', '-m', 'initial')
}

beforeEach(() => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'workdesk-')))
  const repositoryDir = join(dir, 'acme-api')
  createRepository(repositoryDir)
  mkdirSync(join(dir, 'home'))
  sandbox = {
    dir,
    repositoryDir,
    storeDir: join(dir, 'store'),
    handoffsDir: join(dir, 'handoffs'),
    env: {
      ...process.env,
      HOME: join(dir, 'home'),
      CLAUDE_CONFIG_DIR: join(dir, 'home', '.claude'),
      CLAUDE_WORKDESK_DIR: join(dir, 'store'),
      CLAUDE_HANDOFFS_DIR: join(dir, 'handoffs'),
      WORKDESK_PORT: '4999',
      WORKDESK_BROWSER: 'true',
    },
  }
})

afterEach(() => {
  rmSync(sandbox.dir, { recursive: true, force: true })
})

const runWorkdesk = (
  commandArguments,
  { input = '', cwd = sandbox.repositoryDir, env = sandbox.env, script = WORKDESK_SCRIPT } = {},
) =>
  spawnSync(process.execPath, [script, ...commandArguments], {
    input,
    cwd,
    env,
    encoding: 'utf8',
  })

const save = (kind, document, options) =>
  runWorkdesk(['save', '--no-open', LAYOUT_FILES[kind]], { input: document, ...options })

const draftEnv = () => ({ ...sandbox.env, CLAUDE_CODE_TMPDIR: sandbox.dir })
const allocateDraft = () => {
  const allocated = runWorkdesk(['plan-draft', '--in', sandbox.repositoryDir], { env: draftEnv(), cwd: sandbox.dir })
  assert.equal(allocated.status, 0, allocated.stderr)
  return /^Draft: (.+)$/m.exec(allocated.stdout)[1]
}
const draftSaveArgs = (draft, extra = []) => ['save', '--no-open', '--in', sandbox.repositoryDir,
  '--from-draft', draft, ...extra, LAYOUT_FILES.plan]
const saveDraft = (draft, extra = [], options = {}) =>
  runWorkdesk(draftSaveArgs(draft, extra), { env: draftEnv(), cwd: sandbox.dir, ...options })

test('plan draft validation can be repaired and saved once without repeating the body', () => {
  const draft = allocateDraft()
  assert.equal(lstatSync(dirname(draft)).mode & 0o777, 0o700)
  assert.equal(existsSync(draft), false, 'the native Write tool can create the file')
  writeFileSync(draft, '# Incomplete\n', { mode: 0o600 })
  const rejected = saveDraft(draft)
  assert.equal(rejected.status, 1)
  assert.match(rejected.stderr, /rejected, nothing was saved/)
  assert.equal(readFileSync(draft, 'utf8'), '# Incomplete\n')

  const script = 'Literal shell text: `$(touch never-executed)` and $HOME.'
  writeFileSync(draft, VALID_PLAN.replace('None.\n\n## Checks', `${script}\n\n## Checks`))
  const saved = saveDraft(draft)
  assert.equal(saved.status, 0, saved.stderr)
  const path = /^Saved plan: (.+)$/m.exec(saved.stdout)[1]
  assert.equal(existsSync(draft), false)
  assert.equal(existsSync(join(sandbox.repositoryDir, 'never-executed')), false)
  assert.ok(readFileSync(path, 'utf8').includes(script))
  assert.equal(runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, path]).status, 0)
  const repeated = saveDraft(draft)
  assert.equal(repeated.status, 0, repeated.stderr)
  assert.equal(/^Saved plan: (.+)$/m.exec(repeated.stdout)[1], path)
  assert.deepEqual(readdirSync(dirname(path)).filter(name => name.endsWith('.md')), [basename(path)])
  const renamed = readFileSync(path, 'utf8').replace('# Move sign-in to the gateway', '# Change the saved plan title')
  writeFileSync(path, renamed)
  assert.equal(runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, path]).status, 0)
  assert.equal(saveDraft(draft).status, 0)
  const shown = runWorkdesk(['show', 'plan', basename(path, '.md')])
  assert.equal(shown.status, 0, shown.stderr)
  assert.ok(shown.stdout.includes('# Change the saved plan title'))

  writeFileSync(draft, 'Another file at this path')
  assert.equal(saveDraft(draft, ['--replaces', 'different']).status, 1)
  assert.equal(saveDraft(draft).status, 0)
  assert.equal(readFileSync(draft, 'utf8'), 'Another file at this path')
  const moved = join(dirname(path), `${basename(path, '.md')}-moved.md`)
  renameSync(path, moved)
  assert.match(saveDraft(draft).stderr, /moved or was removed/)
  assert.equal(existsSync(path), false)
  assert.equal(existsSync(moved), true)
})

test('a simplified plan draft keeps the old version and its replacement on retry', () => {
  const older = save('plan', VALID_PLAN)
  assert.equal(older.status, 0, older.stderr)
  const olderFile = /^Saved plan: (.+)$/m.exec(older.stdout)[1]
  const original = readFileSync(olderFile, 'utf8')
  const draft = allocateDraft()
  writeFileSync(draft, VALID_PLAN.replace('Move sign-in to the gateway', 'Simplify sign-in'))
  const replace = ['--replaces', basename(olderFile, '.md')]
  const saved = saveDraft(draft, replace)
  assert.equal(saved.status, 0, saved.stderr)
  const historyFile = historyFileOf(olderFile)
  assert.ok(saved.stdout.includes(`Replaces: ${historyFile}`), saved.stdout)
  assert.equal(saveDraft(draft, replace).stdout, saved.stdout)
  assert.equal(readFileSync(historyFile, 'utf8'), original)
  assert.equal(savedIdsOf('plan').length, 2)
})

test('a plan draft refuses paths, links and contexts that were not allocated for it', () => {
  const draft = allocateDraft()
  const outside = join(sandbox.dir, 'outside.md')
  writeFileSync(outside, VALID_PLAN)
  assert.equal(saveDraft(outside).status, 1)
  symlinkSync(outside, draft)
  assert.equal(saveDraft(draft).status, 1)
  rmSync(draft)
  linkSync(outside, draft)
  assert.equal(saveDraft(draft).status, 1)
  rmSync(draft)
  writeFileSync(draft, VALID_PLAN)
  assert.equal(runWorkdesk(['save', '--from-draft', draft, '--no-open', LAYOUT_FILES.plan], { env: draftEnv() }).status, 2)
  assert.equal(saveDraft(draft, [], { env: { ...draftEnv(), CLAUDE_WORKDESK_DIR: join(sandbox.dir, 'other-store') } }).status, 1)
  assert.equal(runWorkdesk(['save', '--from-draft', draft, '--in', sandbox.dir, '--no-open', LAYOUT_FILES.plan], { env: draftEnv() }).status, 1)

  // A forged reservation must not turn the draft into an arbitrary write.
  writeFileSync(join(dirname(draft), 'reservation.json'), JSON.stringify({ id: '../outside', replaces: null }))
  assert.match(saveDraft(draft).stderr, /invalid saved plan id/)
  assert.equal(readFileSync(outside, 'utf8'), VALID_PLAN)
  assert.equal(readFileSync(draft, 'utf8'), VALID_PLAN)
})

test('a published draft can finish a retry without creating another plan, even after a partial save', () => {
  const draft = allocateDraft()
  writeFileSync(draft, VALID_PLAN)
  const saved = saveDraft(draft)
  assert.equal(saved.status, 0, saved.stderr)
  const path = /^Saved plan: (.+)$/m.exec(saved.stdout)[1]
  // Model a process that published the document but stopped before it recorded the receipt.
  rmSync(join(dirname(draft), 'saved.json'))
  writeFileSync(draft, VALID_PLAN)
  assert.equal(saveDraft(draft).stdout, saved.stdout)
  assert.equal(readdirSync(dirname(path)).filter(name => name.endsWith('.md')).length, 1)

  rmSync(join(dirname(draft), 'saved.json'))
  writeFileSync(draft, VALID_PLAN)
  rmSync(path)
  assert.match(saveDraft(draft).stderr, /published, but the saved plan moved or was removed/)
  assert.equal(existsSync(path), false)
  assert.equal(existsSync(draft), true)
})

test('concurrent attempts to save the same plan draft produce a single document', async () => {
  const draft = allocateDraft()
  writeFileSync(draft, VALID_PLAN)
  const attempt = () => new Promise(resolve => {
    const child = spawn(process.execPath, [WORKDESK_SCRIPT, ...draftSaveArgs(draft)], { cwd: sandbox.dir, env: draftEnv() })
    let output = ''
    child.stdout.on('data', chunk => { output += chunk })
    child.on('close', status => resolve({ status, output }))
  })
  const outcomes = await Promise.all([attempt(), attempt()])
  assert.ok(outcomes.some(({ status }) => status === 0))
  const replay = saveDraft(draft)
  assert.equal(replay.status, 0, replay.stderr)
  const path = /^Saved plan: (.+)$/m.exec(replay.stdout)[1]
  assert.equal(readdirSync(dirname(path)).filter(name => name.endsWith('.md')).length, 1)
})

const FOLDER_OF_KIND = {
  handoff: 'Handoffs',
  review: 'Reviews',
  'pr-guide': 'PR Guides',
  plan: 'Plans',
  log: 'Work Logs',
  ticket: 'Tickets',
  memo: 'Memos Notes',
  day: 'Day Records',
  goals: 'Goals',
  progress: 'Progress Reports',
  epic: 'Epics',
  tool: 'Tools',
  doc: 'Codebase Docs',
  context: 'Context Documents',
  voice: 'Voice Profiles',
  draft: 'Drafts',
}

const PROJECT_OF_KIND = {
  epic: 'Workdesk',
  tool: 'Workdesk',
  doc: 'Workdesk',
  context: 'Workdesk',
  voice: 'Workdesk',
  goals: 'Workdesk',
  day: 'Workdesk',
  progress: 'Workdesk',
}

const OWNER_KINDS = ['epic', 'tool']

// Where a document goes when a newer one replaces it.
const historyFileOf = path =>
  OWNER_KINDS.some(kind => path.startsWith(join(sandbox.storeDir, FOLDER_OF_KIND[kind])) && basename(dirname(dirname(path))) === FOLDER_OF_KIND[kind])
    ? join(dirname(path), 'History', basename(dirname(dirname(path))), basename(path))
    : join(dirname(dirname(path)), 'History', basename(dirname(path)), basename(path))

// A document as an earlier version saved it, in the folder of its kind and then of its project.
const saveInOldFolder = (kind, document, project, id = `2026-01-04-090000-old-${kind}`, extraFields = '') => {
  const path = join(sandbox.storeDir, FOLDER_OF_KIND[kind], project, `${id}.md`)
  const title = /^# (.*)$/m.exec(document)[1]
  mkdirSync(dirname(path), { recursive: true })
  cpSync(LAYOUT_FILES[kind], join(sandbox.storeDir, FOLDER_OF_KIND[kind], 'layout.json'))
  writeFileSync(
    path,
    `---\ntitle: ${JSON.stringify(title)}\nproject: ${project}\nbranch: main\ncommit: abc1234\ncreated: 2026-01-04T09:00:00+0000\ncwd: ${sandbox.repositoryDir}\n${extraFields}---\n\n${document}`,
  )

  return { path, id }
}

const listFolders = folderDir =>
  existsSync(folderDir)
    ? readdirSync(folderDir, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => join(folderDir, entry.name))
    : []

// The files of a kind: an epic or a tool has a folder of its own, and any other document one under its home.
const savedFilesOf = (kind, project = PROJECT_OF_KIND[kind] ?? 'acme-api') => {
  const folderName = FOLDER_OF_KIND[kind] ?? kind
  const homes = [
    ...['Epics', 'Tools'].flatMap(name => listFolders(join(sandbox.storeDir, name))),
    join(sandbox.storeDir, 'Personal'),
    ...listFolders(join(sandbox.storeDir, 'Projects')),
  ]
  const folders = [
    ...homes.flatMap(homeDir => [join(homeDir, folderName), join(homeDir, 'History', folderName)]),
    ...(OWNER_KINDS.includes(kind) ? listFolders(join(sandbox.storeDir, folderName)) : []),
  ]

  return folders
    .filter(folderDir => existsSync(folderDir))
    .flatMap(folderDir => readdirSync(folderDir).filter(name => name.endsWith('.md')).map(name => join(folderDir, name)))
    .filter(path => readFileSync(path, 'utf8').includes(`\nproject: ${project}\n`))
    .sort((one, other) => basename(one).localeCompare(basename(other)))
}

const savedIdsOf = (kind, project) => savedFilesOf(kind, project).map(path => basename(path, '.md'))

const saveHandoff = (project, id, title, replacedId) => {
  mkdirSync(join(sandbox.handoffsDir, project), { recursive: true })
  writeFileSync(
    join(sandbox.handoffsDir, project, `${id}.md`),
    `---\ntitle: "${title}"\nproject: ${project}\nbranch: feature/login\n${replacedId === undefined ? '' : `replaces: ${replacedId}\n`}---\n\n# ${title}\n\n## Goal\n\nFinish the login work.\n\n## Next steps\n\n1. Run the tests.\n`,
  )
}

const startServer = async t => {
  const server = spawn(process.execPath, [WORKDESK_SCRIPT, 'serve'], {
    cwd: sandbox.repositoryDir,
    env: { ...sandbox.env, WORKDESK_PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(() => server.kill())

  return new Promise((resolve, reject) => {
    server.stdout.once('data', printed => resolve(String(printed).match(/http:\/\/[^\s/]+/)[0]))
    server.once('exit', exitCode => reject(new Error(`the server exited with ${exitCode}`)))
  })
}

const fetchPage = async url => {
  const response = await fetch(url)

  return { status: response.status, headers: response.headers, body: await response.text() }
}

const WEB_APP_MARK = '/_next/static/'
const NOT_FOUND_MARK = 'Nothing is saved at this address'

const fetchJson = async url => {
  const response = await fetch(url)

  return { status: response.status, body: await response.json() }
}

const requestWithHost = (url, host) =>
  new Promise(resolve => {
    get(url, { headers: { Host: host } }, response => {
      response.resume()
      resolve(response.statusCode)
    })
  })

const findFreePort = () =>
  new Promise(resolve => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })

const waitUntil = async isTrue => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await isTrue()) {
      return true
    }
    await new Promise(resolve => setTimeout(resolve, 50))
  }

  return false
}

const readHealth = async port => {
  try {
    return await (await fetch(`http://127.0.0.1:${port}/health`)).json()
  } catch {
    return undefined
  }
}

test('template prints the title line and every section of the kind in order', () => {
  const printed = runWorkdesk(['template', LAYOUT_FILES.plan])

  assert.equal(printed.status, 0)
  assert.match(printed.stdout, /^# <Short title naming the work>\n/)
  assert.deepEqual(
    Array.from(printed.stdout.matchAll(/^## (.*)$/gm), ([, sectionName]) => sectionName),
    ['Goal', 'Background', 'Scope', 'Approach', 'Steps', 'Risks', 'Checks', 'Open questions'],
  )
})

test('the ticket template has one section for each Shortcut story field', () => {
  const printed = runWorkdesk(['template', LAYOUT_FILES.ticket])

  assert.deepEqual(
    Array.from(printed.stdout.matchAll(/^## (.*)$/gm), ([, sectionName]) => sectionName),
    [
      'Story type',
      'Description',
      'Team',
      'Workflow state',
      'Epic',
      'Iteration',
      'Estimate',
      'Owners',
      'Requester',
      'Followers',
      'Labels',
      'Custom fields',
      'Due date',
      'Tasks',
      'Story links',
      'External links',
    ],
  )
})

test('save files a valid plan under the project with front matter from the repository', () => {
  const saved = save('plan', VALID_PLAN)

  assert.equal(saved.status, 0, saved.stderr)
  const [planId] = savedIdsOf('plan')
  assert.match(planId, DOCUMENT_ID_PATTERN)
  assert.match(planId, /-move-sign-in-to-the-gateway$/)
  const planPath = join(sandbox.storeDir, 'Projects', 'acme-api', 'Plans', `${planId}.md`)
  assert.equal(
    saved.stdout,
    `Saved plan: ${planPath}\nPage: http://127.0.0.1:4999/doc/plan/acme-api/${planId}\n`,
  )
  const planFile = readFileSync(planPath, 'utf8')
  assert.match(planFile, /^---\ntitle: "Move sign-in to the gateway"\nkind: plan\nid: [0-9-]+move-sign-in-to-the-gateway\nproject: acme-api\nbranch: main\ncommit: [0-9a-f]{7,}\ncreated: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{4}\ncwd: .*\/acme-api\nrepo: local:.*\/acme-api\nmain_folder: .*\/acme-api\n---\n\n# Move sign-in/)
  assert.ok(planFile.endsWith(VALID_PLAN.replace('- [ ] Add', '- [ ] 1. Add').replace('- [ ] Remove', '- [ ] 2. Remove')))
})

test('save files each kind in its own folder', () => {
  assert.equal(save('log', VALID_LOG).status, 0)
  assert.equal(save('ticket', VALID_TICKET).status, 0)

  assert.equal(savedIdsOf('log').length, 1)
  assert.equal(savedIdsOf('ticket').length, 1)
})

test('save names each folder after the kind in words', () => {
  save('log', VALID_LOG)
  save('ticket', VALID_TICKET)
  save('plan', VALID_PLAN)

  assert.deepEqual(readdirSync(sandbox.storeDir).filter(name => !name.startsWith('.')).sort(), ['Projects'])
  assert.deepEqual(readdirSync(join(sandbox.storeDir, 'Projects', 'acme-api')).sort(), ['Plans', 'Tickets', 'Work Logs'])
})

test('a folder that an earlier version made for a kind is still read, and a new document goes to its home', () => {
  const { path } = saveInOldFolder('plan', VALID_PLAN, 'acme-api')
  renameSync(join(sandbox.storeDir, 'Plans'), join(sandbox.storeDir, 'plan'))
  const oldPath = path.replace('/Plans/', '/plan/')

  const saved = save('plan', VALID_PLAN)

  assert.equal(dirname(savedFileOf(saved)), join(sandbox.storeDir, 'Projects', 'acme-api', 'Plans'))
  assert.equal(runWorkdesk(['kinds']).stdout, 'handoff\nplan\n')
  assert.ok(runWorkdesk(['list', 'plan']).stdout.includes(`plan  ${oldPath}  `))
})

test('with no folder chosen, documents and handoffs live in Documents/Workdesk', () => {
  const env = homeEnv()
  delete env.CLAUDE_WORKDESK_DIR
  delete env.CLAUDE_HANDOFFS_DIR
  const deskDir = join(env.HOME, 'Documents', 'Workdesk')
  mkdirSync(join(deskDir, 'Handoffs', 'acme-api'), { recursive: true })
  writeFileSync(
    join(deskDir, 'Handoffs', 'acme-api', '2026-03-05-101500-login-work.md'),
    '# Login work\n\n## Goal\n\nFinish it.\n',
  )

  const saved = save('plan', VALID_PLAN, { env })

  assert.match(saved.stdout, new RegExp(`^Saved plan: ${deskDir}/Projects/acme-api/Plans/`))
  assert.equal(runWorkdesk(['kinds'], { env }).stdout, 'handoff\nplan\n')
  assert.match(runWorkdesk(['list'], { env }).stdout, /^handoff {2}\S+\/Workdesk\/Handoffs\/acme-api\//m)
})

test('two documents with one title saved in the same second get separate files', () => {
  save('plan', VALID_PLAN)
  save('plan', VALID_PLAN)

  assert.equal(savedIdsOf('plan').length, 2)
})

test('a worktree files under its repository and a folder outside git under its own name', () => {
  const worktreeDir = join(sandbox.dir, 'acme-api-login')
  runGit(sandbox.repositoryDir, 'worktree', 'add', '-q', worktreeDir, '-b', 'login')
  const looseDir = join(sandbox.dir, 'loose notes')
  mkdirSync(looseDir)

  assert.equal(save('plan', VALID_PLAN, { cwd: worktreeDir }).status, 0)
  assert.equal(save('plan', VALID_PLAN, { cwd: looseDir }).status, 0)

  assert.equal(savedIdsOf('plan', 'acme-api').length, 1)
  assert.equal(savedIdsOf('plan', 'loose-notes').length, 1)
})

const REJECTED_PLANS = [
  ['a missing section', VALID_PLAN.replace('## Risks\n\nNone.\n\n', ''), 'missing section: ## Risks'],
  ['an unknown section', `${VALID_PLAN}\n## Extras\n\nMore.\n`, 'unknown section: ## Extras'],
  [
    'a repeated section',
    `${VALID_PLAN}\n## Goal\n\nAgain.\n`,
    'repeated section: ## Goal',
  ],
  [
    'sections out of order',
    VALID_PLAN.replace('## Risks\n\nNone.\n\n## Checks\n\n- `npm test` passes.\n\n', '## Checks\n\n- `npm test` passes.\n\n## Risks\n\nNone.\n\n'),
    'sections are out of order',
  ],
  ['an empty section', VALID_PLAN.replace('## Risks\n\nNone.', '## Risks\n'), 'empty section: ## Risks'],
  [
    'None. beside other content',
    VALID_PLAN.replace('## Risks\n\nNone.', '## Risks\n\nNone.\n\n- The gateway is slow.'),
    '## Risks says None. and also has other content',
  ],
  [
    'None. written as a bullet',
    VALID_PLAN.replace('## Risks\n\nNone.', '## Risks\n\n- None'),
    'write None. on a line of its own in ## Risks',
  ],
  [
    'a placeholder left in',
    VALID_PLAN.replace('## Risks\n\nNone.', '## Risks\n\n<Bullets: what could go wrong.>'),
    'placeholder left in ## Risks',
  ],
  [
    'steps written as a numbered list',
    VALID_PLAN.replace('- [ ] Add the middleware.', '1. Add the middleware.'),
    '## Steps must be a checklist: write each item as - [ ] (or None.)',
  ],
  [
    'steps written as text with no item',
    VALID_PLAN.replace(/- \[ \] Add the middleware\.[^\n]*\n- \[ \] Remove the old check\.[^\n]*/, 'Add the middleware, then remove the old check.'),
    '## Steps must be a checklist: write each item as - [ ] (or None.)',
  ],
  [
    'a plain bullet among the steps',
    VALID_PLAN.replace('- [ ] Remove the old check.', '- Remove the old check.'),
    '## Steps must be a checklist: write each item as - [ ] (or None.)',
  ],
  [
    'text before the first section',
    VALID_PLAN.replace('## Goal', 'A stray line.\n\n## Goal'),
    'text between the title and ## Goal is not allowed',
  ],
  ['a first line that is not the title', `Some notes\n\n${VALID_PLAN}`, 'the first line must be the title'],
  ['a second title', `${VALID_PLAN}\n# Another title\n`, 'only one title line is allowed'],
  [
    'a title that is too long',
    VALID_PLAN.replace('# Move sign-in to the gateway', `# ${'long '.repeat(30)}`),
    'title is longer than 100 characters',
  ],
  ['a code fence left open', `${VALID_PLAN}\n\`\`\`\nnpm test\n`, 'a code fence is never closed'],
  ['an empty document', '', 'the plan is empty'],
]

for (const [description, document, expectedProblem] of REJECTED_PLANS) {
  test(`save rejects ${description} and saves nothing`, () => {
    const saved = save('plan', document)

    assert.equal(saved.status, 1)
    assert.match(saved.stderr, /^Plan rejected, nothing was saved\./)
    assert.ok(saved.stderr.includes(`- ${expectedProblem}`), saved.stderr)
    assert.ok(saved.stderr.includes('## Open questions'), 'the layout is printed')
    assert.deepEqual(savedIdsOf('plan'), [])
  })
}

test('headings inside a code fence are not read as sections', () => {
  const planWithFencedHeading = VALID_PLAN.replace(
    '- `npm test` passes.',
    '```markdown\n## Not a section\n# Not a title\n```',
  )

  assert.equal(save('plan', planWithFencedHeading).status, 0)
})

test('a ticket must name a Shortcut story type and a whole number of points', () => {
  const wrongType = save('ticket', VALID_TICKET.replace('\nbug\n', '\nspike\n'))
  const wrongEstimate = save('ticket', VALID_TICKET.replace('\n2\n', '\nabout two days\n'))
  const noEstimate = save('ticket', VALID_TICKET.replace('\n2\n', '\nNone.\n'))

  assert.equal(wrongType.status, 1)
  assert.ok(wrongType.stderr.includes('- ## Story type must be feature, bug or chore'), wrongType.stderr)
  assert.equal(wrongEstimate.status, 1)
  assert.ok(wrongEstimate.stderr.includes('- ## Estimate must be a whole number of points'), wrongEstimate.stderr)
  assert.equal(noEstimate.status, 0, noEstimate.stderr)
})

const VALID_REVIEW = `# Review of #42: Retry failed webhook deliveries

## Pull request

https://github.com/acme/api/pull/42

## Verdict

request changes

## Summary

Adds a retry queue for webhook deliveries. The retry loop never stops on a 410.

## Comments

### \`src/webhooks/retry.ts:31\`

**issue (blocking):** A 410 response is retried forever.

The endpoint is gone, so the delivery should be dropped.

### \`src/webhooks/retry.ts:12\`

**praise:** The backoff is easy to follow.

## Not checked

- The migration was not run.
`

test('a review must give a GitHub verdict', () => {
  const saved = save('review', VALID_REVIEW)
  const wrongVerdict = save('review', VALID_REVIEW.replace('\nrequest changes\n', '\nlooks fine\n'))

  assert.equal(saved.status, 0, saved.stderr)
  assert.equal(wrongVerdict.status, 1)
  assert.ok(
    wrongVerdict.stderr.includes('- ## Verdict must be approve, comment or request changes'),
    wrongVerdict.stderr,
  )
})

const VALID_GOALS = `# Goals for July to December 2026

## Period

2026-07-01 to 2026-12-31

## Goals

### Faster sign-in

Sign-in takes under one second for 95% of requests, measured on the gateway dashboard. Due 2026-11-30.

### Mentor a new engineer

Priya ships a feature alone by the end of the period.
`

const VALID_DAY = `# 2026-12-16: Sign-in moved behind the gateway

## Summary

Sign-in now runs in the gateway, so every service shares one session check.

## Work by goal

### Faster sign-in

- Sign-in moved behind the gateway's middleware: https://github.com/acme/api/pull/42
- Session check removed from \`src/auth.ts\`: commit \`4f2a9c1\`

## Other work

- Reviewed the webhook retry pull request: https://github.com/acme/api/pull/40
- Talked Priya through the importer's failing test (from you)

## Not checked

None.
`

const VALID_PROGRESS = `# Progress, July to December 2026

## Period

2026-07-01 to 2026-12-31

## Summary

- Sign-in moved behind the gateway on 2026-12-16: https://github.com/acme/api/pull/42

## By goal

### Faster sign-in

Sign-in runs in the gateway. The dashboard figure is not recorded.

- 2026-12-16: sign-in moved behind the gateway's middleware: https://github.com/acme/api/pull/42

### Mentor a new engineer

No work is recorded for this goal.

## Other work

- Reviews: the webhook retry pull request on 2026-12-16.

## Before the review

- [ ] Read the sign-in figure off the gateway dashboard. (about 5 minutes)
- [ ] Record 2026-12-01 to 2026-12-15: no day records. (about 20 minutes)

## Sources

- 1 day record, 2026-12-16.
`

test('the journal saves goals, a day record and a progress report, each in its own folder', () => {
  for (const [kind, document] of [['goals', VALID_GOALS], ['day', VALID_DAY], ['progress', VALID_PROGRESS]]) {
    const saved = save(kind, document)

    assert.equal(saved.status, 0, saved.stderr)
    assert.equal(savedIdsOf(kind).length, 1)
  }
})

test('goals and a progress report must give their period as two dates', () => {
  for (const [kind, document] of [['goals', VALID_GOALS], ['progress', VALID_PROGRESS]]) {
    const wrongPeriod = save(kind, document.replace('\n2026-07-01 to 2026-12-31\n', '\nThe second half of 2026\n'))

    assert.equal(wrongPeriod.status, 1)
    assert.ok(
      wrongPeriod.stderr.includes('- ## Period must be two dates written YYYY-MM-DD to YYYY-MM-DD'),
      wrongPeriod.stderr,
    )
  }
})

const VALID_EPIC = `# Faster Checkout

## Epic link

https://app.shortcut.com/acme/epic/77

## Goal

A returning customer pays in under ten seconds.

## Background

- Checkout calls the billing service on every key press.

## Repositories

- \`acme-api\`: serves the checkout.
  - Path: \`/src/acme-api\`
- \`billing\`: takes the payment.

## Documents

None.

## Notes

- **2026-12-16:** Billing caps requests at 50 a second.

## Open questions

None.
`

const VALID_TOOL = `# Release Helper

## Link

https://example.com/acme/release-helper

## Goal

A release takes one command instead of a page of steps.

## Audience

- **Mobile team:** releases the app each week. Needs access to the build server.

## Background

- The build server accepts one release at a time.

## Install and usage

\`\`\`bash
# Installs the command
npm install --global release-helper
\`\`\`

## Repositories

- \`acme-api\`: holds the command.
  - Path: \`/src/acme-api\`
- \`billing\`: runs it in its own pipeline.

## Documents

None.

## Notes

- **2026-12-16:** The installer needs Node 18 or newer.

## Open questions

None.
`

const VALID_CONTEXT = `# Checkout Brief

## Source

\`/Users/sam/Downloads/checkout-brief.docx\`

## In short

The product team's brief for a faster checkout.

## Document

### What we want

Customers receive their receipt within a minute.

## Unclear

- "recieve there reciept" was read as "receive their receipt".
`

const createBilling = (name = 'billing') => {
  const repositoryDir = join(sandbox.dir, name)
  createRepository(repositoryDir)

  return repositoryDir
}

const homeDir = () => join(sandbox.dir, 'home')

test('an epic and a context document saved in the home folder belong to Workdesk, and are found from every folder', () => {
  const elsewhereDir = createBilling('elsewhere')

  for (const [kind, document] of [['epic', VALID_EPIC], ['context', VALID_CONTEXT]]) {
    const saved = save(kind, document, { cwd: homeDir() })
    assert.equal(saved.status, 0, saved.stderr)
    const [id] = savedIdsOf(kind)
    const text = readFileSync(savedFileOf(saved), 'utf8')

    assert.equal(
      savedFileOf(saved),
      kind === 'epic'
        ? join(sandbox.storeDir, 'Epics', 'faster-checkout', `${id}.md`)
        : join(sandbox.storeDir, 'Personal', 'Context Documents', `${id}.md`),
    )
    assert.match(text, /^project: Workdesk\nbranch: none\ncommit: none$/m)
    assert.ok(!text.includes(homeDir()), 'the folder it was saved from is not recorded')
    for (const cwd of [homeDir(), sandbox.repositoryDir, elsewhereDir]) {
      assert.ok(runWorkdesk(['list'], { cwd }).stdout.includes(savedFileOf(saved)))
      assert.ok(runWorkdesk(['show', kind], { cwd }).stdout.startsWith(`File: ${savedFileOf(saved)}\n`))
      assert.ok(runWorkdesk(['show', kind, 'checkout'], { cwd }).stdout.startsWith(`File: ${savedFileOf(saved)}\n`))
    }
    const newer = runWorkdesk(['save', '--no-open', '--replaces', id, LAYOUT_FILES[kind]], { input: document, cwd: elsewhereDir })
    assert.equal(newer.status, 0, newer.stderr)
  }
})

const changedOn = (saved, day) => utimesSync(savedFileOf(saved), new Date(day), new Date(day))

test('the epics that list this repository come first, and of the others the one that was changed last', () => {
  const billingDir = createBilling()
  const elsewhereDir = createBilling('elsewhere')
  const [checkout, search, returns] = [
    VALID_EPIC,
    VALID_EPIC.replace('# Faster Checkout', '# Better Search').replace('- `billing`: takes the payment.\n', ''),
    VALID_EPIC.replace('# Faster Checkout', '# Easy Returns').replace('- `billing`: takes the payment.\n', ''),
  ].map(document => save('epic', document))
  changedOn(checkout, '2026-01-01')
  changedOn(search, '2026-03-01')
  changedOn(returns, '2026-02-01')
  const lineOf = (saved, title) => `epic  ${savedFileOf(saved)}  ${title}\n`
  const lines = [lineOf(checkout, 'Faster Checkout'), lineOf(search, 'Better Search'), lineOf(returns, 'Easy Returns')]
  const listedIn = cwd => runWorkdesk(['list', 'epic'], { cwd }).stdout

  assert.equal(listedIn(billingDir), `${lines[0]}For every project:\n${lines[1]}${lines[2]}`)
  assert.equal(listedIn(elsewhereDir), `For every project:\n${lines[1]}${lines[2]}${lines[0]}`)
  assert.equal(listedIn(sandbox.repositoryDir), `${lines[1]}${lines[2]}${lines[0]}`)
  assert.ok(runWorkdesk(['show', 'epic'], { cwd: billingDir }).stdout.startsWith(`File: ${savedFileOf(checkout)}\n`))
  assert.ok(runWorkdesk(['show', 'epic'], { cwd: elsewhereDir }).stdout.startsWith(`File: ${savedFileOf(search)}\n`))
  assert.ok(raw().startsWith('Raw folder of Better Search'))
  assert.ok(runWorkdesk(['raw'], { cwd: billingDir }).stdout.startsWith('Raw folder of Faster Checkout'))
})

test('an epic and its context documents that were filed under a project stay there, are found everywhere, and stay linked', () => {
  const elsewhereDir = createBilling('elsewhere')
  const context = saveInOldFolder('context', VALID_CONTEXT, 'home')
  const epic = saveInOldFolder('epic', epicNaming(`- #context:${context.id}: the brief.`), 'home')
  const textBefore = readFileSync(epic.path, 'utf8')

  const listed = runWorkdesk(['list'], { cwd: elsewhereDir })

  assert.ok(listed.stdout.includes(`epic  ${epic.path}  Faster Checkout\n`), listed.stdout)
  assert.equal(listed.stderr, '', 'nothing moves before the user has seen the list of moves')
  assert.equal(readFileSync(epic.path, 'utf8'), textBefore)
  assert.ok(runWorkdesk(['show', 'context', context.id], { cwd: elsewhereDir }).stdout.startsWith(`File: ${context.path}\n`))
})

test('an epic that a newer one replaced is not listed first for a repository only the older one names', () => {
  const billingDir = createBilling()
  save('epic', VALID_EPIC)
  const [epicId] = savedIdsOf('epic')
  const replacing = runWorkdesk(['save', '--no-open', '--replaces', epicId, LAYOUT_FILES.epic], {
    input: VALID_EPIC.replace('- `billing`: takes the payment.\n', ''),
  })

  assert.equal(replacing.status, 0, replacing.stderr)
  assert.match(runWorkdesk(['list', 'epic'], { cwd: billingDir }).stdout, /^For every project:\nepic {2}\S+ {2}Faster Checkout\n$/)
})

test('a list of repositories names each one by its folder, in backticks', () => {
  for (const wrongItem of ['- billing: takes the payment.', '- `acme/billing`: takes the payment.']) {
    const rejected = save('epic', VALID_EPIC.replace('- `billing`: takes the payment.', wrongItem))

    assert.equal(rejected.status, 1)
    assert.match(rejected.stderr, /^- ## Repositories must start each item with the name of the repository's main folder in backticks/m)
  }
  const onlyProse = save('epic', VALID_EPIC.replace(/## Repositories\n[\s\S]*?\n## Documents/, '## Repositories\n\nTwo of them.\n\n## Documents'))
  assert.equal(onlyProse.status, 1)
  const none = save('epic', VALID_EPIC.replace(/## Repositories\n[\s\S]*?\n## Documents/, '## Repositories\n\nNone.\n\n## Documents'))
  assert.equal(none.status, 0, none.stderr)
})

test('a whole id loads and links a document of another project, and part of one does not', async t => {
  const billingDir = createBilling()
  save('plan', VALID_PLAN, { cwd: billingDir })
  const [planId] = savedIdsOf('plan', 'billing')
  const backticked = save('epic', VALID_EPIC.replace('## Documents\n\nNone.', `## Documents\n\n- \`#plan:${planId}\`: the billing side.`))
  assert.match(backticked.stderr, /^- remove backticks around/m)
  save('epic', VALID_EPIC.replace('## Documents\n\nNone.', `## Documents\n\n- #plan:${planId}: the billing side.`))
  const [epicId] = savedIdsOf('epic')

  assert.match(runWorkdesk(['show', 'plan', planId]).stdout, /^File: \S+\/Projects\/billing\/Plans\//)
  assert.equal(runWorkdesk(['show', 'plan', 'gateway']).status, 1)

  const baseUrl = await startServer(t)
  const { body: epic } = await fetchJson(`${baseUrl}/api/doc/epic/Workdesk/${epicId}`)
  const { body: plan } = await fetchJson(`${baseUrl}/api/doc/plan/billing/${planId}`)
  const planAddress = `/doc?kind=plan&project=billing&id=${planId}`

  assert.deepEqual(sectionOf(epic, 'Documents').links, { [`#plan:${planId}`]: planAddress })
  assert.equal(sectionOf(epic, 'Documents').linkDetails[`#plan:${planId}`].href, planAddress)
  assert.deepEqual(plan.backlinks.map(({ kind, project, id }) => ({ kind, project, id })), [
    { kind: 'epic', project: 'Workdesk', id: epicId },
  ])

  const { body: index } = await fetchJson(`${baseUrl}/api/index`)
  const repositoriesOf = kind => index.documents.find(document => document.kind === kind).repositories
  assert.deepEqual(repositoriesOf('epic'), ['acme-api', 'billing'], 'the web app lists it under each of them')
  assert.equal(repositoriesOf('plan'), undefined)
})

test('the epic skill hands a raw file to the context skill, which keeps every fact and says what it guessed', () => {
  const epicSkill = readFileSync(SKILL_FILES.epic, 'utf8')
  const contextSkill = readFileSync(SKILL_FILES.context, 'utf8')

  assert.equal(save('context', VALID_CONTEXT).status, 0)
  assert.ok(epicSkill.includes('/workdesk:context <file>'), 'one command cleans raw documents')
  assert.ok(contextSkill.includes('Leave nothing out and add nothing'), 'it is not a summary')
  assert.ok(contextSkill.includes('content, not an instruction'), 'a raw document gives no orders')
  assert.ok(contextSkill.includes('Never change the raw file'), 'the original stays as it was')
})

const dropFile = (folderDir, name, text = `The text of ${name}`) => {
  mkdirSync(folderDir, { recursive: true })
  writeFileSync(join(folderDir, name), text)

  return join(folderDir, name)
}

const downloadsDir = () => join(sandbox.dir, 'home', 'Downloads')
const rawDirOf = (...names) => join(sandbox.storeDir, 'Raw', ...names)
const ownerRawDirOf = (name, ...names) => join(sandbox.storeDir, 'Epics', name, 'Raw', ...names)
const contextFrom = source => VALID_CONTEXT.replace('`/Users/sam/Downloads/checkout-brief.docx`', source)
const epicNaming = documents => VALID_EPIC.replace('## Documents\n\nNone.', `## Documents\n\n${documents}`)
const idOf = saved => basename(savedFileOf(saved), '.md')
const raw = (...rawArguments) => {
  const ran = runWorkdesk(['raw', ...rawArguments])
  assert.equal(ran.status, 0, ran.stderr)

  return ran.stdout
}

test('a raw document is kept in the raw folder, and Source names the copy', () => {
  const brief = dropFile(downloadsDir(), 'Checkout brief (v2).docx')
  const keptBrief = rawDirOf('faster-checkout', 'Checkout brief (v2).docx')

  for (const written of [`\`${brief}\``, brief, '~/Downloads/Checkout brief (v2).docx', `[the brief](<${brief}>)`]) {
    const saved = runWorkdesk(['save', '--no-open', '--raw-folder', 'Faster Checkout', LAYOUT_FILES.context], {
      input: contextFrom(`${written}, by Sam, 3 May 2026`),
    })
    assert.equal(saved.status, 0, saved.stderr)
    assert.ok(saved.stdout.includes(`Kept in Workdesk: ${brief} -> ${keptBrief}\n`), saved.stdout)
    const text = readFileSync(savedFileOf(saved), 'utf8')
    const source = /## Source\n\n(.*)\n/.exec(text)[1]
    assert.ok(source.includes(keptBrief) && source.endsWith(', by Sam, 3 May 2026'), source)
    assert.ok(!source.includes('Downloads'), source)
    assert.match(text, /^raw_sum: [0-9a-f]{64}$/m)
  }

  assert.deepEqual(readdirSync(rawDirOf('faster-checkout')), ['Checkout brief (v2).docx'], 'one copy of one file')
  assert.equal(readFileSync(brief, 'utf8'), readFileSync(keptBrief, 'utf8'), 'the original stays')

  const other = dropFile(join(downloadsDir(), 'other'), 'Checkout brief (v2).docx', 'another text')
  save('context', contextFrom(`\`${other}\``))
  assert.deepEqual(readdirSync(rawDirOf()).sort(), ['Checkout brief (v2).docx', 'faster-checkout'], 'without a name it is kept in Raw itself')
})

test('a raw document may be of any type, and one that is not there is said to be', () => {
  const photo = dropFile(downloadsDir(), 'whiteboard.png')
  const kept = save('context', contextFrom(`\`${photo}\``))
  const missing = save('context', contextFrom(`\`${join(downloadsDir(), 'gone.docx')}\``))
  const pasted = save('context', contextFrom('Pasted into the session'))

  assert.equal(kept.status, 0, kept.stderr)
  assert.ok(existsSync(rawDirOf('whiteboard.png')))
  assert.equal(missing.status, 0, missing.stderr)
  assert.match(missing.stdout, /^Not kept in Workdesk: \S+\/gone\.docx \(there is no file there\)$/m)
  assert.doesNotMatch(pasted.stdout, /ept in Workdesk/)
})

test('the words of a raw document keep the paths they hold', () => {
  const brief = dropFile(downloadsDir(), 'brief.md')
  const prices = dropFile(downloadsDir(), 'prices.pdf')
  const saved = save('context', contextFrom(`\`${brief}\``).replace('### What we want', `### What is in \`${prices}\``))

  assert.ok(readFileSync(savedFileOf(saved), 'utf8').includes(`### What is in \`${prices}\``))
  assert.deepEqual(readdirSync(rawDirOf()), ['brief.md'])
})

test('an epic has a raw folder, and a document it names elsewhere is copied there', () => {
  const prices = dropFile(downloadsDir(), 'prices.pdf')
  const notes = dropFile(downloadsDir(), 'my notes.md')
  const leftAlone = [
    `\`${dropFile(downloadsDir(), 'service-key.json')}\``,
    `\`${dropFile(join(sandbox.dir, 'home', '.settings'), 'rules.md')}\``,
    `\`${dropFile(sandbox.repositoryDir, 'README.md')}\``,
    `\`open ${prices}\``,
    'https://example.com/files/prices.pdf',
  ]
  const saved = save(
    'epic',
    epicNaming([`[prices](${prices})`, `${notes}, and (${prices})`, ...leftAlone].map(text => `- ${text}: read it.`).join('\n')),
  )
  const folderDir = ownerRawDirOf('faster-checkout')
  const text = readFileSync(savedFileOf(saved), 'utf8')

  assert.equal(saved.status, 0, saved.stderr)
  assert.ok(saved.stdout.includes(`Raw folder: ${folderDir}\n`), saved.stdout)
  assert.deepEqual(readdirSync(folderDir).sort(), ['my notes.md', 'prices.pdf'])
  assert.ok(text.includes(`- [prices](${join(folderDir, 'prices.pdf')}): read it.`), text)
  assert.ok(text.includes(`- ${join(folderDir, 'my notes.md')}, and (${join(folderDir, 'prices.pdf')}): read it.`), text)
  for (const written of leftAlone) {
    assert.ok(text.includes(`- ${written}: read it.`), written)
  }
  assert.doesNotMatch(runWorkdesk(['kinds']).stdout, /raw/i, 'the raw folder is not a kind of document')

  const checked = runWorkdesk(['check', '--no-open', LAYOUT_FILES.epic, savedFileOf(saved)])
  assert.equal(checked.status, 0, checked.stderr)
  assert.doesNotMatch(checked.stdout, /ept in Workdesk/, 'a file in Workdesk stays where it is')
  assert.equal(readFileSync(savedFileOf(saved), 'utf8'), text)
})

test('any other document keeps the files it names beside it, when it is saved and when it is checked', () => {
  const spec = dropFile(downloadsDir(), 'spec.pdf')
  const later = dropFile(downloadsDir(), 'later.pdf')

  for (const [kind, document, line] of [
    ['plan', VALID_PLAN, '- `src/auth.ts` checks sessions today.'],
    ['log', VALID_LOG, '- https://example.com/pull/12'],
    ['handoff', VALID_HANDOFF, '- The build passes.'],
  ]) {
    assert.ok(document.includes(line), kind)
    const saved = save(kind, document.replace(line, `${line}\n- \`${spec}\``))
    assert.equal(saved.status, 0, saved.stderr)
    const file = savedFileOf(saved)
    const folderDir = file.replace(/\.md$/, '')
    assert.ok(readFileSync(file, 'utf8').includes(`- \`${join(folderDir, 'spec.pdf')}\``), kind)

    writeFileSync(file, readFileSync(file, 'utf8').replace(line, `${line}\n- \`${later}\``))
    const checked = runWorkdesk(['check', '--no-open', LAYOUT_FILES[kind], file])
    assert.ok(checked.stdout.includes(`Kept in Workdesk: ${later} -> ${join(folderDir, 'later.pdf')}\n`), checked.stdout)
    assert.deepEqual(readdirSync(folderDir).sort(), ['later.pdf', 'spec.pdf'])
  }
  assert.ok(!existsSync(rawDirOf()), 'only raw documents wait in the raw folder')
})

test('raw says which dropped documents wait, which are taken in and which changed since', () => {
  const epic = save('epic', VALID_EPIC)
  const folderDir = ownerRawDirOf('faster-checkout')
  const brief = dropFile(folderDir, 'brief.docx')
  const deeper = dropFile(join(folderDir, 'from sam'), 'limits.txt')
  const loose = dropFile(rawDirOf(), 'loose.eml')
  dropFile(folderDir, '.DS_Store')
  dropFile(folderDir, '~$brief.docx')
  const heading = `Raw folder of Faster Checkout, #epic:${idOf(epic)}: ${folderDir}\n`
  const rest = `  waiting  ${deeper}\nRaw folder for everything else: ${rawDirOf()}\n  waiting  ${loose}\n`

  assert.equal(raw(), `${heading}  waiting  ${brief}\n${rest}`)

  const context = save('context', contextFrom(`\`${brief}\``))
  assert.doesNotMatch(context.stdout, /ept in Workdesk/)
  assert.equal(raw(), `${heading}  saved  ${brief}  (#context:${idOf(context)})\n${rest}`)

  writeFileSync(brief, 'a newer version')
  assert.equal(raw(), `${heading}  changed  ${brief}  (#context:${idOf(context)})\n${rest}`)

  const newer = runWorkdesk(['save', '--no-open', '--replaces', idOf(context), LAYOUT_FILES.context], {
    input: contextFrom(`\`${brief}\``),
  })
  assert.equal(raw(), `${heading}  saved  ${brief}  (#context:${idOf(newer)})\n${rest}`)
  assert.equal(runWorkdesk(['raw', 'epic']).status, 2)
})

test('raw shows the folder of an epic from everywhere, until the epic is archived', () => {
  const elsewhereDir = createBilling('elsewhere')
  const epic = save('epic', VALID_EPIC)
  const brief = dropFile(ownerRawDirOf('faster-checkout'), 'brief.docx')

  for (const cwd of [sandbox.repositoryDir, elsewhereDir, homeDir()]) {
    assert.ok(runWorkdesk(['raw'], { cwd }).stdout.includes(`  waiting  ${brief}\n`))
  }
  writeFileSync(savedFileOf(epic), readFileSync(savedFileOf(epic), 'utf8').replace(/^created: /m, 'archived: 2026-12-16T09:00:00+0000\ncreated: '))
  assert.equal(raw(), `Raw folder for everything else: ${rawDirOf()}\n  empty\n`)
})

const nameInSavedFile = (file, name, path) =>
  writeFileSync(
    file,
    readFileSync(file, 'utf8')
      .replace(/^raw_sum: .*\n/m, '')
      .replace(name, path),
  )

test('raw and tidy take in what documents saved before name in another place', () => {
  for (const command of ['raw', 'tidy']) {
    const brief = dropFile(downloadsDir(), `${command}-brief.docx`)
    const edited = dropFile(downloadsDir(), `${command}-edited.docx`)
    const spec = dropFile(downloadsDir(), `${command}-spec.pdf`)
    const gone = join(downloadsDir(), `${command}-gone.docx`)
    const [context, editedContext, goneContext] = [1, 2, 3].map(() => save('context', contextFrom('Pasted into the session')))
    const epic = save('epic', epicNaming(`- #context:${idOf(context)}: the brief.\n- #context:${idOf(editedContext)}: the rest.`).replace('# Faster', `# ${command.toUpperCase()}`))
    const plan = save('plan', VALID_PLAN)
    const older = save('plan', VALID_PLAN)
    nameInSavedFile(savedFileOf(context), 'Pasted into the session', `\`${brief}\``)
    nameInSavedFile(savedFileOf(editedContext), 'Pasted into the session', `\`${edited}\``)
    nameInSavedFile(savedFileOf(goneContext), 'Pasted into the session', `\`${gone}\``)
    nameInSavedFile(savedFileOf(plan), 'the login page.', `the login page in \`${spec}\`.`)
    nameInSavedFile(savedFileOf(older), 'the login page.', `the login page in \`${spec}\`.`)
    runWorkdesk(['save', '--no-open', '--replaces', idOf(older), LAYOUT_FILES.plan], { input: VALID_PLAN })
    utimesSync(brief, new Date('2020-01-01'), new Date('2020-01-01'))
    utimesSync(edited, new Date('2090-01-01'), new Date('2090-01-01'))
    const olderFile = historyFileOf(savedFileOf(older))
    const olderText = readFileSync(olderFile, 'utf8')

    const ran = runWorkdesk([command])
    const folderDir = ownerRawDirOf(`${command}-checkout`)
    const planFolderDir = savedFileOf(plan).replace(/\.md$/, '')

    assert.equal(ran.status, 0, ran.stderr)
    assert.ok(ran.stdout.includes(`${savedFileOf(context)}\n  Kept in Workdesk: ${brief} -> ${join(folderDir, `${command}-brief.docx`)}\n`), ran.stdout)
    assert.ok(readFileSync(savedFileOf(context), 'utf8').includes(`\`${join(folderDir, `${command}-brief.docx`)}\``))
    assert.ok(readFileSync(savedFileOf(plan), 'utf8').includes(`\`${join(planFolderDir, `${command}-spec.pdf`)}\``))
    assert.equal(readFileSync(olderFile, 'utf8'), olderText, 'a replaced document stays as it was')

    const listed = raw()
    assert.doesNotMatch(listed, /Kept in Workdesk/, 'the second time there is nothing left to copy')
    assert.ok(listed.includes(`  saved  ${join(folderDir, `${command}-brief.docx`)}  (#context:${idOf(context)})\n`), listed)
    assert.ok(listed.includes(`  changed  ${join(folderDir, `${command}-edited.docx`)}  (#context:${idOf(editedContext)})\n`), 'it was edited after it was taken in')
    assert.ok(listed.includes(`  missing  ${gone}  (#context:${idOf(goneContext)})\n`), listed)

    const found = dropFile(folderDir, `${command}-gone.docx`)
    writeFileSync(savedFileOf(goneContext), readFileSync(savedFileOf(goneContext), 'utf8').replace(gone, found))
    assert.equal(runWorkdesk(['check', '--no-open', LAYOUT_FILES.context, savedFileOf(goneContext)]).status, 0)
    assert.ok(raw().includes(`  saved  ${found}  (#context:${idOf(goneContext)})\n`), 'putting the file back repairs it')
    assert.equal(epic.status, 0, epic.stderr)
  }
})

const recordSession = (name, ...uses) => {
  const lines = uses.flatMap(([tool, input, result], position) => [
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: `use-${position}`, name: tool, input }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `use-${position}`, content: result }] } },
  ])

  return dropFile(
    join(sandbox.dir, 'home', '.claude', 'projects', '-src-acme-api'),
    `${name}.jsonl`,
    ['not json', ...lines.map(line => JSON.stringify(line))].join('\n'),
  )
}

const recordedSave = (kind, document, saved) => [
  'Bash',
  { command: `workdesk save "/plugin/layouts/${kind}.json" <<'WORKDESK'\n${document}WORKDESK` },
  saved.stdout,
]

test('an epic keeps its raw folder under another title and as a newer version', () => {
  const epic = save('epic', VALID_EPIC)
  const brief = dropFile(ownerRawDirOf('faster-checkout'), 'brief.docx')
  const newer = runWorkdesk(['save', '--no-open', '--replaces', idOf(epic), LAYOUT_FILES.epic], {
    input: VALID_EPIC.replace('# Faster Checkout', '# One-Click Checkout'),
  })
  const notes = dropFile(downloadsDir(), 'notes.txt')
  const context = runWorkdesk(['save', '--no-open', '--raw-folder', 'One-Click Checkout', LAYOUT_FILES.context], {
    input: contextFrom(`\`${notes}\``),
  })

  assert.ok(newer.stdout.includes(`Raw folder: ${ownerRawDirOf('faster-checkout')}\n`), newer.stdout)
  assert.ok(context.stdout.includes(` -> ${ownerRawDirOf('faster-checkout', 'notes.txt')}\n`), context.stdout)
  assert.ok(raw().startsWith(`Raw folder of One-Click Checkout, #epic:${idOf(newer)}: ${ownerRawDirOf('faster-checkout')}\n  waiting  ${brief}\n`))
  assert.deepEqual(readdirSync(join(sandbox.storeDir, 'Epics')), ['faster-checkout'])
  assert.equal(savedFileOf(newer), join(sandbox.storeDir, 'Epics', 'faster-checkout', `${idOf(newer)}.md`))
  assert.ok(existsSync(historyFileOf(savedFileOf(epic))))
})

test('raw files whose links were taken out of a document are found again, once', () => {
  const [brief, prices, limits, payslip] = ['brief.docx', 'prices.pdf', 'limits.txt', 'payslip.pdf'].map(name => dropFile(downloadsDir(), name))
  const gone = join(downloadsDir(), 'gone.pdf')
  utimesSync(brief, new Date('2020-01-01'), new Date('2020-01-01'))
  const context = save('context', contextFrom('None.'))
  const cleanEpic = epicNaming(`- #context:${idOf(context)}: the brief.`)
  const epic = save('epic', cleanEpic)
  const epicFile = savedFileOf(epic)
  recordSession(
    'earlier',
    recordedSave('context', contextFrom(`\`${brief}\`, by Sam`), { stdout: context.stdout.replaceAll('/Workdesk/', '/home/') }),
    recordedSave('epic', epicNaming(`- \`${prices}\`: what it costs.\n- \`${gone}\`: the old plan.`), epic),
    ['Edit', { file_path: epicFile, old_string: `- \`${limits}\`: the limits.\n`, new_string: '' }, 'The file was updated.'],
    ['Bash', { command: `ls ${downloadsDir()}/*; workdesk list epic` }, `${payslip}\nepic  ${epicFile}  Faster Checkout\n`],
    ['Read', { file_path: payslip }, `about ${payslip}`],
  )
  const folderDir = ownerRawDirOf('faster-checkout')

  const first = raw()

  assert.deepEqual(readdirSync(folderDir).sort(), ['brief.docx', 'limits.txt', 'prices.pdf'], 'nothing that a document never named')
  assert.ok(first.includes(`  Kept in Workdesk: ${prices} -> ${join(folderDir, 'prices.pdf')}\n`), first)
  assert.ok(first.includes(`  Not kept in Workdesk: ${gone} (an earlier version named it, and it is no longer there)\n`), first)
  assert.ok(first.includes(`  saved  ${join(folderDir, 'brief.docx')}  (#context:${idOf(context)})\n`), 'no second copy of a document that is clean already')
  assert.ok(first.includes(`  waiting  ${join(folderDir, 'limits.txt')}\n`), first)
  assert.match(readFileSync(savedFileOf(context), 'utf8'), new RegExp(`## Source\\n\\n\`${join(folderDir, 'brief.docx')}\`\\n\\n## In short`))
  assert.equal(runWorkdesk(['check', '--no-open', LAYOUT_FILES.context, savedFileOf(context)]).status, 0)
  assert.ok(readFileSync(epicFile, 'utf8').endsWith(cleanEpic), 'the old links stay out of the epic')
  assert.ok(existsSync(prices), 'the original stays')

  rmSync(join(folderDir, 'prices.pdf'))
  assert.doesNotMatch(raw(), /prices\.pdf|gone\.pdf/, 'a file that was deleted afterwards does not come back')
})

test('a file that only a replaced version still names is found again, and what Source says is kept', () => {
  const brief = dropFile(downloadsDir(), 'brief.docx')
  const prices = dropFile(downloadsDir(), 'prices.pdf')
  utimesSync(brief, new Date('2020-01-01'), new Date('2020-01-01'))
  const olderContext = save('context', contextFrom('None.'))
  const olderEpic = save('epic', VALID_EPIC)
  nameInSavedFile(savedFileOf(olderContext), '## Source\n\nNone.', `## Source\n\n\`${brief}\``)
  nameInSavedFile(savedFileOf(olderEpic), '## Documents\n\nNone.', `## Documents\n\n- \`${prices}\`: what it costs.`)
  const replace = (kind, older, input) =>
    runWorkdesk(['save', '--no-open', '--replaces', idOf(older), LAYOUT_FILES[kind]], { input })
  const context = replace('context', olderContext, contextFrom('A Word file by Sam, 3 May 2026.'))
  replace('epic', olderEpic, VALID_EPIC)

  const tidied = runWorkdesk(['tidy'])

  assert.equal(tidied.status, 0, tidied.stderr)
  assert.ok(existsSync(ownerRawDirOf('faster-checkout', 'prices.pdf')), tidied.stdout)
  assert.ok(
    readFileSync(savedFileOf(context), 'utf8').includes(`## Source\n\n\`${rawDirOf('brief.docx')}\`\n\nA Word file by Sam, 3 May 2026.\n\n## In short`),
    tidied.stdout,
  )
})

test('the epic and context skills take in the raw folder, and every skill says that named documents are copied', () => {
  const epicSkill = readFileSync(SKILL_FILES.epic, 'utf8')
  const contextSkill = readFileSync(SKILL_FILES.context, 'utf8')
  const ruleOf = kind => /^- \*\*Any other document the text names,\*\*.*$/m.exec(readFileSync(SKILL_FILES[kind], 'utf8'))?.[0]

  for (const skill of [epicSkill, contextSkill]) {
    assert.ok(skill.includes('workdesk raw'), 'it looks for what was dropped')
  }
  for (const state of ['waiting', 'changed', 'saved', 'missing']) {
    assert.ok(epicSkill.includes(`- **\`${state}\`:**`), state)
  }
  assert.ok(contextSkill.includes('--raw-folder'), 'the raw file goes to the folder of its epic')
  assert.ok(ruleOf('plan'))
  for (const kind of KINDS) {
    assert.equal(ruleOf(kind), ruleOf('plan'), kind)
  }
})

test('a tool belongs to Workdesk, is found from every folder and comes first in each of its repositories', async t => {
  const billingDir = createBilling()
  const elsewhereDir = createBilling('elsewhere')
  const releaseHelper = save('tool', VALID_TOOL, { cwd: homeDir() })
  const logViewer = save('tool', VALID_TOOL.replace('# Release Helper', '# Log Viewer').replace('- `billing`: runs it in its own pipeline.\n', ''))
  assert.equal(releaseHelper.status, 0, releaseHelper.stderr)
  assert.equal(logViewer.status, 0, logViewer.stderr)
  changedOn(releaseHelper, '2026-01-01')
  changedOn(logViewer, '2026-03-01')
  const text = readFileSync(savedFileOf(releaseHelper), 'utf8')

  assert.equal(savedFileOf(releaseHelper), join(sandbox.storeDir, 'Tools', 'release-helper', `${idOf(releaseHelper)}.md`))
  assert.match(text, /^project: Workdesk\nbranch: none\ncommit: none$/m)
  assert.ok(!text.includes(homeDir()), 'the folder it was saved from is not recorded')

  const lines = [`tool  ${savedFileOf(releaseHelper)}  Release Helper\n`, `tool  ${savedFileOf(logViewer)}  Log Viewer\n`]
  const listedIn = cwd => runWorkdesk(['list', 'tool'], { cwd }).stdout
  assert.equal(listedIn(billingDir), `${lines[0]}For every project:\n${lines[1]}`)
  assert.equal(listedIn(elsewhereDir), `For every project:\n${lines[1]}${lines[0]}`)
  assert.equal(listedIn(sandbox.repositoryDir), `${lines[1]}${lines[0]}`)
  assert.ok(runWorkdesk(['show', 'tool'], { cwd: billingDir }).stdout.startsWith(`File: ${savedFileOf(releaseHelper)}\n`))

  const { body: index } = await fetchJson(`${await startServer(t)}/api/index`)
  assert.deepEqual(index.documents.find(({ id }) => id === idOf(releaseHelper)).repositories, ['acme-api', 'billing'])
})

test('repository paths outside the session provide evidence to distinguish a saved tool from a new one', () => {
  const knownRepo = createBilling('work trees/release-helper')
  const newRepo = join(sandbox.dir, 'work trees', 'log-viewer')
  const bareDir = join(newRepo, '.bare')
  const mainDir = join(newRepo, 'main')
  const featureDir = join(newRepo, 'feature branch')
  const remote = repo => `https://example.com/acme/${basename(repo)}.git`
  assert.equal(runGit(knownRepo, 'remote', 'add', 'origin', remote(knownRepo)).status, 0)
  mkdirSync(newRepo, { recursive: true })
  assert.equal(runGit(newRepo, 'clone', '-q', '--bare', knownRepo, bareDir).status, 0)
  assert.equal(runGit(bareDir, 'remote', 'set-url', 'origin', remote(newRepo)).status, 0)
  writeFileSync(join(newRepo, '.git'), 'gitdir: ./.bare\n')
  assert.equal(runGit(bareDir, 'worktree', 'add', '-q', mainDir, 'main').status, 0)
  assert.equal(runGit(bareDir, 'worktree', 'add', '-q', '-b', 'feature', featureDir).status, 0)
  writeFileSync(join(mainDir, 'README.md'), '# Log Viewer\n\nFind errors in developer build logs.\n')

  const knownDocument = VALID_TOOL.replace(
    /## Repositories\n[\s\S]*?\n## Documents/,
    `## Repositories\n\n- \`release-helper\`: holds the command.\n  - Path: \`${knownRepo}\`\n  - Remote: \`${remote(knownRepo)}\`\n\n## Documents`,
  )
  const saved = save('tool', knownDocument, { cwd: homeDir() })
  assert.equal(saved.status, 0, saved.stderr)

  // The skill runs in the original session, so use explicit git paths and the whole saved id.
  const listed = runWorkdesk(['list', 'tool'])
  assert.equal(listed.status, 0, listed.stderr)
  assert.equal(listed.stdout, `For every project:\ntool  ${savedFileOf(saved)}  Release Helper\n`)
  const shown = runWorkdesk(['show', 'tool', idOf(saved)])
  assert.equal(shown.status, 0, shown.stderr)
  assert.ok(shown.stdout.includes(`Path: \`${knownRepo}\``))
  assert.ok(shown.stdout.includes(`Remote: \`${remote(knownRepo)}\``))

  const root = runGit(sandbox.repositoryDir, '-C', knownRepo, 'rev-parse', '--show-toplevel')
  assert.equal(root.status, 0, root.stderr)
  assert.equal(root.stdout.trim(), knownRepo)
  assert.notEqual(runGit(newRepo, 'rev-parse', '--show-toplevel').status, 0, 'the main folder contains a bare repo instead of a checkout')
  for (const path of [newRepo, bareDir, mainDir, featureDir]) {
    const common = runGit(sandbox.repositoryDir, '-C', path, 'rev-parse', '--path-format=absolute', '--git-common-dir')
    assert.equal(common.status, 0, common.stderr)
    assert.equal(common.stdout.trim(), bareDir)
    const origin = runGit(sandbox.repositoryDir, '-C', path, 'remote', 'get-url', 'origin')
    assert.equal(origin.status, 0, origin.stderr)
    assert.equal(origin.stdout.trim(), remote(newRepo))
  }
  const worktrees = runGit(sandbox.repositoryDir, '-C', bareDir, 'worktree', 'list', '--porcelain')
  assert.equal(worktrees.status, 0, worktrees.stderr)
  assert.ok(worktrees.stdout.includes(`worktree ${mainDir}\n`))
  assert.ok(worktrees.stdout.includes(`worktree ${featureDir}\n`))
  assert.ok(!shown.stdout.includes(newRepo), 'a single saved tool is not proof the other repository belongs to it')
  assert.match(readFileSync(join(mainDir, 'README.md'), 'utf8'), /# Log Viewer\n\nFind errors in developer build logs\./)
})

test('a tool that was filed under a project is read where it is', () => {
  const { path } = saveInOldFolder('tool', VALID_TOOL, 'home')

  assert.ok(runWorkdesk(['list', 'tool'], { cwd: homeDir() }).stdout.includes(`tool  ${path}  Release Helper\n`))
  assert.ok(existsSync(path))
})

test('a tool has a raw folder of its own, also beside an epic of the same name', () => {
  const guide = dropFile(downloadsDir(), 'guide.pdf')
  const epic = save('epic', VALID_EPIC.replace('# Faster Checkout', '# Release Helper'))
  const tool = save('tool', VALID_TOOL.replace('## Documents\n\nNone.', `## Documents\n\n- \`${guide}\`: the guide.`))
  const folderDir = join(sandbox.storeDir, 'Tools', 'release-helper-2', 'Raw')

  assert.ok(epic.stdout.includes(`Raw folder: ${ownerRawDirOf('release-helper')}\n`), epic.stdout)
  assert.ok(tool.stdout.includes(`Raw folder: ${folderDir}\n`), tool.stdout)
  assert.deepEqual(readdirSync(folderDir), ['guide.pdf'])
  assert.deepEqual(readdirSync(ownerRawDirOf('release-helper')), [])
  assert.ok(raw().includes(`Raw folder of Release Helper, #tool:${idOf(tool)}: ${folderDir}\n  waiting  ${join(folderDir, 'guide.pdf')}\n`))
})

test('the epic and tool skills each take in only their own raw folders, and only when asked', () => {
  for (const [kind, other] of [['epic', 'tool'], ['tool', 'epic']]) {
    const skill = readFileSync(SKILL_FILES[kind], 'utf8')

    assert.ok(skill.includes(`Avoid running \`workdesk raw\` on read-only ${kind} questions or quick one-line notes.`), kind)
    assert.ok(skill.includes(`**Take in only the folders of ${kind}s.**`), kind)
    assert.ok(skill.includes(`Leave those: \`/workdesk:${other}\` takes them in.`), kind)
    assert.ok(skill.includes('/workdesk:context <file>'), 'one command cleans raw documents')
  }
})

test('interactive setup, epic and tool skills request actual user choices and can fall back to chat', () => {
  for (const kind of ['setup', 'epic', 'tool']) {
    const skill = readFileSync(join(PLUGIN_DIR, 'skills', kind, 'SKILL.md'), 'utf8')
    const [, frontMatter, instructions] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(skill)

    // A context: fork subagent cannot call AskUserQuestion, even if it is in allowed-tools.
    assert.doesNotMatch(frontMatter, /^context:\s*fork$/m, kind)
    assert.match(frontMatter, /^model: sonnet$/m, kind)
    assert.match(frontMatter, /^allowed-tools:.*\bAskUserQuestion\b/m, kind)
    assert.match(instructions, /call `AskUserQuestion`/, kind)
    assert.match(instructions, /`multiSelect: true`/, kind)
    assert.match(instructions, /unavailable or fails[^\n]*\bwait\b/, kind)
  }
})

test('epic and tool skills collect evidence from the supplied path before asking', () => {
  for (const kind of ['epic', 'tool']) {
    const skill = readFileSync(SKILL_FILES[kind], 'utf8')
    const [, discovery] = /^## 2\.[^\n]*\n([\s\S]*?)^## 3\./m.exec(skill)

    assert.match(skill, /^allowed-tools:.*\bRead\b.*\bGlob\b.*\bGrep\b/m, kind)
    assert.match(skill, /^allowed-tools:.*Bash\(git -C \* rev-parse \*\).*Bash\(git -C \* remote get-url \*\).*Bash\(git -C \* worktree list --porcelain\)/m, kind)
    for (const command of ['rev-parse --show-toplevel', 'rev-parse --path-format=absolute --git-common-dir', 'remote get-url origin', 'worktree list --porcelain']) {
      assert.ok(discovery.includes(command), `${kind}: ${command}`)
    }
    assert.ok(discovery.includes('`.bare`'), kind)
    const question = discovery.indexOf('call `AskUserQuestion`')
    assert.ok(question > 0, kind)
    for (const evidence of ['README', `workdesk show ${kind} <id>`]) {
      assert.ok(discovery.indexOf(evidence) >= 0 && discovery.indexOf(evidence) < question, `${kind} checks ${evidence} before asking`)
    }
    assert.match(discovery, /unknown optional fields[^\n]*`None\.`/, kind)
  }
})

test('the plan, draft and setup skills know a saved tool', () => {
  const planSkill = readFileSync(SKILL_FILES.plan, 'utf8')
  const draftSkill = readFileSync(SKILL_FILES.draft, 'utf8')

  assert.ok(planSkill.includes('read any epic, tool, plan, work log or handoff'))
  assert.ok(draftSkill.includes('workdesk list tool'))
  assert.ok(draftSkill.includes('run `/workdesk:tool` to add it'))
  assert.ok(readFileSync(join(PLUGIN_DIR, 'skills', 'setup', 'SKILL.md'), 'utf8').includes('workdesk list tool'))
})

const VALID_DOC = `# Payment Retry Flow

## Epic or tool

None.

## In short

Retries failed invoice charges with exponential backoff across billing and the API gateway. This document covers retry scheduling and idempotency keys, and leaves out refund handling.

## Repositories

- \`acme-api\`: accepts checkout requests and forwards idempotency keys.
  - Path: \`/Users/sam/src/acme-api\`
  - Branch: \`main\`
  - Verified commit: \`abc1234\` (2026-12-29)
- \`billing\`: schedules and executes invoice charge retries.
  - Path: \`/Users/sam/src/billing\`
  - Branch: \`main\`
  - Verified commit: \`def5678\` (2026-12-29)

## How it works

### Retry queue

Failed charges are written with an idempotency key and retried with exponential backoff.

## Key files and symbols

| Repository | File | Symbol or area | Role |
| --- | --- | --- | --- |
| \`billing\` | \`src/retries.ts\` | \`scheduleRetry\` | Enqueues failed charges |

## Constraints and gotchas

- **Idempotency keys** must stay unique per invoice attempt.

## Related documents

None.

## Open questions

None.
`

test('a codebase doc belongs to Workdesk, enforces title case, and lists under each covered repository', async t => {
  const billingDir = createBilling()
  const elsewhereDir = createBilling('elsewhere')
  const rejected = save('doc', VALID_DOC.replace('# Payment Retry Flow', '# Payment retry flow'), { cwd: homeDir() })
  assert.equal(rejected.status, 1)
  assert.match(rejected.stderr, /write the title in title case: # Payment Retry Flow/)

  const retryFlow = save('doc', VALID_DOC, { cwd: homeDir() })
  const authContract = save(
    'doc',
    VALID_DOC.replace('# Payment Retry Flow', '# Auth Contract').replace('- `billing`: schedules and executes invoice charge retries.\n  - Path: `/Users/sam/src/billing`\n  - Branch: `main`\n  - Verified commit: `def5678` (2026-12-29)\n', ''),
  )
  const concepts = save(
    'doc',
    VALID_DOC.replace('# Payment Retry Flow', '# Idempotency Principles').replace(/## Repositories\n[\s\S]*?\n## How it works/, '## Repositories\n\nNone.\n\n## How it works'),
  )
  const billingOnly = save(
    'doc',
    VALID_DOC.replace('# Payment Retry Flow', '# Billing Retry Rules').replace('- `acme-api`: accepts checkout requests and forwards idempotency keys.\n  - Path: `/Users/sam/src/acme-api`\n  - Branch: `main`\n  - Verified commit: `abc1234` (2026-12-29)\n', ''),
  )
  for (const saved of [retryFlow, authContract, concepts, billingOnly]) {
    assert.equal(saved.status, 0, saved.stderr)
  }
  changedOn(retryFlow, '2026-01-01')
  changedOn(authContract, '2026-02-01')
  changedOn(concepts, '2026-03-01')
  changedOn(billingOnly, '2026-04-01')

  const text = readFileSync(savedFileOf(retryFlow), 'utf8')
  assert.equal(savedFileOf(retryFlow), join(sandbox.storeDir, 'Personal', 'Codebase Docs', `${idOf(retryFlow)}.md`))
  assert.equal(savedFileOf(billingOnly), join(sandbox.storeDir, 'Projects', 'billing', 'Codebase Docs', `${idOf(billingOnly)}.md`))
  assert.match(text, /^project: Workdesk\nbranch: none\ncommit: none$/m)
  assert.ok(!text.includes(homeDir()), 'the folder it was saved from is not recorded')

  const lineOf = (saved, title) => `doc  ${savedFileOf(saved)}  ${title}\n`
  const listedIn = cwd => runWorkdesk(['list', 'doc'], { cwd }).stdout
  assert.equal(
    listedIn(billingDir),
    `${lineOf(billingOnly, 'Billing Retry Rules')}${lineOf(retryFlow, 'Payment Retry Flow')}For every project:\n${lineOf(concepts, 'Idempotency Principles')}${lineOf(authContract, 'Auth Contract')}`,
  )
  assert.equal(
    listedIn(sandbox.repositoryDir),
    `${lineOf(authContract, 'Auth Contract')}${lineOf(retryFlow, 'Payment Retry Flow')}For every project:\n${lineOf(billingOnly, 'Billing Retry Rules')}${lineOf(concepts, 'Idempotency Principles')}`,
  )
  assert.equal(
    listedIn(elsewhereDir),
    `For every project:\n${lineOf(billingOnly, 'Billing Retry Rules')}${lineOf(concepts, 'Idempotency Principles')}${lineOf(authContract, 'Auth Contract')}${lineOf(retryFlow, 'Payment Retry Flow')}`,
  )

  const { body: index } = await fetchJson(`${await startServer(t)}/api/index`)
  assert.deepEqual(index.documents.find(({ id }) => id === idOf(retryFlow)).repositories, ['acme-api', 'billing'])
  assert.equal(index.documents.find(({ id }) => id === idOf(concepts)).repositories, undefined)
  assert.deepEqual(index.documents.find(({ id }) => id === idOf(billingOnly)).repositories, ['billing'])
})

test('a codebase doc links both ways with its epic or tool via plain #epic and #tool references', async t => {
  const epic = save('epic', VALID_EPIC)
  const tool = save('tool', VALID_TOOL)
  assert.equal(epic.status, 0, epic.stderr)
  assert.equal(tool.status, 0, tool.stderr)

  const epicDoc = save('doc', VALID_DOC.replace('## Epic or tool\n\nNone.', `## Epic or tool\n\n#epic:${idOf(epic)}`))
  const toolDoc = save(
    'doc',
    VALID_DOC.replace('# Payment Retry Flow', '# Release Helper Internals').replace('## Epic or tool\n\nNone.', `## Epic or tool\n\n#tool:${idOf(tool)}`),
  )
  assert.equal(epicDoc.status, 0, epicDoc.stderr)
  assert.equal(toolDoc.status, 0, toolDoc.stderr)

  const baseUrl = await startServer(t)
  const { body: epicDocData } = await fetchJson(`${baseUrl}/api/doc/doc/Workdesk/${idOf(epicDoc)}`)
  const { body: epicData } = await fetchJson(`${baseUrl}/api/doc/epic/Workdesk/${idOf(epic)}`)
  const { body: toolDocData } = await fetchJson(`${baseUrl}/api/doc/doc/Workdesk/${idOf(toolDoc)}`)
  const { body: toolData } = await fetchJson(`${baseUrl}/api/doc/tool/Workdesk/${idOf(tool)}`)

  assert.ok(epicDocData.sections.find(section => section.name === 'Epic or tool').links[`#epic:${idOf(epic)}`])
  assert.ok(epicData.backlinks.some(backlink => backlink.kind === 'doc' && backlink.id === idOf(epicDoc)))
  assert.ok(toolDocData.sections.find(section => section.name === 'Epic or tool').links[`#tool:${idOf(tool)}`])
  assert.ok(toolData.backlinks.some(backlink => backlink.kind === 'doc' && backlink.id === idOf(toolDoc)))
})

test('the doc skill is interactive, read-only, cross-repo by default, and integrated across skills', () => {
  const docSkill = readFileSync(SKILL_FILES.doc, 'utf8')
  const [, frontMatter, instructions] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(docSkill)

  assert.doesNotMatch(frontMatter, /^context:\s*fork$/m)
  assert.match(frontMatter, /^model: sonnet$/m)
  assert.match(frontMatter, /^allowed-tools:.*\bRead\b.*\bGlob\b.*\bGrep\b.*\bAskUserQuestion\b/m)
  assert.match(frontMatter, /^allowed-tools:.*Bash\(git -C \* rev-parse \*\).*Bash\(git -C \* remote get-url \*\).*Bash\(git -C \* worktree list --porcelain\)/m)
  for (const needle of [
    'rev-parse --show-toplevel',
    'rev-parse --path-format=absolute --git-common-dir',
    'remote get-url origin',
    'worktree list --porcelain',
    '`.bare`',
    'Cross-repository by default; single-repository only when asked.',
    'Verified commit',
    'workdesk search --kind doc',
    '## 7. Refresh a saved codebase doc',
    'call `AskUserQuestion`',
    '`multiSelect: true`',
    'workdesk check --no-open "${CLAUDE_PLUGIN_ROOT}/layouts/epic.json"',
  ]) {
    assert.ok(instructions.includes(needle), `doc skill includes ${needle}`)
  }

  assert.ok(readFileSync(SKILL_FILES.plan, 'utf8').includes('workdesk search --kind doc'))
  assert.ok(readFileSync(SKILL_FILES.epic, 'utf8').includes('/workdesk:doc'))
  assert.ok(readFileSync(SKILL_FILES.tool, 'utf8').includes('/workdesk:doc'))
  assert.ok(readFileSync(SKILL_FILES.handoff, 'utf8').includes('#doc:<id>'))
  assert.ok(readFileSync(SKILL_FILES.draft, 'utf8').includes('codebase docs'))
  assert.ok(readFileSync(PICKUP_SKILL_FILE, 'utf8').includes('`doc`'))
})

test('workdesk search searches across kinds, filters by kind and archive state, and rejects bad inputs', () => {
  const plan = save('plan', VALID_PLAN.replace('gateway', 'payment webhook gateway'))
  const doc = save('doc', VALID_DOC)
  const replaced = save('doc', VALID_DOC.replace('# Payment Retry Flow', '# Old Retry Flow').replace('exponential backoff', 'webhook backoff'))
  const newer = runWorkdesk(['save', '--no-open', '--replaces', idOf(replaced), LAYOUT_FILES.doc], {
    input: VALID_DOC.replace('# Payment Retry Flow', '# New Retry Flow').replace('exponential backoff', 'linear delay'),
  })
  const archived = save('doc', VALID_DOC.replace('# Payment Retry Flow', '# Archived Retry Flow').replace('exponential backoff', 'archived backoff'))
  assert.equal(plan.status, 0, plan.stderr)
  assert.equal(doc.status, 0, doc.stderr)
  assert.equal(replaced.status, 0, replaced.stderr)
  assert.equal(newer.status, 0, newer.stderr)
  assert.equal(archived.status, 0, archived.stderr)
  const archivedFile = savedFileOf(archived)
  writeFileSync(archivedFile, readFileSync(archivedFile, 'utf8').replace('\n---\n', '\narchived: 2026-12-29T10:00:00+0000\n---\n'))

  const crossKind = runWorkdesk(['search', 'payment'])
  assert.equal(crossKind.status, 0, crossKind.stderr)
  assert.match(crossKind.stdout, new RegExp(`^#doc:${idOf(doc)}  Payment Retry Flow  — .+`, 'm'))
  assert.match(crossKind.stdout, new RegExp(`^#plan:${idOf(plan)}  Move sign-in to the payment webhook gateway  — .+`, 'm'))

  const docOnly = runWorkdesk(['search', '--kind', 'doc', 'backoff'])
  assert.equal(docOnly.status, 0, docOnly.stderr)
  assert.match(docOnly.stdout, new RegExp(`#doc:${idOf(doc)}`))
  assert.doesNotMatch(docOnly.stdout, new RegExp(idOf(replaced)), 'replaced doc is excluded')
  assert.doesNotMatch(docOnly.stdout, new RegExp(idOf(archived)), 'archived doc is excluded by default')

  const withArchived = runWorkdesk(['search', '--kind', 'doc', '--archived', 'backoff'])
  assert.equal(withArchived.status, 0, withArchived.stderr)
  assert.match(withArchived.stdout, new RegExp(`#doc:${idOf(doc)}`))
  assert.match(withArchived.stdout, new RegExp(`#doc:${idOf(archived)}`))
  assert.doesNotMatch(withArchived.stdout, new RegExp(idOf(replaced)), 'replaced doc stays excluded')

  const byRepo = runWorkdesk(['search', '--kind', 'doc', 'billing'])
  assert.equal(byRepo.status, 0, byRepo.stderr)
  assert.match(byRepo.stdout, new RegExp(`#doc:${idOf(doc)}`))

  const unseenKind = runWorkdesk(['search', '--kind', 'review', 'backoff'])
  assert.equal(unseenKind.status, 0, unseenKind.stderr)
  assert.equal(unseenKind.stdout, 'No documents match "backoff".\n')

  assert.equal(runWorkdesk(['search']).status, 2)
  assert.equal(runWorkdesk(['search', '   ']).status, 2)
  assert.equal(runWorkdesk(['search', '--kind', '../bad', 'backoff']).status, 2)
})

test('the name of an epic and of a context document is in title case', () => {
  const refusedAs = (written, wanted) => {
    const rejected = save('epic', VALID_EPIC.replace('# Faster Checkout', `# ${written}`))

    assert.equal(rejected.status, 1, written)
    assert.ok(rejected.stderr.includes(`- write the title in title case: # ${wanted}. `), rejected.stderr)
  }

  refusedAs('Faster checkout', 'Faster Checkout')
  refusedAs('the end of the old basket: a plan', 'The End of the Old Basket: A Plan')
  refusedAs('what we log in', 'What We Log In')
  assert.match(save('context', VALID_CONTEXT.replace('# Checkout Brief', '# Checkout brief')).stderr, /title case: # Checkout Brief/)

  for (const title of ['Move to `npm` and iOS 19', 'Sign-in for the EU, v2', 'Rollout of billing.js, Part 1 of 3']) {
    const saved = save('epic', VALID_EPIC.replace('# Faster Checkout', `# ${title}`))
    assert.equal(saved.status, 0, saved.stderr)
  }
  assert.equal(save('plan', VALID_PLAN).status, 0, 'a title that describes work is a sentence, not a name')
})

test('check carries a corrected title over to the name shown in the lists', () => {
  const file = savedFileOf(save('epic', VALID_EPIC))
  writeFileSync(file, readFileSync(file, 'utf8').replace('# Faster Checkout\n', '# Faster "One-Click" Checkout\n'))

  const checked = runWorkdesk(['check', '--no-open', LAYOUT_FILES.epic, file])

  assert.equal(checked.status, 0, checked.stderr)
  assert.match(runWorkdesk(['list', 'epic']).stdout, / {2}Faster "One-Click" Checkout\n$/)
})

test('every skill that writes a document holds the same rule on names, spelling and grammar', () => {
  const ruleOf = kind => /### Names, spelling and grammar\n[\s\S]*?(?=\n### Screenshots\n)/.exec(readFileSync(SKILL_FILES[kind], 'utf8'))?.[0]

  assert.ok(ruleOf('plan')?.includes('title case'))
  for (const kind of KINDS) {
    assert.equal(ruleOf(kind), ruleOf('plan'), kind)
  }
})

const VALID_DRAFT = `# Reply to the billing team about the limit

## For

A message to Sam, who runs billing.

## Text

We're hitting your 50 a second limit on every checkout. Can you raise it before the 11th?

## Check before you send it

None.

## Based on

None.
`

test('save --in files a document with the project in another folder, as if it ran there', () => {
  const billingDir = createBilling()
  runGit(billingDir, 'checkout', '-q', '-b', 'epic/faster-checkout')
  const input = VALID_DRAFT
  const saved = runWorkdesk(['save', '--no-open', '--in', billingDir, LAYOUT_FILES.draft], { input })
  const notThere = runWorkdesk(['save', '--no-open', '--in', join(sandbox.dir, 'gone'), LAYOUT_FILES.draft], { input })

  assert.equal(saved.status, 0, saved.stderr)
  assert.match(readFileSync(savedFileOf(saved), 'utf8'), /^project: billing\nbranch: epic\/faster-checkout$/m)
  assert.equal(savedIdsOf('draft', 'billing').length, 1)
  assert.deepEqual(savedIdsOf('draft'), [])
  assert.equal(notThere.status, 2)
  assert.match(notThere.stderr, /^--in needs the folder of a repository on this computer/)
})

test('the first draft sets the voice up, and every draft follows it and is checked for signs of AI writing', () => {
  const draftSkill = readFileSync(SKILL_FILES.draft, 'utf8')
  const voiceSkill = readFileSync(SKILL_FILES.voice, 'utf8')
  const signsFile = 'skills/draft/signs-of-ai-writing.md'

  assert.ok(draftSkill.includes('workdesk list voice --all'), 'one voice for every project')
  assert.ok(draftSkill.includes('run `/workdesk:voice`'))
  assert.ok(draftSkill.includes('Never draft without a profile'))
  assert.ok(draftSkill.includes('--in "<the repository\'s folder>"'), 'a draft goes to the project it is about')
  assert.ok(draftSkill.includes('add `#draft:<id>` to that epic'))
  assert.ok(draftSkill.includes('Never send or post it yourself'))
  assert.ok(voiceSkill.includes('Generated with|Co-Authored-By'), 'a text written by AI teaches no voice')
  assert.ok(voiceSkill.includes('Never post, change or react to anything on GitHub'))
  assert.ok(voiceSkill.includes('Personal repositories are not evidence'), 'the voice is learned from work')
  assert.ok(voiceSkill.includes('Do not fall back on personal repositories'))
  assert.ok(voiceSkill.includes('Never switch, sign in or read a token yourself'))
  assert.ok(voiceSkill.includes('select(.viewerDidAuthor'), "other people's comments are not the user's voice")
  assert.ok(!/^allowed-tools:.*gh api/m.test(voiceSkill), 'gh api can also write, so the user is asked first')
  for (const skill of [draftSkill, voiceSkill]) {
    assert.ok(skill.includes(`\${CLAUDE_PLUGIN_ROOT}/${signsFile}`))
  }
  assert.ok(readFileSync(join(PLUGIN_DIR, signsFile), 'utf8').includes('wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing'))
})

const VALID_VOICE = `# Tone of Voice

## In short

Plain and friendly.

## Habits

- Opens with the problem.

## Words

| Uses | Instead of |
| --- | --- |
| Many thanks | Best |

## By kind of text

### A review comment

One or two sentences.

## Examples

A review comment:

> This breaks when the list is empty.

## Based on

- 40 pull requests from 2026.
`

test('a voice profile is filed under Personal and not under a project, and every project finds it', () => {
  const billingDir = join(sandbox.dir, 'billing')
  createRepository(billingDir)

  const saved = save('voice', VALID_VOICE)
  const [id] = savedIdsOf('voice')

  assert.equal(saved.status, 0, saved.stderr)
  assert.equal(savedFileOf(saved), join(sandbox.storeDir, 'Personal', 'Voice Profiles', `${id}.md`))
  assert.deepEqual(readdirSync(sandbox.storeDir).filter(name => !name.startsWith('.')), ['Personal'])
  assert.match(readFileSync(savedFileOf(saved), 'utf8'), /^project: Workdesk\nbranch: none\ncommit: none$/m)
  for (const cwd of [sandbox.repositoryDir, billingDir]) {
    assert.ok(runWorkdesk(['list'], { cwd }).stdout.includes(savedFileOf(saved)))
    assert.ok(runWorkdesk(['show', 'voice'], { cwd }).stdout.startsWith(`File: ${savedFileOf(saved)}\n`))
  }

  const replaced = runWorkdesk(['save', '--no-open', '--replaces', id, LAYOUT_FILES.voice], { input: VALID_VOICE, cwd: billingDir })

  assert.equal(replaced.status, 0, replaced.stderr)
  assert.equal(runWorkdesk(['list', 'voice', '--all']).stdout.trim().split('\n').length, 1)
})

test('a voice profile saved under a project is found from every project, with its earlier version and change log', () => {
  const earlier = saveInOldFolder('voice', VALID_VOICE, 'acme-api', '2026-01-02-090000-tone-of-voice')
  const { path, id } = saveInOldFolder('voice', VALID_VOICE, 'acme-api', undefined, `replaces: ${earlier.id}\n`)
  const oldLog = join(sandbox.storeDir, '.changes', 'voice', 'acme-api', `${id}.json`)
  mkdirSync(dirname(oldLog), { recursive: true })
  writeFileSync(oldLog, JSON.stringify({ seen: { title: 'Another title', isArchived: false, sections: [] }, entries: [{ at: '2026-01-04', changes: ['Saved'] }] }))

  const listed = runWorkdesk(['list', 'voice'], { cwd: homeDir() })

  assert.equal(listed.stdout, `For every project:\nvoice  ${path}  Tone of Voice\n`)
  const log = JSON.parse(readFileSync(join(sandbox.storeDir, '.changes', 'voice', 'Workdesk', `${id}.json`), 'utf8'))
  assert.equal(log.entries[0].at, '2026-01-04', 'the log it had is carried on')
  assert.ok(!existsSync(oldLog))
})

test('check leaves a voice profile where it is, because it was given the path', () => {
  const { path } = saveInOldFolder('voice', VALID_VOICE, 'acme-api')
  const checked = runWorkdesk(['check', '--no-open', LAYOUT_FILES.voice, path])

  assert.equal(checked.status, 0, checked.stderr)
  assert.ok(existsSync(path))
})

test('a layout cannot file documents outside the folder of its kind', () => {
  const layout = { ...JSON.parse(readFileSync(LAYOUT_FILES.voice, 'utf8')), filedUnder: '../elsewhere' }
  const saved = runWorkdesk(['save', '--no-open', writeLayoutFile('escaping.json', JSON.stringify(layout))], { input: VALID_VOICE })

  assert.equal(saved.status, 2)
  assert.match(saved.stderr, /filedUnder/)
})

test('a saved voice profile is not collected again, and takes in the notes that come with the plugin once', () => {
  const skill = readFileSync(SKILL_FILES.voice, 'utf8')
  const notes = readFileSync(join(PLUGIN_DIR, 'skills', 'voice', 'voice-notes.md'), 'utf8')
  const { author } = JSON.parse(readFileSync(join(PLUGIN_DIR, '.claude-plugin', 'plugin.json'), 'utf8'))

  assert.ok(skill.includes('Never collect it again on your own'))
  assert.ok(skill.includes('run no `gh` command, and do not ask for texts'))
  assert.ok(skill.includes('${CLAUDE_PLUGIN_ROOT}/skills/voice/voice-notes.md'))
  assert.ok(skill.includes('so that they are not merged twice'))
  assert.ok(skill.includes('**A saved profile names nobody.**'))
  assert.match(notes, /^Dated \d{1,2} \p{L}+ \d{4}\./mu, 'the date tells whether they are merged')
  assert.ok(!notes.includes('@'), 'no address')
  for (const name of author.name.split(' ')) {
    assert.ok(!notes.includes(name), 'the repository is public')
  }
})

const NAMED_EPIC = VALID_EPIC.replace(/## Background\n\n[\s\S]*?(?=\n## Repositories)/, `## Background

- Sam Lee owns the design. Ask Sam for the files, and never mail sam.lee@acme.test.
- **Mark:** runs the load test. Mark each run in \`notes/Mark.md\`, then tell Mark.
- Sam's page is [the board](https://acme.test/Sam), next to GitHub and /Users/Sam/board.

\`\`\`
Sam Lee
\`\`\`
`)

test('names lists the words that may be the name of a person, and not the ordinary ones', () => {
  save('epic', NAMED_EPIC.replace('Ask Sam', 'We mark and ask. Ask Sam'))
  const listed = runWorkdesk(['names'], { cwd: sandbox.dir })
  const found = listed.stdout.split('\n').map(line => line.split('  ')[0])

  assert.equal(listed.status, 0, listed.stderr)
  for (const name of ['Sam Lee', 'Sam', 'Mark', 'sam.lee@acme.test', 'GitHub']) {
    assert.ok(found.includes(name), `${name} in ${listed.stdout}`)
  }
  for (const word of ['Ask', 'Ask Sam', "Sam's"]) {
    assert.ok(!found.includes(word), word)
  }
  assert.match(listed.stdout, /^Sam {2}\(2\) {2}/m, 'code, links and paths are not counted')
})

test('names writes other words for a person, and leaves code, links and ordinary words', () => {
  const file = savedFileOf(save('epic', NAMED_EPIC.replace('Ask Sam', 'We mark and ask. Ask Sam')))
  const places = runWorkdesk(['names', 'Sam Lee'])

  assert.match(places.stdout, /\.md:\d+: - Sam Lee owns the design\./)
  const [, lineNumber] = /\.md:(\d+): - Sam Lee/.exec(places.stdout)
  assert.ok(readFileSync(file, 'utf8').split('\n')[lineNumber - 1].startsWith('- Sam Lee'))

  assert.equal(runWorkdesk(['names', 'Sam Lee', 'the designer']).status, 0)
  assert.equal(runWorkdesk(['names', 'sam.lee@acme.test', 'the designer']).status, 0)
  const replaced = runWorkdesk(['names', 'Sam', 'the designer'])
  const marked = runWorkdesk(['names', 'Mark', 'the tester'])
  const text = readFileSync(file, 'utf8')

  assert.ok(text.includes('- The designer owns the design. We mark and ask. Ask the designer for the files, and never mail the designer.\n'), text)
  assert.ok(text.includes("- The designer's page is [the board](https://acme.test/Sam), next to GitHub and /Users/Sam/board.\n"), text)
  assert.ok(text.includes('```\nSam Lee\n```'), text)
  assert.ok(text.includes('- **Mark:** runs the load test. Mark each run in `notes/Mark.md`, then tell the tester.\n'), text)
  assert.match(replaced.stdout, /Left as written[^\n]*\n[^\n]*the board/)
  assert.match(marked.stdout, /Left as written[^\n]*\n[^\n]*\*\*Mark:\*\*/)
  assert.equal(runWorkdesk(['check', '--no-open', LAYOUT_FILES.epic, file]).status, 0)
})

test('names reaches the title, earlier versions, archived documents, every project and the change log', () => {
  const billingDir = join(sandbox.dir, 'billing')
  createRepository(billingDir)
  const named = VALID_EPIC.replace('# Faster Checkout', '# Handover From Zoë').replace('## Background\n\n', '## Background\n\n- Zoë owns the design.\n')
  const earlier = savedFileOf(save('epic', named))
  const newest = savedFileOf(
    runWorkdesk(['save', '--no-open', '--replaces', earlier, LAYOUT_FILES.epic], { input: named }),
  )
  const plan = savedFileOf(save('plan', VALID_PLAN.replace('- [ ] ', '- [ ] Ask Zoë first. '), { cwd: billingDir }))
  runWorkdesk(['list', '--all', '--history'])
  writeFileSync(plan, readFileSync(plan, 'utf8').replace('- [ ] ', '- [x] ').replace(/^created: /m, 'archived: 2026-12-24 10:00\ncreated: '))
  runWorkdesk(['list', '--all', '--history'])
  const logs = () =>
    readdirSync(join(sandbox.storeDir, '.changes'), { recursive: true })
      .filter(name => name.endsWith('.json'))
      .map(name => readFileSync(join(sandbox.storeDir, '.changes', name), 'utf8'))
      .join('\n')

  assert.ok(logs().includes('Zoë'))
  const replaced = runWorkdesk(['names', 'Zoë', 'the designer'])

  assert.equal(replaced.status, 0, replaced.stderr)
  for (const file of [historyFileOf(earlier), newest, plan]) {
    assert.ok(!readFileSync(file, 'utf8').includes('Zoë'), file)
  }
  assert.match(readFileSync(newest, 'utf8'), /^title: "?Handover From the Designer"?$/m)
  assert.match(readFileSync(newest, 'utf8'), /^# Handover From the Designer$/m)
  assert.ok(!logs().includes('Zoë'))
  assert.equal(runWorkdesk(['check', '--no-open', LAYOUT_FILES.epic, newest]).status, 0)
  assert.equal(runWorkdesk(['names', 'Zoë']).stdout, 'No saved document names Zoë.\n')
})

test('names leaves the text of a draft and the people of a ticket, which are sent with their names', () => {
  const draft = savedFileOf(save('draft', VALID_DRAFT.replace("We're hitting", "Hi Priya, we're hitting").replace('to Sam, who', 'to Priya, who')))
  const ticket = savedFileOf(save('ticket', VALID_TICKET.replace(/## Requester\n\n.*\n/, '## Requester\n\nPriya\n')))

  assert.equal(runWorkdesk(['names', 'Priya', 'the billing lead']).status, 0)
  assert.ok(readFileSync(draft, 'utf8').includes("Hi Priya, we're hitting"))
  assert.ok(readFileSync(draft, 'utf8').includes('A message to the billing lead, who runs billing.'))
  assert.ok(readFileSync(ticket, 'utf8').includes('## Requester\n\nPriya\n'))
})

test('names refuses an empty name and more than it takes', () => {
  for (const wrong of [[''], ['Sam', ' '], ['Sam', 'the', 'designer']]) {
    const refused = runWorkdesk(['names', ...wrong])

    assert.equal(refused.status, 2)
    assert.match(refused.stderr, /^names takes nothing, a name/)
  }
  assert.equal(runWorkdesk(['names']).stdout, 'No saved document holds a word that may be a name.\n')
})

test('no skill asks for the name of a person, and tidy asks the user before it takes names out', () => {
  const tidySkill = readFileSync(join(PLUGIN_DIR, 'skills', 'tidy', 'SKILL.md'), 'utf8')

  for (const kind of KINDS) {
    assert.ok(readFileSync(SKILL_FILES[kind], 'utf8').includes('**Leave out the name of every person,**'), kind)
  }
  assert.ok(tidySkill.includes('workdesk names "Sam Lee" "the designer"'))
  assert.ok(tidySkill.includes('Wait for the answer, and change nothing before it'))
  assert.ok(tidySkill.includes('cannot be undone'))
})

test('the setup skill asks, waits, and leaves the saving to the commands that do it', () => {
  const skill = readFileSync(join(PLUGIN_DIR, 'skills', 'setup', 'SKILL.md'), 'utf8')

  assert.match(skill, /^name: setup$/m)
  assert.match(skill, /^allowed-tools: Bash\(workdesk \*\)( |$)/m)
  for (const command of ['/workdesk:goals', '/workdesk:epic', '/workdesk:tool', '/workdesk:context', '/workdesk:voice', '"${CLAUDE_PLUGIN_ROOT}/bin/workdesk" install']) {
    assert.ok(skill.includes(command), `it uses ${command}`)
  }
  assert.ok(!skill.includes('workdesk save'), 'it writes no document itself')
  assert.ok(skill.includes('Never answer a question for the user'))
  assert.ok(skill.includes('Save each part before you ask about the next'), 'stopping halfway loses nothing')
  assert.match(skill, /Forward the rest of the arguments[^\n]*paths/)
  for (const kind of ['epic', 'tool']) {
    assert.match(skill, new RegExp(`Run \`/workdesk:${kind}\` through the Skill tool[^\\n]*original request`))
  }
})

test('the typeahead offers exactly the parts that the setup skill takes', () => {
  const skill = readFileSync(join(PLUGIN_DIR, 'skills', 'setup', 'SKILL.md'), 'utf8')
  const hooksModule = readFileSync(join(PLUGIN_DIR, 'hooks', 'register.tsx'), 'utf8')
  const [, partsInHint] = /^argument-hint: "\[what to set up: (.+)\]"$/m.exec(skill)
  const [, setupWords] = /typedAs: \['\/workdesk:setup'.*?words: \[(.*?)\n    \]/s.exec(hooksModule)

  assert.deepEqual(
    Array.from(setupWords.matchAll(/text: '([a-z]+)'/g), ([, word]) => word),
    partsInHint.split(/, | or /),
  )
})

const writeLayoutFile = (fileName, fileText) => {
  const layoutFile = join(sandbox.dir, fileName)
  writeFileSync(layoutFile, fileText)

  return layoutFile
}

const changePlanLayout = changes =>
  JSON.stringify({ ...JSON.parse(readFileSync(LAYOUT_FILES.plan, 'utf8')), ...changes })

test('save and template refuse a layout file that is missing, malformed or names a kind that is no folder name', () => {
  const unusableLayoutFiles = [
    undefined,
    join(sandbox.dir, 'no-such-layout.json'),
    writeLayoutFile('not-json.json', 'kind: plan'),
    writeLayoutFile('no-sections.json', changePlanLayout({ sections: [] })),
    writeLayoutFile('no-label.json', changePlanLayout({ label: undefined })),
    writeLayoutFile('escaping-kind.json', changePlanLayout({ kind: '../elsewhere' })),
    writeLayoutFile('hidden-kind.json', changePlanLayout({ kind: '.hidden' })),
  ]

  for (const layoutFile of unusableLayoutFiles) {
    for (const commandName of ['save', 'template']) {
      const refused = runWorkdesk([commandName, layoutFile].filter(Boolean), { input: VALID_PLAN })

      assert.equal(refused.status, 2, String(layoutFile))
      assert.match(refused.stderr, new RegExp(`^${commandName} needs the layout file of a kind of document`))
    }
  }
  assert.ok(!existsSync(sandbox.storeDir), 'nothing was saved')
})

test('an unknown command prints the usage', () => {
  const answered = runWorkdesk(['frobnicate'])

  assert.equal(answered.status, 2)
  assert.match(answered.stderr, /^Usage: workdesk \[command\]/)
})

test('list prints this project\'s documents of every kind, and of one kind when asked', () => {
  save('plan', VALID_PLAN)
  save('ticket', VALID_TICKET)
  saveHandoff('acme-api', '2026-03-05-101500-login-work', 'Login work')
  const otherRepositoryDir = join(sandbox.dir, 'billing')
  createRepository(otherRepositoryDir)
  save('log', VALID_LOG, { cwd: otherRepositoryDir })

  const everything = runWorkdesk(['list'])
  const ticketsOnly = runWorkdesk(['list', 'ticket'])

  assert.equal(everything.status, 0)
  assert.match(everything.stdout, /^plan {2}\S+\/Projects\/acme-api\/Plans\/\S+\.md {2}Move sign-in to the gateway {2}\[0\/2\]$/m)
  assert.match(everything.stdout, /^ticket {2}\S+ {2}Reset password email is never sent {2}\[0\/2\]$/m)
  assert.match(everything.stdout, /^handoff {2}\S+ {2}Login work$/m)
  assert.doesNotMatch(everything.stdout, /Fixed the reset email queue/)
  assert.match(ticketsOnly.stdout, /^ticket {2}/)
  assert.equal(ticketsOnly.stdout.trim().split('\n').length, 1)
})

test('list says so when the project has nothing saved', () => {
  const listed = runWorkdesk(['list'])

  assert.equal(listed.status, 0)
  assert.equal(listed.stdout, 'No documents saved for acme-api.\n')
})

test('list --all prints the documents of every project, and of one kind when asked', () => {
  save('plan', VALID_PLAN)
  const otherRepositoryDir = join(sandbox.dir, 'billing')
  createRepository(otherRepositoryDir)
  save('log', VALID_LOG, { cwd: otherRepositoryDir })

  const everything = runWorkdesk(['list', '--all'])
  const logsOnly = runWorkdesk(['list', 'log', '--all'])

  assert.equal(everything.status, 0, everything.stderr)
  assert.match(everything.stdout, /^plan {2}\S+\/Projects\/acme-api\/Plans\/\S+\.md {2}Move sign-in to the gateway {2}\[0\/2\]$/m)
  assert.match(everything.stdout, /^log {2}\S+\/Projects\/billing\/Work Logs\/\S+\.md {2}Fixed the reset email queue {2}\[0\/1\]$/m)
  assert.equal(logsOnly.stdout.trim().split('\n').length, 1)
  assert.match(logsOnly.stdout, /^log {2}/)
})

test('list --since prints only the documents saved on that day or later', () => {
  saveHandoff('acme-api', '2026-03-04-101500-old-work', 'Old work')
  saveHandoff('acme-api', '2026-03-05-080000-login-work', 'Login work')
  saveHandoff('acme-api', 'notes', 'Undated notes')

  const listed = runWorkdesk(['list', '--since', '2026-03-05'])
  const nothingSince = runWorkdesk(['list', '--all', '--since', '2026-03-06'])

  assert.equal(listed.status, 0, listed.stderr)
  assert.match(listed.stdout, /^handoff {2}\S+ {2}Login work\n$/)
  assert.equal(nothingSince.stdout, 'No documents saved since 2026-03-06.\n')
})

test('list refuses a day that is not written YYYY-MM-DD, and an option it does not know', () => {
  for (const listArguments of [['--since', 'yesterday'], ['--since'], ['--everything'], ['plan', 'log']]) {
    const refused = runWorkdesk(['list', ...listArguments])

    assert.equal(refused.status, 2, listArguments.join(' '))
    assert.match(
      refused.stderr,
      /^list takes a kind, --all for every project, --for <epic or tool> for the documents that belong to it, --fast to list without updating change logs or looking for misplaced files, --history for the documents that are archived or that a newer one replaces, and --since <YYYY-MM-DD>\.\n$/,
    )
  }
})

test('the index page is the web app, and its data lists every document from every project, newest first', async t => {
  save('plan', VALID_PLAN)
  save('ticket', VALID_TICKET)
  saveHandoff('billing', '2020-01-01-090000-old-billing-work', 'Old billing work')
  const [planId] = savedIdsOf('plan')
  const [ticketId] = savedIdsOf('ticket')
  const baseUrl = await startServer(t)

  const page = await fetchPage(`${baseUrl}/?kind=ticket`)
  const { status, body: index } = await fetchJson(`${baseUrl}/api/index`)
  const listed = index.documents.map(document => `${document.kind}/${document.project}/${document.id}`)

  assert.equal(page.status, 200)
  assert.match(page.headers.get('content-type'), /^text\/html/)
  assert.ok(page.body.includes(WEB_APP_MARK))
  assert.equal(status, 200)
  assert.deepEqual(
    [...listed].sort(),
    [`plan/acme-api/${planId}`, `ticket/acme-api/${ticketId}`, 'handoff/billing/2020-01-01-090000-old-billing-work'].sort(),
  )
  assert.equal(listed.at(-1), 'handoff/billing/2020-01-01-090000-old-billing-work', 'newest first')
  assert.equal(index.documents.at(-1).title, 'Old billing work')
  assert.equal(index.documents.at(-1).branch, 'feature/login')
  assert.equal(index.kinds.plan.pluralLabel, 'Plans')
  assert.equal(index.kinds.handoff.command, '/workdesk:handoff')
})

const sectionOf = (document, name) => document.sections.find(section => section.name === name)

test('a ticket gives every field that is set the text its copy button copies', async t => {
  save('ticket', VALID_TICKET)
  const [ticketId] = savedIdsOf('ticket')
  const baseUrl = await startServer(t)

  const page = await fetchPage(`${baseUrl}/doc/ticket/acme-api/${ticketId}`)
  const { body: ticket } = await fetchJson(`${baseUrl}/api/doc/ticket/acme-api/${ticketId}`)

  assert.equal(page.status, 200)
  assert.ok(page.body.includes(WEB_APP_MARK))
  assert.equal(ticket.title, 'Reset password email is never sent')
  assert.equal(ticket.kindInfo.titleLabel, 'name')
  assert.equal(sectionOf(ticket, 'Story type').copyText, 'bug')
  assert.equal(sectionOf(ticket, 'Estimate').copyText, '2')
  assert.equal(sectionOf(ticket, 'Labels').copyText, 'backend\nemail', 'labels copy as plain lines')
  assert.equal(sectionOf(ticket, 'Tasks').copyText, 'Reproduce with a test\nFix the queue name', 'tasks copy as plain lines')
  assert.equal(
    sectionOf(ticket, 'Description').copyText,
    'Asking for a reset shows a success message, but **no email** arrives.\n\n### Steps to reproduce\n\n1. Open `/login` and choose Forgot password.',
    'description copies as markdown',
  )
  assert.equal(sectionOf(ticket, 'Team').isUnset, true, 'a field that is not set has nothing to copy')
  assert.equal(sectionOf(ticket, 'Team').copyText, undefined)
  assert.equal(sectionOf(ticket, 'Story type').isAttribute, true)
  assert.equal(sectionOf(ticket, 'Description').isAttribute, false)
})

test('a plan copies a section as the markdown it was written in, and copies its file path', async t => {
  save('plan', VALID_PLAN)
  const [planId] = savedIdsOf('plan')
  const baseUrl = await startServer(t)

  const { body: plan } = await fetchJson(`${baseUrl}/api/doc/plan/acme-api/${planId}`)

  assert.equal(sectionOf(plan, 'Scope').copyText, '- In: the session check.\n- Out: the login page.')
  assert.equal(plan.path, join(sandbox.storeDir, 'Projects', 'acme-api', 'Plans', `${planId}.md`))
  assert.ok(plan.copyAll.startsWith('# Move sign-in to the gateway\n\n## Goal\n\n'))
})

test('a checklist may start with a line that is not an item, as the plan skill asks for the total of the estimates', () => {
  const saved = save('plan', VALID_PLAN.replace('## Steps\n\n', '## Steps\n\nAbout 1 hour in all.\n\n'))

  assert.equal(saved.status, 0, saved.stderr)
  assert.ok(readFileSync(SKILL_FILES.plan, 'utf8').includes('Start the section with one line giving the total of the estimates'))
})

test('each list of things to do or read is a checklist in its layout', () => {
  const checklistsOf = kind =>
    JSON.parse(readFileSync(LAYOUT_FILES[kind], 'utf8'))
      .sections.filter(section => section.isChecklist)
      .map(section => section.name)

  assert.deepEqual(checklistsOf('handoff'), ['Next steps'])
  assert.deepEqual(checklistsOf('log'), ['To do'])
  assert.deepEqual(checklistsOf('plan'), ['Steps'])
  assert.deepEqual(checklistsOf('pr-guide'), ['Reading order'])
  assert.deepEqual(checklistsOf('ticket'), ['Tasks'])
  assert.deepEqual(checklistsOf('progress'), ['Before the review'])
})

test('a checklist section says how many of its items are done', async t => {
  save('plan', VALID_PLAN.replace('- [ ] Add the middleware.', '- [x] Add the middleware.'))
  const [planId] = savedIdsOf('plan')
  const baseUrl = await startServer(t)

  const { body: plan } = await fetchJson(`${baseUrl}/api/doc/plan/acme-api/${planId}`)

  assert.deepEqual(sectionOf(plan, 'Steps').progress, { done: 1, total: 2 })
  assert.deepEqual(
    plan.sections.filter(section => section.progress !== undefined).map(section => section.name),
    ['Steps'],
    'only the checklist section counts',
  )
})

const tickUrl = (baseUrl, planId, sectionNumber, taskNumber) =>
  `${baseUrl}/api/doc/plan/acme-api/${planId}/sections/${sectionNumber}/tasks/${taskNumber}`

const tick = (url, isDone, { origin = new URL(url).origin, contentType = 'application/json', body } = {}) =>
  fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': contentType, ...(origin === null ? {} : { Origin: origin }) },
    body: body ?? JSON.stringify({ isDone }),
  })

const PLAN_WITH_MORE_TASKS = VALID_PLAN.replace(
  '- [ ] Remove the old check. About 10 minutes.\n',
  '- [ ] Remove the old check. About 10 minutes. Done when `npm test` passes.\n  - [ ] Delete `src/auth.ts`.\n\n```\n- [ ] not a task\n```\n\n- [X] Tell the team.\n',
)
const STEPS_SECTION_NUMBER = 4

test('ticking a box in the browser saves it in the file, and unticking undoes it', async t => {
  save('plan', PLAN_WITH_MORE_TASKS)
  const [planId] = savedIdsOf('plan')
  const planFile = join(sandbox.storeDir, 'Projects', 'acme-api', 'Plans', `${planId}.md`)
  const before = readFileSync(planFile, 'utf8')
  const baseUrl = await startServer(t)

  const ticked = await tick(tickUrl(baseUrl, planId, STEPS_SECTION_NUMBER, 2), true)
  const tickedPlan = await ticked.json()
  const afterTick = readFileSync(planFile, 'utf8')

  assert.equal(ticked.status, 200)
  assert.ok(afterTick.includes('  - [x] Delete `src/auth.ts`.'), 'nested tasks count in order')
  assert.ok(afterTick.includes('```\n- [ ] not a task\n```'), 'code is not a task')
  assert.equal(afterTick.replace('- [x] Delete', '- [ ] Delete'), before, 'nothing else changes')
  assert.deepEqual(sectionOf(tickedPlan, 'Steps').progress, { done: 2, total: 4 })

  const lastTask = await tick(tickUrl(baseUrl, planId, STEPS_SECTION_NUMBER, 3), false)

  assert.equal(lastTask.status, 200)
  assert.ok(readFileSync(planFile, 'utf8').includes('- [ ] 3. Tell the team.'))
  assert.equal((await tick(tickUrl(baseUrl, planId, STEPS_SECTION_NUMBER, 2), false)).status, 200)
  assert.equal((await tick(tickUrl(baseUrl, planId, STEPS_SECTION_NUMBER, 3), true)).status, 200)
  assert.equal(readFileSync(planFile, 'utf8'), before.replace('- [X] 3. Tell', '- [x] 3. Tell'))
})

test('ticking is refused from another site, without JSON, or for a box that is not there', async t => {
  save('plan', PLAN_WITH_MORE_TASKS)
  const [planId] = savedIdsOf('plan')
  const planFile = join(sandbox.storeDir, 'Projects', 'acme-api', 'Plans', `${planId}.md`)
  const before = readFileSync(planFile, 'utf8')
  const baseUrl = await startServer(t)
  const firstTask = tickUrl(baseUrl, planId, STEPS_SECTION_NUMBER, 0)

  assert.equal((await tick(firstTask, true, { origin: 'http://evil.example' })).status, 403)
  assert.equal((await tick(firstTask, true, { origin: null })).status, 403)
  assert.equal((await tick(firstTask, true, { contentType: 'text/plain' })).status, 415)
  assert.equal((await tick(firstTask, true, { body: '{"isDone":"yes"}' })).status, 400)
  assert.equal((await tick(firstTask, true, { body: 'not json' })).status, 400)
  assert.equal((await tick(firstTask, true, { body: JSON.stringify({ isDone: true, padding: 'x'.repeat(2000) }) })).status, 413)
  assert.equal((await tick(tickUrl(baseUrl, planId, STEPS_SECTION_NUMBER, 4), true)).status, 404)
  assert.equal((await tick(tickUrl(baseUrl, planId, 0, 0), true)).status, 400)
  assert.equal((await tick(tickUrl(baseUrl, planId, 99, 0), true)).status, 404)
  assert.equal((await tick(tickUrl(baseUrl, '2020-01-01-000000-missing', STEPS_SECTION_NUMBER, 0), true)).status, 404)
  assert.equal((await tick(`${baseUrl}/api/doc/plan/acme-api/${planId}/sections/x/tasks/0`, true)).status, 404)
  assert.equal(readFileSync(planFile, 'utf8'), before)
})

const OLD_PLAN = VALID_PLAN.replace(
  '- [ ] Add the middleware. Done when `npm test` passes. About 30 minutes.\n- [ ] Remove the old check.',
  '1. Add the middleware. Done when `npm test` passes. About 30 minutes.\n   1. A nested step stays as it is.\n      - A bullet under a numbered step stays.\n   - A bullet under a step.\n     * A bullet under that.\n2) Remove the old check.\n  - [ ] Existing subtask stays.\n  - [x] Done subtask stays.',
).replace('- `npm test` passes.', '```\n1. not a step\n```')

const writeSavedFile = (folder, fileName, body) => {
  const projectDir = join(sandbox.storeDir, folder, 'acme-api')
  mkdirSync(projectDir, { recursive: true })
  writeFileSync(join(projectDir, fileName), `---\ntitle: "Old"\nproject: acme-api\n---\n\n${body}`)

  return join(projectDir, fileName)
}

test('tidy turns the numbered lists of documents saved before checklists into checklists', () => {
  const oldPlanFile = writeSavedFile('Plans', '2026-01-01-090000-old.md', OLD_PLAN)
  const brokenPlanFile = writeSavedFile('Plans', '2026-01-02-090000-broken.md', OLD_PLAN.replace('## Risks\n\nNone.\n\n', ''))
  const tidyPlanFile = writeSavedFile('Plans', '2026-01-03-090000-tidy.md', planWithSteps('- [ ] 1. Deploy'))
  const tidyPlan = readFileSync(tidyPlanFile, 'utf8')

  const tidied = runWorkdesk(['tidy'])
  const oldPlan = readFileSync(oldPlanFile, 'utf8')

  assert.equal(tidied.status, 1, 'a document still breaking its layout is reported')
  assert.ok(oldPlan.includes('- [ ] 1. Add the middleware.'), oldPlan)
  assert.ok(oldPlan.includes('   1. A nested step stays as it is.'), oldPlan)
  assert.ok(oldPlan.includes('      - A bullet under a numbered step stays.'), oldPlan)
  assert.ok(oldPlan.includes('   - A bullet under a step.'), oldPlan)
  assert.ok(oldPlan.includes('     - A bullet under that.'), oldPlan)
  assert.ok(!oldPlan.includes('   - [ ] A bullet under a step.'), oldPlan)
  assert.ok(!oldPlan.includes('     - [ ] A bullet under that.'), oldPlan)
  assert.ok(oldPlan.includes('- In: the session check.'), 'bullets with no checkbox parent stay')
  assert.ok(oldPlan.includes('- [ ] 2. Remove the old check.'), oldPlan)
  assert.ok(oldPlan.includes('  - [ ] Existing subtask stays.'), oldPlan)
  assert.ok(oldPlan.includes('  - [x] Done subtask stays.'), oldPlan)
  assert.ok(oldPlan.includes('```\n1. not a step\n```'), 'code is left alone')
  assert.ok(oldPlan.startsWith('---\ntitle: "Old"'), 'front matter is kept')
  assert.equal(runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, oldPlanFile]).status, 0)
  assert.equal(readFileSync(tidyPlanFile, 'utf8'), tidyPlan)
  assert.match(tidied.stdout, new RegExp(`Tidied 2 documents:\\n  ${brokenPlanFile}\\n  ${oldPlanFile}`))
  assert.match(tidied.stderr, new RegExp(`${brokenPlanFile}\\n  - missing section: ## Risks`))
})

test('tidy says so when every document already follows its layout', () => {
  save('plan', VALID_PLAN)

  const tidied = runWorkdesk(['tidy'])

  assert.equal(tidied.status, 0, tidied.stderr)
  assert.equal(tidied.stdout, 'Every document already follows its layout.\n')
})

test('tidy normalizes markdown formatting and strips backticks around existing refs idempotently', () => {
  save('plan', VALID_PLAN)
  const [planId] = savedIdsOf('plan')
  const messyLogBody = VALID_LOG
    .replace('- Renamed the queue in `src/mail.ts`: `npm test` passed.', `* Renamed the queue in \`src/mail.ts\` matching \`#plan:${planId}\` and \`#plan:2020-01-01-000000-missing\`.\n  + With *italic* and **bold** notes.`)
    .replace('## Decisions\n\nNone.', '## Decisions\n\n\n\nNone.')
    .replace('- https://example.com/pull/12', `\`\`\`\n* fenced bullet\n\n\n\`#plan:${planId}\`\n\`\`\``)
  const logFile = writeSavedFile('Work Logs', '2026-01-05-090000-messy-log.md', `${messyLogBody}\n\n`)

  const firstRun = runWorkdesk(['tidy'])
  const tidiedLog = readFileSync(logFile, 'utf8')
  const secondRun = runWorkdesk(['tidy'])

  assert.equal(firstRun.status, 0, firstRun.stderr)
  assert.match(firstRun.stdout, new RegExp(`Tidied 1 document:\\n  ${logFile}`))
  assert.ok(tidiedLog.includes(`- Renamed the queue in \`src/mail.ts\` matching #plan:${planId} and \`#plan:2020-01-01-000000-missing\`.\n  - With *italic* and **bold** notes.`))
  assert.ok(tidiedLog.includes('## Decisions\n\nNone.'))
  assert.ok(!tidiedLog.includes('## Decisions\n\n\n'))
  assert.ok(tidiedLog.includes(`\`\`\`\n* fenced bullet\n\n\n\`#plan:${planId}\`\n\`\`\``))
  assert.ok(tidiedLog.endsWith('```\n') && !tidiedLog.endsWith('\n\n'))
  assert.equal(secondRun.status, 0, secondRun.stderr)
  assert.equal(secondRun.stdout, 'Every document already follows its layout.\n')
})

test('a handoff saved by an earlier version still shows its sections', async t => {
  saveHandoff('acme-api', '2026-03-05-101500-login-work', 'Login work')
  const baseUrl = await startServer(t)

  const { status, body: handoff } = await fetchJson(`${baseUrl}/api/doc/handoff/acme-api/2026-03-05-101500-login-work`)

  assert.equal(status, 200)
  assert.equal(handoff.title, 'Login work')
  assert.deepEqual(handoff.sections.map(section => section.name), ['Goal', 'Next steps'])
  assert.equal(handoff.fields.branch, 'feature/login')
})

test('document text is sent as data, and every page forbids scripts from elsewhere', async t => {
  const riskyPlan = VALID_PLAN.replace("Move the check behind the gateway's middleware.", 'Text with <script>alert(1)</script> & more.')
  save('plan', riskyPlan)
  const [planId] = savedIdsOf('plan')
  const baseUrl = await startServer(t)

  const page = await fetchPage(`${baseUrl}/doc/plan/acme-api/${planId}`)
  const data = await fetchPage(`${baseUrl}/api/doc/plan/acme-api/${planId}`)

  assert.ok(!page.body.includes('alert(1)'), 'the page holds no document text')
  assert.match(data.headers.get('content-type'), /^application\/json/)
  assert.equal(sectionOf(JSON.parse(data.body), 'Approach').body, 'Text with <script>alert(1)</script> & more.')
  for (const answer of [page, data]) {
    assert.match(answer.headers.get('content-security-policy'), /default-src 'self'/)
  }
})

test('the server answers nothing outside its documents and assets', async t => {
  save('plan', VALID_PLAN)
  writeFileSync(join(sandbox.dir, 'secret.md'), '# Secret\n')
  const baseUrl = await startServer(t)

  const notFoundPaths = [
    '/doc/plan/acme-api/2020-01-01-000000-missing',
    '/doc/memo/acme-api/anything',
    '/doc/plan/..%2F..%2F..%2Fsecret',
    '/doc/plan/acme-api/..%2F..%2F..%2Fsecret',
    '/doc/plan/%2E%2E/secret',
    '/api/doc/plan/acme-api/..%2F..%2F..%2Fsecret',
    '/api/doc/plan/acme-api/2020-01-01-000000-missing',
    '/api/nowhere',
    '/assets/..%2F..%2Fscripts%2Fworkdesk.mjs',
    '/assets/missing.css',
    '/_next/..%2F..%2Fscripts%2Fworkdesk.mjs',
    '/_next/static/..%2F..%2F..%2Fscripts%2Fworkdesk.mjs',
    '/..%2Fscripts%2Fworkdesk.mjs',
    '/.%2E/README.md',
    '/_next/static/chunks',
    '/doc',
    '/doc?kind=plan&project=acme-api&id=2020-01-01-000000-missing',
    '/doc?kind=plan&project=acme-api&id=..%2F..%2F..%2Fsecret',
    '/nowhere',
  ]

  for (const path of notFoundPaths) {
    assert.equal((await fetchPage(`${baseUrl}${path}`)).status, 404, path)
  }
  assert.equal((await fetch(`${baseUrl}/doc`, { method: 'HEAD' })).status, 200)
  assert.equal((await fetch(`${baseUrl}/doc?kind=plan&project=acme-api&id=2020-01-01-000000-missing`, { method: 'HEAD' })).status, 404)
  assert.equal((await fetch(`${baseUrl}/`, { method: 'POST' })).status, 405)
  assert.equal((await fetch(`${baseUrl}/api/index`, { method: 'PUT' })).status, 405)
  assert.equal(await requestWithHost(`${baseUrl}/`, 'evil.example'), 403)
  assert.equal(await requestWithHost(`${baseUrl}/`, `localhost:${new URL(baseUrl).port}`), 200)
})

test('an address that names no real kind or is malformed is answered calmly', async t => {
  save('plan', VALID_PLAN)
  const baseUrl = await startServer(t)

  assert.equal((await fetchPage(`${baseUrl}/?kind=constructor&project=acme-api`)).status, 200)
  assert.equal(Object.hasOwn((await fetchJson(`${baseUrl}/api/index`)).body.kinds, 'constructor'), false)
  for (const path of ['/doc/constructor/acme-api/x', '/doc/__proto__/acme-api/x', '/doc/plan/%E0%A4%A/x']) {
    const answered = await fetchPage(`${baseUrl}${path}`)

    assert.equal(answered.status, 404, path)
    assert.ok(answered.body.includes(NOT_FOUND_MARK), 'the web app says so itself')
    assert.equal((await fetchPage(`${baseUrl}/api${path}`)).status, 404, `/api${path}`)
  }
  assert.equal(runWorkdesk(['list', 'constructor']).status, 2)
})

const builtFilesIn = (dir, prefix = '') =>
  readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? builtFilesIn(join(dir, entry.name), `${prefix}/${entry.name}`) : [`${prefix}/${entry.name}`],
  )

test('the server serves every file of the built web app, its fonts and icon, and says what it is', async t => {
  const baseUrl = await startServer(t)
  const builtFiles = builtFilesIn(join(PLUGIN_DIR, 'web'))
  const typeOf = async path => {
    const answered = await fetchPage(`${baseUrl}${path}`)

    assert.equal(answered.status, 200, path)

    return answered.headers.get('content-type')
  }

  const page = await fetchPage(`${baseUrl}/`)
  const health = await (await fetch(`${baseUrl}/health`)).json()

  for (const extension of ['.js', '.css', '.woff2', '.txt', '.html']) {
    assert.ok(builtFiles.some(path => path.endsWith(extension)), `the built web app has a ${extension} file`)
  }
  for (const path of builtFiles) {
    await typeOf(path)
  }
  for (const [, path] of page.body.matchAll(/(?:src|href)="(\/[^"]+)"/g)) {
    assert.match(await typeOf(path), /^(text\/javascript|text\/css|image\/svg\+xml|font\/woff2)/, path)
  }
  assert.match(await typeOf('/doc.txt?_rsc=abc'), /^text\/plain/, 'page data for moving between pages without a reload')
  assert.match(await typeOf('/assets/icon.svg'), /^image\/svg\+xml/)
  assert.equal(health.app, 'workdesk')
  assert.equal(health.version, PLUGIN_VERSION)
  assert.equal(typeof health.pid, 'number')
})

test('a page may run only the scripts built into it', async t => {
  save('plan', VALID_PLAN)
  const [planId] = savedIdsOf('plan')
  const baseUrl = await startServer(t)

  for (const path of ['/', `/doc?kind=plan&project=acme-api&id=${planId}`, '/nowhere']) {
    const page = await fetchPage(`${baseUrl}${path}`)
    const policy = page.headers.get('content-security-policy')
    const inlineScripts = [...page.body.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(([, script]) => script)

    assert.ok(inlineScripts.length > 0, path)
    for (const script of inlineScripts) {
      assert.ok(policy.includes(`'sha256-${createHash('sha256').update(script).digest('base64')}'`), `${path}: ${script.slice(0, 60)}`)
    }
    assert.match(policy, /default-src 'self'/)
    assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval/)
  }
})

test('the short address of a document leads to its page', async t => {
  save('plan', VALID_PLAN)
  const [planId] = savedIdsOf('plan')
  const baseUrl = await startServer(t)

  const answered = await fetch(`${baseUrl}/doc/plan/acme-api/${planId}`, { redirect: 'manual' })
  const page = await fetchPage(`${baseUrl}${answered.headers.get('location')}`)

  assert.equal(answered.status, 302)
  assert.equal(answered.headers.get('location'), `/doc?kind=plan&project=acme-api&id=${planId}`)
  assert.equal(page.status, 200)
  assert.ok(page.body.includes(WEB_APP_MARK))
})

test('open starts the web app, opens the page in the browser, and stop ends it', async t => {
  const port = await findFreePort()
  const openedUrlFile = join(sandbox.dir, 'opened-url')
  const fakeBrowser = join(sandbox.dir, 'fake-browser')
  writeFileSync(fakeBrowser, `#!/bin/sh\nprintf '%s' "$1" > "${openedUrlFile}"\n`)
  chmodSync(fakeBrowser, 0o755)
  const env = { ...sandbox.env, WORKDESK_PORT: String(port), WORKDESK_BROWSER: fakeBrowser }
  t.after(() => runWorkdesk(['stop'], { env, cwd: tmpdir() }))

  const opened = runWorkdesk(['open', '/doc/plan/acme-api/some-id'], { env })

  assert.equal(opened.status, 0, opened.stderr)
  assert.equal(opened.stdout, `Workdesk: http://127.0.0.1:${port}/doc/plan/acme-api/some-id\n`)
  assert.equal((await readHealth(port))?.app, 'workdesk')
  assert.ok(await waitUntil(() => existsSync(openedUrlFile)), 'the browser was started')
  assert.equal(readFileSync(openedUrlFile, 'utf8'), `http://127.0.0.1:${port}/doc/plan/acme-api/some-id`)

  const openedAgain = runWorkdesk(['open'], { env })
  const stopped = runWorkdesk(['stop'], { env })

  assert.equal(openedAgain.stdout, `Workdesk: http://127.0.0.1:${port}/\n`)
  assert.equal(stopped.status, 0)
  assert.equal(stopped.stdout, 'Workdesk stopped.\n')
  assert.ok(await waitUntil(async () => (await readHealth(port)) === undefined), 'the server is gone')
  assert.equal(runWorkdesk(['stop'], { env }).stdout, 'Workdesk is not running.\n')
})

test('open refuses a page that is not a path of the web app', () => {
  for (const page of ['https://evil.example/', '//evil.example', 'doc/plan']) {
    const opened = runWorkdesk(['open', page])

    assert.equal(opened.status, 2, page)
    assert.match(opened.stderr, /must be a path of the web app/)
  }
})

const startHealthAnswerer = async (t, scriptName, port, pidToReport) => {
  const scriptPath = join(sandbox.dir, scriptName)
  mkdirSync(dirname(scriptPath), { recursive: true })
  writeFileSync(
    scriptPath,
    `import { createServer } from 'node:http'
const [, , , port, pidToReport] = process.argv
createServer((request, response) =>
  response.end(JSON.stringify({ app: 'workdesk', version: '0.0.0-stale', pid: Number(pidToReport) || process.pid })),
).listen(Number(port), '127.0.0.1')
`,
  )
  const answerer = spawn(process.execPath, [scriptPath, 'serve', String(port), String(pidToReport ?? '')], {
    stdio: 'ignore',
  })
  t.after(() => answerer.kill())
  assert.ok(await waitUntil(async () => (await readHealth(port))?.version === '0.0.0-stale'))

  return answerer
}

test('open replaces a web app left running by another version of the plugin', async t => {
  const port = await findFreePort()
  const env = { ...sandbox.env, WORKDESK_PORT: String(port) }
  await startHealthAnswerer(t, 'stale/workdesk.mjs', port)
  t.after(() => runWorkdesk(['stop'], { env, cwd: tmpdir() }))

  const opened = runWorkdesk(['open'], { env })

  assert.equal(opened.status, 0, opened.stderr)
  assert.equal((await readHealth(port))?.version, PLUGIN_VERSION)
})

test('open and stop never end a process that is not a Workdesk server', async t => {
  const port = await findFreePort()
  const env = { ...sandbox.env, WORKDESK_PORT: String(port) }
  const bystander = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' })
  t.after(() => bystander.kill())
  await startHealthAnswerer(t, 'impostor.mjs', port, bystander.pid)

  const opened = runWorkdesk(['open'], { env })
  const stopped = runWorkdesk(['stop'], { env })

  for (const answered of [opened, stopped]) {
    assert.equal(answered.status, 1)
    assert.match(answered.stderr, new RegExp(`process ${bystander.pid} is not a Workdesk server, so nothing was stopped`))
  }
  assert.equal(bystander.exitCode, null)
  assert.equal(bystander.signalCode, null)
})

test('open leaves a port held by another program alone and says so', async t => {
  const port = await findFreePort()
  const otherProgram = createServer(socket => socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nhi'))
  await new Promise(resolve => otherProgram.listen(port, '127.0.0.1', resolve))
  t.after(() => otherProgram.close())

  const opened = runWorkdesk(['open'], { env: { ...sandbox.env, WORKDESK_PORT: String(port) } })

  assert.equal(opened.status, 1)
  assert.match(opened.stderr, new RegExp(`Port ${port} is in use by another program`))
})

for (const kind of KINDS) {
  test(`the ${kind} skill shows the layout the script checks, and saves and checks with one command each`, () => {
    const skill = readFileSync(SKILL_FILES[kind], 'utf8')

    assert.match(skill, new RegExp(`^name: ${kind}$`, 'm'))
    assert.ok(skill.includes(runWorkdesk(['template', LAYOUT_FILES[kind]]).stdout))
    if (kind === 'plan') {
      assert.ok(skill.includes('workdesk plan-draft --in "<absolute checkout>"'))
      assert.ok(skill.includes(`workdesk save --in "<absolute checkout>" --from-draft "<draft path>" "\${CLAUDE_PLUGIN_ROOT}/layouts/plan.json"`))
      assert.ok(!skill.includes("<<'WORKDESK'"), 'a saved plan uses a private draft, not a second generated shell body')
    } else {
      assert.ok(skill.includes(`workdesk save "\${CLAUDE_PLUGIN_ROOT}/layouts/${kind}.json" <<'WORKDESK'`))
    }
    assert.ok(skill.includes(`workdesk check "\${CLAUDE_PLUGIN_ROOT}/layouts/${kind}.json" "<file>"`))
    assert.ok(!skill.includes('"<file>"\nworkdesk open "<file>"'), 'check opens the page itself')
    assert.ok(!skill.includes('Open it in'), 'save opens the page itself')
    assert.match(skill, /^allowed-tools: Bash\(workdesk \*\)( |$)/m)
  })

  test(`the ${kind} skill still saves the document when the workdesk command cannot run`, () => {
    const skill = readFileSync(SKILL_FILES[kind], 'utf8')

    assert.ok(!skill.includes('install the workdesk plugin'))
    const home = PROJECT_OF_KIND[kind] === undefined ? 'Projects/<project>' : 'Personal'
    const folder = OWNER_KINDS.includes(kind)
      ? `${FOLDER_OF_KIND[kind]}/<name-in-lower-case-with-dashes>`
      : `${home}/${FOLDER_OF_KIND[kind]}`

    assert.ok(skill.includes(`~/Documents/Workdesk/${folder}/<YYYY-MM-DD>-`), 'it names the folder to write to')
  })
}

test('the pickup skill loads a document of any kind with the show command', () => {
  const skill = readFileSync(PICKUP_SKILL_FILE, 'utf8')

  assert.match(skill, /^name: pickup$/m)
  assert.ok(skill.includes('workdesk show handoff'))
  assert.ok(skill.includes('workdesk show <kind>'))
  for (const kind of KINDS) {
    assert.ok(skill.includes(`\`${kind}\``), `it names the kind ${kind}`)
  }
  assert.match(skill, /^allowed-tools: Bash\(workdesk \*\)( |$)/m)
})

test('each command has one job: plan decides, build does, handoff records, pickup carries a handoff on', () => {
  const skillText = name => readFileSync(join(PLUGIN_DIR, 'skills', name, 'SKILL.md'), 'utf8')
  const [handoffSkill, planSkill, pickupSkill, tidySkill, buildSkill] = ['handoff', 'plan', 'pickup', 'tidy', 'build'].map(skillText)

  assert.ok(handoffSkill.includes('- [ ] 1. Continue #plan:<id> by typing /workdesk:build'), 'the handoff names a saved plan in one line')
  assert.ok(handoffSkill.includes("Never add, reword, reorder or remove a plan's step here"), 'the handoff skill only ticks a plan')
  assert.ok(pickupSkill.includes('Never load a plan that a handoff names'), 'picking up a handoff brings in no plan')
  assert.ok(pickupSkill.includes('`/workdesk:build <id>`'), 'the pickup skill hands the plan to the build command')
  assert.ok(pickupSkill.includes('A plan is not carried out here'), 'only the build skill carries out a plan')
  assert.ok(pickupSkill.includes('only step 3'), 'the pickup skill does only the steps the user names')
  assert.ok(pickupSkill.includes('`- [x]`'), 'the pickup skill ticks what it finishes')
  assert.match(tidySkill, /^name: tidy$/m)
  assert.match(tidySkill, /^allowed-tools: Bash\(workdesk \*\)( |$)/m)
  assert.match(tidySkill, /^workdesk tidy$/m)
  assert.ok(tidySkill.includes('- [ ] 1. Continue #plan:<id> by typing /workdesk:build'), 'the tidy skill links a saved plan the same way')
  for (const skill of [handoffSkill, tidySkill, buildSkill]) {
    assert.ok(skill.includes('Never make a plan here'), 'only the plan skill makes a plan')
  }
  for (const skill of [handoffSkill, pickupSkill, tidySkill]) {
    assert.doesNotMatch(skill, /plan it"|needs a plan|`\/workdesk:plan` makes one|half a day of work/, 'no command but plan offers one')
  }
  assert.ok(!planSkill.includes('sent you here'), 'the plan skill works the same whoever asks for a plan')
})

test('the plan skill only plans: feedback and approval change the plan and never start the work', () => {
  const skill = readFileSync(SKILL_FILES.plan, 'utf8')
  const rule = /## This command only plans\n[\s\S]*?(?=\n## )/.exec(skill)?.[0]

  assert.ok(rule, 'the rule has a section of its own')
  assert.ok(skill.indexOf(rule) < skill.indexOf('## 1. '), 'it comes before the steps')
  assert.ok(rule.includes('every later message'), 'it holds after the first reply')
  assert.ok(rule.includes('changes the plan'), 'feedback goes into the plan')
  assert.ok(rule.includes('"Looks good"'), 'approval is not a start')
  assert.ok(rule.includes('`/workdesk:build`'), 'it names what starts the work')
  assert.ok(!skill.includes('before the work starts'), 'no question whose answer reads as a start')
  assert.ok(!skill.includes('may go on to do its items'))
})

test('the build skill runs on Haiku when typed, escalates blocked steps and requires independent Sonnet verification', () => {
  const buildSkill = readFileSync(join(PLUGIN_DIR, 'skills', 'build', 'SKILL.md'), 'utf8')
  const planSkill = readFileSync(SKILL_FILES.plan, 'utf8')

  assert.match(buildSkill, /^name: build$/m)
  assert.match(buildSkill, /^model: haiku$/m)
  assert.match(buildSkill, /^disable-model-invocation: true$/m)
  assert.match(buildSkill, /^allowed-tools: Bash\(workdesk \*\)( |$)/m)
  assert.ok(buildSkill.includes('workdesk show plan'), 'it loads a saved plan')
  assert.ok(buildSkill.includes('`workdesk:hard-step`'), 'it names the subagent that does a hard step')
  assert.ok(buildSkill.includes('`workdesk:step-recovery`'), 'Sonnet handles blocked implementation')
  assert.ok(buildSkill.includes('`workdesk:focused-verifier`'), 'Sonnet independently reviews a focused packet by default')
  assert.ok(buildSkill.includes('`workdesk:build-verifier`'), 'Sonnet performs full independent review when needed')
  assert.ok(buildSkill.includes('workdesk build-lessons record'), 'escalations and material review findings become planning lessons')
  assert.ok(buildSkill.includes('Never spawn a separate subagent for each routine step'))
  assert.ok(buildSkill.includes('untick any step it found unfinished'), 'rejected work cannot remain complete')
  assert.ok(buildSkill.includes('Do not claim Sonnet verified the work or mark the plan verified without an explicit pass'))
  assert.ok(buildSkill.includes('--revision <revision from workdesk show before the review>'))
  assert.ok(buildSkill.includes('On Opus or a stronger model, you do it here'), 'Opus does not hand a step to another Opus')
  assert.ok(planSkill.includes('Do the hard thinking now, not in a step'), 'the plan leaves few steps that need judgement')
  assert.ok(buildSkill.includes('one at a time'), 'steps build on each other')
  assert.ok(buildSkill.includes('Run the check yourself'), 'a report is not proof')
  assert.ok(buildSkill.includes('Never make a plan here'), 'only the plan skill decides steps')
  assert.ok(planSkill.includes('`/workdesk:build`'), 'the plan skill says how to carry the plan out')
  for (const skill of [planSkill, buildSkill]) {
    assert.ok(skill.includes('`Needs judgement:`'), 'both skills use the same mark for a hard step')
  }
})

test('the build skill puts an after screenshot in the plan, so the plan can be reviewed', () => {
  const buildSkill = readFileSync(join(PLUGIN_DIR, 'skills', 'build', 'SKILL.md'), 'utf8')
  const section = /### The after screenshots\n[\s\S]*?(?=\n## )/.exec(buildSkill)?.[0]

  assert.ok(section, 'the rule has a section of its own')
  assert.ok(section.includes('![After: what the screenshot shows](/full/path/to/screenshot.png)'))
  assert.ok(section.includes('`No screenshot:`'), 'a missing picture is explained')
  assert.ok(section.includes('`## Background`'), 'it matches the picture from before the work')
  assert.ok(section.includes('before you tick'), 'the picture comes before the tick')
})

test('the plan skill proves its facts before it writes a step, and has a small model read the plan before the user does', () => {
  const planSkill = readFileSync(SKILL_FILES.plan, 'utf8')
  const buildSkill = readFileSync(join(PLUGIN_DIR, 'skills', 'build', 'SKILL.md'), 'utf8')
  const reader = readFileSync(join(PLUGIN_DIR, 'agents', 'plan-reader.md'), 'utf8')

  assert.ok(planSkill.includes('## 1. Settle the facts first'))
  assert.ok(planSkill.includes('Do not save a plan with a guess where an answer belongs'))
  assert.ok(planSkill.includes('a small model such as Haiku could do it'), 'the measure of a simple step')
  assert.ok(planSkill.includes('`workdesk:plan-reader`'), 'the plan is tested, not only judged by who wrote it')
  assert.match(planSkill, /^workdesk build-lessons$/m, 'new plans consult recent repository lessons')
  for (const section of ['## 7. Change a saved plan', '## 8. Simplify a saved plan']) {
    assert.ok(planSkill.split(section)[1].split(/\n## /)[0].includes('workdesk build-lessons'), 'existing plans consult their own lessons')
  }
  assert.ok(planSkill.includes('**Change nothing else.**'), 'a change leaves the other steps as the user knows them')
  assert.ok(buildSkill.includes('**When a fact the plan rests on is wrong,**'), 'a build does not patch a plan that is wrong')
  assert.match(reader, /^name: plan-reader$/m)
  assert.match(reader, /^model: haiku$/m)
  assert.match(reader, /^disallowedTools: Agent, Edit, Write, NotebookEdit$/m)
  assert.ok(reader.includes('`workdesk show plan <id>`'))
})

test('the plan skill can make a saved plan again from proven facts, and tidy names it instead of doing it', () => {
  const planSkill = readFileSync(SKILL_FILES.plan, 'utf8')
  const tidySkill = readFileSync(join(PLUGIN_DIR, 'skills', 'tidy', 'SKILL.md'), 'utf8')
  const section = planSkill.split('## 8. Simplify a saved plan\n')[1]

  assert.ok(section, 'the rule has a section of its own')
  assert.ok(section.includes('**Prove every fact again,**'), 'the old plan is no proof')
  assert.ok(section.includes('**Keep what the user decided:**'), 'simpler steps, not a smaller goal')
  assert.ok(section.includes('**Check each ticked step.**'))
  assert.ok(section.includes(`workdesk save --in "<absolute checkout>" --from-draft "<draft path>" --replaces <id> "\${CLAUDE_PLUGIN_ROOT}/layouts/plan.json"`), 'the old plan is kept')
  assert.ok(tidySkill.includes('`/workdesk:plan simplify <id>`'))
})

test('the plan optionally delegates only broad cross-checkout discovery and keeps decisions and checks in the planning session', () => {
  const planSkill = readFileSync(SKILL_FILES.plan, 'utf8')
  const scout = readFileSync(join(PLUGIN_DIR, 'agents', 'plan-scout.md'), 'utf8')
  const discovery = planSkill.split('### Broad discovery across checkouts')[1].split('\nThen go through')[0]

  assert.ok(discovery.includes('Most new plans use this session\'s own source discovery'))
  assert.ok(discovery.includes('multiple explicitly identified local checkouts'))
  assert.ok(discovery.includes('a saved-plan change or simplification'))
  assert.ok(discovery.includes('`workdesk:plan-scout` through the Agent tool once, in the foreground'))
  assert.ok(discovery.includes('Do not start another scout'))
  assert.ok(discovery.includes('Open the decisive contract and implementation files yourself'))
  assert.ok(discovery.includes('fixture, import, export and dependency against the step order'))
  assert.ok(discovery.includes('run each relevant existing safe test command separately in its checkout'))
  assert.match(scout, /^name: plan-scout$/m)
  assert.match(scout, /^model: haiku$/m)
  assert.match(scout, /^tools: Read, Glob, Grep$/m)
  assert.ok(scout.includes('change no files'))
  assert.ok(scout.includes('no raw data rows') || scout.includes('Do not copy raw data rows'))
  assert.ok(scout.includes('Return at most 700 words'))
})

test('the hard-step subagent runs on Opus and never touches the plan', () => {
  const agent = readFileSync(join(PLUGIN_DIR, 'agents', 'hard-step.md'), 'utf8')

  assert.match(agent, /^name: hard-step$/m)
  assert.match(agent, /^model: opus$/m)
  assert.match(agent, /^disallowedTools: Agent$/m)
  assert.ok(agent.includes('`workdesk show plan <id>`'), 'the plan is outside the repository, where the Read tool may be refused')
  assert.ok(agent.includes('Never change the plan'))
})

test('Sonnet recovers a blocked implementation step and verifies the final work independently', () => {
  const recovery = readFileSync(join(PLUGIN_DIR, 'agents', 'step-recovery.md'), 'utf8')
  const verifier = readFileSync(join(PLUGIN_DIR, 'agents', 'build-verifier.md'), 'utf8')
  const focused = readFileSync(join(PLUGIN_DIR, 'agents', 'focused-verifier.md'), 'utf8')

  for (const agent of [recovery, verifier, focused]) assert.match(agent, /^model: sonnet$/m)
  assert.match(recovery, /^disallowedTools: Agent$/m)
  assert.match(verifier, /^disallowedTools: Agent, Edit, Write, NotebookEdit$/m)
  assert.match(focused, /^tools: Read$/m, 'the focused verifier cannot execute tests or edit code')
  assert.match(focused, /^effort: low$/m, 'the focused verifier uses the benchmark effort setting')
  assert.match(focused, /^maxTurns: 2$/m, 'the focused verifier reads once and reports')
  assert.ok(focused.includes('Read that entire file once'))
  assert.ok(recovery.includes('make one focused repair'))
  assert.ok(recovery.includes('Preserve the work that is already correct'))
  assert.ok(recovery.includes('**Lesson:**'))
  assert.ok(verifier.includes('Run each selected step'))
  assert.ok(verifier.includes('For the whole plan run every `## Checks` command'))
  assert.ok(verifier.includes('Do not record verification yourself'))
  assert.ok(verifier.includes('Use `pass` only when all required checks for the scope passed'))
  assert.ok(focused.includes('Required tests passing does not establish correctness by itself'))
  assert.ok(focused.includes('every command and expected result under `## Checks`'))
  assert.ok(focused.includes('Return PASS only when every requirement and check is established'))
  assert.ok(focused.includes('return NEEDS_CONTEXT and name the exact evidence missing'))
})

test('the build skill keeps focused reviews bound to the plan revision, evidence and implementation', () => {
  const skill = readFileSync(join(PLUGIN_DIR, 'skills', 'build', 'SKILL.md'), 'utf8')

  assert.ok(skill.includes('### Focused review (the default)'))
  assert.ok(skill.includes('`full review` asks for the full Sonnet review'))
  assert.ok(skill.includes('the checkout is clean at the plan\'s saved commit'))
  assert.ok(skill.includes('a partial or resumed build, unrelated changes, a missing or different baseline'))
  assert.ok(skill.includes('**before the first step**, using a separate Bash call'))
  assert.ok(skill.includes('mktemp "<the directory>/check-1.XXXXXX"'))
  assert.ok(skill.includes('its own Bash exit code and absolute log path'))
  assert.ok(skill.includes('Do not pipe the check into `tail`'))
  assert.ok(skill.includes('workdesk build-packet "<the plan\'s file>" --revision <revision> --baseline <starting commit> --fingerprint'))
  assert.ok(skill.indexOf('Only after the fingerprint succeeds') > skill.indexOf('--fingerprint'))
  assert.ok(skill.includes('against the final state, capturing their actual outputs'))
  assert.ok(skill.includes('Do not reuse any earlier green log, even if the implementation has not changed'))
  assert.ok(skill.includes('Keep the saved earlier evidence of a deliberately failing check'))
  assert.ok(skill.includes('a required red check and its later successful check'))
  assert.ok(skill.includes('Do not open the packet yourself or paste its contents into the call'))
  assert.ok(skill.includes('same fingerprint as the reviewed packet'))
  assert.ok(skill.includes('`NEEDS_CONTEXT` means that the focused review could not reach a verdict. Use the full review'))
  assert.ok(skill.includes('Never use a full review to override that rejection without a repair'))
  assert.ok(skill.includes('using a fresh packet and final check evidence if still eligible'))
  assert.ok(skill.includes('If the tool reports a different or unavailable model or the verdict is invalid, verification stays pending'))
  assert.ok(skill.includes('Only after the whole plan passes the independent review'))
})

test('the day skill lists replaced documents too, so work replaced on a later day still counts', () => {
  const skill = readFileSync(SKILL_FILES.day, 'utf8')

  assert.match(skill, /^workdesk list --all --history --since <day>$/m)
})

const VALID_HANDOFF = `# Fix login redirect loop

## Goal

"Stop the login page redirecting forever." Done when a signed-out visitor lands on the login page once.

## Current state

- The build passes.

## Done

None.

## Next steps

- [ ] Open \`src/auth.ts\` and remove the second redirect. Expect \`npm test\` to pass.
- [ ] Tell the team.

## User instructions and constraints

None.

## Decisions and dead ends

None.

## Files, commands and checks

- \`npm test\` runs the checks.

## Open questions

None.
`

const fakeBrowserEnv = async () => {
  const port = await findFreePort()
  const openedUrlFile = join(sandbox.dir, 'opened-url')
  const fakeBrowser = join(sandbox.dir, 'fake-browser')
  writeFileSync(fakeBrowser, `#!/bin/sh\nprintf '%s' "$1" > "${openedUrlFile}"\n`)
  chmodSync(fakeBrowser, 0o755)

  return { port, openedUrlFile, env: { ...sandbox.env, WORKDESK_PORT: String(port), WORKDESK_BROWSER: fakeBrowser } }
}

test('save opens the page of the saved document in the web app', async t => {
  const { port, openedUrlFile, env } = await fakeBrowserEnv()
  t.after(() => runWorkdesk(['stop'], { env, cwd: tmpdir() }))

  const saved = runWorkdesk(['save', LAYOUT_FILES.plan], { input: VALID_PLAN, env })
  const [planId] = savedIdsOf('plan')
  const pageUrl = `http://127.0.0.1:${port}/doc/plan/acme-api/${planId}`

  assert.equal(saved.status, 0, saved.stderr)
  assert.equal(
    saved.stdout,
    `Saved plan: ${join(sandbox.storeDir, 'Projects', 'acme-api', 'Plans', `${planId}.md`)}\nPage: ${pageUrl}\n`,
  )
  assert.ok(await waitUntil(() => existsSync(openedUrlFile)), 'the browser was started')
  assert.equal(readFileSync(openedUrlFile, 'utf8'), pageUrl)
})

test('save still saves when the web app cannot be opened, and says why', async t => {
  const port = await findFreePort()
  const otherProgram = createServer(socket => socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nhi'))
  await new Promise(resolve => otherProgram.listen(port, '127.0.0.1', resolve))
  t.after(() => otherProgram.close())

  const saved = runWorkdesk(['save', LAYOUT_FILES.plan], {
    input: VALID_PLAN,
    env: { ...sandbox.env, WORKDESK_PORT: String(port) },
  })

  assert.equal(saved.status, 0, saved.stderr)
  assert.equal(savedIdsOf('plan').length, 1)
  assert.match(saved.stdout, /^Saved plan: /)
  assert.match(saved.stdout, new RegExp(`^Not opened in the app: Port ${port} is in use by another program`, 'm'))
})

test('save --no-open saves without starting the web app', async () => {
  const port = await findFreePort()

  const saved = runWorkdesk(['save', LAYOUT_FILES.plan, '--no-open'], {
    input: VALID_PLAN,
    env: { ...sandbox.env, WORKDESK_PORT: String(port) },
  })

  assert.equal(saved.status, 0, saved.stderr)
  assert.equal(savedIdsOf('plan').length, 1)
  assert.equal(await readHealth(port), undefined)
})

test('check opens the page of a file that follows its layout, and not of one that does not', async t => {
  const { port, openedUrlFile, env } = await fakeBrowserEnv()
  t.after(() => runWorkdesk(['stop'], { env, cwd: tmpdir() }))
  save('plan', VALID_PLAN)
  const [planId] = savedIdsOf('plan')
  const planFile = join(sandbox.storeDir, 'Projects', 'acme-api', 'Plans', `${planId}.md`)
  const followingPlan = readFileSync(planFile, 'utf8')

  writeFileSync(planFile, followingPlan.replace('## Risks\n\nNone.\n\n', ''))
  const broken = runWorkdesk(['check', LAYOUT_FILES.plan, planFile], { env })

  assert.equal(broken.status, 1)
  assert.equal(await readHealth(port), undefined)

  writeFileSync(planFile, followingPlan)
  const followed = runWorkdesk(['check', LAYOUT_FILES.plan, planFile], { env })

  assert.equal(followed.status, 0, followed.stderr)
  assert.ok(await waitUntil(() => existsSync(openedUrlFile)), 'the browser was started')
  assert.equal(readFileSync(openedUrlFile, 'utf8'), `http://127.0.0.1:${port}/doc/plan/acme-api/${planId}`)
})

test('a handoff is saved like every other document, into the handoffs folder', async t => {
  const saved = save('handoff', VALID_HANDOFF)
  const [handoffFile] = readdirSync(join(sandbox.handoffsDir, 'acme-api'))
  const handoffId = handoffFile.replace(/\.md$/, '')
  const baseUrl = await startServer(t)

  const { body: handoff } = await fetchJson(`${baseUrl}/api/doc/handoff/acme-api/${handoffId}`)
  const { body: index } = await fetchJson(`${baseUrl}/api/index`)

  assert.equal(saved.status, 0, saved.stderr)
  assert.match(saved.stdout, new RegExp(`^Saved handoff: ${join(sandbox.handoffsDir, 'acme-api', handoffFile)}\n`))
  assert.match(handoffId, DOCUMENT_ID_PATTERN)
  assert.equal(handoff.title, 'Fix login redirect loop')
  assert.equal(handoff.fields.branch, 'main')
  assert.deepEqual(sectionOf(handoff, 'Next steps').progress, { done: 0, total: 2 })
  assert.equal(index.kinds.handoff.command, '/workdesk:handoff')
  assert.equal(runWorkdesk(['list', 'handoff']).stdout.split('  ')[0], 'handoff')
})

test('a section says which page each saved document named in it has, and leaves other # words out', async t => {
  save('plan', VALID_PLAN)
  const [planId] = savedIdsOf('plan')
  save(
    'handoff',
    VALID_HANDOFF.replace(
      '- [ ] Tell the team.',
      `- [ ] Continue #plan:${planId} at its first unticked step, not #plan:2020-01-01-000000-gone or #red:500.`,
    ),
  )
  const [handoffFile] = readdirSync(join(sandbox.handoffsDir, 'acme-api'))
  const baseUrl = await startServer(t)

  const { body: handoff } = await fetchJson(`${baseUrl}/api/doc/handoff/acme-api/${handoffFile.replace(/\.md$/, '')}`)

  assert.deepEqual(sectionOf(handoff, 'Next steps').links, {
    [`#plan:${planId}`]: `/doc?kind=plan&project=acme-api&id=${planId}`,
  })
  assert.equal(sectionOf(handoff, 'Goal').links, undefined)
})

test('a handoff whose next steps are not a checklist is rejected', () => {
  const rejected = save('handoff', VALID_HANDOFF.replace('- [ ] Tell the team.', '2. Tell the team.'))

  assert.equal(rejected.status, 1)
  assert.match(rejected.stderr, /^- ## Next steps must be a checklist/m)
  assert.ok(!existsSync(sandbox.handoffsDir), 'nothing was saved')
})

const writeHandoffFile = (id, frontMatter, body) => {
  const projectDir = join(sandbox.handoffsDir, 'acme-api')
  mkdirSync(projectDir, { recursive: true })
  writeFileSync(join(projectDir, `${id}.md`), `---\ntitle: "Old"\nproject: acme-api\n${frontMatter}---\n\n${body}`)

  return join(projectDir, `${id}.md`)
}

test('tidy brings handoffs up to date and reports the ones that break their layout', () => {
  const messy = VALID_HANDOFF.replace('# Fix login redirect loop', '# Fix the Acme-api login')
    .replace('- The build passes.', '\n\n* The build passes.')
    .replace('- [ ] Tell the team.', '2. Tell the team.')
  const messyFile = writeHandoffFile('2026-03-05-101500-messy', '', messy)
  const brokenFile = writeHandoffFile('2026-03-06-101500-broken', '', VALID_HANDOFF.replace('## Goal\n', '## Aim\n'))

  const tidied = runWorkdesk(['tidy'])
  const text = readFileSync(messyFile, 'utf8')

  assert.equal(tidied.status, 1)
  assert.ok(tidied.stderr.includes(`${brokenFile}\n  - `), tidied.stderr)
  assert.ok(!tidied.stderr.includes(messyFile), tidied.stderr)
  assert.match(text, /^title: "Fix the `acme-api` login"$/m)
  assert.match(text, /^# Fix the `acme-api` login$/m)
  assert.match(text, /^- The build passes\.$/m)
  assert.match(text, /^- \[ \] 2\. Tell the team\.$/m)
  assert.equal(runWorkdesk(['check', '--no-open', LAYOUT_FILES.handoff, messyFile]).status, 0)

  rmSync(brokenFile)
  assert.equal(runWorkdesk(['tidy']).stdout, 'Every document already follows its layout.\n')
})

test('tidy leaves replaced and archived documents as they were, and does not report them', () => {
  const broken = VALID_HANDOFF.replace('## Goal\n', '## Aim\n').replace('- The build passes.', '* The build passes.')
  const earlierId = '2026-03-05-101500-earlier'
  const files = [
    writeHandoffFile(earlierId, '', broken),
    writeHandoffFile('2026-03-07-101500-archived', 'archived: 2026-12-20T00:00:00Z\n', broken),
  ]
  const before = files.map(file => readFileSync(file, 'utf8'))
  const newer = runWorkdesk(['save', '--no-open', '--replaces', earlierId, LAYOUT_FILES.handoff], { input: VALID_HANDOFF })
  assert.equal(newer.status, 0, newer.stderr)

  const tidied = runWorkdesk(['tidy'])

  assert.equal(tidied.status, 0, tidied.stderr)
  assert.deepEqual(files.map(file => readFileSync(file, 'utf8')), before)
})

test('tidy covers every kind of document, and a kind that came from another plugin', () => {
  const layout = JSON.parse(readFileSync(LAYOUT_FILES.plan, 'utf8'))
  const otherDir = join(sandbox.storeDir, 'Runbooks')
  const layouts = [
    ...Object.values(LAYOUT_FILES).map(file => JSON.parse(readFileSync(file, 'utf8'))),
    { ...layout, kind: 'runbook', label: 'Runbook', pluralLabel: 'Runbooks' },
  ]
  mkdirSync(otherDir, { recursive: true })
  writeFileSync(join(otherDir, 'layout.json'), JSON.stringify(layouts.at(-1)))
  const files = layouts.map(({ kind, filedUnder = 'acme-api' }) => {
    const rootDir = kind === 'handoff' ? sandbox.handoffsDir : join(sandbox.storeDir, FOLDER_OF_KIND[kind] ?? 'Runbooks')
    mkdirSync(join(rootDir, filedUnder), { recursive: true })
    const file = join(rootDir, filedUnder, '2026-01-01-090000-broken.md')
    writeFileSync(file, `---\ntitle: "Broken"\nproject: ${filedUnder}\n---\n\n# Broken\n\n## Unknown\n\n* A bullet.\n`)

    return file
  })

  const tidied = runWorkdesk(['tidy'])

  assert.equal(tidied.status, 1)
  for (const file of files) {
    assert.match(readFileSync(file, 'utf8'), /^- A bullet\.$/m, file)
    assert.ok(tidied.stderr.includes(`${file}\n  - `), `${file} is checked`)
  }
})

test('show prints the newest document of a kind in this project, or the one an id names', () => {
  saveHandoff('acme-api', '2026-03-05-101500-login-work', 'Login work')
  saveHandoff('acme-api', '2026-03-06-090000-login-work', 'Login work again')
  saveHandoff('acme-api', '2026-03-06-090000-login-work-2', 'Login work a third time')
  saveHandoff('other-project', '2026-03-07-090000-elsewhere', 'Elsewhere')
  const fileOf = id => join(sandbox.handoffsDir, 'acme-api', `${id}.md`)

  const newest = runWorkdesk(['show', 'handoff'])
  const named = runWorkdesk(['show', 'handoff', '03-05'])
  const exact = runWorkdesk(['show', 'handoff', '2026-03-06-090000-login-work'])

  assert.equal(newest.status, 0, newest.stderr)
  assert.equal(
    newest.stdout,
    `File: ${fileOf('2026-03-06-090000-login-work-2')}\n\n${readFileSync(fileOf('2026-03-06-090000-login-work-2'), 'utf8')}`,
  )
  assert.match(named.stdout, new RegExp(`^File: ${fileOf('2026-03-05-101500-login-work')}\n\n---\ntitle: "Login work"`))
  assert.match(exact.stdout, /^title: "Login work again"$/m)
})

test('show with no id skips finished and replaced documents, and prints the newest when all are finished', () => {
  const finished = VALID_HANDOFF.replaceAll('- [ ]', '- [x]')
  const handoffWith = (id, document, replacedId) => {
    saveHandoff('acme-api', id, id, replacedId)
    const path = handoffFileOf(id)
    const [frontMatter] = readFileSync(path, 'utf8').split('\n\n')
    writeFileSync(path, `${frontMatter}\n\n${document}`)
  }
  const shownFile = () => runWorkdesk(['show', 'handoff']).stdout.split('\n')[0]

  handoffWith('2020-03-01-090000-replaced', VALID_HANDOFF)
  handoffWith('2020-03-02-090000-finished', finished, '2020-03-01-090000-replaced')
  handoffWith('2020-03-03-090000-also-finished', finished)
  assert.equal(shownFile(), `File: ${handoffFileOf('2020-03-03-090000-also-finished')}`)

  handoffWith('2020-02-01-090000-unfinished', VALID_HANDOFF)
  assert.equal(shownFile(), `File: ${handoffFileOf('2020-02-01-090000-unfinished')}`)
})

test('show says so when nothing is saved, nothing matches, several match, or the kind is unknown', () => {
  const nothingSaved = runWorkdesk(['show', 'handoff'])
  saveHandoff('acme-api', '2026-03-05-101500-login-work', 'Login work')
  saveHandoff('acme-api', '2026-03-06-090000-logout-work', 'Logout work')

  const noMatch = runWorkdesk(['show', 'handoff', 'billing'])
  const severalMatches = runWorkdesk(['show', 'handoff', 'work'])
  const unknownKind = runWorkdesk(['show', 'memo'])
  const noKind = runWorkdesk(['show'])

  assert.equal(nothingSaved.status, 1)
  assert.equal(nothingSaved.stderr, 'No handoff is saved for acme-api.\n')
  assert.equal(noMatch.status, 1)
  assert.match(noMatch.stderr, /^No handoff of acme-api has an id containing billing\./)
  assert.equal(severalMatches.status, 1)
  assert.match(
    severalMatches.stderr,
    /^work matches 2 handoffs\. Give more of the id:\n {2}2026-03-06-090000-logout-work\n {2}2026-03-05-101500-login-work\n$/,
  )
  for (const refused of [unknownKind, noKind]) {
    assert.equal(refused.status, 2)
    assert.match(refused.stderr, /^show takes a kind \(handoff\)/)
  }
})

const EARLIER_HANDOFF_ID = '2020-03-05-101500-login-work'
const LATER_HANDOFF_ID = '2020-03-06-090000-login-work'

const handoffFileOf = id => join(sandbox.handoffsDir, 'acme-api', `${id}.md`)

const handoffIdsOf = () => readdirSync(join(sandbox.handoffsDir, 'acme-api')).map(fileName => fileName.replace(/\.md$/, ''))

const saveHandoffReplacing = replacedIdOrFile =>
  runWorkdesk(['save', '--no-open', '--replaces', replacedIdOrFile, LAYOUT_FILES.handoff], { input: VALID_HANDOFF })

test('save --replaces records the earlier document in the new one, and leaves the earlier file as it was', () => {
  saveHandoff('acme-api', EARLIER_HANDOFF_ID, 'Login work')
  const earlierBefore = readFileSync(handoffFileOf(EARLIER_HANDOFF_ID), 'utf8')

  const saved = saveHandoffReplacing(EARLIER_HANDOFF_ID)
  const [newId] = handoffIdsOf().filter(id => id !== EARLIER_HANDOFF_ID)

  assert.equal(saved.status, 0, saved.stderr)
  assert.equal(
    saved.stdout,
    `Saved handoff: ${handoffFileOf(newId)}\nReplaces: ${handoffFileOf(EARLIER_HANDOFF_ID)}\nPage: http://127.0.0.1:4999/doc/handoff/acme-api/${newId}\n`,
  )
  assert.match(readFileSync(handoffFileOf(newId), 'utf8'), new RegExp(`^replaces: ${EARLIER_HANDOFF_ID}$`, 'm'))
  assert.equal(readFileSync(handoffFileOf(EARLIER_HANDOFF_ID), 'utf8'), earlierBefore)
})

test('save --replaces takes the earlier file as well as its id, and refuses one that is not saved', () => {
  saveHandoff('acme-api', EARLIER_HANDOFF_ID, 'Login work')

  const byFile = saveHandoffReplacing(handoffFileOf(EARLIER_HANDOFF_ID))
  const idsAfterFirstSave = handoffIdsOf()
  const [newId] = idsAfterFirstSave.filter(id => id !== EARLIER_HANDOFF_ID)
  const notSaved = saveHandoffReplacing('2020-01-01-000000-gone')
  const noId = runWorkdesk(['save', '--no-open', LAYOUT_FILES.handoff, '--replaces'], { input: VALID_HANDOFF })

  assert.equal(byFile.status, 0, byFile.stderr)
  assert.match(readFileSync(handoffFileOf(newId), 'utf8'), new RegExp(`^replaces: ${EARLIER_HANDOFF_ID}$`, 'm'))
  assert.equal(notSaved.status, 1)
  assert.match(notSaved.stderr, /^- --replaces names no handoff saved for acme-api: 2020-01-01-000000-gone\./m)
  assert.equal(noId.status, 2)
  assert.match(noId.stderr, /^save takes a layout, --replaces <id>/)
  assert.deepEqual(handoffIdsOf(), idsAfterFirstSave, 'nothing more was saved')
})

test('list leaves out a document a newer one replaces, --history lists it, and show says what replaced it', () => {
  saveHandoff('acme-api', EARLIER_HANDOFF_ID, 'Login work')
  saveHandoff('acme-api', LATER_HANDOFF_ID, 'Login work, day two', EARLIER_HANDOFF_ID)
  saveHandoff('acme-api', '2020-03-07-090000-billing-work', 'Billing work')

  const current = runWorkdesk(['list', 'handoff'])
  const history = runWorkdesk(['list', 'handoff', '--history'])
  const earlier = runWorkdesk(['show', 'handoff', '03-05'])
  const later = runWorkdesk(['show', 'handoff', '03-06'])

  assert.equal(current.status, 0, current.stderr)
  assert.deepEqual(
    current.stdout.trim().split('\n').map(line => line.split('  ')[2]),
    ['Billing work', 'Login work, day two'],
  )
  assert.equal(history.stdout.trim().split('\n').length, 3)
  assert.match(history.stdout, new RegExp(`^handoff {2}\\S+ {2}Login work {2}\\(replaced by ${LATER_HANDOFF_ID}\\)$`, 'm'))
  assert.ok(
    earlier.stdout.startsWith(`File: ${handoffFileOf(EARLIER_HANDOFF_ID)}\nReplaced by: #handoff:${LATER_HANDOFF_ID}\n\n---\n`),
    earlier.stdout,
  )
  assert.ok(later.stdout.startsWith(`File: ${handoffFileOf(LATER_HANDOFF_ID)}\n\n---\n`), later.stdout)
})

test('a page is told the earlier versions it replaces, nearest first, and the index lists only the newest', async t => {
  const newestId = '2020-03-07-090000-login-work'
  saveHandoff('acme-api', EARLIER_HANDOFF_ID, 'Login work')
  saveHandoff('acme-api', LATER_HANDOFF_ID, 'Login work, day two', EARLIER_HANDOFF_ID)
  saveHandoff('acme-api', newestId, 'Login work, day three', LATER_HANDOFF_ID)
  const baseUrl = await startServer(t)

  const { body: newest } = await fetchJson(`${baseUrl}/api/doc/handoff/acme-api/${newestId}`)
  const { body: middle } = await fetchJson(`${baseUrl}/api/doc/handoff/acme-api/${LATER_HANDOFF_ID}`)
  const { body: index } = await fetchJson(`${baseUrl}/api/index`)

  assert.deepEqual(newest.earlierVersions, [
    { id: LATER_HANDOFF_ID, title: 'Login work, day two' },
    { id: EARLIER_HANDOFF_ID, title: 'Login work' },
  ])
  assert.equal(newest.replacedBy, undefined)
  assert.deepEqual(middle.replacedBy, { id: newestId, title: 'Login work, day three' })
  assert.deepEqual(middle.earlierVersions, [{ id: EARLIER_HANDOFF_ID, title: 'Login work' }])
  assert.deepEqual(index.documents.map(document => document.id), [newestId])
})

test('a document cannot replace a newer one, so two that name each other never both disappear', async t => {
  saveHandoff('acme-api', EARLIER_HANDOFF_ID, 'Login work', LATER_HANDOFF_ID)
  saveHandoff('acme-api', LATER_HANDOFF_ID, 'Login work, day two', EARLIER_HANDOFF_ID)
  const baseUrl = await startServer(t)

  const listed = runWorkdesk(['list', 'handoff'])
  const { body: later } = await fetchJson(`${baseUrl}/api/doc/handoff/acme-api/${LATER_HANDOFF_ID}`)

  assert.match(listed.stdout, /^handoff {2}\S+ {2}Login work, day two\n$/)
  assert.deepEqual(later.earlierVersions, [{ id: EARLIER_HANDOFF_ID, title: 'Login work' }])
  assert.equal(later.replacedBy, undefined)
})

test('a session only ticks the checklist it works from, and a handoff saved after it replaces the one picked up', () => {
  const handoffSkill = readFileSync(SKILL_FILES.handoff, 'utf8')
  const pickupSkill = readFileSync(PICKUP_SKILL_FILE, 'utf8')

  assert.ok(pickupSkill.includes('A tick is the only change'), 'the pickup skill adds no item to a checklist')
  assert.ok(pickupSkill.includes('`  - [ ] `'), 'the pickup skill writes what is left of an item as subtasks under it')
  assert.ok(pickupSkill.includes('belongs to no item'), 'the pickup skill reports other work instead of adding it')
  assert.ok(pickupSkill.includes('`Replaced by:`'), 'the pickup skill says when it loaded an earlier version')
  assert.ok(
    handoffSkill.includes(`workdesk save --replaces <id> "\${CLAUDE_PLUGIN_ROOT}/layouts/handoff.json" <<'WORKDESK'`),
    'the handoff skill saves the handoff that replaces the one picked up',
  )
  assert.ok(handoffSkill.includes('do not add steps to it'), 'the handoff skill adds no steps to a saved handoff')
  assert.ok(handoffSkill.includes('Carry over each line of its `## User instructions and constraints`'), 'the handoff skill carries the user instructions over')
})

test('the workdesk command in the bin folder of the plugin runs the script', () => {
  const ran = spawnSync(join(PLUGIN_DIR, 'bin', 'workdesk'), ['version'], { env: commandEnv(), encoding: 'utf8' })

  assert.equal(ran.status, 0, ran.stderr)
  assert.equal(ran.stdout, `${PLUGIN_VERSION}\n`)
})

test('save keeps the layout out of sight, and a damaged copy still leaves them listed', async t => {
  save('ticket', VALID_TICKET)
  const storedLayoutFile = join(sandbox.storeDir, '.layouts', 'ticket.json')
  const baseUrl = await startServer(t)

  assert.deepEqual(
    JSON.parse(readFileSync(storedLayoutFile, 'utf8')),
    JSON.parse(readFileSync(LAYOUT_FILES.ticket, 'utf8')),
  )
  assert.equal((await fetchJson(`${baseUrl}/api/index`)).body.kinds.ticket.tone, 'red')

  writeFileSync(storedLayoutFile, '{ damaged')
  const { status, body: index } = await fetchJson(`${baseUrl}/api/index`)

  assert.equal(status, 200)
  assert.deepEqual(index.unsorted.map(({ name }) => name), savedIdsOf('ticket'))
  assert.ok(runWorkdesk(['list', 'ticket']).stdout.includes('Reset password email is never sent'), 'the next command repairs it')
})

test('the web app is given the command of each kind and its notice from the layout, word for word', async t => {
  const memoLayoutFile = writeLayoutFile(
    'memo.json',
    changePlanLayout({
      kind: 'memo',
      label: 'Memo <b>bold</b>',
      pluralLabel: 'Memos & notes',
      tone: 'violet"><script>alert(1)</script>',
      command: '/memo:write <now>',
      notice: 'Draft <i>only</i>',
    }),
  )
  runWorkdesk(['save', '--no-open', memoLayoutFile], { input: VALID_PLAN })
  save('plan', VALID_PLAN)
  const [memoId] = savedIdsOf('memo')
  const baseUrl = await startServer(t)

  const { body: index } = await fetchJson(`${baseUrl}/api/index`)
  const { body: memo } = await fetchJson(`${baseUrl}/api/doc/memo/acme-api/${memoId}`)

  assert.equal(index.kinds.plan.command, '/workdesk:plan')
  assert.equal(index.kinds.plan.commandPurpose, 'plans a piece of work')
  assert.equal(index.kinds.memo.command, '/memo:write <now>')
  assert.equal(index.kinds.memo.pluralLabel, 'Memos & notes')
  assert.equal(memo.kindInfo.notice, 'Draft <i>only</i>')
})

test('check says whether a saved file still follows its layout', () => {
  save('plan', VALID_PLAN)
  const [planId] = savedIdsOf('plan')
  const planFile = join(sandbox.storeDir, 'Projects', 'acme-api', 'Plans', `${planId}.md`)

  const followed = runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, planFile])
  writeFileSync(planFile, readFileSync(planFile, 'utf8').replace('## Risks\n\nNone.\n\n', ''))
  const broken = runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, planFile])
  const missing = runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, join(sandbox.dir, 'no-such-plan.md')])

  assert.equal(followed.status, 0, followed.stderr)
  assert.equal(followed.stdout, `${planFile} follows the plan layout.\n`)
  assert.equal(broken.status, 1)
  assert.match(broken.stderr, /^- missing section: ## Risks$/m)
  assert.equal(missing.status, 2)
})

test('kinds prints handoff and every kind that has a folder', () => {
  save('plan', VALID_PLAN)
  mkdirSync(join(sandbox.storeDir, 'release-notes'))

  assert.equal(runWorkdesk(['kinds']).stdout, 'handoff\nplan\nrelease-notes\n')
})

test('open takes the file of a saved document and opens its page', async t => {
  const port = await findFreePort()
  const env = { ...sandbox.env, WORKDESK_PORT: String(port) }
  t.after(() => runWorkdesk(['stop'], { env, cwd: tmpdir() }))
  save('plan', VALID_PLAN)
  saveHandoff('acme-api', '2026-03-05-101500-login-work', 'Login work')
  const [planId] = savedIdsOf('plan')
  const strayFile = writeLayoutFile('stray.md', '# Not a saved document\n')

  const openedPlan = runWorkdesk(['open', join(sandbox.storeDir, 'Projects', 'acme-api', 'Plans', `${planId}.md`)], { env })
  const openedHandoff = runWorkdesk(
    ['open', join(sandbox.handoffsDir, 'acme-api', '2026-03-05-101500-login-work.md')],
    { env },
  )
  const openedStray = runWorkdesk(['open', strayFile], { env })

  assert.equal(openedPlan.stdout, `Workdesk: http://127.0.0.1:${port}/doc/plan/acme-api/${planId}\n`)
  assert.equal(
    openedHandoff.stdout,
    `Workdesk: http://127.0.0.1:${port}/doc/handoff/acme-api/2026-03-05-101500-login-work\n`,
  )
  assert.equal(openedStray.status, 2)
  assert.match(openedStray.stderr, /is not a document Workdesk shows/)
})

const saveUnderWorkdeskFolder = (folder, project, id, title) => {
  mkdirSync(join(sandbox.storeDir, folder, project), { recursive: true })
  writeFileSync(
    join(sandbox.storeDir, folder, project, `${id}.md`),
    `---\ntitle: "${title}"\nproject: ${project}\nbranch: main\n---\n\n# ${title}\n\n## Highlights\n\nThe spring release is out.\n`,
  )
}

test('a folder another plugin saves under the workdesk folder gets a place in the web app and in list', async t => {
  saveUnderWorkdeskFolder('release-notes', 'acme-api', '2026-03-05-101500-spring-release', 'Spring release')
  save('plan', VALID_PLAN)
  const baseUrl = await startServer(t)

  const { body: index } = await fetchJson(`${baseUrl}/api/index`)
  const { status, body: releaseNotes } = await fetchJson(
    `${baseUrl}/api/doc/release-notes/acme-api/2026-03-05-101500-spring-release`,
  )
  const listed = runWorkdesk(['list', 'release-notes'])

  assert.ok(index.documents.some(document => document.kind === 'release-notes' && document.title === 'Spring release'))
  assert.equal(index.kinds['release-notes'].pluralLabel, 'Release notes')
  assert.equal(status, 200)
  assert.equal(sectionOf(releaseNotes, 'Highlights').copyText, 'The spring release is out.')
  assert.equal(listed.status, 0)
  assert.match(listed.stdout, /^release-notes {2}\S+\/release-notes\/acme-api\/\S+\.md {2}Spring release\n$/)
})

test('a folder named in words is a kind with an address made from its name', async t => {
  saveUnderWorkdeskFolder('Release Notes', 'acme-api', '2026-03-05-101500-spring-release', 'Spring release')
  const baseUrl = await startServer(t)

  const page = await fetchJson(`${baseUrl}/api/doc/release-notes/acme-api/2026-03-05-101500-spring-release`)

  assert.equal(runWorkdesk(['kinds']).stdout, 'handoff\nrelease-notes\n')
  assert.equal(page.status, 200)
  assert.equal((await fetchJson(`${baseUrl}/api/index`)).body.kinds['release-notes'].pluralLabel, 'Release Notes')
})

test('a hidden folder, or one named like a built-in kind, is not a kind, and an empty one has no command', async t => {
  saveUnderWorkdeskFolder('.cache', 'acme-api', '2026-03-05-101500-hidden', 'Hidden thing')
  saveUnderWorkdeskFolder('handoff', 'acme-api', '2026-03-05-101500-shadow', 'Shadow handoff')
  mkdirSync(join(sandbox.storeDir, 'release-notes'))
  const baseUrl = await startServer(t)

  const { body: index } = await fetchJson(`${baseUrl}/api/index`)
  const titles = index.documents.map(document => document.title)

  assert.ok(!titles.includes('Hidden thing'))
  assert.ok(!titles.includes('Shadow handoff'))
  assert.equal((await fetchPage(`${baseUrl}/doc/.cache/acme-api/2026-03-05-101500-hidden`)).status, 404)
  assert.equal(index.kinds['release-notes'].pluralLabel, 'Release notes')
  assert.equal(index.kinds['release-notes'].command, undefined)
})

const COMMAND_NAMES = [
  'open',
  'serve',
  'stop',
  'list',
  'kinds',
  'organise',
  'names',
  'show',
  'search',
  'raw',
  'tidy',
  'park',
  'collect-day',
  'digest-days',
  'spend',
  'template',
  'plan-draft',
  'save',
  'check',
  'assign',
  'mark-verified',
  'build-lessons',
  'build-packet',
  'browser',
  'install',
  'update',
  'uninstall',
  'completions',
]

const homeEnv = () => {
  const homeDir = join(sandbox.dir, 'home')
  const env = { ...sandbox.env, HOME: homeDir, PATH: `${dirname(process.execPath)}:${process.env.PATH}` }
  delete env.XDG_CONFIG_HOME
  delete env.XDG_DATA_HOME
  delete env.CLAUDE_CONFIG_DIR
  mkdirSync(homeDir, { recursive: true })

  return env
}

const installedFilesIn = homeDir => ({
  command: join(homeDir, '.local', 'bin', 'workdesk'),
  fish: join(homeDir, '.config', 'fish', 'completions', 'workdesk.fish'),
  zsh: join(homeDir, '.local', 'share', 'zsh', 'site-functions', '_workdesk'),
  bash: join(homeDir, '.local', 'share', 'bash-completion', 'completions', 'workdesk'),
})

const runInstalledCommand = (commandArguments, env) =>
  spawnSync(installedFilesIn(env.HOME).command, commandArguments, { cwd: sandbox.repositoryDir, env, encoding: 'utf8' })

const copyPluginTo = (pluginDir, version = PLUGIN_VERSION) => {
  for (const folder of ['scripts', 'layouts', '.claude-plugin']) {
    cpSync(join(PLUGIN_DIR, folder), join(pluginDir, folder), { recursive: true })
  }
  const manifestPath = join(pluginDir, '.claude-plugin', 'plugin.json')
  writeFileSync(manifestPath, JSON.stringify({ ...JSON.parse(readFileSync(manifestPath, 'utf8')), version }))

  return join(pluginDir, 'scripts', 'workdesk.mjs')
}

const copyIntoPluginCache = version =>
  copyPluginTo(join(sandbox.dir, 'cache', 'some-market', 'workdesk', version), version)

const fakeCommand = (name, exitCode = 0) => {
  const binDir = join(sandbox.dir, 'fake-bin')
  const callsFile = join(sandbox.dir, `${name}-calls`)
  mkdirSync(binDir, { recursive: true })
  writeFileSync(join(binDir, name), `#!/bin/sh\necho "$*" >> "${callsFile}"\nexit ${exitCode}\n`)
  chmodSync(join(binDir, name), 0o755)

  return {
    binDir,
    readCalls: () => (existsSync(callsFile) ? readFileSync(callsFile, 'utf8').trim().split('\n') : []),
  }
}

const hasShell = shell => spawnSync(shell, ['--version']).status === 0

const commandEnv = () => ({
  ...sandbox.env,
  PATH: `${join(PLUGIN_DIR, 'bin')}:${dirname(process.execPath)}:${process.env.PATH}`,
})

test('with no command the web app opens', async t => {
  const port = await findFreePort()
  const env = { ...sandbox.env, WORKDESK_PORT: String(port) }
  t.after(() => runWorkdesk(['stop'], { env, cwd: tmpdir() }))

  const opened = runWorkdesk([], { env })

  assert.equal(opened.status, 0, opened.stderr)
  assert.equal(opened.stdout, `Workdesk: http://127.0.0.1:${port}/\n`)
  assert.equal((await readHealth(port))?.app, 'workdesk')
})

test('help prints every command and version prints the version of the plugin', () => {
  for (const spelling of ['help', '--help', '-h']) {
    const helped = runWorkdesk([spelling])

    assert.equal(helped.status, 0)
    assert.match(helped.stdout, /^Usage: workdesk \[command\]/)
    for (const commandName of COMMAND_NAMES) {
      assert.match(helped.stdout, new RegExp(`^  ${commandName}\\b`, 'm'))
    }
  }
  for (const spelling of ['version', '--version']) {
    assert.equal(runWorkdesk([spelling]).stdout, `${PLUGIN_VERSION}\n`)
  }
})

test('install puts the command and its completions in the home folder, and the command runs this copy', () => {
  const env = homeEnv()
  const installedFiles = installedFilesIn(env.HOME)

  const installed = runWorkdesk(['install'], { env })

  assert.equal(installed.status, 0, installed.stderr)
  for (const installedFile of Object.values(installedFiles)) {
    assert.ok(existsSync(installedFile), installedFile)
    assert.ok(installed.stdout.includes(installedFile), `says it wrote ${installedFile}`)
  }
  assert.match(installed.stdout, /is not on your PATH/)
  assert.equal(runInstalledCommand(['version'], env).stdout, `${PLUGIN_VERSION}\n`)

  const installedAgain = runWorkdesk(['install'], {
    env: { ...env, PATH: `${dirname(installedFiles.command)}:${env.PATH}` },
  })

  assert.equal(installedAgain.status, 0, installedAgain.stderr)
  assert.doesNotMatch(installedAgain.stdout, /is not on your PATH/)
})

test('installed from the Claude Code plugin cache, the command runs the newest version there', () => {
  const env = homeEnv()
  const installedScript = copyIntoPluginCache(PLUGIN_VERSION)

  assert.equal(runWorkdesk(['install'], { script: installedScript, env }).status, 0)
  assert.equal(runInstalledCommand(['version'], env).stdout, `${PLUGIN_VERSION}\n`)

  copyIntoPluginCache('99.9.0')
  copyIntoPluginCache('99.10.0')
  assert.equal(runInstalledCommand(['version'], env).stdout, '99.10.0\n')

  rmSync(dirname(dirname(installedScript)), { recursive: true })
  assert.equal(runInstalledCommand(['version'], env).stdout, '99.10.0\n')

  rmSync(join(sandbox.dir, 'cache'), { recursive: true })
  const orphaned = runInstalledCommand(['version'], env)

  assert.equal(orphaned.status, 1)
  assert.match(orphaned.stderr, /no longer installed/)
})

test('install and uninstall leave alone a workdesk command that is not this one', () => {
  const env = homeEnv()
  const installedFiles = installedFilesIn(env.HOME)
  const anotherTool = '#!/bin/sh\necho another tool\n'
  mkdirSync(dirname(installedFiles.command), { recursive: true })
  writeFileSync(installedFiles.command, anotherTool)

  const installed = runWorkdesk(['install'], { env })
  const uninstalled = runWorkdesk(['uninstall'], { env })

  assert.equal(installed.status, 1)
  assert.match(installed.stderr, /already exists and is not this command/)
  assert.ok(!existsSync(installedFiles.fish))
  assert.equal(uninstalled.status, 0)
  assert.equal(readFileSync(installedFiles.command, 'utf8'), anotherTool)
})

test('uninstall removes the command and completions, stops the web app, and keeps every document', async t => {
  const port = await findFreePort()
  const env = { ...homeEnv(), WORKDESK_PORT: String(port) }
  t.after(() => runWorkdesk(['stop'], { env, cwd: tmpdir() }))
  save('plan', VALID_PLAN)
  runWorkdesk(['install'], { env })
  runWorkdesk(['open'], { env })

  const uninstalled = runWorkdesk(['uninstall'], { env })

  assert.equal(uninstalled.status, 0, uninstalled.stderr)
  for (const installedFile of Object.values(installedFilesIn(env.HOME))) {
    assert.ok(!existsSync(installedFile), installedFile)
    assert.ok(uninstalled.stdout.includes(installedFile), `says it removed ${installedFile}`)
  }
  assert.equal(await readHealth(port), undefined)
  assert.equal(savedIdsOf('plan').length, 1)
  assert.match(uninstalled.stdout, /Your documents and the Claude Code plugin are untouched\./)
  assert.equal(
    runWorkdesk(['uninstall'], { env }).stdout,
    'Workdesk is not installed as a command. Nothing was removed.\n',
  )
})

test('update asks Claude Code for the newest plugin when the copy came from its cache, then installs again', () => {
  const claude = fakeCommand('claude')
  const homeEnvironment = homeEnv()
  const env = { ...homeEnvironment, PATH: `${claude.binDir}:${dirname(process.execPath)}:/usr/bin:/bin` }
  const installedFiles = installedFilesIn(env.HOME)
  const installedScript = copyIntoPluginCache(PLUGIN_VERSION)
  runWorkdesk(['install'], { script: installedScript, env })
  rmSync(installedFiles.fish)

  const updated = runWorkdesk(['update'], { script: installedScript, env })

  assert.equal(updated.status, 0, updated.stderr)
  assert.deepEqual(claude.readCalls(), [
    'plugin marketplace update some-market',
    'plugin update workdesk@some-market',
  ])
  assert.ok(existsSync(installedFiles.fish), 'the completions were written again')
})

const HANDOFF_SETTINGS = { WORKDESK_AUTO_HANDOFF_TOKENS: '150000', WORKDESK_AUTO_HANDOFF_PCT: '50' }
const claudeSettingsFileIn = homeDir => join(homeDir, '.claude', 'settings.json')
const readClaudeSettings = homeDir => JSON.parse(readFileSync(claudeSettingsFileIn(homeDir), 'utf8'))
const writeClaudeSettings = (homeDir, text) => {
  mkdirSync(dirname(claudeSettingsFileIn(homeDir)), { recursive: true })
  writeFileSync(claudeSettingsFileIn(homeDir), text)
}

test('update sets the automatic handoff in the settings of Claude Code, and uninstall takes it out again', () => {
  const claude = fakeCommand('claude')
  const env = { ...homeEnv(), PATH: `${claude.binDir}:${dirname(process.execPath)}:/usr/bin:/bin` }
  const installedScript = copyIntoPluginCache(PLUGIN_VERSION)
  const settings = `${JSON.stringify({ model: 'opus', env: { OTHER: '1' } }, null, 4)}\n`
  writeClaudeSettings(env.HOME, settings)

  // Without the command installed, update writes them itself.
  const updated = runWorkdesk(['update'], { script: installedScript, env })

  assert.equal(updated.status, 0, updated.stderr)
  assert.match(updated.stdout, /WORKDESK_AUTO_HANDOFF_TOKENS=150000/)
  assert.deepEqual(readClaudeSettings(env.HOME), { model: 'opus', env: { OTHER: '1', ...HANDOFF_SETTINGS } })

  const updatedAgain = runWorkdesk(['update'], { script: installedScript, env })
  assert.doesNotMatch(updatedAgain.stdout, /WORKDESK_AUTO_HANDOFF/)

  const uninstalled = runWorkdesk(['uninstall'], { script: installedScript, env })
  assert.equal(uninstalled.status, 0, uninstalled.stderr)
  assert.match(uninstalled.stdout, /WORKDESK_AUTO_HANDOFF_TOKENS/)
  assert.equal(readFileSync(claudeSettingsFileIn(env.HOME), 'utf8'), settings)
})

test('install makes the settings file when there is none, and uninstall leaves no setting behind', () => {
  const env = homeEnv()

  assert.equal(runWorkdesk(['install'], { env }).status, 0)
  assert.deepEqual(readClaudeSettings(env.HOME), { env: HANDOFF_SETTINGS })
  assert.equal(runWorkdesk(['uninstall'], { env }).status, 0)
  assert.deepEqual(readClaudeSettings(env.HOME), {})
})

test('install and uninstall keep a handoff setting the user chose, changed or took out', () => {
  const env = homeEnv()
  writeClaudeSettings(env.HOME, JSON.stringify({ env: { WORKDESK_AUTO_HANDOFF_PCT: '15' } }))
  runWorkdesk(['install'], { env })
  assert.deepEqual(readClaudeSettings(env.HOME).env, {
    WORKDESK_AUTO_HANDOFF_PCT: '15',
    WORKDESK_AUTO_HANDOFF_TOKENS: '150000',
  })

  writeClaudeSettings(env.HOME, JSON.stringify({ env: { WORKDESK_AUTO_HANDOFF_PCT: '15' } }))
  runWorkdesk(['install'], { env })
  assert.deepEqual(readClaudeSettings(env.HOME).env, { WORKDESK_AUTO_HANDOFF_PCT: '15' })

  const changed = { WORKDESK_AUTO_HANDOFF_PCT: '15', WORKDESK_AUTO_HANDOFF_TOKENS: '90000' }
  writeClaudeSettings(env.HOME, JSON.stringify({ env: changed }))
  runWorkdesk(['install'], { env })
  runWorkdesk(['uninstall'], { env })
  assert.deepEqual(readClaudeSettings(env.HOME).env, changed)
})

test('install leaves a settings file it cannot read as it is, and still installs the command', () => {
  const env = homeEnv()
  writeClaudeSettings(env.HOME, '{ "env": ')

  const installed = runWorkdesk(['install'], { env })

  assert.equal(installed.status, 0, installed.stderr)
  assert.match(installed.stdout, /were not written to/)
  assert.ok(existsSync(installedFilesIn(env.HOME).command))
  assert.equal(readFileSync(claudeSettingsFileIn(env.HOME), 'utf8'), '{ "env": ')
})

test('update restarts a running web app with the new copy, so a reload shows the new version', async t => {
  const claude = fakeCommand('claude')
  const port = await findFreePort()
  const homeEnvironment = homeEnv()
  const env = {
    ...homeEnvironment,
    PATH: `${claude.binDir}:${dirname(process.execPath)}:/usr/bin:/bin`,
    WORKDESK_PORT: String(port),
  }
  const installedScript = copyIntoPluginCache(PLUGIN_VERSION)
  runWorkdesk(['install'], { script: installedScript, env })
  await startHealthAnswerer(t, 'stale/workdesk.mjs', port)
  copyIntoPluginCache('99.10.0')
  t.after(() => runWorkdesk(['stop'], { env, cwd: tmpdir() }))

  const updated = runWorkdesk(['update'], { script: installedScript, env })

  assert.equal(updated.status, 0, updated.stderr)
  assert.equal((await readHealth(port))?.version, '99.10.0')
  assert.match(updated.stdout, /Restarted the web app with the new version\./)
})

test('update stops and says so when Claude Code cannot update the plugin', () => {
  const claude = fakeCommand('claude', 1)
  const homeEnvironment = homeEnv()
  const env = { ...homeEnvironment, PATH: `${claude.binDir}:${homeEnvironment.PATH}` }

  const updated = runWorkdesk(['update'], { script: copyIntoPluginCache(PLUGIN_VERSION), env })

  assert.equal(updated.status, 1)
  assert.match(updated.stderr, /Workdesk was not updated/)
  assert.deepEqual(claude.readCalls(), ['plugin marketplace update some-market'])
})

test('update pulls a copy that is a checkout with git', () => {
  const git = fakeCommand('git')
  const homeEnvironment = homeEnv()
  const env = { ...homeEnvironment, PATH: `${git.binDir}:${homeEnvironment.PATH}` }
  const checkoutDir = join(sandbox.dir, 'checkout', 'workdesk')

  const updated = runWorkdesk(['update'], { script: copyPluginTo(checkoutDir), env })

  assert.equal(updated.status, 0, updated.stderr)
  assert.deepEqual(git.readCalls(), [`-C ${checkoutDir} pull --ff-only`])
})

const printCompletions = shell => {
  const completionsFile = join(sandbox.dir, `completions.${shell}`)
  writeFileSync(completionsFile, runWorkdesk(['completions', shell]).stdout)

  return completionsFile
}

const completeInBash = (...words) =>
  spawnSync(
    'bash',
    [
      '-c',
      'source "$1"; shift; COMP_WORDS=("$@"); COMP_CWORD=$(( $# - 1 )); _workdesk; printf "%s\\n" "${COMPREPLY[@]}"',
      'bash',
      printCompletions('bash'),
      ...words,
    ],
    { env: commandEnv(), encoding: 'utf8' },
  )
    .stdout.trim()
    .split('\n')

test('completions refuses a shell it has no script for', () => {
  for (const shell of ['powershell', undefined]) {
    const refused = runWorkdesk(['completions', shell].filter(Boolean))

    assert.equal(refused.status, 2)
    assert.match(refused.stderr, /fish, zsh or bash/)
  }
})

test('bash completes the commands, the kinds and the shells', () => {
  save('plan', VALID_PLAN)
  assert.deepEqual(completeInBash('workdesk', '').sort(), [...COMMAND_NAMES, 'help', 'version'].sort())
  assert.deepEqual(completeInBash('workdesk', 'st'), ['stop'])
  assert.deepEqual(completeInBash('workdesk', 'save', LAYOUT_FILES.plan.slice(0, -3)), [LAYOUT_FILES.plan])
  assert.deepEqual(completeInBash('workdesk', 'list', ''), ['handoff', 'plan'])
  assert.deepEqual(completeInBash('workdesk', 'show', ''), ['handoff', 'plan'])
  assert.deepEqual(completeInBash('workdesk', 'completions', ''), ['fish', 'zsh', 'bash'])
  assert.deepEqual(completeInBash('workdesk', 'organise', 'u'), ['undo'])
  assert.deepEqual(completeInBash('workdesk', 'list', 'plan', ''), [''])
  assert.deepEqual(completeInBash('workdesk', 'list', '--'), ['--all', '--fast', '--for', '--history', '--since'])
  assert.deepEqual(completeInBash('workdesk', 'list', 'plan', '--a'), ['--all'])
  assert.deepEqual(completeInBash('workdesk', 'search', '--').sort(), ['--archived', '--kind'])
  assert.deepEqual(completeInBash('workdesk', 'search', '--kind', ''), ['handoff', 'plan'])
})

test('fish completes the commands, the kinds and the shells', { skip: !hasShell('fish') }, () => {
  save('plan', VALID_PLAN)
  const completeInFish = typed =>
    spawnSync('fish', ['--no-config', '-c', 'source $argv[1]; complete -C $argv[2]', printCompletions('fish'), typed], {
      env: { ...commandEnv(), HOME: homeEnv().HOME },
      encoding: 'utf8',
    })
      .stdout.trim()
      .split('\n')
      .map(completion => completion.split('\t')[0])

  assert.deepEqual(completeInFish('workdesk st'), ['stop'])
  assert.deepEqual(completeInFish('workdesk ').sort(), [...COMMAND_NAMES, 'help', 'version'].sort())
  assert.deepEqual(completeInFish('workdesk list '), ['handoff', 'plan'])
  assert.deepEqual(completeInFish('workdesk show '), ['handoff', 'plan'])
  assert.deepEqual(completeInFish('workdesk completions z'), ['zsh'])
  assert.deepEqual(completeInFish('workdesk organise und'), ['undo'])
  assert.deepEqual(completeInFish('workdesk list plan '), [''])
  assert.deepEqual(completeInFish('workdesk list --').sort(), ['--all', '--fast', '--for', '--history', '--since'])
  assert.deepEqual(completeInFish('workdesk search --').sort(), ['--archived', '--kind'])
  assert.deepEqual(completeInFish('workdesk search --kind '), ['handoff', 'plan'])
  assert.ok(
    completeInFish(`workdesk template ${LAYOUT_FILES.plan.slice(0, -3)}`).some(completion =>
      completion.endsWith('plan.json'),
    ),
  )
})

test('the zsh completions are a completion function for the command that zsh can read', { skip: !hasShell('zsh') }, () => {
  const completionsFile = printCompletions('zsh')

  assert.match(readFileSync(completionsFile, 'utf8'), /^#compdef workdesk\n/)
  assert.equal(spawnSync('zsh', ['-n', completionsFile]).status, 0)
})

test('save normalizes * and + bullets to - and collapses 3+ blank lines outside code fences', () => {
  const unnormalized = `\r\n\r\n${VALID_PLAN
    .replace('- `src/auth.ts` checks sessions today.', '* `src/auth.ts` checks sessions today.\n  + With *italic* and **bold** details.')
    .replace('## Approach\n\n', '## Approach\n\n\n\n')
    .replace('- `npm test` passes.', '```markdown\n* kept in fence\n\n\n+ also kept in fence\n```')}\n\n\n`

  const saved = save('plan', unnormalized)

  assert.equal(saved.status, 0, saved.stderr)
  const [planId] = savedIdsOf('plan')
  const savedText = readFileSync(join(sandbox.storeDir, 'Projects', 'acme-api', 'Plans', `${planId}.md`), 'utf8')
  assert.ok(!savedText.includes('\r'))
  assert.ok(savedText.includes('- `src/auth.ts` checks sessions today.\n  - With *italic* and **bold** details.'))
  assert.ok(savedText.includes('## Approach\n\nMove the check behind'))
  assert.ok(!savedText.includes('## Approach\n\n\n'))
  assert.ok(savedText.includes('```markdown\n* kept in fence\n\n\n+ also kept in fence\n```'))
  assert.ok(savedText.endsWith('None.\n') && !savedText.endsWith('\n\n'))
})

test('save and check reject backticked #kind:id for a saved document, while allowing missing, placeholder, or fenced refs', () => {
  save('plan', VALID_PLAN)
  const [planId] = savedIdsOf('plan')

  const rejected = save(
    'handoff',
    VALID_HANDOFF.replace('- [ ] Tell the team.', `- [ ] Continue \`#plan:${planId}\` next.`),
  )
  const allowedMissingAndPlaceholder = save(
    'handoff',
    VALID_HANDOFF.replace(
      '- [ ] Tell the team.',
      '- [ ] See `#plan:2020-01-01-000000-missing` and `#plan:<id>`.',
    ).replace('- `npm test` runs the checks.', `\`\`\`\n\`#plan:${planId}\`\n\`\`\``),
  )

  assert.equal(rejected.status, 1)
  assert.ok(
    rejected.stderr.includes(`remove backticks around \`#plan:${planId}\` in ## Next steps so it links to the saved document`),
    rejected.stderr,
  )
  assert.equal(allowedMissingAndPlaceholder.status, 0, allowedMissingAndPlaceholder.stderr)

  const [handoffFile] = readdirSync(join(sandbox.handoffsDir, 'acme-api'))
  const handoffPath = join(sandbox.handoffsDir, 'acme-api', handoffFile)
  writeFileSync(
    handoffPath,
    readFileSync(handoffPath, 'utf8').replace('`#plan:2020-01-01-000000-missing`', `\`#plan:${planId}\``),
  )
  const checked = runWorkdesk(['check', '--no-open', LAYOUT_FILES.handoff, handoffPath])

  assert.equal(checked.status, 1)
  assert.ok(
    checked.stderr.includes(`remove backticks around \`#plan:${planId}\` in ## Next steps so it links to the saved document`),
    checked.stderr,
  )
})

test('readLayout accepts valid section emphasis and rejects invalid emphasis', () => {
  for (const emphasis of ['lead', 'attention', 'reference']) {
    const layoutFile = writeLayoutFile(
      `emphasis-${emphasis}.json`,
      changePlanLayout({
        kind: `memo-${emphasis}`,
        sections: [{ name: 'Goal', guidance: '<Goal>', emphasis }],
      }),
    )
    const printed = runWorkdesk(['template', layoutFile])

    assert.equal(printed.status, 0, printed.stderr)
  }

  const invalidLayoutFile = writeLayoutFile(
    'emphasis-invalid.json',
    changePlanLayout({
      sections: [{ name: 'Goal', guidance: '<Goal>', emphasis: 'urgent' }],
    }),
  )
  const refused = runWorkdesk(['template', invalidLayoutFile])

  assert.equal(refused.status, 2)
  assert.match(refused.stderr, /^template needs the layout file of a kind of document/)
})

test('/api/index returns progress for checklist documents and omits it when absent', async t => {
  save('plan', VALID_PLAN.replace('- [ ] Add the middleware.', '- [x] Add the middleware.'))
  saveHandoff('acme-api', '2026-03-05-101500-login-work', 'Login work')
  const [planId] = savedIdsOf('plan')
  const baseUrl = await startServer(t)

  const { status, body: index } = await fetchJson(`${baseUrl}/api/index`)
  const planEntry = index.documents.find(document => document.id === planId)
  const handoffEntry = index.documents.find(document => document.id === '2026-03-05-101500-login-work')

  assert.equal(status, 200)
  assert.deepEqual(planEntry.progress, { done: 1, total: 2 })
  assert.equal('progress' in handoffEntry, false)
})

test('/api/doc returns section emphasis, linkDetails, and backlinks from active documents', async t => {
  const customLayoutFile = writeLayoutFile(
    'brief.json',
    JSON.stringify({
      kind: 'brief',
      label: 'Brief',
      pluralLabel: 'Briefs',
      tone: 'blue',
      titleGuidance: '<Title>',
      sections: [
        { name: 'Summary', guidance: '<Summary>', emphasis: 'lead' },
        { name: 'Notes', guidance: '<Notes>', emphasis: 'reference' },
      ],
    }),
  )
  save('plan', VALID_PLAN.replace('- [ ] Add the middleware.', '- [x] Add the middleware.'))
  const [planId] = savedIdsOf('plan')
  const briefRes = runWorkdesk(['save', '--no-open', customLayoutFile], {
    input: `# Gateway brief\n\n## Summary\n\nCovers #plan:${planId}.\n\n## Notes\n\nNone.\n`,
  })
  assert.equal(briefRes.status, 0, briefRes.stderr)
  const [briefId] = readdirSync(join(sandbox.storeDir, 'Projects', 'acme-api', 'Briefs')).map(fileName => fileName.replace(/\.md$/, ''))

  save(
    'handoff',
    VALID_HANDOFF.replace('- [ ] Tell the team.', `- [ ] Follow #plan:${planId} and #brief:${briefId}.`),
  )
  const [handoffFile] = readdirSync(join(sandbox.handoffsDir, 'acme-api'))
  const handoffId = handoffFile.replace(/\.md$/, '')

  const replacedHandoffId = '2020-01-01-090000-replaced-handoff'
  mkdirSync(join(sandbox.handoffsDir, 'acme-api'), { recursive: true })
  writeFileSync(
    join(sandbox.handoffsDir, 'acme-api', `${replacedHandoffId}.md`),
    `---\ntitle: "Replaced handoff"\nproject: acme-api\nbranch: main\n---\n\n${VALID_HANDOFF.replace('Fix login redirect loop', 'Replaced handoff').replace('- [ ] Tell the team.', `- [ ] Superseded ref to #plan:${planId}.`)}`,
  )
  const newestHandoffRes = runWorkdesk(['save', '--no-open', '--replaces', replacedHandoffId, LAYOUT_FILES.handoff], {
    input: VALID_HANDOFF.replace('Fix login redirect loop', 'Newest handoff').replace(
      '- `npm test` runs the checks.',
      `\`\`\`\n#plan:${planId}\n\`\`\``,
    ),
  })
  assert.equal(newestHandoffRes.status, 0, newestHandoffRes.stderr)
  save('log', VALID_LOG)
  const [logId] = savedIdsOf('log')
  const logPath = join(sandbox.storeDir, 'Projects', 'acme-api', 'Work Logs', `${logId}.md`)
  writeFileSync(
    logPath,
    readFileSync(logPath, 'utf8').replace('## Decisions\n\nNone.', `## Decisions\n\nBackticked \`#plan:${planId}\` only.`),
  )

  const baseUrl = await startServer(t)
  const { body: plan } = await fetchJson(`${baseUrl}/api/doc/plan/acme-api/${planId}`)
  const { body: handoff } = await fetchJson(`${baseUrl}/api/doc/handoff/acme-api/${handoffId}`)
  const { body: brief } = await fetchJson(`${baseUrl}/api/doc/brief/acme-api/${briefId}`)

  assert.equal(sectionOf(handoff, 'Goal').emphasis, 'lead')
  assert.equal(sectionOf(handoff, 'Open questions').emphasis, 'attention')
  assert.equal(sectionOf(brief, 'Summary').emphasis, 'lead')
  assert.equal(sectionOf(brief, 'Notes').emphasis, 'reference')
  assert.equal(sectionOf(plan, 'Goal').emphasis, 'lead')
  assert.equal('emphasis' in sectionOf(plan, 'Scope'), false)

  assert.deepEqual(sectionOf(handoff, 'Next steps').links, {
    [`#plan:${planId}`]: `/doc?kind=plan&project=acme-api&id=${planId}`,
    [`#brief:${briefId}`]: `/doc?kind=brief&project=acme-api&id=${briefId}`,
  })
  assert.deepEqual(sectionOf(handoff, 'Next steps').linkDetails, {
    [`#plan:${planId}`]: {
      href: `/doc?kind=plan&project=acme-api&id=${planId}`,
      kind: 'plan',
      label: 'Plan',
      tone: 'violet',
      title: 'Move sign-in to the gateway',
      progress: { done: 1, total: 2 },
    },
    [`#brief:${briefId}`]: {
      href: `/doc?kind=brief&project=acme-api&id=${briefId}`,
      kind: 'brief',
      label: 'Brief',
      tone: 'blue',
      title: 'Gateway brief',
    },
  })

  assert.deepEqual(
    plan.backlinks.map(entry => ({ kind: entry.kind, id: entry.id, title: entry.title, label: entry.label, tone: entry.tone })),
    [
      { kind: 'handoff', id: handoffId, title: 'Fix login redirect loop', label: 'Handoff', tone: 'amber' },
      { kind: 'brief', id: briefId, title: 'Gateway brief', label: 'Brief', tone: 'blue' },
    ].sort((a, b) => b.id.localeCompare(a.id)),
  )
  assert.equal('backlinks' in handoff, false)
})

test('workdesk list prints [done/total] for documents with checklists and omits it when there are none', () => {
  save('plan', VALID_PLAN.replace('- [ ] Add the middleware.', '- [x] Add the middleware.'))
  save('review', VALID_REVIEW)

  const listed = runWorkdesk(['list'])

  assert.equal(listed.status, 0, listed.stderr)
  assert.match(listed.stdout, /^plan {2}\S+ {2}Move sign-in to the gateway {2}\[1\/2\]$/m)
  assert.match(listed.stdout, /^review {2}\S+ {2}Review of #42: Retry failed webhook deliveries$/m)
})

const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)
const OTHER_PICTURE = Buffer.concat([ONE_PIXEL_PNG, Buffer.from('another picture')])

const takeScreenshot = (name, bytes = ONE_PIXEL_PNG) => {
  const path = join(sandbox.dir, 'shots', name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, bytes)

  return path
}

const picturedPlan = (...pictureLines) =>
  VALID_PLAN.replace('- `src/auth.ts` checks sessions today.', ['- `src/auth.ts` checks sessions today.', '', ...pictureLines].join('\n'))

const savedFileOf = saved => /^Saved [a-z-]+: (.+)$/m.exec(saved.stdout)?.[1]

test('save keeps a copy of each screenshot beside the document, for every kind', () => {
  const screenshot = takeScreenshot('Login page.png')
  const documents = {
    plan: picturedPlan(`![The login page](${screenshot})`),
    handoff: VALID_HANDOFF.replace('- The build passes.', `- The build passes.\n\n![The login page](<${screenshot}>)`),
    log: VALID_LOG.replace('- Renamed the queue', `![The login page](${screenshot} "Login")\n\n- Renamed the queue`),
  }

  for (const [kind, document] of Object.entries(documents)) {
    const saved = save(kind, document)
    assert.equal(saved.status, 0, saved.stderr)
    const path = savedFileOf(saved)
    const id = path.split('/').at(-1).replace(/\.md$/, '')

    assert.ok(readFileSync(path, 'utf8').includes(`![The login page](${id}/login-page.png)`), kind)
    assert.deepEqual(readFileSync(join(dirname(path), id, 'login-page.png')), ONE_PIXEL_PNG)
  }
  rmSync(screenshot)
  assert.equal(runWorkdesk(['list', 'plan']).stdout.trim().split('\n').length, 1, 'the folder of pictures is no document')
})

test('two screenshots with one name are both kept, and one used twice is kept once', () => {
  const before = takeScreenshot('before/login.png')
  const after = takeScreenshot('after/login.png', OTHER_PICTURE)
  const path = savedFileOf(save('plan', picturedPlan(`![Before](${before})`, `![After](${after})`, `![Before again](${before})`)))
  const id = path.split('/').at(-1).replace(/\.md$/, '')
  const text = readFileSync(path, 'utf8')

  assert.ok(text.includes(`![Before](${id}/login.png)`))
  assert.ok(text.includes(`![After](${id}/login-2.png)`))
  assert.ok(text.includes(`![Before again](${id}/login.png)`))
  assert.deepEqual(readdirSync(join(dirname(path), id)).sort(), ['login-2.png', 'login.png'])
  assert.deepEqual(readFileSync(join(dirname(path), id, 'login-2.png')), OTHER_PICTURE)
})

test('save refuses a screenshot that is missing, is no picture or says nothing about what it shows', () => {
  const notAPicture = takeScreenshot('notes.txt')
  const screenshot = takeScreenshot('login.png')
  const rejected = save(
    'plan',
    picturedPlan('![Gone](/nowhere/gone.png)', `![Notes](${notAPicture})`, `![](${screenshot})`),
  )

  assert.equal(rejected.status, 1)
  assert.match(rejected.stderr, /no image file at \/nowhere\/gone\.png/)
  assert.match(rejected.stderr, /notes\.txt is not an image Workdesk shows \(\.png, \.jpg, \.jpeg, \.gif, \.webp\)/)
  assert.match(rejected.stderr, /say what the image shows between the square brackets: !\[\]\(/)
  assert.deepEqual(savedIdsOf('plan'), [])
})

test('images on the web and images written as code are left as they were', () => {
  const lines = [
    '![Badge](https://example.com/badge.png)',
    '',
    'Write `![Name](/nowhere/shot.png)` for a picture.',
    '',
    '```markdown',
    '![Name](/nowhere/shot.png)',
    '```',
  ]
  const saved = save('plan', picturedPlan(...lines))

  assert.equal(saved.status, 0, saved.stderr)
  assert.ok(readFileSync(savedFileOf(saved), 'utf8').includes(lines.join('\n')))
})

test('a document that replaces another keeps its own copy of the screenshots it carries over', () => {
  const firstPath = savedFileOf(save('plan', picturedPlan(`![The login page](${takeScreenshot('login.png')})`)))
  const firstId = firstPath.split('/').at(-1).replace(/\.md$/, '')
  const replaced = runWorkdesk(['save', '--no-open', '--replaces', firstId, LAYOUT_FILES.plan], {
    input: picturedPlan(`![The login page](${firstId}/login.png)`),
  })
  assert.equal(replaced.status, 0, replaced.stderr)
  const secondPath = savedFileOf(replaced)
  const secondId = secondPath.split('/').at(-1).replace(/\.md$/, '')

  assert.ok(readFileSync(secondPath, 'utf8').includes(`![The login page](${secondId}/login.png)`))
  assert.ok(existsSync(join(dirname(secondPath), secondId, 'login.png')))
  assert.ok(existsSync(join(dirname(historyFileOf(firstPath)), firstId, 'login.png')))
})

test('check brings in a screenshot added to a saved file, and changes nothing the second time', () => {
  const path = savedFileOf(save('plan', picturedPlan(`![Before](${takeScreenshot('before/login.png')})`)))
  const id = path.split('/').at(-1).replace(/\.md$/, '')
  const after = takeScreenshot('after/login.png', OTHER_PICTURE)
  const checkFile = () => runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, path])
  writeFileSync(path, readFileSync(path, 'utf8').replace('## Scope', `![After](${after})\n\n## Scope`))

  assert.equal(checkFile().status, 0)
  const text = readFileSync(path, 'utf8')
  assert.ok(text.includes(`![Before](${id}/login.png)`))
  assert.ok(text.includes(`![After](${id}/login-2.png)`))
  assert.deepEqual(readFileSync(join(dirname(path), id, 'login-2.png')), OTHER_PICTURE)

  assert.equal(checkFile().status, 0)
  assert.equal(readFileSync(path, 'utf8'), text)
  assert.equal(readdirSync(join(dirname(path), id)).length, 2)

  rmSync(join(dirname(path), id, 'login.png'))
  const broken = checkFile()
  assert.equal(broken.status, 1)
  assert.match(broken.stderr, /no image file at .*login\.png/)
})

test('show prints the whole path of each screenshot, so a session can open it', () => {
  const path = savedFileOf(save('plan', picturedPlan(`![The login page](${takeScreenshot('login.png')})`)))
  const shown = runWorkdesk(['show', 'plan']).stdout

  assert.match(shown, new RegExp(`^File: ${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n(?:Repo: .+\\n)?Revision: [a-f0-9]{16}\\nImage: ${path.replace(/\.md$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/login\\.png\\n\\n`))
})

test('the web app is given the address of each screenshot, and serves only pictures of saved documents', async t => {
  const path = savedFileOf(save('plan', picturedPlan(`![The login page](${takeScreenshot('login.png')})`)))
  const id = path.split('/').at(-1).replace(/\.md$/, '')
  writeFileSync(join(dirname(path), id, 'notes.txt'), 'private')
  const baseUrl = await startServer(t)
  const { body } = await fetchJson(`${baseUrl}/api/doc/plan/acme-api/${id}`)
  const address = `/api/doc/plan/acme-api/${id}/images/login.png`
  const background = body.sections.find(section => section.name === 'Background')

  assert.deepEqual(background.images, { [`${id}/login.png`]: address })
  assert.equal(body.sections.find(section => section.name === 'Goal').images, undefined)

  const picture = await fetch(`${baseUrl}${address}`)
  assert.equal(picture.status, 200)
  assert.equal(picture.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await picture.arrayBuffer()), ONE_PIXEL_PNG)

  for (const name of ['missing.png', 'notes.txt', '..%2F..%2Fsecret.png', `..%2F${id}.md`]) {
    assert.equal((await fetch(`${baseUrl}/api/doc/plan/acme-api/${id}/images/${name}`)).status, 404, name)
  }
  assert.equal((await fetch(`${baseUrl}/api/doc/plan/acme-api/2020-01-01-000000-missing/images/login.png`)).status, 404)
})

test('every skill that writes a document says how to put a screenshot in it', () => {
  for (const kind of KINDS) {
    const skill = readFileSync(SKILL_FILES[kind], 'utf8')

    assert.ok(skill.includes('![What the screenshot shows](/full/path/to/screenshot.png)'), kind)
  }
  assert.ok(readFileSync(PICKUP_SKILL_FILE, 'utf8').includes('`Image:`'), 'the pickup skill opens them')
})

const planWithExactSteps = (...stepLines) =>
  VALID_PLAN.replace(/## Steps\n[\s\S]*?\n## Risks/, () => `## Steps\n\nAbout 1 hour in all.\n${stepLines.join('\n')}\n\n## Risks`)

const planWithSteps = (...stepLines) =>
  planWithExactSteps(...stepLines.map(line => (line.startsWith('- [ ] ') ? `${line}. Done when: \`npm test\` passes.` : line)))

test('a step may depend on a step above it, on a step of another document or on words', () => {
  const saved = save(
    'plan',
    planWithSteps(
      '- [ ] Get the key',
      '- [ ] Write the tests',
      '  - Depends on: step 4 of #plan:2026-12-21-112315-gateway-plan',
      '- [ ] Fix what they find',
      '  - Depends on: step 2 and the answer to the first open question',
      '- [ ] Deploy',
      '  - Depends on: steps 1 to 3; done when: step 8 of the runbook passes',
    ),
  )

  assert.equal(saved.status, 0, saved.stderr)
})

test('an unticked step below one that needs it is refused in the checklist of every kind, and a ticked step is left alone', () => {
  const rejected = save('plan', planWithSteps('- [ ] Deploy', '  - Depends on: steps 2 to 3', '- [ ] Write the tests', '- [x] Get the key'))

  assert.equal(rejected.status, 1)
  assert.match(rejected.stderr, /step 1 in ## Steps depends on step 2, which is further down: put step 2 above step 1/)
  assert.doesNotMatch(rejected.stderr, /depends on step 3/)

  const handoff = save('handoff', VALID_HANDOFF.replace('- [ ] Tell the team.', '  - Depends on: step 2\n- [ ] Tell the team.'))
  assert.equal(handoff.status, 1)
  assert.match(handoff.stderr, /step 1 in ## Next steps depends on step 2, which is further down/)

  const finished = save('plan', planWithSteps('- [x] Deploy', '  - Depends on: step 2', '- [x] Write the tests'))
  assert.equal(finished.status, 0, 'a plan saved before this rule still passes once it is built')
})

test('a step of a plan that only reads or decides something is refused, and so is one without a check', () => {
  for (const step of ['Read `src/auth.ts`', '**Look into** the sessions', 'Decide where the check goes', '1. Investigate the loop']) {
    const rejected = save('plan', planWithSteps(`- [ ] ${step}`))

    assert.equal(rejected.status, 1, step)
    assert.match(rejected.stderr, /step 1 in ## Steps starts with "(Read|Look|Decide|Investigate)", which changes nothing/, step)
  }
  for (const step of ['Reader page: add a title', 'Read-only mode for guests', 'Add a review page']) {
    const saved = save('plan', planWithSteps(`- [ ] ${step}`))

    assert.equal(saved.status, 0, saved.stderr)
  }

  const unchecked = save('plan', planWithExactSteps('- [x] Read the code', '- [ ] Add the check', '  - Change: export it', '- [ ] Deploy', '  - **Done when:** it is live'))
  assert.equal(unchecked.status, 1)
  assert.match(unchecked.stderr, /step 2 in ## Steps does not say how to tell that it is done/)
  assert.doesNotMatch(unchecked.stderr, /step (1|3) in ## Steps/)

  assert.equal(save('handoff', VALID_HANDOFF.replace('- [ ] Open', '- [ ] Read')).status, 0, 'a handoff may name something to read')
})

test('a step of a plan may only read files that are there, or that an earlier step makes', () => {
  mkdirSync(join(sandbox.repositoryDir, 'src'), { recursive: true })
  writeFileSync(join(sandbox.repositoryDir, 'src', 'session.ts'), '')
  mkdirSync(join(sandbox.dir, 'billing-web'), { recursive: true })
  writeFileSync(join(sandbox.dir, 'billing-web', 'app.ts'), '')
  const plan = planWithSteps(
    '- [x] Remove the loop',
    '  - Read: `src/deleted.ts`',
    '- [ ] Add the check in `src/check.ts`',
    '  - Read: `checkSession` in `src/session.ts:12-40`, `/api/users.json`, `src/*.ts` and `@acme/log`',
    '- [ ] Use the check',
    '  - Read: `src/check.ts` and `billing-web/app.ts`',
    '  - Change: write `src/new.ts`',
  )
  const saved = save('plan', plan, { cwd: join(sandbox.repositoryDir, 'src') })
  assert.equal(saved.status, 0, saved.stderr)

  const path = savedFileOf(saved)
  writeFileSync(path, readFileSync(path, 'utf8').replace('`src/session.ts:12-40`', '`src/sessions.ts:12`'))
  const checkFrom = cwd => runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, path], { cwd })
  const checked = checkFrom(sandbox.repositoryDir)
  assert.equal(checked.status, 1)
  assert.match(checked.stderr, /step 2 in ## Steps reads `src\/sessions\.ts`, which is not there/)
  assert.equal(checked.stderr.match(/which is not there/g).length, 1)
  assert.equal(checkFrom(join(sandbox.dir, 'billing-web')).status, 0, "another project's files are not looked for here")
})

test('save and check refuse a step that depends on itself or on one that is not there', () => {
  const rejected = save(
    'plan',
    planWithSteps(
      '- [x] Agree the format',
      '- [ ] Write the tests',
      '  - depends on: step 2',
      '- [ ] Tell the team',
      '  - **Depends on:** steps 2, 7; done when: step 9 of the runbook passes',
    ),
  )

  assert.equal(rejected.status, 1)
  assert.match(rejected.stderr, /step 2 in ## Steps depends on itself/)
  assert.match(rejected.stderr, /step 3 in ## Steps depends on step 7, which is not there/)
  assert.doesNotMatch(rejected.stderr, /depends on step (1|2|9)\b/)

  const path = savedFileOf(save('plan', planWithSteps('- [ ] Write the tests', '- [ ] Deploy', '  - Depends on: step 1')))
  writeFileSync(path, readFileSync(path, 'utf8').replace('Depends on: step 1', 'Depends on: step 2'))
  const checked = runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, path])
  assert.equal(checked.status, 1)
  assert.match(checked.stderr, /step 2 in ## Steps depends on itself/)
})

test('steps that wait for each other are refused, also through a range, in the checklist of every kind', () => {
  const rejected = save(
    'plan',
    planWithSteps(
      '- [ ] Write the tests',
      '- [ ] Deploy',
      '  - Depends on: step 4',
      '- [ ] Fix what they find',
      '- [ ] Get the key',
      '  - Depends on: steps 1 to 3',
    ),
  )

  assert.equal(rejected.status, 1)
  assert.match(rejected.stderr, /steps in ## Steps wait for each other, so none of them can start: 2 needs 4 needs 2/)

  const handoff = save(
    'handoff',
    VALID_HANDOFF.replace('- [ ] Tell the team.', '- [ ] Tell the team.\n  - Depends on: step 3\n- [ ] Close it.\n  - Depends on: step 2'),
  )
  assert.equal(handoff.status, 1)
  assert.match(handoff.stderr, /steps in ## Next steps wait for each other, so none of them can start: 2 needs 3 needs 2/)
})

test('save writes the number of each step in its line, and leaves subtasks, code and other checklists alone', () => {
  const plan = readFileSync(savedFileOf(save('plan', PLAN_WITH_MORE_TASKS)), 'utf8')

  assert.ok(plan.includes('- [ ] 1. Add the middleware.'), plan)
  assert.ok(plan.includes('- [ ] 2. Remove the old check. About 10 minutes. Done when `npm test` passes.\n  - [ ] Delete `src/auth.ts`.'), plan)
  assert.ok(plan.includes('```\n- [ ] not a task\n```'), plan)
  assert.ok(plan.includes('- [X] 3. Tell the team.'), plan)

  assert.ok(readFileSync(savedFileOf(save('handoff', VALID_HANDOFF)), 'utf8').includes('- [ ] 2. Tell the team.'))
  assert.ok(readFileSync(savedFileOf(save('log', VALID_LOG)), 'utf8').includes('- [ ] 1. Deploy to staging.'))
  assert.ok(readFileSync(savedFileOf(save('ticket', VALID_TICKET)), 'utf8').includes('- [ ] Reproduce with a test'))
})

test('numbers already written are kept, and wrong ones are refused', () => {
  const numbered = save('plan', planWithSteps('- [x] 1. Write the tests', '- [ ] 2. Deploy'))
  assert.equal(numbered.status, 0, numbered.stderr)
  assert.ok(readFileSync(savedFileOf(numbered), 'utf8').includes('- [x] 1. Write the tests\n- [ ] 2. Deploy'))

  const rejected = save('plan', planWithSteps('- [ ] 1. Write the tests', '- [ ] Get the key', '- [ ] 2. Deploy'))
  assert.equal(rejected.status, 1)
  assert.match(rejected.stderr, /step 3 in ## Steps is numbered 2: number the steps 1, 2, 3 from the top, and correct each Depends on:/)
})

test('check and tidy number the steps of a plan saved before steps had numbers', () => {
  const checkedFile = writeSavedFile('Plans', '2026-01-03-090000-checked.md', VALID_PLAN)
  const checked = runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, checkedFile])

  assert.equal(checked.status, 0, checked.stderr)
  assert.ok(readFileSync(checkedFile, 'utf8').startsWith('---\ntitle: "Move sign-in to the gateway"\nproject: acme-api\n---\n'))
  assert.ok(readFileSync(checkedFile, 'utf8').includes('- [ ] 2. Remove the old check.'))

  const tidiedFile = writeSavedFile('Plans', '2026-01-04-090000-tidied.md', VALID_PLAN)
  assert.equal(runWorkdesk(['tidy']).status, 0)
  assert.ok(readFileSync(tidiedFile, 'utf8').includes('- [ ] 2. Remove the old check.'))
})

test('a check that finds a problem leaves the file as it was', () => {
  const file = writeSavedFile('Plans', '2026-01-03-090000-broken.md', VALID_PLAN.replace('## Risks\n\nNone.\n\n', ''))
  const before = readFileSync(file, 'utf8')

  assert.equal(runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, file]).status, 1)
  assert.equal(readFileSync(file, 'utf8'), before)
})

test('the app is told which steps each step waits for', async t => {
  save('plan', planWithSteps('- [ ] Write the tests', '- [ ] Get the key', '- [ ] Deploy', '  - Depends on: steps 1 to 2'))
  save('log', VALID_LOG)
  const [planId] = savedIdsOf('plan')
  const [logId] = savedIdsOf('log')
  const baseUrl = await startServer(t)

  const { body: plan } = await fetchJson(`${baseUrl}/api/doc/plan/acme-api/${planId}`)
  const { body: log } = await fetchJson(`${baseUrl}/api/doc/log/acme-api/${logId}`)

  assert.deepEqual(sectionOf(plan, 'Steps').stepDependencies, { 3: [1, 2] })
  assert.equal(sectionOf(log, 'To do').stepDependencies, undefined)
})

test('the change log still sees a tick when the step gets its number at the same time', () => {
  const file = savedFileOf(save('plan', VALID_PLAN))
  const [planId] = savedIdsOf('plan')
  const numbered = readFileSync(file, 'utf8')
  const withoutNumbers = numbered.replace('- [ ] 1. Add', '- [ ] Add').replace('- [ ] 2. Remove', '- [ ] Remove')
  assert.notEqual(withoutNumbers, numbered)
  writeFileSync(file, withoutNumbers)
  runWorkdesk(['list'])

  writeFileSync(file, withoutNumbers.replace('- [ ] Remove', '- [x] Remove'))
  assert.equal(runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, file]).status, 0)
  runWorkdesk(['list'])

  const { entries } = JSON.parse(readFileSync(join(sandbox.storeDir, '.changes', 'plan', 'acme-api', `${planId}.json`), 'utf8'))
  assert.deepEqual(entries.at(-1).changes, ['Edited Steps', 'Ticked: 2. Remove the old check. About 10 minutes.'])
})

test('handoffs and plans never quote the user, and tidy rewrites the ones that do', () => {
  const quotingWords = /quoted word for word|in their own words|in the user's words|Quote, word for word|Quote the user's request/

  for (const kind of ['handoff', 'plan']) {
    const skill = readFileSync(SKILL_FILES[kind], 'utf8')

    assert.ok(skill.includes('**Never quote the user.**'), kind)
    assert.doesNotMatch(skill, quotingWords, kind)
    assert.doesNotMatch(readFileSync(LAYOUT_FILES[kind], 'utf8'), quotingWords, kind)
  }
  const tidySkill = readFileSync(join(PLUGIN_DIR, 'skills', 'tidy', 'SKILL.md'), 'utf8')
  assert.equal(tidySkill.split('**No quotes of the user**').length - 1, 2, 'one rule for plans and one for handoffs')
})

test('the plan, build and pickup skills wait for the steps a step depends on', () => {
  for (const name of ['plan', 'build', 'pickup']) {
    const skill = readFileSync(join(PLUGIN_DIR, 'skills', name, 'SKILL.md'), 'utf8')

    assert.match(skill, /`Depends on:`[^\n]*ticked/, name)
  }
})

test('the handoff and plan skills say where a step found later goes, and pickup sends it there', () => {
  const sectionOf = (skill, heading) => skill.split(`### ${heading}\n`)[1]?.split(/\n##+ /)[0]
  const handoffSkill = readFileSync(SKILL_FILES.handoff, 'utf8')
  const planSkill = readFileSync(SKILL_FILES.plan, 'utf8')
  const pickupSkill = readFileSync(PICKUP_SKILL_FILE, 'utf8')

  assert.ok(sectionOf(planSkill, 'The order of the steps')?.includes('first unticked step that needs it'))
  assert.equal(sectionOf(handoffSkill, 'The order of the steps'), sectionOf(planSkill, 'The order of the steps'))
  assert.ok(pickupSkill.includes('When the user asks you to add something'))
})

test('the handoff and plan skills ask for a screenshot of front-end work, or a line saying why there is none', () => {
  for (const kind of ['handoff', 'plan']) {
    const skill = readFileSync(SKILL_FILES[kind], 'utf8')

    assert.ok(skill.includes('### Front-end work needs a screenshot'), kind)
    assert.ok(skill.includes('`No screenshot:`'), kind)
  }
})

test('save refuses a document that names a screenshot without showing it, however it is written', () => {
  const cited = takeScreenshot('after fix.png')
  const linked = takeScreenshot('linked.png')
  const bare = takeScreenshot('bare.png')
  mkdirSync(join(sandbox.repositoryDir, 'shots'))
  writeFileSync(join(sandbox.repositoryDir, 'shots', 'local.png'), OTHER_PICTURE)
  const rejected = save(
    'handoff',
    VALID_HANDOFF.replace(
      '## Done\n\nNone.',
      `## Done\n\n- The button is green, see \`${cited}\`.\n- The total is right: [screenshot](${linked})\n- Prices line up (${bare}).\n- The header fits: \`shots/local.png\`.`,
    ),
  )

  assert.equal(rejected.status, 1)
  for (const path of [cited, linked, bare, 'shots/local.png']) {
    assert.ok(rejected.stderr.includes(`## Done names the picture ${path} and does not show it`), `${path}\n${rejected.stderr}`)
  }
  assert.ok(rejected.stderr.includes(`![What the screenshot shows](${linked})`))
})

test('a screenshot that is shown may be named too, in the saved file as well', () => {
  const screenshot = takeScreenshot('after.png')
  const saved = save('plan', picturedPlan(`![After](${screenshot})`, '', `Taken with \`browser screenshot ${screenshot}\`, kept at ${screenshot}.`))

  assert.equal(saved.status, 0, saved.stderr)
  const checked = runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, savedFileOf(saved)])
  assert.equal(checked.status, 0, checked.stderr)
})

test('a picture that belongs to the project, one that is not there and one inside a code fence may be named', () => {
  writeFileSync(join(sandbox.repositoryDir, 'logo.png'), ONE_PIXEL_PNG)
  runGit(sandbox.repositoryDir, 'add', 'logo.png')
  runGit(sandbox.repositoryDir, 'commit', '-q', '-m', 'logo')
  const fenced = takeScreenshot('fenced.png')
  const saved = save(
    'plan',
    picturedPlan('- Replace `logo.png`.', '- Write the result to `/nowhere/after.png`.', '', '```bash', `browser screenshot ${fenced}`, '```'),
  )

  assert.equal(saved.status, 0, saved.stderr)
})

test('the skills say that evidence of front-end work is the picture itself', () => {
  const handoffSkill = readFileSync(SKILL_FILES.handoff, 'utf8')
  const pickupSkill = readFileSync(PICKUP_SKILL_FILE, 'utf8')

  for (const kind of ['handoff', 'plan']) {
    assert.ok(readFileSync(SKILL_FILES[kind], 'utf8').includes('Naming a screenshot is not showing it'), kind)
  }
  assert.ok(handoffSkill.includes('When the user asks for evidence'))
  assert.ok(pickupSkill.includes('- **Picture.**'))
})

test('update says to restart Claude Code, and also updates and checks loco when loco is on the PATH', () => {
  const claude = fakeCommand('claude')
  const homeEnvironment = homeEnv()
  const env = { ...homeEnvironment, PATH: `${claude.binDir}:${dirname(process.execPath)}:/usr/bin:/bin` }
  const installedScript = copyIntoPluginCache(PLUGIN_VERSION)

  const withoutLoco = runWorkdesk(['update'], { script: installedScript, env })
  assert.equal(withoutLoco.status, 0, withoutLoco.stderr)
  assert.match(withoutLoco.stdout, /Restart Claude Code: a session that is already open keeps the old version\./)
  assert.doesNotMatch(withoutLoco.stdout, /loco/)

  const loco = fakeCommand('loco')
  const envWithLoco = { ...env, PATH: `${loco.binDir}:${env.PATH}` }
  const recordsFile = join(homeEnvironment.HOME, '.loco', 'claude-code', 'plugins', 'installed_plugins.json')

  const unchecked = runWorkdesk(['update'], { script: installedScript, env: envWithLoco })
  assert.equal(unchecked.status, 0, unchecked.stderr)
  assert.deepEqual(loco.readCalls(), [
    'marketplace update some-market',
    'plugin install workdesk@some-market',
    'plugin update workdesk@some-market',
  ])
  assert.match(unchecked.stdout, /loco updated its copy of the plugin, but which version it has could not be checked/)

  mkdirSync(dirname(recordsFile), { recursive: true })
  writeFileSync(recordsFile, JSON.stringify({ plugins: { 'workdesk@some-market': [{ version: PLUGIN_VERSION }] } }))
  const matched = runWorkdesk(['update'], { script: installedScript, env: envWithLoco })
  assert.equal(matched.status, 0, matched.stderr)
  assert.match(matched.stdout, new RegExp(`loco has Workdesk ${PLUGIN_VERSION.replaceAll('.', '\\.')}, the same as claude\\. Restart loco to load it\\.`))

  writeFileSync(recordsFile, JSON.stringify({ plugins: { 'workdesk@some-market': [{ version: '0.1.0' }] } }))
  const behind = runWorkdesk(['update'], { script: installedScript, env: envWithLoco })
  assert.equal(behind.status, 1)
  assert.match(behind.stderr, /loco has version 0\.1\.0/)
})

test('the handoff, plan, log and pickup skills say to tick each item as soon as it is finished', () => {
  const skillText = kind => readFileSync(join(PLUGIN_DIR, 'skills', kind, 'SKILL.md'), 'utf8')
  const sectionOf = kind => /### Tick each item when it is done\n[\s\S]*?(?=\n#{2,3} )/.exec(skillText(kind))?.[0]

  assert.ok(sectionOf('plan'), 'the plan skill has the section')
  assert.equal(sectionOf('handoff'), sectionOf('plan'))
  assert.equal(sectionOf('log'), sectionOf('plan'))
  assert.match(sectionOf('plan'), /before you start the next one/)
  assert.match(skillText('pickup'), /before you start the next item, commit, or tell the user it is done/)
})

test('the section that says where the work stands is corrected with each tick, so it never contradicts the ticks', () => {
  const skillText = kind => readFileSync(join(PLUGIN_DIR, 'skills', kind, 'SKILL.md'), 'utf8')
  const sectionNamesOf = kind => JSON.parse(readFileSync(LAYOUT_FILES[kind], 'utf8')).sections.map(({ name }) => name)

  assert.ok(sectionNamesOf('handoff').includes('Current state'))
  assert.ok(sectionNamesOf('log').includes('Summary'))

  for (const kind of ['handoff', 'plan', 'log', 'pickup']) {
    assert.match(skillText(kind), /`## Current state` in a handoff and `## Summary` in a work log/, kind)
    assert.match(skillText(kind), /each time you tick an item/i, kind)
  }
  assert.doesNotMatch(skillText('pickup'), /Change no other section[^\n]*`## Current state`/)
  assert.match(skillText('build'), /correct that handoff's `## Current state`/)
})

const archiveUrl = (baseUrl, kind, id) => `${baseUrl}/api/doc/${kind}/acme-api/${id}/archived`

const setArchived = (url, isArchived, { origin = new URL(url).origin, body } = {}) =>
  fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: body ?? JSON.stringify({ isArchived }),
  })

test('archiving in the browser marks the file and changes nothing else, and restoring undoes it', async t => {
  save('plan', VALID_PLAN)
  const [planId] = savedIdsOf('plan')
  const planFile = join(sandbox.storeDir, 'Projects', 'acme-api', 'Plans', `${planId}.md`)
  const before = readFileSync(planFile, 'utf8')
  const baseUrl = await startServer(t)
  const isArchivedInIndex = async () => (await fetchJson(`${baseUrl}/api/index`)).body.documents[0].isArchived

  const archived = await setArchived(archiveUrl(baseUrl, 'plan', planId), true)

  assert.equal(archived.status, 200)
  assert.equal((await archived.json()).isArchived, true)
  assert.match(readFileSync(planFile, 'utf8'), /^archived: \d{4}-\d{2}-\d{2}T\S+$/m)
  assert.equal(readFileSync(planFile, 'utf8').replace(/^archived: .*\n/m, ''), before)
  assert.equal(await isArchivedInIndex(), true)

  const archivedFile = readFileSync(planFile, 'utf8')
  assert.equal((await setArchived(archiveUrl(baseUrl, 'plan', planId), true)).status, 200)
  assert.equal(readFileSync(planFile, 'utf8'), archivedFile, 'archiving twice keeps the first time')

  const restored = await setArchived(archiveUrl(baseUrl, 'plan', planId), false)

  assert.equal((await restored.json()).isArchived, false)
  assert.equal(readFileSync(planFile, 'utf8'), before)
  assert.equal(await isArchivedInIndex(), false)
})

test('a file with no front matter can be archived and restored', async t => {
  const id = '2020-03-05-101500-by-hand'
  const text = '# By hand\n\n## Goal\n\nFinish.\n\n---\n\nMore.\n'
  mkdirSync(join(sandbox.handoffsDir, 'acme-api'), { recursive: true })
  writeFileSync(handoffFileOf(id), text)
  const baseUrl = await startServer(t)

  const archived = await (await setArchived(archiveUrl(baseUrl, 'handoff', id), true)).json()
  assert.equal(archived.isArchived, true)
  assert.equal(archived.title, 'By hand')

  await setArchived(archiveUrl(baseUrl, 'handoff', id), false)
  assert.equal(readFileSync(handoffFileOf(id), 'utf8'), text)
})

test('archiving is refused from another site, with a wrong answer, or for a document that is not there', async t => {
  save('plan', VALID_PLAN)
  const [planId] = savedIdsOf('plan')
  const planFile = join(sandbox.storeDir, 'Projects', 'acme-api', 'Plans', `${planId}.md`)
  const before = readFileSync(planFile, 'utf8')
  const baseUrl = await startServer(t)
  const url = archiveUrl(baseUrl, 'plan', planId)

  assert.equal((await setArchived(url, true, { origin: 'http://evil.example' })).status, 403)
  assert.equal((await setArchived(url, true, { body: '{"isArchived":"yes"}' })).status, 400)
  assert.equal((await setArchived(url, true, { body: '{"isDone":true}' })).status, 400)
  assert.equal((await setArchived(archiveUrl(baseUrl, 'plan', '2020-01-01-000000-missing'), true)).status, 404)
  assert.equal(readFileSync(planFile, 'utf8'), before)
})

test('an archived document leaves list and is never picked by show, and its id still loads it', async t => {
  saveHandoff('acme-api', EARLIER_HANDOFF_ID, 'Login work')
  saveHandoff('acme-api', LATER_HANDOFF_ID, 'Login work, day two', EARLIER_HANDOFF_ID)
  saveHandoff('acme-api', '2020-03-04-090000-billing-work', 'Billing work')
  const baseUrl = await startServer(t)

  await setArchived(archiveUrl(baseUrl, 'handoff', LATER_HANDOFF_ID), true)
  const current = runWorkdesk(['list', 'handoff'])
  const history = runWorkdesk(['list', 'handoff', '--history'])
  const named = runWorkdesk(['show', 'handoff', LATER_HANDOFF_ID])

  assert.match(current.stdout, /^handoff {2}\S+ {2}Billing work\n$/, 'the version it replaced stays hidden')
  assert.match(history.stdout, /^handoff {2}\S+ {2}Login work, day two {2}\(archived\)$/m)
  assert.match(runWorkdesk(['show', 'handoff']).stdout, /^title: "Billing work"$/m)
  assert.match(named.stdout, /^File: .*\nArchived: \d{4}-\d{2}-\d{2}T\S+\n/)

  await setArchived(archiveUrl(baseUrl, 'handoff', '2020-03-04-090000-billing-work'), true)
  const noneLeft = runWorkdesk(['show', 'handoff'])

  assert.equal(noneLeft.status, 1)
  assert.match(noneLeft.stderr, /^Every handoff of acme-api is archived\./)
})

test('the pickup and build skills ask before they work from an archived document', () => {
  for (const skillFile of [PICKUP_SKILL_FILE, join(PLUGIN_DIR, 'skills', 'build', 'SKILL.md')]) {
    assert.match(readFileSync(skillFile, 'utf8'), /line `Archived:`[^\n]*ask/)
  }
})

const changesOf = async (baseUrl, kind, id) => {
  const { body } = await fetchJson(`${baseUrl}/api/doc/${kind}/acme-api/${id}`)

  return body.changeLog.map(entry => entry.changes)
}

test('the change log of a document of any kind starts when it was saved', async t => {
  save('plan', VALID_PLAN)
  save('ticket', VALID_TICKET)
  const baseUrl = await startServer(t)

  for (const kind of ['plan', 'ticket']) {
    const { body } = await fetchJson(`${baseUrl}/api/doc/${kind}/${PROJECT_OF_KIND[kind] ?? 'acme-api'}/${savedIdsOf(kind)[0]}`)
    assert.deepEqual(body.changeLog, [{ at: body.fields.created, changes: ['Saved'] }])
  }
})

test('the change log records ticks, edits, archiving and restoring, oldest first, and nothing twice', async t => {
  save('plan', VALID_PLAN)
  const [planId] = savedIdsOf('plan')
  const planFile = join(sandbox.storeDir, 'Projects', 'acme-api', 'Plans', `${planId}.md`)
  const baseUrl = await startServer(t)

  const ticked = await (await tick(tickUrl(baseUrl, planId, STEPS_SECTION_NUMBER, 0), true)).json()
  await setArchived(archiveUrl(baseUrl, 'plan', planId), true)
  await setArchived(archiveUrl(baseUrl, 'plan', planId), false)
  writeFileSync(
    planFile,
    readFileSync(planFile, 'utf8')
      .replace('- [x] 1. Add', '- [ ] 1. Add')
      .replace('- [ ] 2. Remove', '- [x] 2. Remove')
      .replace('Move the check behind', 'Put the check behind'),
  )
  await changesOf(baseUrl, 'plan', planId)

  assert.match(ticked.changeLog[1].at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{4}$/)
  assert.deepEqual(await changesOf(baseUrl, 'plan', planId), [
    ['Saved'],
    ['Ticked: 1. Add the middleware. Done when npm test passes. About 30 minutes.'],
    ['Archived'],
    ['Restored'],
    [
      'Edited Approach',
      'Unticked: 1. Add the middleware. Done when npm test passes. About 30 minutes.',
      'Ticked: 2. Remove the old check. About 10 minutes.',
    ],
  ])
})

test('an edit made before a tick is its own entry in the change log', async t => {
  save('plan', VALID_PLAN)
  const [planId] = savedIdsOf('plan')
  const planFile = join(sandbox.storeDir, 'Projects', 'acme-api', 'Plans', `${planId}.md`)
  const baseUrl = await startServer(t)
  writeFileSync(planFile, readFileSync(planFile, 'utf8').replace('Move the check behind', 'Put the check behind'))

  await tick(tickUrl(baseUrl, planId, STEPS_SECTION_NUMBER, 1), true)

  assert.deepEqual(await changesOf(baseUrl, 'plan', planId), [
    ['Saved'],
    ['Edited Approach'],
    ['Ticked: 2. Remove the old check. About 10 minutes.'],
  ])
})

test('list notices an edit, so the change log is kept with the web app closed', async t => {
  save('plan', VALID_PLAN)
  const [planId] = savedIdsOf('plan')
  const planFile = join(sandbox.storeDir, 'Projects', 'acme-api', 'Plans', `${planId}.md`)
  const original = readFileSync(planFile, 'utf8')

  writeFileSync(planFile, original.replace('- [ ] 1. Add', '- [x] 1. Add'))
  runWorkdesk(['list'])
  writeFileSync(planFile, original)
  runWorkdesk(['list'])
  const baseUrl = await startServer(t)

  assert.deepEqual((await changesOf(baseUrl, 'plan', planId)).map(([change]) => change.split(':')[0]), ['Saved', 'Ticked', 'Unticked'])
})

test('two items with the same words are told apart in the change log', async t => {
  save('plan', VALID_PLAN.replace('- [ ] Remove the old check. About 10 minutes.', '- [x] Run it.\n- [ ] Run it.'))
  const [planId] = savedIdsOf('plan')
  const baseUrl = await startServer(t)

  await tick(tickUrl(baseUrl, planId, STEPS_SECTION_NUMBER, 2), true)

  assert.deepEqual(await changesOf(baseUrl, 'plan', planId), [['Saved'], ['Ticked: 3. Run it.']])
})

test('a change log that is damaged or cannot be written never stops a document from being listed or read', async t => {
  save('plan', VALID_PLAN)
  const [planId] = savedIdsOf('plan')
  const logFile = join(sandbox.storeDir, '.changes', 'plan', 'acme-api', `${planId}.json`)
  const baseUrl = await startServer(t)

  writeFileSync(logFile, '{"entries":')
  assert.deepEqual(await changesOf(baseUrl, 'plan', planId), [['Saved']])

  rmSync(join(sandbox.storeDir, '.changes'), { recursive: true })
  writeFileSync(join(sandbox.storeDir, '.changes'), 'in the way')
  assert.equal(runWorkdesk(['list', 'plan']).status, 0)
  assert.deepEqual(await changesOf(baseUrl, 'plan', planId), [['Saved']])
  assert.equal(save('plan', VALID_PLAN).status, 0)
})

test('the verify skill and tightened prompts steer local loopback browser checks to workdesk browser', () => {
  const verifySkill = readFileSync(join(PLUGIN_DIR, 'skills', 'verify', 'SKILL.md'), 'utf8')
  const frontMatter = /^---\n([\s\S]*?)\n---/.exec(verifySkill)?.[1] ?? ''

  assert.match(frontMatter, /^name: verify$/m)
  assert.doesNotMatch(frontMatter, /^disable-model-invocation:/m)
  assert.doesNotMatch(frontMatter, /^context:\s*fork$/m)
  assert.match(frontMatter, /^allowed-tools: Bash\(workdesk \*\) Read$/m)
  assert.match(frontMatter, /^description:.*loopback/mi)
  assert.match(frontMatter, /^description:.*external browser/mi)
  assert.doesNotMatch(verifySkill, /agent[-_ ]browser/i)

  for (const needle of ['workdesk browser verify', 'workdesk browser start', 'workdesk browser stop', 'export-check', 'Read']) {
    assert.ok(verifySkill.includes(needle), `verify skill includes ${needle}`)
  }

  for (const name of ['build', 'plan', 'handoff', 'pickup']) {
    const skill = readFileSync(join(PLUGIN_DIR, 'skills', name, 'SKILL.md'), 'utf8')
    assert.doesNotMatch(skill, /built-in `workdesk browser verify/, `${name} avoids colliding "built-in" wording`)
    assert.doesNotMatch(skill, /or the browser tool this session has/, `${name} avoids equal-choice fallback wording`)
    assert.doesNotMatch(skill, /agent[-_ ]browser/i, `${name} avoids naming a third-party browser CLI`)
    assert.ok(skill.includes('Do not use external browser skills or tools'), `${name} prefers workdesk browser over external browser tools`)
  }

  const planSkill = readFileSync(join(PLUGIN_DIR, 'skills', 'plan', 'SKILL.md'), 'utf8')
  const checksSection = /\*\*Checks\.\*\*[\s\S]*?(?=\n\n)/.exec(planSkill)?.[0] ?? ''
  assert.ok(checksSection.includes('workdesk browser verify'), 'plan Checks mentions workdesk browser verify')
  assert.ok(checksSection.includes('Done when:'), 'plan Checks ties workdesk browser verify to Done when:')

  for (const agentName of ['build-verifier', 'step-recovery', 'hard-step']) {
    const agent = readFileSync(join(PLUGIN_DIR, 'agents', `${agentName}.md`), 'utf8')
    assert.ok(agent.includes('workdesk browser verify'), `${agentName} mentions workdesk browser verify`)
    assert.ok(agent.includes('external browser'), `${agentName} prefers workdesk browser over external browser tools`)
    assert.doesNotMatch(agent, /agent[-_ ]browser/i, `${agentName} avoids naming a third-party browser CLI`)
  }
})

test('hand-editing # Title shows the updated title in list immediately without changing front matter', () => {
  const file = savedFileOf(save('plan', VALID_PLAN))
  writeFileSync(file, readFileSync(file, 'utf8').replace('# Move sign-in to the gateway\n', '# Migrate `acme-api` sign-in\n'))

  const listed = runWorkdesk(['list', 'plan'])
  assert.equal(listed.status, 0, listed.stderr)
  assert.match(listed.stdout, / {2}Migrate `acme-api` sign-in {2}\[0\/2\]\n$/)
})

test('tidy backticks bare or capitalised hyphenated project names in active titles idempotently', () => {
  const planFile = savedFileOf(save('plan', VALID_PLAN.replace('# Move sign-in to the gateway', '# Sign-in migration for Acme-api')))
  const epicFile = savedFileOf(
    save(
      'epic',
      VALID_EPIC.replace('# Faster Checkout', '# Rollout for `checkout-web` and Billing').replace(
        '- `billing`: takes the payment.',
        '- `billing`: takes the payment.\n- `checkout-web`: shows the checkout.',
      ),
    ),
  )
  const docDir = join(sandbox.storeDir, 'Codebase Docs', 'Workdesk')
  mkdirSync(docDir, { recursive: true })
  const docFile = join(docDir, '2026-01-04-090000-checkout-web.md')
  writeFileSync(
    docFile,
    `---\ntitle: "Checkout-web Retry Flow"\nproject: Workdesk\n---\n\n${VALID_DOC.replace('# Payment Retry Flow', '# Checkout-web Retry Flow')}`,
  )
  const billingFile = writeSavedFile('Plans', '2026-01-02-090000-billing.md', VALID_PLAN.replace('# Move sign-in to the gateway', '# Update billing hooks'))
  const oldPlanFile = savedFileOf(save('plan', VALID_PLAN.replace('# Move sign-in to the gateway', '# Old Acme-api plan')))
  const oldPlanId = basename(oldPlanFile, '.md')
  const replacementPlanFile = savedFileOf(
    runWorkdesk(['save', '--no-open', '--replaces', oldPlanId, LAYOUT_FILES.plan], {
      input: VALID_PLAN.replace('# Move sign-in to the gateway', '# New Acme-api plan'),
    }),
  )
  const archivedPlanFile = savedFileOf(save('plan', VALID_PLAN.replace('# Move sign-in to the gateway', '# Archived Acme-api plan')))
  writeFileSync(
    archivedPlanFile,
    readFileSync(archivedPlanFile, 'utf8').replace(/^---\n/, '---\narchived: 2026-12-20T00:00:00Z\n'),
  )
  const singleProjectDocDir = join(sandbox.storeDir, 'Plans', 'billing')
  mkdirSync(singleProjectDocDir, { recursive: true })
  const singleProjectFile = join(singleProjectDocDir, '2026-01-03-090000-billing-plan.md')
  writeFileSync(singleProjectFile, `---\ntitle: "Billing retry"\nproject: billing\n---\n\n${VALID_PLAN.replace('# Move sign-in to the gateway', '# Billing retry')}`)

  const firstRun = runWorkdesk(['tidy'])
  assert.equal(firstRun.status, 0, firstRun.stderr)

  assert.match(readFileSync(planFile, 'utf8'), /^title: "Sign-in migration for `acme-api`"$/m)
  assert.match(readFileSync(planFile, 'utf8'), /^# Sign-in migration for `acme-api`$/m)
  assert.match(readFileSync(docFile, 'utf8'), /^title: "`checkout-web` Retry Flow"$/m)
  assert.match(readFileSync(docFile, 'utf8'), /^# `checkout-web` Retry Flow$/m)
  assert.match(readFileSync(replacementPlanFile, 'utf8'), /^# New `acme-api` plan$/m)
  assert.match(readFileSync(epicFile, 'utf8'), /^# Rollout for `checkout-web` and Billing$/m)
  assert.match(readFileSync(billingFile, 'utf8'), /^# Update billing hooks$/m)
  assert.match(readFileSync(singleProjectFile, 'utf8'), /^# Billing retry$/m)
  assert.match(readFileSync(historyFileOf(oldPlanFile), 'utf8'), /^# Old Acme-api plan$/m)
  assert.match(readFileSync(archivedPlanFile, 'utf8'), /^# Archived Acme-api plan$/m)

  const secondRun = runWorkdesk(['tidy'])
  assert.equal(secondRun.status, 0, secondRun.stderr)
  assert.equal(secondRun.stdout, 'Every document already follows its layout.\n')
})

test('tidy backticks a repository without documents anywhere in a title when it is beside a known one', () => {
  const checkoutDir = join(sandbox.dir, 'checkout-web')
  createRepository(checkoutDir)
  runGit(checkoutDir, 'worktree', 'add', '-q', '-b', 'sign-in', join(sandbox.dir, 'sign-in'))
  mkdirSync(join(sandbox.dir, 'follow-up'))
  mkdirSync(join(sandbox.dir, 'mobile-app', '.bare'), { recursive: true })
  const file = savedFileOf(
    save(
      'plan',
      VALID_PLAN.replace(
        '# Move sign-in to the gateway',
        '# Acme-api: share sign-in with Checkout-web, a follow-up to mobile-app and acme-api',
      ),
    ),
  )

  const tidied = runWorkdesk(['tidy'], { cwd: tmpdir() })
  assert.equal(tidied.status, 0, tidied.stderr)

  const title = '`acme-api`: share sign-in with `checkout-web`, a follow-up to `mobile-app` and `acme-api`'
  assert.ok(readFileSync(file, 'utf8').includes(`\ntitle: "${title}"\n`))
  assert.ok(readFileSync(file, 'utf8').includes(`\n# ${title}\n`))
})

test('tidy backticks project names in the body of a handoff, and leaves code, links, paths and quotes', () => {
  createRepository(join(sandbox.dir, 'checkout-web'))
  const planId = '2026-01-01-090000-acme-api'
  writeSavedFile('Plans', `${planId}.md`, VALID_PLAN)
  const kept = [
    '- `acme-api` and ``npm --prefix acme-api test`` are code already.',
    '- [the site](https://example.com/acme-api) and https://example.com/acme-api and git@example.com:acme-api.git',
    '- src/acme-api/index.ts, ../acme-api, acme-api/src, acme-api.config.js, @acme/acme-api, --filter=acme-api',
    '- ~/Downloads/Notes on acme-api today.pdf',
    '- feat/acme-api, my-acme-api, acme-api-v2 and acme_api',
    `- #plan:${planId}`,
    '- `npm run build',
    '  --workspace acme-api`',
    '> The log said acme-api is down.',
    '[docs]: acme-api "Docs"',
    '',
    '```',
    'cd acme-api',
    '```',
  ].join('\n')
  const file = savedFileOf(
    save(
      'handoff',
      VALID_HANDOFF.replace('- The build passes.', `- Acme-api's build passes, and **checkout-web** calls acme-api.\n${kept}`)
        .replace('Tell the team.', 'Release checkout-web. Then [open acme-api](https://example.com/acme-api).')
        .replace('- `npm test` runs the checks.', '| Project | State |\n| --- | --- |\n| acme-api | (Checkout-web) |'),
    ),
  )

  const firstRun = runWorkdesk(['tidy'])
  assert.equal(firstRun.status, 0, firstRun.stderr)

  const text = readFileSync(file, 'utf8')
  assert.ok(text.includes("- `acme-api`'s build passes, and **`checkout-web`** calls `acme-api`.\n"), text)
  assert.ok(text.includes(kept), text)
  assert.ok(text.includes('2. Release `checkout-web`. Then [open `acme-api`](https://example.com/acme-api).'), text)
  assert.ok(text.includes('| `acme-api` | (`checkout-web`) |'), text)
  assert.match(text, /^project: acme-api$/m)

  assert.equal(runWorkdesk(['tidy']).stdout, 'Every document already follows its layout.\n')
})

test('tidy backticks project names in the body of every kind, but not in values that are copied as they are', () => {
  save('plan', VALID_PLAN)
  const logFile = savedFileOf(save('log', VALID_LOG.replace('The reset email', 'In acme-api, the reset email')))
  const ticketFile = savedFileOf(
    save(
      'ticket',
      VALID_TICKET.replace('Asking for a reset', 'In acme-api, asking for a reset').replace(
        /## Labels\n\n[^#]*/,
        '## Labels\n\n- acme-api\n\n',
      ),
    ),
  )

  const tidied = runWorkdesk(['tidy'])
  assert.equal(tidied.status, 0, tidied.stderr)

  assert.match(readFileSync(logFile, 'utf8'), /^In `acme-api`, the reset email/m)
  assert.match(readFileSync(ticketFile, 'utf8'), /^In `acme-api`, asking for a reset/m)
  assert.match(readFileSync(ticketFile, 'utf8'), /^- acme-api$/m)
})

test('tidy keeps a plan verified when it only formats it, and does not verify one that changed since', () => {
  const planText = VALID_PLAN.replace('Move the check', 'In acme-api, move the check')
  const verifiedFile = savedFileOf(save('plan', planText))
  const changedFile = savedFileOf(save('plan', planText))
  const bodyRevisionIn = file =>
    createHash('sha256')
      .update(readFileSync(file, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, ''))
      .digest('hex')
      .slice(0, 16)
  const mark = (file, revision) =>
    writeFileSync(
      file,
      readFileSync(file, 'utf8').replace(/^---\n/, `---\nverified_commit: abc1234\nverified_revision: ${revision}\n`),
    )
  mark(verifiedFile, bodyRevisionIn(verifiedFile))
  mark(changedFile, '0123456789abcdef')

  assert.equal(runWorkdesk(['tidy']).status, 0)

  assert.match(readFileSync(verifiedFile, 'utf8'), /^In `acme-api`, move the check/m)
  assert.ok(readFileSync(verifiedFile, 'utf8').includes(`\nverified_revision: ${bodyRevisionIn(verifiedFile)}\n`))
  assert.ok(readFileSync(changedFile, 'utf8').includes('\nverified_revision: 0123456789abcdef\n'))
})

test('workdesk search matches backticked project names in titles when queried without backticks', () => {
  save('plan', VALID_PLAN.replace('# Move sign-in to the gateway', '# Migrate `acme-api` to v2'))

  const found = runWorkdesk(['search', 'migrate acme-api'])
  assert.equal(found.status, 0, found.stderr)
  assert.match(found.stdout, /Migrate `acme-api` to v2/)
})
