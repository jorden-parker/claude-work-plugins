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

test('save names each folder after the kind in words', () => {
  save('log', VALID_LOG)
  save('ticket', VALID_TICKET)
  save('plan', VALID_PLAN)

  assert.deepEqual(readdirSync(sandbox.storeDir).filter(name => !name.startsWith('.')).sort(), ['Projects'])
  assert.deepEqual(readdirSync(join(sandbox.storeDir, 'Projects', 'acme-api')).sort(), ['Plans', 'Tickets', 'Work Logs'])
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

test('a folder named in words is a kind with an address made from its name', async t => {
  saveUnderWorkdeskFolder('Release Notes', 'acme-api', '2026-03-05-101500-spring-release', 'Spring release')
  const baseUrl = await startServer(t)

  const page = await fetchJson(`${baseUrl}/api/doc/release-notes/acme-api/2026-03-05-101500-spring-release`)

  assert.equal(runWorkdesk(['kinds']).stdout, 'handoff\nrelease-notes\n')
  assert.equal(page.status, 200)
  assert.equal((await fetchJson(`${baseUrl}/api/index`)).body.kinds['release-notes'].pluralLabel, 'Release Notes')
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

test('tidy backticks bare or capitalised hyphenated project names in active titles idempotently', () => {
  const unbacktick = file =>
    writeFileSync(
      file,
      readFileSync(file, 'utf8')
        .replace(/^title: "(.*)"$/m, (_, title) => `title: ${JSON.stringify(title.replace(/`acme-api`/g, 'Acme-api'))}`)
        .replace(/^# (.*)$/m, (_, title) => `# ${title.replace(/`acme-api`/g, 'Acme-api')}`),
    )

  const planFile = savedFileOf(save('plan', VALID_PLAN.replace('# Move sign-in to the gateway', '# Sign-in migration for Acme-api')))
  unbacktick(planFile)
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
  unbacktick(oldPlanFile)
  const oldPlanId = basename(oldPlanFile, '.md')
  const replacementPlanFile = savedFileOf(
    runWorkdesk(['save', '--no-open', '--replaces', oldPlanId, LAYOUT_FILES.plan], {
      input: VALID_PLAN.replace('# Move sign-in to the gateway', '# New Acme-api plan'),
    }),
  )
  unbacktick(replacementPlanFile)
  const archivedPlanFile = savedFileOf(save('plan', VALID_PLAN.replace('# Move sign-in to the gateway', '# Archived Acme-api plan')))
  unbacktick(archivedPlanFile)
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
  const rawTitle = 'Acme-api: share sign-in with Checkout-web, a follow-up to mobile-app and acme-api'
  const file = savedFileOf(
    save('plan', VALID_PLAN.replace('# Move sign-in to the gateway', `# ${rawTitle}`)),
  )
  writeFileSync(
    file,
    readFileSync(file, 'utf8')
      .replace(/^title: .*$/m, `title: ${JSON.stringify(rawTitle)}`)
      .replace(/^# .*$/m, `# ${rawTitle}`),
  )
  const checkoutDir = join(sandbox.dir, 'checkout-web')
  createRepository(checkoutDir)
  runGit(checkoutDir, 'worktree', 'add', '-q', '-b', 'sign-in', join(sandbox.dir, 'sign-in'))
  mkdirSync(join(sandbox.dir, 'follow-up'))
  mkdirSync(join(sandbox.dir, 'mobile-app', '.bare'), { recursive: true })

  const tidied = runWorkdesk(['tidy'], { cwd: tmpdir() })
  assert.equal(tidied.status, 0, tidied.stderr)

  const title = '`acme-api`: share sign-in with `checkout-web`, a follow-up to `mobile-app` and `acme-api`'
  assert.ok(readFileSync(file, 'utf8').includes(`\ntitle: "${title}"\n`))
  assert.ok(readFileSync(file, 'utf8').includes(`\n# ${title}\n`))
})

test('tidy backticks project names in the body of a handoff, and leaves code, links, paths and quotes', () => {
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
  const rawHandoffBody = VALID_HANDOFF.replace(
    '- The build passes.',
    `- Acme-api's build passes, and **checkout-web** calls \`Acme-api\` and acme-api.\n${kept}`,
  )
    .replace('Tell the team.', 'Release checkout-web. Then [open acme-api](https://example.com/acme-api).')
    .replace('- `npm test` runs the checks.', '| Project | State |\n| --- | --- |\n| acme-api | (Checkout-web) |')
  const file = savedFileOf(save('handoff', VALID_HANDOFF))
  const frontMatter = /^---\n[\s\S]*?\n---\n/.exec(readFileSync(file, 'utf8'))[0]
  writeFileSync(file, `${frontMatter}\n${rawHandoffBody}`)
  createRepository(join(sandbox.dir, 'checkout-web'))

  const firstRun = runWorkdesk(['tidy'])
  assert.equal(firstRun.status, 0, firstRun.stderr)

  const text = readFileSync(file, 'utf8')
  assert.ok(text.includes("- `acme-api`'s build passes, and **`checkout-web`** calls `acme-api` and `acme-api`.\n"), text)
  assert.ok(text.includes(kept), text)
  assert.ok(text.includes('2. Release `checkout-web`. Then [open `acme-api`](https://example.com/acme-api).'), text)
  assert.ok(text.includes('| `acme-api` | (`checkout-web`) |'), text)
  assert.match(text, /^project: acme-api$/m)

  assert.equal(runWorkdesk(['tidy']).stdout, 'Every document already follows its layout.\n')
})

test('tidy backticks project names in the body of every kind, but not in values that are copied as they are', () => {
  save('plan', VALID_PLAN)
  const logFile = savedFileOf(save('log', VALID_LOG))
  writeFileSync(logFile, readFileSync(logFile, 'utf8').replace('The reset email', 'In acme-api, the reset email'))
  const ticketFile = savedFileOf(
    save('ticket', VALID_TICKET.replace(/## Labels\n\n[^#]*/, '## Labels\n\n- acme-api\n\n')),
  )
  writeFileSync(ticketFile, readFileSync(ticketFile, 'utf8').replace('Asking for a reset', 'In acme-api, asking for a reset'))

  const tidied = runWorkdesk(['tidy'])
  assert.equal(tidied.status, 0, tidied.stderr)

  assert.match(readFileSync(logFile, 'utf8'), /^In `acme-api`, the reset email/m)
  assert.match(readFileSync(ticketFile, 'utf8'), /^In `acme-api`, asking for a reset/m)
  assert.match(readFileSync(ticketFile, 'utf8'), /^- acme-api$/m)
})

test('tidy keeps a plan verified when it only formats it, and does not verify one that changed since', () => {
  const verifiedFile = savedFileOf(save('plan', VALID_PLAN))
  const changedFile = savedFileOf(save('plan', VALID_PLAN))
  for (const file of [verifiedFile, changedFile]) {
    writeFileSync(file, readFileSync(file, 'utf8').replace('Move the check', 'In acme-api, move the check'))
  }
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
