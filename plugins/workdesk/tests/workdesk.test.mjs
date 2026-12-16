import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { get } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const PLUGINS_DIR = join(PLUGIN_DIR, '..')
const WORKDESK_SCRIPT = join(PLUGIN_DIR, 'scripts', 'workdesk.mjs')
const LAYOUT_FILES = {
  log: join(PLUGINS_DIR, 'work-log', 'layouts', 'log.json'),
  plan: join(PLUGINS_DIR, 'work-log', 'layouts', 'plan.json'),
  ticket: join(PLUGINS_DIR, 'ticket', 'layouts', 'ticket.json'),
  review: join(PLUGINS_DIR, 'pr-review', 'layouts', 'review.json'),
  'pr-guide': join(PLUGINS_DIR, 'pr-review', 'layouts', 'pr-guide.json'),
}
const SKILL_FILES = {
  log: join(PLUGINS_DIR, 'work-log', 'skills', 'log', 'SKILL.md'),
  plan: join(PLUGINS_DIR, 'work-log', 'skills', 'plan', 'SKILL.md'),
  ticket: join(PLUGINS_DIR, 'ticket', 'skills', 'draft', 'SKILL.md'),
  review: join(PLUGINS_DIR, 'pr-review', 'skills', 'draft', 'SKILL.md'),
  'pr-guide': join(PLUGINS_DIR, 'pr-review', 'skills', 'guide', 'SKILL.md'),
}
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

1. Add the middleware. Done when \`npm test\` passes. About 30 minutes.
2. Remove the old check. About 10 minutes.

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

1. Deploy to staging.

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
  sandbox = {
    dir,
    repositoryDir,
    storeDir: join(dir, 'store'),
    handoffsDir: join(dir, 'handoffs'),
    env: {
      ...process.env,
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
  runWorkdesk(['save', LAYOUT_FILES[kind]], { input: document, ...options })

const FOLDER_OF_KIND = { plan: 'Plans', log: 'Work Logs', ticket: 'Tickets', memo: 'Memos Notes' }

const savedIdsOf = (kind, project = 'acme-api') => {
  const projectDir = join(sandbox.storeDir, FOLDER_OF_KIND[kind] ?? kind, project)

  return existsSync(projectDir)
    ? readdirSync(projectDir).map(fileName => fileName.replace(/\.md$/, ''))
    : []
}

const saveHandoff = (project, id, title) => {
  mkdirSync(join(sandbox.handoffsDir, project), { recursive: true })
  writeFileSync(
    join(sandbox.handoffsDir, project, `${id}.md`),
    `---\ntitle: "${title}"\nproject: ${project}\nbranch: feature/login\n---\n\n# ${title}\n\n## Goal\n\nFinish the login work.\n\n## Next steps\n\n1. Run the tests.\n`,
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
  const planPath = join(sandbox.storeDir, 'Plans', 'acme-api', `${planId}.md`)
  assert.equal(
    saved.stdout,
    `Saved plan: ${planPath}\nPage: http://127.0.0.1:4999/doc/plan/acme-api/${planId}\n`,
  )
  const planFile = readFileSync(planPath, 'utf8')
  assert.match(planFile, /^---\ntitle: "Move sign-in to the gateway"\nproject: acme-api\nbranch: main\ncommit: [0-9a-f]{7,}\ncreated: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{4}\ncwd: .*\/acme-api\n---\n\n# Move sign-in/)
  assert.ok(planFile.endsWith(VALID_PLAN))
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

  assert.deepEqual(readdirSync(sandbox.storeDir).sort(), ['Plans', 'Tickets', 'Work Logs'])
})

test('save keeps using a folder an earlier version made for the kind', () => {
  mkdirSync(join(sandbox.storeDir, 'plan', 'acme-api'), { recursive: true })
  cpSync(LAYOUT_FILES.plan, join(sandbox.storeDir, 'plan', 'layout.json'))

  const saved = save('plan', VALID_PLAN)

  assert.match(saved.stdout, /^Saved plan: \S+\/store\/plan\/acme-api\//)
  assert.ok(!existsSync(join(sandbox.storeDir, 'Plans')))
  assert.equal(runWorkdesk(['kinds']).stdout, 'handoff\nplan\n')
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

  assert.match(saved.stdout, new RegExp(`^Saved plan: ${deskDir}/Plans/acme-api/`))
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
    'steps that are not numbered',
    VALID_PLAN.replace('1. Add the middleware.', '- Add the middleware.'),
    '## Steps must be a numbered list starting with 1.',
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

const writeLayoutFile = (fileName, fileText) => {
  const layoutFile = join(sandbox.dir, fileName)
  writeFileSync(layoutFile, fileText)

  return layoutFile
}

const changePlanLayout = changes =>
  JSON.stringify({ ...JSON.parse(readFileSync(LAYOUT_FILES.plan, 'utf8')), ...changes })

test('save and template refuse a layout file that is missing, malformed or names a kind it may not', () => {
  const unusableLayoutFiles = [
    undefined,
    join(sandbox.dir, 'no-such-layout.json'),
    writeLayoutFile('not-json.json', 'kind: plan'),
    writeLayoutFile('no-sections.json', changePlanLayout({ sections: [] })),
    writeLayoutFile('no-label.json', changePlanLayout({ label: undefined })),
    writeLayoutFile('built-in-kind.json', changePlanLayout({ kind: 'handoff' })),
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
  assert.match(everything.stdout, /^plan {2}\S+\/Plans\/acme-api\/\S+\.md {2}Move sign-in to the gateway$/m)
  assert.match(everything.stdout, /^ticket {2}\S+ {2}Reset password email is never sent$/m)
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

test('the index lists every kind from every project, newest first, and filters', async t => {
  save('plan', VALID_PLAN)
  save('ticket', VALID_TICKET)
  saveHandoff('billing', '2020-01-01-090000-old-billing-work', 'Old billing work')
  const [planId] = savedIdsOf('plan')
  const [ticketId] = savedIdsOf('ticket')
  const baseUrl = await startServer(t)

  const everything = await fetchPage(`${baseUrl}/`)
  const ticketsOnly = await fetchPage(`${baseUrl}/?kind=ticket`)
  const billingOnly = await fetchPage(`${baseUrl}/?project=billing`)

  assert.equal(everything.status, 200)
  assert.match(everything.headers.get('content-type'), /^text\/html/)
  assert.ok(everything.body.includes(`href="/doc/plan/acme-api/${planId}"`))
  assert.ok(everything.body.includes(`href="/doc/ticket/acme-api/${ticketId}"`))
  assert.ok(everything.body.includes('href="/doc/handoff/billing/2020-01-01-090000-old-billing-work"'))
  assert.ok(everything.body.includes('Old billing work'))
  assert.ok(
    everything.body.indexOf('Move sign-in to the gateway') < everything.body.indexOf('Old billing work'),
    'newest first',
  )
  assert.ok(ticketsOnly.body.includes('Reset password email is never sent'))
  assert.ok(!ticketsOnly.body.includes('Move sign-in to the gateway'))
  assert.ok(billingOnly.body.includes('Old billing work'))
  assert.ok(!billingOnly.body.includes('Reset password email is never sent'))
})

test('a ticket page gives every field that is set a copy button holding its text', async t => {
  save('ticket', VALID_TICKET)
  const [ticketId] = savedIdsOf('ticket')
  const baseUrl = await startServer(t)

  const page = await fetchPage(`${baseUrl}/doc/ticket/acme-api/${ticketId}`)

  assert.equal(page.status, 200)
  assert.ok(page.body.includes('data-copy="Reset password email is never sent"'), 'name')
  assert.ok(page.body.includes('data-copy="bug"'), 'story type')
  assert.ok(page.body.includes('data-copy="2"'), 'estimate')
  assert.ok(page.body.includes('data-copy="backend\nemail"'), 'labels copy as plain lines')
  assert.ok(page.body.includes('data-copy="Reproduce with a test\nFix the queue name"'), 'tasks copy as plain lines')
  assert.ok(
    page.body.includes(
      'data-copy="Asking for a reset shows a success message, but **no email** arrives.\n\n### Steps to reproduce\n\n1. Open `/login` and choose Forgot password."',
    ),
    'description copies as markdown',
  )
  assert.ok(!page.body.includes('data-copy="None."'), 'a field that is not set has nothing to copy')
  for (const fieldName of ['Story type', 'Description', 'Team', 'Epic', 'Tasks', 'External links']) {
    assert.ok(page.body.includes(`>${fieldName}</h2>`), fieldName)
  }
})

test('a plan page copies a section as the markdown it was written in', async t => {
  save('plan', VALID_PLAN)
  const [planId] = savedIdsOf('plan')
  const baseUrl = await startServer(t)

  const page = await fetchPage(`${baseUrl}/doc/plan/acme-api/${planId}`)

  assert.ok(page.body.includes('data-copy="- In: the session check.\n- Out: the login page."'))
  assert.ok(page.body.includes(`data-copy="${join(sandbox.storeDir, 'Plans', 'acme-api', `${planId}.md`)}"`), 'file path')
})

test('a handoff page shows the sections the handoff plugin saved', async t => {
  saveHandoff('acme-api', '2026-03-05-101500-login-work', 'Login work')
  const baseUrl = await startServer(t)

  const page = await fetchPage(`${baseUrl}/doc/handoff/acme-api/2026-03-05-101500-login-work`)

  assert.equal(page.status, 200)
  assert.ok(page.body.includes('Login work'))
  assert.ok(page.body.includes('>Next steps</h2>'))
  assert.ok(page.body.includes('feature/login'))
})

test('document text is drawn as text, and markdown as markup', async t => {
  const riskyPlan = VALID_PLAN.replace(
    'Move the check behind the gateway\'s middleware.',
    [
      'Text with <script>alert(1)</script> and "quotes" & more.',
      '',
      'A **bold** word, `inline <code>`, a [link](https://example.com/a?b=1&c=2) and a [trap](javascript:alert(1)).',
      '',
      '### Alternatives',
      '',
      '```js',
      'const tag = "<b>"',
      '```',
      '',
      '| Option | Cost |',
      '| --- | --- |',
      '| Proxy | Low |',
    ].join('\n'),
  )
  save('plan', riskyPlan)
  const [planId] = savedIdsOf('plan')
  const baseUrl = await startServer(t)

  const page = await fetchPage(`${baseUrl}/doc/plan/acme-api/${planId}`)

  assert.ok(!page.body.includes('<script>alert(1)</script>'))
  assert.ok(page.body.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
  assert.ok(page.body.includes('<strong>bold</strong>'))
  assert.ok(page.body.includes('<code>inline &lt;code&gt;</code>'))
  assert.ok(page.body.includes('<a href="https://example.com/a?b=1&amp;c=2"'))
  assert.ok(!page.body.includes('href="javascript:'))
  assert.ok(page.body.includes('<h3>Alternatives</h3>'))
  assert.ok(page.body.includes('<pre><code>const tag = &quot;&lt;b&gt;&quot;\n</code></pre>'))
  assert.ok(page.body.includes('<th>Option</th>'))
  assert.ok(page.body.includes('<td>Low</td>'))
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/)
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
    '/assets/..%2Fworkdesk.mjs',
    '/assets/missing.css',
    '/nowhere',
  ]

  for (const path of notFoundPaths) {
    assert.equal((await fetchPage(`${baseUrl}${path}`)).status, 404, path)
  }
  assert.equal((await fetch(`${baseUrl}/`, { method: 'POST' })).status, 405)
  assert.equal(await requestWithHost(`${baseUrl}/`, 'evil.example'), 403)
  assert.equal(await requestWithHost(`${baseUrl}/`, `localhost:${new URL(baseUrl).port}`), 200)
})

test('an address that names no real kind or is malformed is answered calmly', async t => {
  save('plan', VALID_PLAN)
  const baseUrl = await startServer(t)

  const unknownKindFilter = await fetchPage(`${baseUrl}/?kind=constructor&project=acme-api`)

  assert.equal(unknownKindFilter.status, 200)
  assert.ok(unknownKindFilter.body.includes('Move sign-in to the gateway'))
  for (const path of ['/doc/constructor/acme-api/x', '/doc/__proto__/acme-api/x', '/doc/plan/%E0%A4%A/x']) {
    const answered = await fetchPage(`${baseUrl}${path}`)

    assert.equal(answered.status, 404, path)
    assert.ok(answered.body.includes('Nothing is saved at this address'), path)
  }
  assert.equal(runWorkdesk(['list', 'constructor']).status, 2)
})

test('the server serves its stylesheet and script, and says what it is', async t => {
  const baseUrl = await startServer(t)

  const stylesheet = await fetchPage(`${baseUrl}/assets/app.css`)
  const script = await fetchPage(`${baseUrl}/assets/app.js`)
  const health = await (await fetch(`${baseUrl}/health`)).json()

  assert.equal(stylesheet.status, 200)
  assert.match(stylesheet.headers.get('content-type'), /^text\/css/)
  assert.equal(script.status, 200)
  assert.match(script.headers.get('content-type'), /^text\/javascript/)
  assert.equal(health.app, 'workdesk')
  assert.equal(health.version, PLUGIN_VERSION)
  assert.equal(typeof health.pid, 'number')
})

test('open starts the web app, opens the page in the browser, and stop ends it', async t => {
  const port = await findFreePort()
  const openedUrlFile = join(sandbox.dir, 'opened-url')
  const fakeBrowser = join(sandbox.dir, 'fake-browser')
  writeFileSync(fakeBrowser, `#!/bin/sh\nprintf '%s' "$1" > "${openedUrlFile}"\n`)
  chmodSync(fakeBrowser, 0o755)
  const env = { ...sandbox.env, WORKDESK_PORT: String(port), WORKDESK_BROWSER: fakeBrowser }
  t.after(() => runWorkdesk(['stop'], { env }))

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
  t.after(() => runWorkdesk(['stop'], { env }))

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

for (const kind of ['log', 'plan', 'ticket', 'review', 'pr-guide']) {
  test(`the ${kind} skill shows the layout the script checks, saves with it, and opens the saved file`, () => {
    const skill = readFileSync(SKILL_FILES[kind], 'utf8')

    assert.ok(skill.includes(runWorkdesk(['template', LAYOUT_FILES[kind]]).stdout))
    assert.ok(skill.includes(`workdesk save "\${CLAUDE_PLUGIN_ROOT}/layouts/${kind}.json" <<'WORKDESK'`))
    assert.ok(skill.includes(`workdesk check "\${CLAUDE_PLUGIN_ROOT}/layouts/${kind}.json" "<file>"`))
    assert.ok(skill.includes('workdesk open "<file>"'))
    assert.match(skill, /^allowed-tools: Bash\(workdesk \*\)( |$)/m)
  })
}

test('the workdesk command in the bin folder of the plugin runs the script', () => {
  const ran = spawnSync(join(PLUGIN_DIR, 'bin', 'workdesk'), ['version'], { env: commandEnv(), encoding: 'utf8' })

  assert.equal(ran.status, 0, ran.stderr)
  assert.equal(ran.stdout, `${PLUGIN_VERSION}\n`)
})

test('save keeps the layout beside the documents, and a damaged copy still leaves them listed', async t => {
  save('ticket', VALID_TICKET)
  const storedLayoutFile = join(sandbox.storeDir, 'Tickets', 'layout.json')
  const baseUrl = await startServer(t)

  assert.deepEqual(
    JSON.parse(readFileSync(storedLayoutFile, 'utf8')),
    JSON.parse(readFileSync(LAYOUT_FILES.ticket, 'utf8')),
  )
  assert.ok((await fetchPage(`${baseUrl}/`)).body.includes('<span class="kind tone-red">Ticket</span>'))

  writeFileSync(storedLayoutFile, '{ damaged')
  const withDamagedLayout = await fetchPage(`${baseUrl}/`)

  assert.equal(withDamagedLayout.status, 200)
  assert.ok(withDamagedLayout.body.includes('Reset password email is never sent'))
  assert.ok(withDamagedLayout.body.includes('<span class="kind">Tickets</span>'))
})

test('the web app names the command of each kind from its layout, and draws layout text as text', async t => {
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
  runWorkdesk(['save', memoLayoutFile], { input: VALID_PLAN })
  save('plan', VALID_PLAN)
  const [memoId] = savedIdsOf('memo')
  const baseUrl = await startServer(t)

  const nothingForBilling = await fetchPage(`${baseUrl}/?project=billing`)
  const memoPage = await fetchPage(`${baseUrl}/doc/memo/acme-api/${memoId}`)

  assert.ok(nothingForBilling.body.includes('<code>/work-log:plan</code> plans a piece of work'))
  assert.ok(nothingForBilling.body.includes('<code>/handoff:save</code>'))
  assert.ok(nothingForBilling.body.includes('<code>/memo:write &lt;now&gt;</code>'))
  assert.ok(nothingForBilling.body.includes('<span class="kind">Memos &amp; notes</span>'))
  assert.ok(memoPage.body.includes('Draft &lt;i&gt;only&lt;/i&gt;'))
  for (const page of [nothingForBilling, memoPage]) {
    assert.ok(!page.body.includes('<script>alert'))
    assert.ok(!page.body.includes('<b>bold</b>'))
  }
})

test('check says whether a saved file still follows its layout', () => {
  save('plan', VALID_PLAN)
  const [planId] = savedIdsOf('plan')
  const planFile = join(sandbox.storeDir, 'Plans', 'acme-api', `${planId}.md`)

  const followed = runWorkdesk(['check', LAYOUT_FILES.plan, planFile])
  writeFileSync(planFile, readFileSync(planFile, 'utf8').replace('## Risks\n\nNone.\n\n', ''))
  const broken = runWorkdesk(['check', LAYOUT_FILES.plan, planFile])
  const missing = runWorkdesk(['check', LAYOUT_FILES.plan, join(sandbox.dir, 'no-such-plan.md')])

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
  t.after(() => runWorkdesk(['stop'], { env }))
  save('plan', VALID_PLAN)
  saveHandoff('acme-api', '2026-03-05-101500-login-work', 'Login work')
  const [planId] = savedIdsOf('plan')
  const strayFile = writeLayoutFile('stray.md', '# Not a saved document\n')

  const openedPlan = runWorkdesk(['open', join(sandbox.storeDir, 'Plans', 'acme-api', `${planId}.md`)], { env })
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

  const everything = await fetchPage(`${baseUrl}/`)
  const releaseNotesOnly = await fetchPage(`${baseUrl}/?kind=release-notes`)
  const page = await fetchPage(`${baseUrl}/doc/release-notes/acme-api/2026-03-05-101500-spring-release`)
  const listed = runWorkdesk(['list', 'release-notes'])

  assert.ok(everything.body.includes('href="/doc/release-notes/acme-api/2026-03-05-101500-spring-release"'))
  assert.ok(everything.body.includes('href="/?kind=release-notes"'))
  assert.ok(everything.body.includes('>Release notes</span>'))
  assert.ok(releaseNotesOnly.body.includes('Spring release'))
  assert.ok(!releaseNotesOnly.body.includes('Move sign-in to the gateway'))
  assert.equal(page.status, 200)
  assert.ok(page.body.includes('>Highlights</h2>'))
  assert.ok(page.body.includes('data-copy="The spring release is out."'))
  assert.equal(listed.status, 0)
  assert.match(listed.stdout, /^release-notes {2}\S+\/release-notes\/acme-api\/\S+\.md {2}Spring release\n$/)
})

test('a folder named in words is a kind with an address made from its name', async t => {
  saveUnderWorkdeskFolder('Release Notes', 'acme-api', '2026-03-05-101500-spring-release', 'Spring release')
  const baseUrl = await startServer(t)

  const page = await fetchPage(`${baseUrl}/doc/release-notes/acme-api/2026-03-05-101500-spring-release`)

  assert.equal(runWorkdesk(['kinds']).stdout, 'handoff\nrelease-notes\n')
  assert.equal(page.status, 200)
  assert.ok((await fetchPage(`${baseUrl}/`)).body.includes('>Release Notes</span>'))
})

test('a hidden folder, or one named like a built-in kind, is not a kind, and an empty one says so', async t => {
  saveUnderWorkdeskFolder('.cache', 'acme-api', '2026-03-05-101500-hidden', 'Hidden thing')
  saveUnderWorkdeskFolder('handoff', 'acme-api', '2026-03-05-101500-shadow', 'Shadow handoff')
  mkdirSync(join(sandbox.storeDir, 'release-notes'))
  const baseUrl = await startServer(t)

  const everything = await fetchPage(`${baseUrl}/`)
  const releaseNotesOnly = await fetchPage(`${baseUrl}/?kind=release-notes`)

  assert.ok(!everything.body.includes('Hidden thing'))
  assert.ok(!everything.body.includes('Shadow handoff'))
  assert.equal((await fetchPage(`${baseUrl}/doc/.cache/acme-api/2026-03-05-101500-hidden`)).status, 404)
  assert.ok(releaseNotesOnly.body.includes('No release notes are saved yet.'))
  assert.ok(!releaseNotesOnly.body.includes('In Claude Code'))
})

const COMMAND_NAMES = [
  'open',
  'serve',
  'stop',
  'list',
  'kinds',
  'template',
  'save',
  'check',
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
  for (const folder of ['scripts', '.claude-plugin']) {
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
  t.after(() => runWorkdesk(['stop'], { env }))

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
  t.after(() => runWorkdesk(['stop'], { env }))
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
  const env = { ...homeEnvironment, PATH: `${claude.binDir}:${homeEnvironment.PATH}` }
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
  assert.deepEqual(completeInBash('workdesk', 'completions', ''), ['fish', 'zsh', 'bash'])
  assert.deepEqual(completeInBash('workdesk', 'list', 'plan', ''), [''])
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
  assert.deepEqual(completeInFish('workdesk completions z'), ['zsh'])
  assert.deepEqual(completeInFish('workdesk list plan '), [''])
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
