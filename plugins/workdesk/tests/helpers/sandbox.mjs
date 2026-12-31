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
import { fileURLToPath } from 'node:url'

export const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

export const WORKDESK_SCRIPT = join(PLUGIN_DIR, 'scripts', 'workdesk.mjs')

export const KINDS = ['handoff', 'log', 'plan', 'ticket', 'review', 'pr-guide', 'day', 'goals', 'progress', 'epic', 'tool', 'doc', 'context', 'voice', 'draft']

export const LAYOUT_FILES = Object.fromEntries(KINDS.map(kind => [kind, join(PLUGIN_DIR, 'layouts', `${kind}.json`)]))

export const SKILL_FILES = Object.fromEntries(KINDS.map(kind => [kind, join(PLUGIN_DIR, 'skills', kind, 'SKILL.md')]))

export const PICKUP_SKILL_FILE = join(PLUGIN_DIR, 'skills', 'pickup', 'SKILL.md')

export const PLUGIN_VERSION = JSON.parse(
  readFileSync(join(PLUGIN_DIR, '.claude-plugin', 'plugin.json'), 'utf8'),
).version

export const DOCUMENT_ID_PATTERN = /^\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+$/

export const VALID_PLAN = `# Move sign-in to the gateway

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

export const VALID_LOG = `# Fixed the reset email queue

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

export const VALID_TICKET = `# Reset password email is never sent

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

export let sandbox

export const runGit = (cwd, ...gitArguments) =>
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

export const createRepository = repositoryDir => {
  mkdirSync(repositoryDir, { recursive: true })
  runGit(repositoryDir, 'init', '-q', '-b', 'main')
  runGit(repositoryDir, 'commit', '-q', '--allow-empty', '-m', 'initial')
}

export const runWorkdesk = (
  commandArguments,
  { input = '', cwd = sandbox.repositoryDir, env = sandbox.env, script = WORKDESK_SCRIPT } = {},
) =>
  spawnSync(process.execPath, [script, ...commandArguments], {
    input,
    cwd,
    env,
    encoding: 'utf8',
  })

export const save = (kind, document, options) =>
  runWorkdesk(['save', '--no-open', LAYOUT_FILES[kind]], { input: document, ...options })

export const draftEnv = () => ({ ...sandbox.env, CLAUDE_CODE_TMPDIR: sandbox.dir })

export const allocateDraft = () => {
  const allocated = runWorkdesk(['plan-draft', '--in', sandbox.repositoryDir], { env: draftEnv(), cwd: sandbox.dir })
  assert.equal(allocated.status, 0, allocated.stderr)
  return /^Draft: (.+)$/m.exec(allocated.stdout)[1]
}

export const draftSaveArgs = (draft, extra = []) => ['save', '--no-open', '--in', sandbox.repositoryDir,
  '--from-draft', draft, ...extra, LAYOUT_FILES.plan]

export const saveDraft = (draft, extra = [], options = {}) =>
  runWorkdesk(draftSaveArgs(draft, extra), { env: draftEnv(), cwd: sandbox.dir, ...options })

export const FOLDER_OF_KIND = {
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

export const PROJECT_OF_KIND = {
  epic: 'Workdesk',
  tool: 'Workdesk',
  doc: 'Workdesk',
  context: 'Workdesk',
  voice: 'Workdesk',
  goals: 'Workdesk',
  day: 'Workdesk',
  progress: 'Workdesk',
}

export const OWNER_KINDS = ['epic', 'tool']

// Where a document goes when a newer one replaces it.

export const historyFileOf = path =>
  OWNER_KINDS.some(kind => path.startsWith(join(sandbox.storeDir, FOLDER_OF_KIND[kind])) && basename(dirname(dirname(path))) === FOLDER_OF_KIND[kind])
    ? join(dirname(path), 'History', basename(dirname(dirname(path))), basename(path))
    : join(dirname(dirname(path)), 'History', basename(dirname(path)), basename(path))

// A document as an earlier version saved it, in the folder of its kind and then of its project.

export const saveInOldFolder = (kind, document, project, id = `2026-01-04-090000-old-${kind}`, extraFields = '') => {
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

export const listFolders = folderDir =>
  existsSync(folderDir)
    ? readdirSync(folderDir, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => join(folderDir, entry.name))
    : []

// The files of a kind: an epic or a tool has a folder of its own, and any other document one under its home.

export const savedFilesOf = (kind, project = PROJECT_OF_KIND[kind] ?? 'acme-api') => {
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

export const savedIdsOf = (kind, project) => savedFilesOf(kind, project).map(path => basename(path, '.md'))

export const saveHandoff = (project, id, title, replacedId) => {
  mkdirSync(join(sandbox.handoffsDir, project), { recursive: true })
  writeFileSync(
    join(sandbox.handoffsDir, project, `${id}.md`),
    `---\ntitle: "${title}"\nproject: ${project}\nbranch: feature/login\n${replacedId === undefined ? '' : `replaces: ${replacedId}\n`}---\n\n# ${title}\n\n## Goal\n\nFinish the login work.\n\n## Next steps\n\n1. Run the tests.\n`,
  )
}

export const startServer = async t => {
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

export const fetchPage = async url => {
  const response = await fetch(url)

  return { status: response.status, headers: response.headers, body: await response.text() }
}

export const WEB_APP_MARK = '/_next/static/'

export const NOT_FOUND_MARK = 'Nothing is saved at this address'

export const fetchJson = async url => {
  const response = await fetch(url)

  return { status: response.status, body: await response.json() }
}

export const requestWithHost = (url, host) =>
  new Promise(resolve => {
    get(url, { headers: { Host: host } }, response => {
      response.resume()
      resolve(response.statusCode)
    })
  })

export const findFreePort = () =>
  new Promise(resolve => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })

export const waitUntil = async isTrue => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await isTrue()) {
      return true
    }
    await new Promise(resolve => setTimeout(resolve, 50))
  }

  return false
}

export const readHealth = async port => {
  try {
    return await (await fetch(`http://127.0.0.1:${port}/health`)).json()
  } catch {
    return undefined
  }
}

export const REJECTED_PLANS = [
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

export const VALID_REVIEW = `# Review of #42: Retry failed webhook deliveries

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

export const VALID_GOALS = `# Goals for July to December 2026

## Period

2026-07-01 to 2026-12-31

## Goals

### Faster sign-in

Sign-in takes under one second for 95% of requests, measured on the gateway dashboard. Due 2026-11-30.

### Mentor a new engineer

Priya ships a feature alone by the end of the period.
`

export const VALID_DAY = `# 2026-12-16: Sign-in moved behind the gateway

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

export const VALID_PROGRESS = `# Progress, July to December 2026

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

export const VALID_EPIC = `# Faster Checkout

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

export const VALID_TOOL = `# Release Helper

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

export const VALID_CONTEXT = `# Checkout Brief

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

export const createBilling = (name = 'billing') => {
  const repositoryDir = join(sandbox.dir, name)
  createRepository(repositoryDir)

  return repositoryDir
}

export const homeDir = () => join(sandbox.dir, 'home')

export const changedOn = (saved, day) => utimesSync(savedFileOf(saved), new Date(day), new Date(day))

export const dropFile = (folderDir, name, text = `The text of ${name}`) => {
  mkdirSync(folderDir, { recursive: true })
  writeFileSync(join(folderDir, name), text)

  return join(folderDir, name)
}

export const downloadsDir = () => join(sandbox.dir, 'home', 'Downloads')

export const rawDirOf = (...names) => join(sandbox.storeDir, 'Raw', ...names)

export const ownerRawDirOf = (name, ...names) => join(sandbox.storeDir, 'Epics', name, 'Raw', ...names)

export const contextFrom = source => VALID_CONTEXT.replace('`/Users/sam/Downloads/checkout-brief.docx`', source)

export const epicNaming = documents => VALID_EPIC.replace('## Documents\n\nNone.', `## Documents\n\n${documents}`)

export const idOf = saved => basename(savedFileOf(saved), '.md')

export const raw = (...rawArguments) => {
  const ran = runWorkdesk(['raw', ...rawArguments])
  assert.equal(ran.status, 0, ran.stderr)

  return ran.stdout
}

export const nameInSavedFile = (file, name, path) =>
  writeFileSync(
    file,
    readFileSync(file, 'utf8')
      .replace(/^raw_sum: .*\n/m, '')
      .replace(name, path),
  )

export const recordSession = (name, ...uses) => {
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

export const recordedSave = (kind, document, saved) => [
  'Bash',
  { command: `workdesk save "/plugin/layouts/${kind}.json" <<'WORKDESK'\n${document}WORKDESK` },
  saved.stdout,
]

export const VALID_DOC = `# Payment Retry Flow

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

export const VALID_DRAFT = `# Reply to the billing team about the limit

## For

A message to Sam, who runs billing.

## Text

We're hitting your 50 a second limit on every checkout. Can you raise it before the 11th?

## Check before you send it

None.

## Based on

None.
`

export const VALID_VOICE = `# Tone of Voice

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

export const NAMED_EPIC = VALID_EPIC.replace(/## Background\n\n[\s\S]*?(?=\n## Repositories)/, `## Background

- Sam Lee owns the design. Ask Sam for the files, and never mail sam.lee@acme.test.
- **Mark:** runs the load test. Mark each run in \`notes/Mark.md\`, then tell Mark.
- Sam's page is [the board](https://acme.test/Sam), next to GitHub and /Users/Sam/board.

\`\`\`
Sam Lee
\`\`\`
`)

export const writeLayoutFile = (fileName, fileText) => {
  const layoutFile = join(sandbox.dir, fileName)
  writeFileSync(layoutFile, fileText)

  return layoutFile
}

export const changePlanLayout = changes =>
  JSON.stringify({ ...JSON.parse(readFileSync(LAYOUT_FILES.plan, 'utf8')), ...changes })

export const sectionOf = (document, name) => document.sections.find(section => section.name === name)

export const tickUrl = (baseUrl, planId, sectionNumber, taskNumber) =>
  `${baseUrl}/api/doc/plan/acme-api/${planId}/sections/${sectionNumber}/tasks/${taskNumber}`

export const tick = (url, isDone, { origin = new URL(url).origin, contentType = 'application/json', body } = {}) =>
  fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': contentType, ...(origin === null ? {} : { Origin: origin }) },
    body: body ?? JSON.stringify({ isDone }),
  })

export const PLAN_WITH_MORE_TASKS = VALID_PLAN.replace(
  '- [ ] Remove the old check. About 10 minutes.\n',
  '- [ ] Remove the old check. About 10 minutes. Done when `npm test` passes.\n  - [ ] Delete `src/auth.ts`.\n\n```\n- [ ] not a task\n```\n\n- [X] Tell the team.\n',
)

export const STEPS_SECTION_NUMBER = 4

export const OLD_PLAN = VALID_PLAN.replace(
  '- [ ] Add the middleware. Done when `npm test` passes. About 30 minutes.\n- [ ] Remove the old check.',
  '1. Add the middleware. Done when `npm test` passes. About 30 minutes.\n   1. A nested step stays as it is.\n      - A bullet under a numbered step stays.\n   - A bullet under a step.\n     * A bullet under that.\n2) Remove the old check.\n  - [ ] Existing subtask stays.\n  - [x] Done subtask stays.',
).replace('- `npm test` passes.', '```\n1. not a step\n```')

export const writeSavedFile = (folder, fileName, body) => {
  const projectDir = join(sandbox.storeDir, folder, 'acme-api')
  mkdirSync(projectDir, { recursive: true })
  writeFileSync(join(projectDir, fileName), `---\ntitle: "Old"\nproject: acme-api\n---\n\n${body}`)

  return join(projectDir, fileName)
}

export const builtFilesIn = (dir, prefix = '') =>
  readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? builtFilesIn(join(dir, entry.name), `${prefix}/${entry.name}`) : [`${prefix}/${entry.name}`],
  )

export const startHealthAnswerer = async (t, scriptName, port, pidToReport) => {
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

export const VALID_HANDOFF = `# Fix login redirect loop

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

export const fakeBrowserEnv = async () => {
  const port = await findFreePort()
  const openedUrlFile = join(sandbox.dir, 'opened-url')
  const fakeBrowser = join(sandbox.dir, 'fake-browser')
  writeFileSync(fakeBrowser, `#!/bin/sh\nprintf '%s' "$1" > "${openedUrlFile}"\n`)
  chmodSync(fakeBrowser, 0o755)

  return { port, openedUrlFile, env: { ...sandbox.env, WORKDESK_PORT: String(port), WORKDESK_BROWSER: fakeBrowser } }
}

export const writeHandoffFile = (id, frontMatter, body) => {
  const projectDir = join(sandbox.handoffsDir, 'acme-api')
  mkdirSync(projectDir, { recursive: true })
  writeFileSync(join(projectDir, `${id}.md`), `---\ntitle: "Old"\nproject: acme-api\n${frontMatter}---\n\n${body}`)

  return join(projectDir, `${id}.md`)
}

export const EARLIER_HANDOFF_ID = '2020-03-05-101500-login-work'

export const LATER_HANDOFF_ID = '2020-03-06-090000-login-work'

export const handoffFileOf = id => join(sandbox.handoffsDir, 'acme-api', `${id}.md`)

export const handoffIdsOf = () => readdirSync(join(sandbox.handoffsDir, 'acme-api')).map(fileName => fileName.replace(/\.md$/, ''))

export const saveHandoffReplacing = replacedIdOrFile =>
  runWorkdesk(['save', '--no-open', '--replaces', replacedIdOrFile, LAYOUT_FILES.handoff], { input: VALID_HANDOFF })

export const saveUnderWorkdeskFolder = (folder, project, id, title) => {
  mkdirSync(join(sandbox.storeDir, folder, project), { recursive: true })
  writeFileSync(
    join(sandbox.storeDir, folder, project, `${id}.md`),
    `---\ntitle: "${title}"\nproject: ${project}\nbranch: main\n---\n\n# ${title}\n\n## Highlights\n\nThe spring release is out.\n`,
  )
}

export const TOP_LEVEL_NAMESPACE_NAMES = ['ai', 'app', 'browser', 'dev', 'doc', 'help']

export const COMMAND_NAMES = [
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
  'trim',
  'probe',
  'run',
  'plan',
  'start',
  'shortcut',
  'ask',
  'prompt',
  'inspect',
  'collect-day',
  'digest-days',
  'spend',
  'template',
  'plan-draft',
  'save',
  'check',
  'tick',
  'run-check',
  'assign',
  'archive',
  'mark-verified',
  'build-lessons',
  'build-packet',
  'stuck-packet',
  'browser',
  'install',
  'update',
  'uninstall',
  'completions',
]

export const homeEnv = () => {
  const homeDir = join(sandbox.dir, 'home')
  const env = { ...sandbox.env, HOME: homeDir, PATH: `${dirname(process.execPath)}:${process.env.PATH}` }
  delete env.XDG_CONFIG_HOME
  delete env.XDG_DATA_HOME
  delete env.CLAUDE_CONFIG_DIR
  delete env.ZDOTDIR
  delete env.WORKDESK_BROWSER_ALLOWED_URLS
  delete env.WORKDESK_BROWSER_EXTRA_ORIGINS
  delete env.WORKDESK_BROWSER_ALLOWED_URLS_FILE
  mkdirSync(homeDir, { recursive: true })

  return env
}

export const installedFilesIn = homeDir => ({
  command: join(homeDir, '.local', 'bin', 'workdesk'),
  fish: join(homeDir, '.config', 'fish', 'completions', 'workdesk.fish'),
  zsh: join(homeDir, '.local', 'share', 'zsh', 'site-functions', '_workdesk'),
  bash: join(homeDir, '.local', 'share', 'bash-completion', 'completions', 'workdesk'),
})

export const runInstalledCommand = (commandArguments, env) =>
  spawnSync(installedFilesIn(env.HOME).command, commandArguments, { cwd: sandbox.repositoryDir, env, encoding: 'utf8' })

export const copyPluginTo = (pluginDir, version = PLUGIN_VERSION) => {
  for (const folder of ['scripts', 'layouts', '.claude-plugin']) {
    cpSync(join(PLUGIN_DIR, folder), join(pluginDir, folder), { recursive: true })
  }
  const manifestPath = join(pluginDir, '.claude-plugin', 'plugin.json')
  writeFileSync(manifestPath, JSON.stringify({ ...JSON.parse(readFileSync(manifestPath, 'utf8')), version }))

  return join(pluginDir, 'scripts', 'workdesk.mjs')
}

export const copyIntoPluginCache = version =>
  copyPluginTo(join(sandbox.dir, 'cache', 'some-market', 'workdesk', version), version)

export const fakeCommand = (name, exitCode = 0) => {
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

export const hasShell = shell => spawnSync(shell, ['--version']).status === 0

export const commandEnv = () => ({
  ...sandbox.env,
  PATH: `${join(PLUGIN_DIR, 'bin')}:${dirname(process.execPath)}:${process.env.PATH}`,
})

export const HANDOFF_SETTINGS = { WORKDESK_AUTO_HANDOFF_TOKENS: '150000', WORKDESK_AUTO_HANDOFF_PCT: '50' }

export const claudeSettingsFileIn = homeDir => join(homeDir, '.claude', 'settings.json')

export const readClaudeSettings = homeDir => JSON.parse(readFileSync(claudeSettingsFileIn(homeDir), 'utf8'))

export const writeClaudeSettings = (homeDir, text) => {
  mkdirSync(dirname(claudeSettingsFileIn(homeDir)), { recursive: true })
  writeFileSync(claudeSettingsFileIn(homeDir), text)
}

export const printCompletions = shell => {
  const completionsFile = join(sandbox.dir, `completions.${shell}`)
  writeFileSync(completionsFile, runWorkdesk(['completions', shell]).stdout)

  return completionsFile
}

export const completeInBash = (...words) =>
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

export const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

export const OTHER_PICTURE = Buffer.concat([ONE_PIXEL_PNG, Buffer.from('another picture')])

export const takeScreenshot = (name, bytes = ONE_PIXEL_PNG) => {
  const path = join(sandbox.dir, 'shots', name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, bytes)

  return path
}

export const picturedPlan = (...pictureLines) =>
  VALID_PLAN.replace('- `src/auth.ts` checks sessions today.', ['- `src/auth.ts` checks sessions today.', '', ...pictureLines].join('\n'))

export const savedFileOf = saved => /^Saved [a-z-]+: (.+)$/m.exec(saved.stdout)?.[1]

export const planWithExactSteps = (...stepLines) =>
  VALID_PLAN.replace(/## Steps\n[\s\S]*?\n## Risks/, () => `## Steps\n\nAbout 1 hour in all.\n${stepLines.join('\n')}\n\n## Risks`)

export const planWithSteps = (...stepLines) =>
  planWithExactSteps(...stepLines.map(line => (line.startsWith('- [ ] ') ? `${line}. Done when: \`npm test\` passes.` : line)))

export const archiveUrl = (baseUrl, kind, id) => `${baseUrl}/api/doc/${kind}/acme-api/${id}/archived`

export const setArchived = (url, isArchived, { origin = new URL(url).origin, body } = {}) =>
  fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: body ?? JSON.stringify({ isArchived }),
  })

export const changesOf = async (baseUrl, kind, id) => {
  const { body } = await fetchJson(`${baseUrl}/api/doc/${kind}/acme-api/${id}`)

  return body.changeLog.map(entry => entry.changes)
}

export const setupSandbox = () => {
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
}

export const teardownSandbox = () => {
  rmSync(sandbox.dir, { recursive: true, force: true })
}
