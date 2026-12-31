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
import { afterEach, beforeEach, test } from 'node:test'
import {
  COMMAND_NAMES,
  TOP_LEVEL_NAMESPACE_NAMES,
  DOCUMENT_ID_PATTERN,
  EARLIER_HANDOFF_ID,
  FOLDER_OF_KIND,
  HANDOFF_SETTINGS,
  KINDS,
  LATER_HANDOFF_ID,
  LAYOUT_FILES,
  NAMED_EPIC,
  NOT_FOUND_MARK,
  OLD_PLAN,
  ONE_PIXEL_PNG,
  OTHER_PICTURE,
  OWNER_KINDS,
  PICKUP_SKILL_FILE,
  PLAN_WITH_MORE_TASKS,
  PLUGIN_DIR,
  PLUGIN_VERSION,
  PROJECT_OF_KIND,
  REJECTED_PLANS,
  SKILL_FILES,
  STEPS_SECTION_NUMBER,
  VALID_CONTEXT,
  VALID_DAY,
  VALID_DOC,
  VALID_DRAFT,
  VALID_EPIC,
  VALID_GOALS,
  VALID_HANDOFF,
  VALID_LOG,
  VALID_PLAN,
  VALID_PROGRESS,
  VALID_REVIEW,
  VALID_TICKET,
  VALID_TOOL,
  VALID_VOICE,
  WEB_APP_MARK,
  WORKDESK_SCRIPT,
  allocateDraft,
  archiveUrl,
  builtFilesIn,
  changePlanLayout,
  changedOn,
  changesOf,
  claudeSettingsFileIn,
  commandEnv,
  completeInBash,
  contextFrom,
  copyIntoPluginCache,
  copyPluginTo,
  createBilling,
  createRepository,
  downloadsDir,
  draftEnv,
  draftSaveArgs,
  dropFile,
  epicNaming,
  fakeBrowserEnv,
  fakeCommand,
  fetchJson,
  fetchPage,
  findFreePort,
  handoffFileOf,
  handoffIdsOf,
  hasShell,
  historyFileOf,
  homeDir,
  homeEnv,
  idOf,
  installedFilesIn,
  listFolders,
  nameInSavedFile,
  ownerRawDirOf,
  picturedPlan,
  planWithExactSteps,
  planWithSteps,
  printCompletions,
  raw,
  rawDirOf,
  readClaudeSettings,
  readHealth,
  recordSession,
  recordedSave,
  requestWithHost,
  runGit,
  runInstalledCommand,
  runWorkdesk,
  sandbox,
  save,
  saveDraft,
  saveHandoff,
  saveHandoffReplacing,
  saveInOldFolder,
  saveUnderWorkdeskFolder,
  savedFileOf,
  savedFilesOf,
  savedIdsOf,
  sectionOf,
  setArchived,
  setupSandbox,
  startHealthAnswerer,
  startServer,
  takeScreenshot,
  teardownSandbox,
  tick,
  tickUrl,
  waitUntil,
  writeClaudeSettings,
  writeHandoffFile,
  writeLayoutFile,
  writeSavedFile,
} from './helpers/sandbox.mjs'

beforeEach(setupSandbox)
afterEach(teardownSandbox)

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

test('save files each kind in its own folder', () => {
  assert.equal(save('log', VALID_LOG).status, 0)
  assert.equal(save('ticket', VALID_TICKET).status, 0)

  assert.equal(savedIdsOf('log').length, 1)
  assert.equal(savedIdsOf('ticket').length, 1)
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

test('a layout cannot file documents outside the folder of its kind', () => {
  const layout = { ...JSON.parse(readFileSync(LAYOUT_FILES.voice, 'utf8')), filedUnder: '../elsewhere' }
  const saved = runWorkdesk(['save', '--no-open', writeLayoutFile('escaping.json', JSON.stringify(layout))], { input: VALID_VOICE })

  assert.equal(saved.status, 2)
  assert.match(saved.stderr, /filedUnder/)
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
  const hooksModule = readFileSync(join(PLUGIN_DIR, 'hooks', 'constants.ts'), 'utf8')
  const [, partsInHint] = /^argument-hint: "\[what to set up: (.+)\]"$/m.exec(skill)
  const [, setupWords] = /typedAs: \['\/workdesk:setup'.*?words: \[(.*?)\n    \]/s.exec(hooksModule)

  assert.deepEqual(
    Array.from(setupWords.matchAll(/text: '([a-z]+)'/g), ([, word]) => word),
    partsInHint.split(/, | or /),
  )
})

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

test('the day skill lists replaced documents too, so work replaced on a later day still counts', () => {
  const skill = readFileSync(SKILL_FILES.day, 'utf8')

  assert.match(skill, /^workdesk list --all --history --since <day>$/m)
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

test('save --replaces records the earlier document in the new one, and leaves the earlier file as it was', () => {
  saveHandoff('acme-api', EARLIER_HANDOFF_ID, 'Login work')
  const earlierBefore = readFileSync(handoffFileOf(EARLIER_HANDOFF_ID), 'utf8')

  const saved = saveHandoffReplacing(EARLIER_HANDOFF_ID)
  const [newId] = handoffIdsOf().filter(id => id !== EARLIER_HANDOFF_ID)

  assert.equal(saved.status, 0, saved.stderr)
  assert.equal(
    saved.stdout,
    `Saved handoff: ${handoffFileOf(newId)}\nReplaces: ${handoffFileOf(EARLIER_HANDOFF_ID)}\nPage: http://127.0.0.1:4999/doc/handoff/acme-api/${newId}\nHaiku-ready: 0/2\n`,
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

test('check says whether a saved file still follows its layout', () => {
  save('plan', VALID_PLAN)
  const [planId] = savedIdsOf('plan')
  const planFile = join(sandbox.storeDir, 'Projects', 'acme-api', 'Plans', `${planId}.md`)

  const followed = runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, planFile])
  writeFileSync(planFile, readFileSync(planFile, 'utf8').replace('## Risks\n\nNone.\n\n', ''))
  const broken = runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, planFile])
  const missing = runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, join(sandbox.dir, 'no-such-plan.md')])

  assert.equal(followed.status, 0, followed.stderr)
  assert.match(followed.stdout, new RegExp(`^${planFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} follows the plan layout\\.\\nProgress: 0/2\\nRevision: [a-f0-9]{16}\\nRequired checks \\(1\\):\\n  1\\. \`npm test\` \\(Step 1, Step 2, ## Checks\\)\\n$`))
  assert.equal(broken.status, 1)
  assert.match(broken.stderr, /^- missing section: ## Risks$/m)
  assert.equal(missing.status, 2)
})

test('tick toggles top-level checklist steps across plan, handoff and log, warns on unticked subtasks, and rejects unsafe targets', () => {
  const planBody = planWithExactSteps(
    '- [ ] First step',
    '  - [ ] Nested subtask',
    '  - Done when: check 1 passes.',
    '- [ ] Second step',
    '  - Done when: check 2 passes.',
  )
  const planFile = savedFileOf(save('plan', planBody))
  const [planId] = savedIdsOf('plan')
  const handoffFile = savedFileOf(save('handoff', VALID_HANDOFF))
  const [handoffId] = handoffIdsOf()
  const logFile = savedFileOf(save('log', VALID_LOG))
  const [logId] = savedIdsOf('log')

  // Ticking top-level step 1 warns about unticked subtask, prints Progress and Revision
  const ticked1 = runWorkdesk(['tick', planFile, '1'])
  assert.equal(ticked1.status, 0, ticked1.stderr)
  assert.match(ticked1.stdout, new RegExp(`Ticked step 1 in #plan:${planId} \\[1/3\\]`))
  assert.match(ticked1.stdout, /^Progress: 1\/3$/m)
  assert.match(ticked1.stdout, /^Revision: [a-f0-9]{16}$/m)
  assert.match(ticked1.stdout, /^Warning: Step 1 still has 1 unticked subtask\.$/m)
  assert.match(readFileSync(planFile, 'utf8'), /- \[x\] 1\. First step\n  - \[ \] Nested subtask/)

  // Ticking step 2 via #plan:<id> does NOT target the subtask of step 1
  const ticked2 = runWorkdesk(['tick', `#plan:${planId}`, '2'])
  assert.equal(ticked2.status, 0, ticked2.stderr)
  assert.match(readFileSync(planFile, 'utf8'), /- \[x\] 2\. Second step/)
  assert.match(readFileSync(planFile, 'utf8'), /  - \[ \] Nested subtask/)

  // --undo unticks step 2
  const undone = runWorkdesk(['tick', planFile, '2', '--undo'])
  assert.equal(undone.status, 0, undone.stderr)
  assert.match(undone.stdout, /Unticked step 2/)
  assert.match(undone.stdout, /^Progress: 1\/3$/m)
  assert.match(readFileSync(planFile, 'utf8'), /- \[ \] 2\. Second step/)

  // Works on handoff and log (no Revision line for non-plan kinds)
  const tickedHandoff = runWorkdesk(['tick', `#handoff:${handoffId}`, '1'])
  assert.equal(tickedHandoff.status, 0, tickedHandoff.stderr)
  assert.doesNotMatch(tickedHandoff.stdout, /^Revision:/m)
  assert.ok(readFileSync(handoffFile, 'utf8').includes('- [x] 1.'))

  const tickedLog = runWorkdesk(['tick', logFile, '1'])
  assert.equal(tickedLog.status, 0, tickedLog.stderr)
  assert.doesNotMatch(tickedLog.stdout, /^Revision:/m)
  assert.ok(readFileSync(logFile, 'utf8').includes('- [x] 1.'))

  // Change log records the tick
  const changesPath = join(sandbox.storeDir, '.changes', 'log', 'acme-api', `${logId}.json`)
  const { entries } = JSON.parse(readFileSync(changesPath, 'utf8'))
  assert.ok(entries.some(entry => entry.changes.some(change => change.startsWith('Ticked:'))))

  // Out-of-range step, symlink, archived, and foreign repo rejected
  assert.equal(runWorkdesk(['tick', planFile, '9']).status, 1)
  const linkPath = join(sandbox.storeDir, 'linked-plan.md')
  symlinkSync(planFile, linkPath)
  assert.equal(runWorkdesk(['tick', linkPath, '1']).status, 1)

  const archived = runWorkdesk(['archive', `#plan:${planId}`])
  assert.equal(archived.status, 0, archived.stderr)
  assert.equal(runWorkdesk(['tick', planFile, '1']).status, 1)

  const otherRepo = join(sandbox.dir, 'other-api')
  createRepository(otherRepo)
  const plan2File = savedFileOf(save('plan', VALID_PLAN))
  assert.equal(runWorkdesk(['tick', plan2File, '1'], { cwd: otherRepo }).status, 1)
})

test('show plan --checks prints compact progress, revision and numbered required checks including fenced and env-prefixed commands', () => {
  const planBody = `# Verify checks manifest

## Goal

Ensure all checks are listed.

## Background

Repository uses npm scripts and local binaries.

## Scope

Check listing only.

## Approach

Parse steps and checks deterministically.

## Steps

About 10 minutes in all.

- [ ] 1. Update parser (about 5 minutes)
  - Done when: \`CI=1 npm test -- parser\` passes.
- [ ] 2. Update CLI (about 5 minutes)
  - Done when: \`cd plugins/workdesk && npm run lint\` passes.

## Risks

None.

## Checks

Run these checks:

\`\`\`sh
plugins/workdesk/app/node_modules/.bin/tsc -p plugins/workdesk
# comment ignored
npm run typecheck
\`\`\`

- Verify dark mode contrast in browser.

## Open questions

None.
`
  const planFile = savedFileOf(save('plan', planBody))
  const [planId] = savedIdsOf('plan')
  const shown = runWorkdesk(['show', 'plan', planId, '--checks'])
  assert.equal(shown.status, 0, shown.stderr)
  assert.match(shown.stdout, new RegExp(`^File: ${planFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n`))
  assert.match(shown.stdout, /^Progress: 0\/2$/m)
  assert.match(shown.stdout, /^Revision: [a-f0-9]{16}$/m)
  assert.match(shown.stdout, /^Required checks \(5\):$/m)
  assert.match(shown.stdout, /1\. `CI=1 npm test -- parser` \(Step 1\)/)
  assert.match(shown.stdout, /2\. `cd plugins\/workdesk && npm run lint` \(Step 2\)/)
  assert.match(shown.stdout, /3\. `plugins\/workdesk\/app\/node_modules\/\.bin\/tsc -p plugins\/workdesk` \(## Checks\)/)
  assert.match(shown.stdout, /4\. `npm run typecheck` \(## Checks\)/)
  assert.match(shown.stdout, /5\. \[manual\] Verify dark mode contrast in browser\. \(## Checks\)/)
  assert.doesNotMatch(shown.stdout, /## Goal/)

  // Rejects --checks on non-plan or combined with --step
  save('handoff', VALID_HANDOFF)
  assert.equal(runWorkdesk(['show', 'handoff', '--checks']).status, 2)
  assert.equal(runWorkdesk(['show', 'plan', planId, '--checks', '--step', '1']).status, 2)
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

test('bash completes namespaces, subcommands, flat aliases, kinds, and shells', () => {
  save('plan', VALID_PLAN)
  assert.deepEqual(completeInBash('workdesk', '').sort(), [...TOP_LEVEL_NAMESPACE_NAMES].sort())
  assert.deepEqual(completeInBash('workdesk', 'ai', '').sort(), ['ask', 'inspect', 'plan', 'probe', 'prompt', 'run', 'shortcut', 'spend', 'start', 'trim'])
  assert.deepEqual(completeInBash('workdesk', 'doc', '').sort(), ['archive', 'assign', 'list', 'names', 'organise', 'park', 'raw', 'search', 'show', 'tidy'])
  assert.deepEqual(completeInBash('workdesk', 'app', '').sort(), ['completions', 'install', 'open', 'serve', 'stop', 'uninstall', 'update', 'version'])
  assert.ok(completeInBash('workdesk', 'dev', '').includes('build-packet'))
  assert.deepEqual(completeInBash('workdesk', 'ai', 'inspect', '--theme', '').sort(), ['dark', 'light'])
  assert.deepEqual(completeInBash('workdesk', 'doc', 'list', '').sort(), ['handoff', 'plan'])
  assert.deepEqual(completeInBash('workdesk', 'doc', 'list', '--'), ['--all', '--fast', '--for', '--history', '--since'])
  // Flat aliases continue to complete arguments and flags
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
  assert.deepEqual(completeInBash('workdesk', 'archive', ''), ['handoff', 'plan'])
  assert.deepEqual(completeInBash('workdesk', 'archive', '--'), ['--restore'])
  assert.deepEqual(completeInBash('workdesk', 'tick', '--').sort(), ['--force', '--manual', '--require-receipt', '--screenshot', '--undo'])
  assert.ok(completeInBash('workdesk', 'browser', '').includes('verify'))
  assert.ok(completeInBash('workdesk', 'browser', '').includes('allow'))
  assert.ok(completeInBash('workdesk', 'browser', '').includes('frames'))
  assert.deepEqual(completeInBash('workdesk', 'browser', 'allow', '').sort(), ['add', 'clear', 'list', 'remove'])
  assert.ok(completeInBash('workdesk', 'browser', 'verify', '--').includes('--check-contrast'))
  assert.deepEqual(completeInBash('workdesk', 'browser', 'verify', '--theme', '').sort(), ['dark', 'light'])
  assert.deepEqual(completeInBash('workdesk', 'trim', '').sort(), ['allow', 'apply', 'off', 'on', 'reset', 'status'])
  assert.ok(completeInBash('workdesk', 'spend', '--').includes('--top'))
})

test('fish completes namespaces, subcommands, flat aliases, kinds, and shells', { skip: !hasShell('fish') }, () => {
  save('plan', VALID_PLAN)
  const completeInFish = typed =>
    spawnSync('fish', ['--no-config', '-c', 'source $argv[1]; complete -C $argv[2]', printCompletions('fish'), typed], {
      env: { ...commandEnv(), HOME: homeEnv().HOME },
      encoding: 'utf8',
    })
      .stdout.trim()
      .split('\n')
      .map(completion => completion.split('\t')[0])

  assert.deepEqual(completeInFish('workdesk ').sort(), [...TOP_LEVEL_NAMESPACE_NAMES].sort())
  assert.deepEqual(completeInFish('workdesk a').sort(), ['ai', 'app'])
  assert.deepEqual(completeInFish('workdesk ai ').sort(), ['ask', 'inspect', 'plan', 'probe', 'prompt', 'run', 'shortcut', 'spend', 'start', 'trim'])
  assert.deepEqual(completeInFish('workdesk doc ').sort(), ['archive', 'assign', 'list', 'names', 'organise', 'park', 'raw', 'search', 'show', 'tidy'])
  assert.deepEqual(completeInFish('workdesk doc list '), ['handoff', 'plan'])
  assert.deepEqual(completeInFish('workdesk ai inspect --theme ').sort(), ['dark', 'light'])
  assert.deepEqual(completeInFish('workdesk list '), ['handoff', 'plan'])
  assert.deepEqual(completeInFish('workdesk show '), ['handoff', 'plan'])
  assert.deepEqual(completeInFish('workdesk completions z'), ['zsh'])
  assert.deepEqual(completeInFish('workdesk organise und'), ['undo'])
  assert.deepEqual(completeInFish('workdesk list plan '), [''])
  assert.deepEqual(completeInFish('workdesk list --').sort(), ['--all', '--fast', '--for', '--history', '--since'])
  assert.deepEqual(completeInFish('workdesk search --').sort(), ['--archived', '--kind'])
  assert.deepEqual(completeInFish('workdesk search --kind '), ['handoff', 'plan'])
  assert.deepEqual(completeInFish('workdesk archive '), ['handoff', 'plan'])
  assert.deepEqual(completeInFish('workdesk archive --'), ['--restore'])
  assert.deepEqual(completeInFish('workdesk tick --').sort(), ['--force', '--manual', '--require-receipt', '--screenshot', '--undo'])
  assert.ok(completeInFish('workdesk browser ').includes('allow'))
  assert.ok(completeInFish('workdesk browser ').includes('verify'))
  assert.ok(completeInFish('workdesk browser ').includes('frames'))
  assert.deepEqual(completeInFish('workdesk browser allow ').sort(), ['add', 'clear', 'list', 'remove'])
  assert.deepEqual(completeInFish('workdesk browser verify --theme ').sort(), ['dark', 'light'])
  assert.deepEqual(completeInFish('workdesk trim ').sort(), ['allow', 'apply', 'off', 'on', 'reset', 'status'])
  assert.ok(
    completeInFish(`workdesk template ${LAYOUT_FILES.plan.slice(0, -3)}`).some(completion =>
      completion.endsWith('plan.json'),
    ),
  )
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

test('save normalises multi-segment project names in titles and body across kinds, including mis-capitalised backticks', () => {
  createRepository(join(sandbox.dir, 'checkout-web'))
  const planId = '2026-01-01-090000-acme-api'
  writeSavedFile('Plans', `${planId}.md`, VALID_PLAN)
  const kept = [
    '- ``npm --prefix Acme-api test`` and `cd Acme-api` stay untouched.',
    '- [the site](https://example.com/Acme-api) and https://example.com/Acme-api',
    '- src/acme-api/index.ts, acme-api.config.js, feat/acme-api, my-acme-api and acme-api-v2',
    `- #plan:${planId}`,
    '> Quote naming Acme-api stays as written.',
    '',
    '```',
    'cd Acme-api',
    '```',
  ].join('\n')

  const handoffResult = save(
    'handoff',
    VALID_HANDOFF.replace('# Fix login redirect loop', '# [Acme-api] Hand off `Checkout-web` migration')
      .replace('- The build passes.', `- Acme-api's build passes, and \`Acme-api\` talks to Checkout-web.\n${kept}`)
      .replace('Tell the team.', 'Ship checkout-web after verifying [open `Acme-api`](https://example.com/Acme-api).'),
  )
  assert.equal(handoffResult.status, 0, handoffResult.stderr)
  const handoffText = readFileSync(savedFileOf(handoffResult), 'utf8')
  assert.match(handoffText, /^title: "\[`acme-api`\] Hand off `checkout-web` migration"$/m)
  assert.match(handoffText, /^# \[`acme-api`\] Hand off `checkout-web` migration$/m)
  assert.ok(handoffText.includes("- `acme-api`'s build passes, and `acme-api` talks to `checkout-web`.\n"), handoffText)
  assert.ok(handoffText.includes('2. Ship `checkout-web` after verifying [open `acme-api`](https://example.com/Acme-api).'), handoffText)
  assert.ok(handoffText.includes(kept), handoffText)

  const draft = allocateDraft()
  writeFileSync(
    draft,
    VALID_PLAN.replace('# Move sign-in to the gateway', '# Acme-api: update src/acme-api/index.ts and acme-api.config.js').replace(
      "Move the check behind the gateway's middleware.",
      'In Acme-api, share auth with Checkout-web and `Acme-api`.',
    ),
  )
  const draftSaved = saveDraft(draft)
  assert.equal(draftSaved.status, 0, draftSaved.stderr)
  const planText = readFileSync(savedFileOf(draftSaved), 'utf8')
  assert.match(planText, /^title: "`acme-api`: update src\/acme-api\/index\.ts and acme-api\.config\.js"$/m)
  assert.match(planText, /^# `acme-api`: update src\/acme-api\/index\.ts and acme-api\.config\.js$/m)
  assert.match(planText, /^In `acme-api`, share auth with `checkout-web` and `acme-api`\.$/m)

  const ticketResult = save(
    'ticket',
    VALID_TICKET.replace('Asking for a reset', 'In Acme-api, asking for a reset').replace(
      /## Labels\n\n[^#]*/,
      '## Labels\n\n- acme-api\n\n',
    ),
  )
  assert.equal(ticketResult.status, 0, ticketResult.stderr)
  const ticketText = readFileSync(savedFileOf(ticketResult), 'utf8')
  assert.match(ticketText, /^In `acme-api`, asking for a reset/m)
  assert.match(ticketText, /^- acme-api$/m)
})

test('save normalises multi-segment project names before title-case checks and prefers filesystem casing', () => {
  const docFromDeclaredRepo = save(
    'doc',
    VALID_DOC.replace('# Payment Retry Flow', '# checkout-web Retry Flow').replace(
      '- `billing`: schedules and executes invoice charge retries.',
      '- `checkout-web`: renders retry banners.',
    ),
    { cwd: homeDir() },
  )
  assert.equal(docFromDeclaredRepo.status, 0, docFromDeclaredRepo.stderr)
  const savedDocText = readFileSync(savedFileOf(docFromDeclaredRepo), 'utf8')
  assert.match(savedDocText, /^title: "`checkout-web` Retry Flow"$/m)
  assert.match(savedDocText, /^# `checkout-web` Retry Flow$/m)

  const capitalisedDoc = save(
    'doc',
    VALID_DOC.replace('# Payment Retry Flow', '# Checkout-web Retry Flow').replace(
      '- `billing`: schedules and executes invoice charge retries.',
      '- `checkout-web`: renders retry banners.',
    ),
    { cwd: homeDir() },
  )
  assert.equal(capitalisedDoc.status, 0, capitalisedDoc.stderr)
  assert.match(readFileSync(savedFileOf(capitalisedDoc), 'utf8'), /^# `checkout-web` Retry Flow$/m)

  const rejectedLowerTitle = save(
    'doc',
    VALID_DOC.replace('# Payment Retry Flow', '# checkout-web retry flow').replace(
      '- `billing`: schedules and executes invoice charge retries.',
      '- `checkout-web`: renders retry banners.',
    ),
    { cwd: homeDir() },
  )
  assert.equal(rejectedLowerTitle.status, 1)
  assert.match(rejectedLowerTitle.stderr, /write the title in title case: # `checkout-web` Retry Flow/)

  const epicWithWrongRepoCase = save(
    'epic',
    VALID_EPIC.replace('# Faster Checkout', '# `Acme-api` Rollout').replace(
      '- `acme-api`: serves the checkout.',
      '- `Acme-api`: serves the checkout.',
    ),
  )
  assert.equal(epicWithWrongRepoCase.status, 0, epicWithWrongRepoCase.stderr)
  const epicText = readFileSync(savedFileOf(epicWithWrongRepoCase), 'utf8')
  assert.match(epicText, /^title: "`acme-api` Rollout"$/m)
  assert.match(epicText, /^# `acme-api` Rollout$/m)
  assert.match(epicText, /^- `acme-api`: serves the checkout\.$/m)
})

test('check normalises project names after in-place edits, syncs front matter title, and preserves valid verified_revision', () => {
  const verifiedFile = savedFileOf(save('plan', VALID_PLAN))
  const staleFile = savedFileOf(save('plan', VALID_PLAN))
  const bodyRevisionIn = file =>
    createHash('sha256')
      .update(readFileSync(file, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, ''))
      .digest('hex')
      .slice(0, 16)

  for (const file of [verifiedFile, staleFile]) {
    writeFileSync(
      file,
      readFileSync(file, 'utf8')
        .replace('# Move sign-in to the gateway', '# Move Acme-api sign-in to `Acme-api`')
        .replace('Move the check', 'In Acme-api, move the check'),
    )
  }
  writeFileSync(
    verifiedFile,
    readFileSync(verifiedFile, 'utf8').replace(
      /^---\n/,
      `---\nverified_commit: abc1234\nverified_revision: ${bodyRevisionIn(verifiedFile)}\n`,
    ),
  )
  writeFileSync(
    staleFile,
    readFileSync(staleFile, 'utf8').replace(
      /^---\n/,
      '---\nverified_commit: abc1234\nverified_revision: 0123456789abcdef\n',
    ),
  )

  const checkedVerified = runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, verifiedFile])
  assert.equal(checkedVerified.status, 0, checkedVerified.stderr)
  const verifiedText = readFileSync(verifiedFile, 'utf8')
  assert.match(verifiedText, /^title: "Move `acme-api` sign-in to `acme-api`"$/m)
  assert.match(verifiedText, /^# Move `acme-api` sign-in to `acme-api`$/m)
  assert.match(verifiedText, /^In `acme-api`, move the check/m)
  assert.ok(verifiedText.includes(`\nverified_revision: ${bodyRevisionIn(verifiedFile)}\n`))

  const checkedAgain = runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, verifiedFile])
  assert.equal(checkedAgain.status, 0, checkedAgain.stderr)
  assert.equal(readFileSync(verifiedFile, 'utf8'), verifiedText)

  const checkedStale = runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, staleFile])
  assert.equal(checkedStale.status, 0, checkedStale.stderr)
  const staleText = readFileSync(staleFile, 'utf8')
  assert.match(staleText, /^# Move `acme-api` sign-in to `acme-api`$/m)
  assert.ok(staleText.includes('\nverified_revision: 0123456789abcdef\n'))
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

test('numbers already written are kept, and wrong ones are refused', () => {
  const numbered = save('plan', planWithSteps('- [x] 1. Write the tests', '- [ ] 2. Deploy'))
  assert.equal(numbered.status, 0, numbered.stderr)
  assert.ok(readFileSync(savedFileOf(numbered), 'utf8').includes('- [x] 1. Write the tests\n- [ ] 2. Deploy'))

  const rejected = save('plan', planWithSteps('- [ ] 1. Write the tests', '- [ ] Get the key', '- [ ] 2. Deploy'))
  assert.equal(rejected.status, 1)
  assert.match(rejected.stderr, /step 3 in ## Steps is numbered 2: number the steps 1, 2, 3 from the top, and correct each Depends on:/)
})

test('a check that finds a problem leaves the file as it was', () => {
  const file = writeSavedFile('Plans', '2026-01-03-090000-broken.md', VALID_PLAN.replace('## Risks\n\nNone.\n\n', ''))
  const before = readFileSync(file, 'utf8')

  assert.equal(runWorkdesk(['check', '--no-open', LAYOUT_FILES.plan, file]).status, 1)
  assert.equal(readFileSync(file, 'utf8'), before)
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
