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

test('a folder that an earlier version made for a kind is still read, and a new document goes to its home', () => {
  const { path } = saveInOldFolder('plan', VALID_PLAN, 'acme-api')
  renameSync(join(sandbox.storeDir, 'Plans'), join(sandbox.storeDir, 'plan'))
  const oldPath = path.replace('/Plans/', '/plan/')

  const saved = save('plan', VALID_PLAN)

  assert.equal(dirname(savedFileOf(saved)), join(sandbox.storeDir, 'Projects', 'acme-api', 'Plans'))
  assert.equal(runWorkdesk(['kinds']).stdout, 'handoff\nplan\n')
  assert.ok(runWorkdesk(['list', 'plan']).stdout.includes(`plan  ${oldPath}  `))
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

test('a handoff saved by an earlier version still shows its sections', async t => {
  saveHandoff('acme-api', '2026-03-05-101500-login-work', 'Login work')
  const baseUrl = await startServer(t)

  const { status, body: handoff } = await fetchJson(`${baseUrl}/api/doc/handoff/acme-api/2026-03-05-101500-login-work`)

  assert.equal(status, 200)
  assert.equal(handoff.title, 'Login work')
  assert.deepEqual(handoff.sections.map(section => section.name), ['Goal', 'Next steps'])
  assert.equal(handoff.fields.branch, 'feature/login')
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
    const expectedType = path === '/runs' ? /^text\/html/ : /^(text\/javascript|text\/css|image\/svg\+xml|font\/woff2)/
    assert.match(await typeOf(path), expectedType, path)
  }
  assert.match(await typeOf('/doc.txt?_rsc=abc'), /^text\/plain/, 'page data for moving between pages without a reload')
  assert.match(await typeOf('/assets/icon.svg'), /^image\/svg\+xml/)
  assert.equal(health.app, 'workdesk')
  assert.equal(health.version, PLUGIN_VERSION)
  assert.equal(typeof health.pid, 'number')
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

test('the workdesk command in the bin folder of the plugin runs the script', () => {
  const ran = spawnSync(join(PLUGIN_DIR, 'bin', 'workdesk'), ['version'], { env: commandEnv(), encoding: 'utf8' })

  assert.equal(ran.status, 0, ran.stderr)
  assert.equal(ran.stdout, `${PLUGIN_VERSION}\n`)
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

test('with no command the web app opens', async t => {
  const port = await findFreePort()
  const env = { ...sandbox.env, WORKDESK_PORT: String(port) }
  t.after(() => runWorkdesk(['stop'], { env, cwd: tmpdir() }))

  const opened = runWorkdesk([], { env })

  assert.equal(opened.status, 0, opened.stderr)
  assert.equal(opened.stdout, `Workdesk: http://127.0.0.1:${port}/\n`)
  assert.equal((await readHealth(port))?.app, 'workdesk')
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

test('completions refuses a shell it has no script for', () => {
  for (const shell of ['powershell', undefined]) {
    const refused = runWorkdesk(['completions', shell].filter(Boolean))

    assert.equal(refused.status, 2)
    assert.match(refused.stderr, /fish, zsh or bash/)
  }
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

test('GET /api/build-lessons returns lessons with planTitle, filters by project, and rejects invalid project names', async t => {
  const baseUrl = await startServer(t)

  const empty = await fetchJson(`${baseUrl}/api/build-lessons`)
  assert.equal(empty.status, 200)
  assert.deepEqual(empty.body, { lessons: [] })

  const planA = save('plan', VALID_PLAN)
  assert.equal(planA.status, 0, planA.stderr)
  const planAPath = savedFileOf(planA)
  const planAId = idOf(planA)
  const recordedA = runWorkdesk(['build-lessons', 'record', planAPath, '1', 'haiku', 'sonnet'], {
    input: JSON.stringify({ why: 'Step 1 lacked edge cases.', lesson: 'List edge cases in step 1.' }),
  })
  assert.equal(recordedA.status, 0, recordedA.stderr)

  const billingDir = join(sandbox.dir, 'billing-service')
  createRepository(billingDir)
  const planB = save('plan', VALID_PLAN.replace('# Move sign-in to the gateway', '# Add billing webhooks'), { cwd: billingDir })
  assert.equal(planB.status, 0, planB.stderr)
  const planBPath = savedFileOf(planB)
  const planBId = idOf(planB)
  const recordedB = runWorkdesk(['build-lessons', 'record', planBPath, 'review', 'sonnet', 'opus'], {
    cwd: billingDir,
    input: JSON.stringify({ why: 'Webhook signature check was missed.', lesson: 'Always specify signature verification.' }),
  })
  assert.equal(recordedB.status, 0, recordedB.stderr)

  const all = await fetchJson(`${baseUrl}/api/build-lessons`)
  assert.equal(all.status, 200)
  assert.equal(all.body.lessons.length, 2)
  assert.deepEqual(all.body.lessons[0], {
    project: 'billing-service',
    plan: planBId,
    planTitle: 'Add billing webhooks',
    context: 'review',
    from: 'sonnet',
    to: 'opus',
    why: 'Webhook signature check was missed.',
    lesson: 'Always specify signature verification.',
    recordedAt: all.body.lessons[0].recordedAt,
  })
  assert.match(all.body.lessons[0].recordedAt, /^\d{4}-\d{2}-\d{2}T/)
  assert.equal(all.body.lessons[1].project, 'acme-api')
  assert.equal(all.body.lessons[1].plan, planAId)
  assert.equal(all.body.lessons[1].planTitle, 'Move sign-in to the gateway')

  const onlyAcme = await fetchJson(`${baseUrl}/api/build-lessons?project=acme-api`)
  assert.equal(onlyAcme.status, 200)
  assert.equal(onlyAcme.body.lessons.length, 1)
  assert.equal(onlyAcme.body.lessons[0].project, 'acme-api')

  const emptyProjectParam = await fetchJson(`${baseUrl}/api/build-lessons?project=`)
  assert.equal(emptyProjectParam.status, 200)
  assert.equal(emptyProjectParam.body.lessons.length, 2)

  for (const invalid of ['../evil', '..', '.', 'bad/name']) {
    const res = await fetchJson(`${baseUrl}/api/build-lessons?project=${encodeURIComponent(invalid)}`)
    assert.equal(res.status, 400, invalid)
    assert.deepEqual(res.body, { error: 'Invalid project name.' })
  }
})

test('GET /api/doc/plan/:project/:id includes buildLessons across --replaces chain and omits when empty or non-plan', async t => {
  const baseUrl = await startServer(t)

  const plan1 = save('plan', VALID_PLAN)
  assert.equal(plan1.status, 0, plan1.stderr)
  const plan1Path = savedFileOf(plan1)
  const plan1Id = idOf(plan1)

  const ticket = save('ticket', VALID_TICKET)
  assert.equal(ticket.status, 0, ticket.stderr)

  const beforeLesson = await fetchJson(`${baseUrl}/api/doc/plan/acme-api/${plan1Id}`)
  assert.equal(beforeLesson.status, 200)
  assert.equal('buildLessons' in beforeLesson.body, false)

  const ticketDoc = await fetchJson(`${baseUrl}/api/doc/ticket/acme-api/${idOf(ticket)}`)
  assert.equal(ticketDoc.status, 200)
  assert.equal('buildLessons' in ticketDoc.body, false)

  assert.equal(
    runWorkdesk(['build-lessons', 'record', plan1Path, '1', 'haiku', 'sonnet'], {
      input: JSON.stringify({ why: 'First plan missed error branch.', lesson: 'Cover error branches explicitly.' }),
    }).status,
    0,
  )

  const plan2 = runWorkdesk(['save', '--no-open', '--replaces', plan1Id, LAYOUT_FILES.plan], {
    input: VALID_PLAN.replace('# Move sign-in to the gateway', '# Move sign-in to the gateway v2'),
  })
  assert.equal(plan2.status, 0, plan2.stderr)
  const plan2Path = savedFileOf(plan2)
  const plan2Id = idOf(plan2)

  assert.equal(
    runWorkdesk(['build-lessons', 'record', plan2Path, 'review', 'sonnet', 'opus'], {
      input: JSON.stringify({ why: 'V2 needed rollback notes.', lesson: 'Include rollback steps in plan.' }),
    }).status,
    0,
  )

  const unrelated = save('plan', VALID_PLAN.replace('# Move sign-in to the gateway', '# Unrelated plan'))
  assert.equal(unrelated.status, 0, unrelated.stderr)
  assert.equal(
    runWorkdesk(['build-lessons', 'record', savedFileOf(unrelated), '1', 'haiku', 'opus'], {
      input: JSON.stringify({ why: 'Unrelated.', lesson: 'Should not appear on plan2.' }),
    }).status,
    0,
  )

  const doc2 = await fetchJson(`${baseUrl}/api/doc/plan/acme-api/${plan2Id}`)
  assert.equal(doc2.status, 200)
  assert.equal(doc2.body.buildLessons.length, 2)
  assert.equal(doc2.body.buildLessons[0].plan, plan2Id)
  assert.equal(doc2.body.buildLessons[0].planTitle, 'Move sign-in to the gateway v2')
  assert.equal(doc2.body.buildLessons[0].context, 'review')
  assert.equal(doc2.body.buildLessons[1].plan, plan1Id)
  assert.equal(doc2.body.buildLessons[1].planTitle, 'Move sign-in to the gateway')
  assert.equal(doc2.body.buildLessons[1].context, '1')
})

test('GET /api/runs and GET /api/runs/:runId serve sanitized run summaries, enforce strict runId regex, and reject writes', async t => {
  const runsDir = join(sandbox.dir, 'runs')
  mkdirSync(runsDir, { recursive: true })

  const planSaved = save('plan', VALID_PLAN)
  assert.equal(planSaved.status, 0, planSaved.stderr)
  const planId = idOf(planSaved)

  writeFileSync(
    join(runsDir, 'run-2026-12-31-alpha.json'),
    JSON.stringify({
      runId: 'run-2026-12-31-alpha',
      graphName: 'build-graph',
      docId: planId,
      planPath: savedFileOf(planSaved),
      status: 'running',
      currentNode: 'STEP_EDITOR',
      supersteps: 3,
      totalUsd: 0.0421,
      maxRunUsd: 2.5,
      updatedAt: '2026-12-31T14:00:00Z',
      pauseReason: null,
      telemetry: {
        cacheHitRate: 0.84,
        totalTurns: 5,
        byAgent: { STEP_EDITOR: { usd: 0.0421, turns: 5 } },
      },
      loopCounts: { stepAttempts: 1 },
      env: { SECRET_KEY: 'must-not-leak' },
      state: { rawCode: 'must-not-leak' },
    }),
  )

  const server = spawn(process.execPath, [WORKDESK_SCRIPT, 'serve'], {
    cwd: sandbox.repositoryDir,
    env: { ...sandbox.env, WORKDESK_PORT: '0', WORKDESK_RUNS_DIR: runsDir },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(() => server.kill())
  const baseUrl = await new Promise((resolve, reject) => {
    server.stdout.once('data', printed => resolve(String(printed).match(/http:\/\/[^\s/]+/)[0]))
    server.once('exit', exitCode => reject(new Error(`the server exited with ${exitCode}`)))
  })

  const listAll = await fetchJson(`${baseUrl}/api/runs`)
  assert.equal(listAll.status, 200)
  assert.equal(listAll.body.runs.length, 1)
  assert.equal(listAll.body.runs[0].runId, 'run-2026-12-31-alpha')
  assert.equal('env' in listAll.body.runs[0], false)
  assert.equal('state' in listAll.body.runs[0], false)

  const filtered = await fetchJson(`${baseUrl}/api/runs?docId=${encodeURIComponent(planId)}`)
  assert.equal(filtered.status, 200)
  assert.equal(filtered.body.runs.length, 1)

  const otherDoc = await fetchJson(`${baseUrl}/api/runs?docId=2026-12-31-000000-other`)
  assert.equal(otherDoc.status, 200)
  assert.deepEqual(otherDoc.body, { runs: [] })

  const single = await fetchJson(`${baseUrl}/api/runs/run-2026-12-31-alpha`)
  assert.equal(single.status, 200)
  assert.equal(single.body.currentNode, 'STEP_EDITOR')
  assert.equal(single.body.totalUsd, 0.0421)

  const missing = await fetchJson(`${baseUrl}/api/runs/nonexistent-run-123`)
  assert.equal(missing.status, 404)

  for (const traversal of ['..%2F..%2Fsecret', 'bad$id', 'x'.repeat(121)]) {
    const res = await fetchJson(`${baseUrl}/api/runs/${traversal}`)
    assert.equal(res.status, 400, traversal)
    const docQuery = await fetchJson(`${baseUrl}/api/runs?docId=${traversal}`)
    assert.equal(docQuery.status, 400, `docId=${traversal}`)
  }
  assert.equal((await fetchJson(`${baseUrl}/api/runs/..`)).status, 404)
  assert.equal((await fetchJson(`${baseUrl}/api/runs/%2E%2E`)).status, 404)
  assert.equal((await fetchJson(`${baseUrl}/api/runs?docId=..`)).status, 400)
  assert.equal((await fetchJson(`${baseUrl}/api/runs?docId=%2E%2E`)).status, 400)

  assert.equal((await fetch(`${baseUrl}/api/runs`, { method: 'PUT' })).status, 405)
  assert.equal((await fetch(`${baseUrl}/api/runs/run-2026-12-31-alpha`, { method: 'POST' })).status, 405)

  const docWithRun = await fetchJson(`${baseUrl}/api/doc/plan/acme-api/${planId}`)
  assert.equal(docWithRun.status, 200)
  assert.equal(docWithRun.body.latestRun.runId, 'run-2026-12-31-alpha')
  assert.equal(docWithRun.body.latestRun.status, 'running')
})

test('GET /runs and HEAD /runs serve runs.html with 200 and CSP headers', async t => {
  const baseUrl = await startServer(t)

  const page = await fetchPage(`${baseUrl}/runs`)
  assert.equal(page.status, 200)
  assert.match(page.headers.get('content-type'), /^text\/html/)
  assert.match(page.headers.get('content-security-policy'), /^default-src 'self'/)
  assert.ok(page.body.includes(WEB_APP_MARK))

  const withQuery = await fetchPage(`${baseUrl}/runs?id=run-123`)
  assert.equal(withQuery.status, 200)
  assert.match(withQuery.headers.get('content-security-policy'), /^default-src 'self'/)

  const head = await fetch(`${baseUrl}/runs`, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.match(head.headers.get('content-security-policy'), /^default-src 'self'/)
})
