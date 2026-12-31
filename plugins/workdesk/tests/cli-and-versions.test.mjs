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

test('an unknown command prints the usage', () => {
  const answered = runWorkdesk(['frobnicate'])

  assert.equal(answered.status, 2)
  assert.match(answered.stderr, /^Usage: workdesk \[namespace\] <command>/)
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

test('a handoff whose next steps are not a checklist is rejected', () => {
  const rejected = save('handoff', VALID_HANDOFF.replace('- [ ] Tell the team.', '2. Tell the team.'))

  assert.equal(rejected.status, 1)
  assert.match(rejected.stderr, /^- ## Next steps must be a checklist/m)
  assert.ok(!existsSync(sandbox.handoffsDir), 'nothing was saved')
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

test('kinds prints handoff and every kind that has a folder', () => {
  save('plan', VALID_PLAN)
  mkdirSync(join(sandbox.storeDir, 'release-notes'))

  assert.equal(runWorkdesk(['kinds']).stdout, 'handoff\nplan\nrelease-notes\n')
})

test('help prints every command grouped by namespace and version prints the version of the plugin', () => {
  for (const spelling of ['help', '--help', '-h']) {
    const helped = runWorkdesk([spelling])

    assert.equal(helped.status, 0)
    assert.match(helped.stdout, /^Usage: workdesk \[namespace\] <command>/)
    for (const commandName of COMMAND_NAMES) {
      assert.match(helped.stdout, new RegExp(`^  ${commandName}\\b`, 'm'))
    }
  }
  for (const spelling of ['version', '--version']) {
    assert.equal(runWorkdesk([spelling]).stdout, `${PLUGIN_VERSION}\n`)
  }
  // Namespace routing works identically to flat aliases
  assert.equal(runWorkdesk(['app', 'version']).stdout, `${PLUGIN_VERSION}\n`)
  assert.equal(runWorkdesk(['dev', 'kinds']).stdout, runWorkdesk(['kinds']).stdout)
  assert.match(runWorkdesk(['ai']).stdout, /^Usage: workdesk ai <command>/)
  assert.match(runWorkdesk(['doc']).stdout, /^Usage: workdesk doc <command>/)
  assert.equal(runWorkdesk(['ai', 'no-such-cmd']).status, 2)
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

test('the zsh completions are a completion function for the command that zsh can read', { skip: !hasShell('zsh') }, () => {
  const completionsFile = printCompletions('zsh')
  const script = readFileSync(completionsFile, 'utf8')

  assert.match(script, /^#compdef workdesk\n/)
  assert.equal(spawnSync('zsh', ['-n', completionsFile]).status, 0)
  for (const commandName of [...COMMAND_NAMES, 'help', 'version']) {
    assert.ok(script.includes(`'${commandName}:`), `zsh completions describe ${commandName}`)
  }
  assert.ok(script.includes('browser_commands=('))
  assert.ok(script.includes("'allow:"))
  assert.ok(script.includes('browser_allow_commands=('))
})

test('install and update enable shell completions in zshrc/bashrc and uninstall removes only the workdesk block', () => {
  // zsh: adds marked block, preserves user content, idempotent on re-install/update, cleanly stripped on uninstall
  const zshEnv = { ...homeEnv(), SHELL: '/bin/zsh' }
  const zshRc = join(zshEnv.HOME, '.zshrc')
  writeFileSync(zshRc, 'export EDITOR=vim\n')

  const installedZsh = runWorkdesk(['install'], { env: zshEnv })
  assert.equal(installedZsh.status, 0, installedZsh.stderr)
  assert.match(installedZsh.stdout, /Enabled zsh completions in/)
  const afterFirst = readFileSync(zshRc, 'utf8')
  assert.match(afterFirst, /^export EDITOR=vim\n/)
  assert.match(afterFirst, /# >>> workdesk completions >>>/)
  assert.match(afterFirst, /unfunction _workdesk/)
  assert.match(afterFirst, /autoload -Uz _workdesk && compdef _workdesk workdesk/)
  assert.match(afterFirst, /# <<< workdesk completions <<</)

  const installedZshAgain = runWorkdesk(['install'], { env: zshEnv })
  assert.equal(installedZshAgain.status, 0, installedZshAgain.stderr)
  assert.doesNotMatch(installedZshAgain.stdout, /Enabled zsh completions/)
  assert.equal(readFileSync(zshRc, 'utf8'), afterFirst)

  const uninstalledZsh = runWorkdesk(['uninstall'], { env: zshEnv })
  assert.equal(uninstalledZsh.status, 0, uninstalledZsh.stderr)
  assert.match(uninstalledZsh.stdout, /Removed shell completion lines/)
  assert.equal(readFileSync(zshRc, 'utf8'), 'export EDITOR=vim\n')

  // bash: adds marked block and strips cleanly
  const bashEnv = { ...homeEnv(), SHELL: '/bin/bash' }
  const bashRc = join(bashEnv.HOME, '.bashrc')
  writeFileSync(bashRc, 'export PAGER=less\n')

  const installedBash = runWorkdesk(['install'], { env: bashEnv })
  assert.equal(installedBash.status, 0, installedBash.stderr)
  assert.match(installedBash.stdout, /Enabled bash completions in/)
  const bashAfter = readFileSync(bashRc, 'utf8')
  assert.match(bashAfter, /bash-completion\/completions\/workdesk/)

  const uninstalledBash = runWorkdesk(['uninstall'], { env: bashEnv })
  assert.equal(uninstalledBash.status, 0, uninstalledBash.stderr)
  assert.equal(readFileSync(bashRc, 'utf8'), 'export PAGER=less\n')

  // update refreshes completions and wires zshrc when upgrading from an older install
  const claude = fakeCommand('claude')
  const upgradeHome = homeEnv()
  const upgradeEnv = {
    ...upgradeHome,
    SHELL: '/bin/zsh',
    PATH: `${claude.binDir}:${dirname(process.execPath)}:/usr/bin:/bin`,
  }
  const upgradeRc = join(upgradeEnv.HOME, '.zshrc')
  const installedScript = copyIntoPluginCache(PLUGIN_VERSION)
  runWorkdesk(['install'], { script: installedScript, env: upgradeEnv })
  rmSync(upgradeRc, { force: true })
  rmSync(installedFilesIn(upgradeEnv.HOME).zsh, { force: true })

  const upgraded = runWorkdesk(['update'], { script: installedScript, env: upgradeEnv })
  assert.equal(upgraded.status, 0, upgraded.stderr)
  assert.ok(existsSync(installedFilesIn(upgradeEnv.HOME).zsh), 'zsh completion file refreshed on update')
  assert.ok(existsSync(upgradeRc), 'zshrc enabled on update')
  assert.match(readFileSync(upgradeRc, 'utf8'), /# >>> workdesk completions >>>/)
})

test('workdesk list prints [done/total] for documents with checklists and omits it when there are none', () => {
  save('plan', VALID_PLAN.replace('- [ ] Add the middleware.', '- [x] Add the middleware.'))
  save('review', VALID_REVIEW)

  const listed = runWorkdesk(['list'])

  assert.equal(listed.status, 0, listed.stderr)
  assert.match(listed.stdout, /^plan {2}\S+ {2}Move sign-in to the gateway {2}\[1\/2\]$/m)
  assert.match(listed.stdout, /^review {2}\S+ {2}Review of #42: Retry failed webhook deliveries$/m)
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

test('hand-editing # Title shows the updated title in list immediately without changing front matter', () => {
  const file = savedFileOf(save('plan', VALID_PLAN))
  writeFileSync(file, readFileSync(file, 'utf8').replace('# Move sign-in to the gateway\n', '# Migrate `acme-api` sign-in\n'))

  const listed = runWorkdesk(['list', 'plan'])
  assert.equal(listed.status, 0, listed.stderr)
  assert.match(listed.stdout, / {2}Migrate `acme-api` sign-in {2}\[0\/2\]\n$/)
})

test('workdesk archive archives and restores documents of any kind by kind+id, #ref, or file path and logs changes', async t => {
  const plan = save('plan', VALID_PLAN)
  const planId = idOf(plan)
  const planFile = savedFileOf(plan)
  saveHandoff('acme-api', LATER_HANDOFF_ID, 'Login work, day two')
  const epic = save('epic', VALID_EPIC)
  const epicId = idOf(epic)

  // Archive plan by <kind> <id>, verify idempotency and front matter
  const archivedPlan = runWorkdesk(['archive', 'plan', planId])
  assert.equal(archivedPlan.status, 0, archivedPlan.stderr)
  assert.match(archivedPlan.stdout, new RegExp(`^Archived #plan:${planId}\\nFile: `))
  const afterFirstArchive = readFileSync(planFile, 'utf8')
  assert.match(afterFirstArchive, /^archived: \d{4}-\d{2}-\d{2}T\S+$/m)
  assert.equal(runWorkdesk(['list', 'plan']).stdout.trim(), 'No documents saved for acme-api.')
  assert.match(runWorkdesk(['list', 'plan', '--history']).stdout, /\(archived\)/)

  const archivedAgain = runWorkdesk(['archive', 'plan', planId])
  assert.equal(archivedAgain.status, 0, archivedAgain.stderr)
  assert.match(archivedAgain.stdout, new RegExp(`^Already archived: #plan:${planId}\\n`))
  assert.equal(readFileSync(planFile, 'utf8'), afterFirstArchive, 'archiving twice preserves original timestamp')

  // Restore plan by file path, then verify idempotent restore
  const restoredPlan = runWorkdesk(['archive', '--restore', planFile])
  assert.equal(restoredPlan.status, 0, restoredPlan.stderr)
  assert.match(restoredPlan.stdout, new RegExp(`^Restored #plan:${planId}\\n`))
  assert.doesNotMatch(readFileSync(planFile, 'utf8'), /^archived:/m)
  assert.match(runWorkdesk(['list', 'plan']).stdout, new RegExp(planId))

  const restoredAgain = runWorkdesk(['archive', '--restore', `#plan:${planId}`])
  assert.equal(restoredAgain.status, 0, restoredAgain.stderr)
  assert.match(restoredAgain.stdout, new RegExp(`^Already active: #plan:${planId}\\n`))

  // Archive handoff by #kind:id reference and epic by partial id
  const archivedHandoff = runWorkdesk(['archive', `#handoff:${LATER_HANDOFF_ID}`])
  assert.equal(archivedHandoff.status, 0, archivedHandoff.stderr)
  assert.match(archivedHandoff.stdout, new RegExp(`^Archived #handoff:${LATER_HANDOFF_ID}\\n`))

  const archivedEpic = runWorkdesk(['archive', 'epic', epicId.slice(-10)])
  assert.equal(archivedEpic.status, 0, archivedEpic.stderr)
  assert.match(archivedEpic.stdout, new RegExp(`^Archived #epic:${epicId}\\n`))

  // Verify web app API change log recorded both Archived and Restored on the plan
  const baseUrl = await startServer(t)
  const docResponse = await fetch(`${baseUrl}/api/doc/plan/acme-api/${planId}`)
  assert.equal(docResponse.status, 200)
  const docJson = await docResponse.json()
  const changes = docJson.changeLog.flatMap(entry => entry.changes)
  assert.ok(changes.includes('Archived'), `expected Archived in changeLog: ${JSON.stringify(changes)}`)
  assert.ok(changes.includes('Restored'), `expected Restored in changeLog: ${JSON.stringify(changes)}`)

  // Error handling for bad usage, unknown kind, missing doc, and non-Workdesk file
  assert.equal(runWorkdesk(['archive']).status, 2)
  assert.equal(runWorkdesk(['archive', 'plan']).status, 2)
  assert.equal(runWorkdesk(['archive', 'bogus', '123']).status, 2)
  assert.equal(runWorkdesk(['archive', 'plan', 'does-not-exist']).status, 1)
  const unrelatedFile = join(sandbox.dir, 'notes.md')
  writeFileSync(unrelatedFile, '# Notes\n')
  assert.equal(runWorkdesk(['archive', unrelatedFile]).status, 1)
  assert.equal(runWorkdesk(['archive', join(sandbox.dir, 'missing.md')]).status, 1)
})

test('workdesk archive partial id narrows to active doc when archiving and archived doc when restoring', () => {
  saveHandoff('acme-api', EARLIER_HANDOFF_ID, 'Login work')
  saveHandoff('acme-api', LATER_HANDOFF_ID, 'Login work, day two', EARLIER_HANDOFF_ID)

  // Both ids contain "login-work", but only LATER_HANDOFF_ID is active
  const archived = runWorkdesk(['archive', 'handoff', 'login-work'])
  assert.equal(archived.status, 0, archived.stderr)
  assert.match(archived.stdout, new RegExp(`^Archived #handoff:${LATER_HANDOFF_ID}\\n`))

  // Now only LATER_HANDOFF_ID is archived, so --restore with partial id finds it cleanly
  const restored = runWorkdesk(['archive', '--restore', 'handoff', 'login-work'])
  assert.equal(restored.status, 0, restored.stderr)
  assert.match(restored.stdout, new RegExp(`^Restored #handoff:${LATER_HANDOFF_ID}\\n`))
})
