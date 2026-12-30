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
  assert.ok(!buildSkill.includes('workdesk:step-recovery'), 'Sonnet code editing is removed')
  assert.ok(buildSkill.includes('never delegate code edits to Sonnet'), 'blocked steps escalate straight to Opus')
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
  assert.ok(planSkill.includes('Never append a chat-only `New risk:` line'), 'plan amendments keep risks inside the plan')
  assert.ok(planSkill.includes('Grade every `Anchor:`, `Test:`, and `Gap/Guess:` line'), 'warm Opus grades Haiku Teach-Back')
  assert.ok(buildSkill.includes('`workdesk:plan-updater`'), 'stuck routine steps escalate to Opus plan-updater')
  assert.ok(buildSkill.includes('Result: needs-user'), 'user-only goal/scope changes stop for /workdesk:plan')
  assert.ok(buildSkill.includes('workdesk stuck-packet'), 'build assembles a stuck-packet before escalating to Opus')
  assert.ok(buildSkill.includes('**1 per cold build run**'), 'cold builds cap unplanned hard-step escalations at 1')
  assert.match(reader, /^name: plan-reader$/m)
  assert.match(reader, /^model: haiku$/m)
  assert.match(reader, /^maxTurns: 16$/m)
  assert.match(reader, /^disallowedTools: Agent, Edit, Write, NotebookEdit$/m)
  assert.ok(reader.includes('`workdesk show plan <id>`'))
  assert.ok(reader.includes('Step <N> Anchor:') && reader.includes('Step <N> Test:') && reader.includes('Step <N> Gap/Guess:'))
})

test('the plan delegates broad single-repo and cross-checkout discovery to Haiku scout and keeps decisions and checks in the planning session', () => {
  const planSkill = readFileSync(SKILL_FILES.plan, 'utf8')
  const scout = readFileSync(join(PLUGIN_DIR, 'agents', 'plan-scout.md'), 'utf8')
  const discovery = planSkill.split('### Broad discovery with Haiku scout')[1].split('\nThen go through')[0]

  assert.ok(discovery.includes('multiple files, modules, or explicitly identified local checkouts'))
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
  assert.ok(agent.includes('`workdesk stuck-packet`'), 'hard-step reads a supplied stuck-packet first')
  assert.ok(agent.includes('**Plan fix:**'), 'hard-step can report exact plan replacement wording')
  assert.ok(agent.includes('Never change the plan'))
})

test('the plan-updater subagent runs on Opus, stays read-only on repo code, records build lessons first, and checks the plan', () => {
  const agent = readFileSync(join(PLUGIN_DIR, 'agents', 'plan-updater.md'), 'utf8')

  assert.match(agent, /^name: plan-updater$/m)
  assert.match(agent, /^model: opus$/m)
  assert.match(agent, /^effort: medium$/m)
  assert.match(agent, /^maxTurns: 20$/m)
  assert.match(agent, /^disallowedTools: Agent$/m)
  assert.ok(agent.includes('workdesk stuck-packet'), 'reads supplied stuck-packet')
  assert.ok(agent.includes('Record the build lesson BEFORE editing the plan'), 'records build lesson before editing')
  assert.ok(agent.includes('workdesk build-lessons record'), 'uses build-lessons CLI')
  assert.ok(agent.includes('workdesk check'), 'validates edited plan with workdesk check')
  assert.ok(agent.includes('needs-user'), 'stops with needs-user when Goal/Scope or user trade-off must change')
})

test('step-recovery is removed and Sonnet remains read-only for independent verification', () => {
  const verifier = readFileSync(join(PLUGIN_DIR, 'agents', 'build-verifier.md'), 'utf8')
  const focused = readFileSync(join(PLUGIN_DIR, 'agents', 'focused-verifier.md'), 'utf8')

  assert.equal(existsSync(join(PLUGIN_DIR, 'agents', 'step-recovery.md')), false, 'step-recovery agent is deleted')
  for (const agent of [verifier, focused]) assert.match(agent, /^model: sonnet$/m)
  assert.match(verifier, /^disallowedTools: Agent, Edit, Write, NotebookEdit$/m)
  assert.match(focused, /^tools: Read$/m, 'the focused verifier cannot execute tests or edit code')
  assert.match(focused, /^effort: low$/m, 'the focused verifier uses the benchmark effort setting')
  assert.match(focused, /^maxTurns: 2$/m, 'the focused verifier reads once and reports')
  assert.ok(focused.includes('Read that entire file once'))
  assert.ok(verifier.includes('Run each selected step') || verifier.includes('every single command'))
  assert.ok(verifier.includes('100% of `## Checks`'))
  assert.ok(verifier.includes('one line per required check (`1..N`)'))
  assert.ok(verifier.includes('Do not record verification yourself'))
  assert.ok(verifier.includes('Use `pass` only when all required checks for the scope passed'))
  assert.ok(verifier.includes('Passing shell checks alone never establish `pass`'))
  assert.ok(verifier.includes('git status --short --untracked-files=all'))
  assert.ok(verifier.includes('git diff <baseline> -- <paths>'))
  assert.ok(verifier.includes('Read real code, tests, and direct callers'))
  assert.ok(verifier.includes('**Code & tests reviewed:**'))
  assert.ok(verifier.includes('**Screenshots / UI:**'))
  assert.ok(verifier.includes('`Image:`'))
  assert.ok(focused.includes('Required tests passing does not establish correctness by itself'))
  assert.ok(focused.includes('every command and expected result under `## Checks`'))
  assert.ok(focused.includes('Return PASS only when every requirement and check is established'))
  assert.ok(focused.includes('return NEEDS_CONTEXT and name the exact evidence missing'))
})

test('the redesign skill and ui-critic agent enforce browser baselines, anti-slop craft, and read-only Sonnet visual review', () => {
  const skill = readFileSync(join(PLUGIN_DIR, 'skills', 'redesign', 'SKILL.md'), 'utf8')
  const critic = readFileSync(join(PLUGIN_DIR, 'agents', 'ui-critic.md'), 'utf8')

  assert.match(skill, /^name: redesign$/m)
  assert.match(skill, /^disable-model-invocation: true$/m)
  assert.ok(skill.includes('workdesk browser verify'))
  assert.ok(skill.includes('1280x800') && skill.includes('390x844'))
  assert.ok(skill.includes('Anti-Slop'))
  assert.ok(skill.includes('Design Contract'))
  assert.ok(skill.includes('workdesk:ui-critic'))
  assert.ok(skill.includes('/workdesk:plan'))

  assert.match(critic, /^name: ui-critic$/m)
  assert.match(critic, /^model: sonnet$/m)
  assert.match(critic, /^effort: low$/m)
  assert.match(critic, /^maxTurns: 3$/m)
  assert.match(critic, /^tools: Read$/m)
  assert.match(critic, /^omitClaudeMd: true$/m)
  assert.ok(critic.includes('SHIP') && critic.includes('POLISH') && critic.includes('REWORK'))
  assert.ok(critic.includes('Anti-Slop'))
})

test('the build skill keeps focused reviews bound to the plan revision, evidence and implementation', () => {
  const skill = readFileSync(join(PLUGIN_DIR, 'skills', 'build', 'SKILL.md'), 'utf8')
  const pickupHaikuSkill = readFileSync(join(PLUGIN_DIR, 'skills', 'pickup-haiku', 'SKILL.md'), 'utf8')

  assert.ok(skill.includes('### Focused review (the default)'))
  assert.ok(skill.includes('`full review` asks for the full Sonnet review'))
  assert.ok(skill.includes("plan's original `commit:` baseline"))
  assert.ok(skill.includes('a partial build, unrelated changes, a missing or different baseline'))
  assert.ok(skill.includes('**before the first step**, using a separate Bash call'))
  assert.ok(skill.includes('mktemp "<the directory>/check-1.XXXXXX"'))
  assert.ok(skill.includes('its own Bash exit code and absolute log path'))
  assert.ok(skill.includes('Do not pipe the check into `tail`'))
  assert.ok(skill.includes('5. When `Done when:` passes:'))
  assert.ok(skill.includes('workdesk tick "<the plan\'s file>" <step-number>'))
  assert.ok(skill.includes('workdesk build-packet "<the plan\'s file>" --revision <revision> --baseline <starting commit> --fingerprint'))
  assert.ok(skill.includes('tick/fix the plan and refresh `Revision:` first instead of falling back to full review'))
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
  assert.ok(skill.includes('**In BOTH Focused review and Full review, run EVERY required check command against the final state'))
  assert.ok(skill.includes('**complete numbered `Required checks` list from `workdesk check`**'))
  assert.ok(skill.includes('**1-to-1 coverage of every required check**'))
  assert.ok(skill.includes('**reason for full review**'))
  assert.ok(skill.includes('**changed and untracked file list**'))
  assert.ok(skill.includes('**earlier red-check log paths**'))
  assert.ok(skill.includes('`Image:` screenshot paths'))
  assert.ok(skill.includes('Code & tests reviewed'))
  assert.ok(skill.includes('thin check-only `pass`'))
  assert.ok(skill.includes('### Completion gate (whole-plan builds)'))
  assert.ok(skill.includes('If the tool reports a different or unavailable model or the verdict is invalid, verification stays pending'))
  assert.ok(skill.includes('Only after the whole plan passes the independent review'))
  assert.ok(pickupHaikuSkill.includes('workdesk tick "<the handoff\'s file>" <item-number>'))
  assert.ok(pickupHaikuSkill.includes('changed and untracked file list'))
  assert.ok(pickupHaikuSkill.includes('`Image:` screenshot paths'))
  assert.ok(pickupHaikuSkill.includes('Code & tests reviewed'))
})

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
  assert.ok(handoffSkill.includes('workdesk list handoff'))
  assert.ok(handoffSkill.includes('- **Progress:**'))
  assert.ok(handoffSkill.includes('Needs Opus:'))
  assert.ok(handoffSkill.includes('Never move the goalposts'))
  assert.ok(handoffSkill.includes('write `None.` under `## Next steps`'))
  assert.ok(pickupSkill.includes('- **Picture.**'))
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

test('the pickup and build skills ask before they work from an archived document', () => {
  for (const skillFile of [PICKUP_SKILL_FILE, join(PLUGIN_DIR, 'skills', 'build', 'SKILL.md')]) {
    assert.match(readFileSync(skillFile, 'utf8'), /line `Archived:`[^\n]*ask/)
  }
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
  assert.ok(planSkill.includes('From a handoff (`#handoff:<id>`)'), 'plan skill supports bridging from a handoff')
  assert.ok(
    readFileSync(PICKUP_SKILL_FILE, 'utf8').includes('/workdesk:plan #handoff:<id>'),
    'pickup skill suggests converting 3+ step non-plan handoffs into a Haiku build plan',
  )

  for (const agentName of ['build-verifier', 'hard-step']) {
    const agent = readFileSync(join(PLUGIN_DIR, 'agents', `${agentName}.md`), 'utf8')
    assert.ok(agent.includes('workdesk browser verify'), `${agentName} mentions workdesk browser verify`)
    assert.ok(agent.includes('external browser'), `${agentName} prefers workdesk browser over external browser tools`)
    assert.doesNotMatch(agent, /agent[-_ ]browser/i, `${agentName} avoids naming a third-party browser CLI`)
  }
})

test('saving a plan citing #handoff:<id> records continued_by pointer and show follows replaced plans', () => {
  const handoffSaved = save('handoff', VALID_HANDOFF)
  assert.equal(handoffSaved.status, 0, handoffSaved.stderr)
  const handoffId = basename(savedFileOf(handoffSaved), '.md')

  const planBody = VALID_PLAN.replace(
    '## Background\n\n',
    `## Background\n\n- Continues #handoff:${handoffId}.\n\n`,
  )
  const planSaved = save('plan', planBody)
  assert.equal(planSaved.status, 0, planSaved.stderr)
  const planId = basename(savedFileOf(planSaved), '.md')

  // Handoff stays active (pointer, not archived) and show prints Continued by:
  const shown = runWorkdesk(['show', 'handoff', handoffId])
  assert.equal(shown.status, 0, shown.stderr)
  assert.match(shown.stdout, new RegExp(`^Continued by: #plan:${planId} \\(run /workdesk:build ${planId}\\)$`, 'm'))
  assert.doesNotMatch(shown.stdout, /^Archived:/m)

  // Simplifying/replacing the plan makes show follow the replacement chain automatically
  const replacedSaved = runWorkdesk(
    ['save', '--no-open', '--replaces', planId, LAYOUT_FILES.plan],
    { input: planBody.replace('Move sign-in to the gateway', 'Move sign-in cleanly') },
  )
  assert.equal(replacedSaved.status, 0, replacedSaved.stderr)
  const newerPlanId = basename(savedFileOf(replacedSaved), '.md')
  assert.notEqual(newerPlanId, planId)

  const shownAfterReplace = runWorkdesk(['show', 'handoff', handoffId])
  assert.equal(shownAfterReplace.status, 0, shownAfterReplace.stderr)
  assert.match(
    shownAfterReplace.stdout,
    new RegExp(`^Continued by: #plan:${newerPlanId} \\(run /workdesk:build ${newerPlanId}\\)$`, 'm'),
  )

  // Replacing the handoff via --replaces preserves its continued_by pointer
  const updatedHandoffSaved = runWorkdesk(
    ['save', '--no-open', '--replaces', handoffId, LAYOUT_FILES.handoff],
    { input: VALID_HANDOFF.replace('Tell the team.', 'Tell the team after build.') },
  )
  assert.equal(updatedHandoffSaved.status, 0, updatedHandoffSaved.stderr)
  const updatedHandoffId = basename(savedFileOf(updatedHandoffSaved), '.md')
  const shownUpdatedHandoff = runWorkdesk(['show', 'handoff', updatedHandoffId])
  assert.equal(shownUpdatedHandoff.status, 0, shownUpdatedHandoff.stderr)
  assert.match(
    shownUpdatedHandoff.stdout,
    new RegExp(`^Continued by: #plan:${newerPlanId} \\(run /workdesk:build ${newerPlanId}\\)$`, 'm'),
  )
})

test('workdesk save and show compute Haiku-ready counts on handoffs and safely report 0/N for legacy items', () => {
  // Legacy handoff without Check: `cmd` reports 0/open (VALID_HANDOFF has 2 open items)
  const legacySaved = save('handoff', VALID_HANDOFF)
  assert.equal(legacySaved.status, 0, legacySaved.stderr)
  assert.match(legacySaved.stdout, /^Haiku-ready: 0\/2$/m)
  const legacyId = basename(savedFileOf(legacySaved), '.md')
  const legacyShown = runWorkdesk(['show', 'handoff', legacyId])
  assert.equal(legacyShown.status, 0, legacyShown.stderr)
  assert.match(legacyShown.stdout, /^Haiku-ready: 0\/2$/m)

  // Mixed handoff counts only open items with backticked path + Check: `cmd` and without Needs Opus:
  const mixedBody = VALID_HANDOFF.replace(
    '- [ ] Tell the team.',
    [
      '- [x] Already finished item in `src/old.ts`. Check: `npm test`',
      '- [ ] Update `src/auth.ts` to validate token expiry. Check: `npm test -- auth`',
      '- [ ] Needs Opus: Investigate race condition in `src/queue.ts`. Check: `npm test -- queue`',
      '- [ ] Add retry helper in `src/retry.ts`.\n  - Check: `npm test -- retry`',
      '- [ ] Upgrade `v1.2` dependency. Check: `npm test -- src/dep.test.mjs`',
      '- [ ] Fix `state.value` mutation. Check: `npm test`',
      '- [ ] Clarify billing policy with product.',
    ].join('\n'),
  )
  const mixedSaved = save('handoff', mixedBody)
  assert.equal(mixedSaved.status, 0, mixedSaved.stderr)
  assert.match(mixedSaved.stdout, /^Haiku-ready: 2\/7$/m)
  const mixedId = basename(savedFileOf(mixedSaved), '.md')
  const mixedShown = runWorkdesk(['show', 'handoff', mixedId])
  assert.equal(mixedShown.status, 0, mixedShown.stderr)
  assert.match(mixedShown.stdout, /^Haiku-ready: 2\/7$/m)
})
