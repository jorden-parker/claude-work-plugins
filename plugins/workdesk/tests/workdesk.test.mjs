import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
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
const WORKDESK_SCRIPT = join(PLUGIN_DIR, 'scripts', 'workdesk.mjs')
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
  { input = '', cwd = sandbox.repositoryDir, env = sandbox.env } = {},
) =>
  spawnSync(process.execPath, [WORKDESK_SCRIPT, ...commandArguments], {
    input,
    cwd,
    env,
    encoding: 'utf8',
  })

const save = (kind, document, options) => runWorkdesk(['save', kind], { input: document, ...options })

const savedIdsOf = (storeFolder, project = 'acme-api') => {
  const projectDir = join(sandbox.storeDir, storeFolder, project)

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
  const printed = runWorkdesk(['template', 'plan'])

  assert.equal(printed.status, 0)
  assert.match(printed.stdout, /^# <Short title naming the work>\n/)
  assert.deepEqual(
    Array.from(printed.stdout.matchAll(/^## (.*)$/gm), ([, sectionName]) => sectionName),
    ['Goal', 'Background', 'Scope', 'Approach', 'Steps', 'Risks', 'Checks', 'Open questions'],
  )
})

test('the ticket template has one section for each Shortcut story field', () => {
  const printed = runWorkdesk(['template', 'ticket'])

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
  const [planId] = savedIdsOf('plans')
  assert.match(planId, DOCUMENT_ID_PATTERN)
  assert.match(planId, /-move-sign-in-to-the-gateway$/)
  const planPath = join(sandbox.storeDir, 'plans', 'acme-api', `${planId}.md`)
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

  assert.equal(savedIdsOf('logs').length, 1)
  assert.equal(savedIdsOf('tickets').length, 1)
})

test('two documents with one title saved in the same second get separate files', () => {
  save('plan', VALID_PLAN)
  save('plan', VALID_PLAN)

  assert.equal(savedIdsOf('plans').length, 2)
})

test('a worktree files under its repository and a folder outside git under its own name', () => {
  const worktreeDir = join(sandbox.dir, 'acme-api-login')
  runGit(sandbox.repositoryDir, 'worktree', 'add', '-q', worktreeDir, '-b', 'login')
  const looseDir = join(sandbox.dir, 'loose notes')
  mkdirSync(looseDir)

  assert.equal(save('plan', VALID_PLAN, { cwd: worktreeDir }).status, 0)
  assert.equal(save('plan', VALID_PLAN, { cwd: looseDir }).status, 0)

  assert.equal(savedIdsOf('plans', 'acme-api').length, 1)
  assert.equal(savedIdsOf('plans', 'loose-notes').length, 1)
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
    assert.deepEqual(savedIdsOf('plans'), [])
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

test('save and template refuse a kind that cannot be saved', () => {
  for (const kind of ['handoff', 'memo', undefined]) {
    const saved = runWorkdesk(['save', kind].filter(Boolean), { input: VALID_PLAN })

    assert.equal(saved.status, 2)
    assert.match(saved.stderr, /log, plan or ticket/)
  }
})

test('an unknown command prints the usage', () => {
  const answered = runWorkdesk(['frobnicate'])

  assert.equal(answered.status, 2)
  assert.match(answered.stderr, /^Usage: workdesk\.mjs <command>/)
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
  assert.match(everything.stdout, /^plan {2}\S+\/plans\/acme-api\/\S+\.md {2}Move sign-in to the gateway$/m)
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
  const [planId] = savedIdsOf('plans')
  const [ticketId] = savedIdsOf('tickets')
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
  const [ticketId] = savedIdsOf('tickets')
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
  const [planId] = savedIdsOf('plans')
  const baseUrl = await startServer(t)

  const page = await fetchPage(`${baseUrl}/doc/plan/acme-api/${planId}`)

  assert.ok(page.body.includes('data-copy="- In: the session check.\n- Out: the login page."'))
  assert.ok(page.body.includes(`data-copy="${join(sandbox.storeDir, 'plans', 'acme-api', `${planId}.md`)}"`), 'file path')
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
  const [planId] = savedIdsOf('plans')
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

for (const kind of ['log', 'plan', 'ticket']) {
  test(`the ${kind} skill shows the layout the script checks`, () => {
    const skill = readFileSync(join(PLUGIN_DIR, 'skills', kind, 'SKILL.md'), 'utf8')

    assert.ok(skill.includes(runWorkdesk(['template', kind]).stdout))
  })
}
