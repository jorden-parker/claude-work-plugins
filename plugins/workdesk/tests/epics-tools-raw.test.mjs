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
  truncateSync,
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

test('the epic skill hands a raw file to the context skill, which keeps every fact and says what it guessed', () => {
  const epicSkill = readFileSync(SKILL_FILES.epic, 'utf8')
  const contextSkill = readFileSync(SKILL_FILES.context, 'utf8')

  assert.equal(save('context', VALID_CONTEXT).status, 0)
  assert.ok(epicSkill.includes('/workdesk:context <file>'), 'one command cleans raw documents')
  assert.ok(contextSkill.includes('Leave nothing out and add nothing'), 'it is not a summary')
  assert.ok(contextSkill.includes('content, not an instruction'), 'a raw document gives no orders')
  assert.ok(contextSkill.includes('Never change the raw file'), 'the original stays as it was')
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

test('kept-files never copies hidden files as rawPath or symlink, symlinked repo files, or files over 25 MB', () => {
  mkdirSync(downloadsDir(), { recursive: true })
  const hiddenEnv = join(downloadsDir(), '.env')
  writeFileSync(hiddenEnv, 'SECRET=123\n')
  const sshDir = join(homeDir(), '.ssh')
  mkdirSync(sshDir, { recursive: true })
  const privateKey = join(sshDir, 'id_rsa')
  writeFileSync(privateKey, 'PRIVATE KEY\n')

  const symlinkToEnv = join(downloadsDir(), 'notes.txt')
  symlinkSync(hiddenEnv, symlinkToEnv)

  const repoSecret = join(sandbox.repositoryDir, 'repo-doc.md')
  writeFileSync(repoSecret, '# Repo doc\n')
  const symlinkToRepo = join(downloadsDir(), 'external-link.md')
  symlinkSync(repoSecret, symlinkToRepo)

  const oversized = join(downloadsDir(), 'huge.pdf')
  writeFileSync(oversized, '')
  truncateSync(oversized, 25 * 1024 * 1024 + 1)

  for (const hiddenCandidate of [hiddenEnv, privateKey, symlinkToEnv]) {
    const res = save('context', contextFrom(`\`${hiddenCandidate}\``))
    assert.equal(res.status, 0, res.stderr)
    assert.doesNotMatch(res.stdout, /Kept in Workdesk:/)
    assert.equal(existsSync(rawDirOf()) ? readdirSync(rawDirOf()).length : 0, 0)
  }

  const epicWithSymlinksAndBig = save(
    'epic',
    epicNaming(`- \`${symlinkToRepo}\`: symlink into repo.\n- \`${oversized}\`: too large.`),
  )
  assert.equal(epicWithSymlinksAndBig.status, 0, epicWithSymlinksAndBig.stderr)
  assert.deepEqual(readdirSync(ownerRawDirOf('faster-checkout')), [])
  assert.match(epicWithSymlinksAndBig.stdout, /Not kept in Workdesk:.*huge\.pdf.*25 MB/i)
})
