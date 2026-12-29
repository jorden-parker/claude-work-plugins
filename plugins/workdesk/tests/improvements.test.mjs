import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { describeDocument, describeIndex, estimateStepMinutes, searchDocuments } from '../scripts/api.mjs'
import { readChanges, recordChanges } from '../scripts/changes.mjs'
import { collectDay, digestDays } from '../scripts/collectors.mjs'
import {
  invalidateDocumentCache,
  isActive,
  listDocuments,
  readDocument,
  refileDocuments,
  revisionOf,
  setArchived,
  setTaskDone,
  tasksOf,
} from '../scripts/documents.mjs'
import { rawFolderNameOf } from '../scripts/kept-files.mjs'
import { listParked, parkThought, parkingLotPath } from '../scripts/park.mjs'
import { auditSpend, summarizeSpend } from '../scripts/spend.mjs'

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const WORKDESK_SCRIPT = join(PLUGIN_DIR, 'scripts', 'workdesk.mjs')
const LAYOUT_OF = kind => join(PLUGIN_DIR, 'layouts', `${kind}.json`)

let sandbox
let savedEnv

const createSandbox = () => {
  const dir = mkdtempSync(join(tmpdir(), 'workdesk-improvements-'))
  const homeDir = join(dir, 'home')
  const storeDir = join(dir, 'store')
  const handoffsDir = join(dir, 'handoffs')
  const repoDir = join(dir, 'acme-api')
  const claudeConfigDir = join(homeDir, '.claude')

  mkdirSync(homeDir, { recursive: true })
  mkdirSync(storeDir, { recursive: true })
  mkdirSync(handoffsDir, { recursive: true })
  mkdirSync(repoDir, { recursive: true })
  mkdirSync(claudeConfigDir, { recursive: true })

  const env = {
    ...process.env,
    HOME: homeDir,
    CLAUDE_CONFIG_DIR: claudeConfigDir,
    CLAUDE_CONFIG_DIRS: '',
    CLAUDE_WORKDESK_DIR: storeDir,
    CLAUDE_HANDOFFS_DIR: handoffsDir,
    LOCO_HOME: join(homeDir, '.loco'),
    XDG_CONFIG_HOME: join(homeDir, '.config'),
    WORKDESK_BROWSER: 'true',
    WORKDESK_NO_GH: '1',
  }

  return { dir, homeDir, storeDir, handoffsDir, repoDir, claudeConfigDir, env }
}

const runWorkdesk = (args, { input, cwd = sandbox.repoDir, env = sandbox.env } = {}) =>
  spawnSync(process.execPath, [WORKDESK_SCRIPT, ...args], {
    cwd,
    env,
    input,
    encoding: 'utf8',
  })

const findFreePort = () =>
  new Promise((resolve, reject) => {
    const probe = createServer()
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(error => (error ? reject(error) : resolve(port)))
    })
  })

const waitForHealth = async port => {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`)
      if (response.ok) {
        return true
      }
    } catch {
      // retry
    }
    await new Promise(resolve => setTimeout(resolve, 60))
  }
  return false
}

const startServer = async t => {
  const port = await findFreePort()
  const env = { ...sandbox.env, WORKDESK_PORT: String(port) }
  const opened = runWorkdesk(['open'], { env })
  assert.equal(opened.status, 0, opened.stderr)
  assert.equal(await waitForHealth(port), true, 'server became healthy')
  t.after(() => runWorkdesk(['stop'], { env, cwd: tmpdir() }))

  return `http://127.0.0.1:${port}`
}

const writeLayout = (folderName, layout) => {
  const dir = join(sandbox.storeDir, folderName)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'layout.json'), `${JSON.stringify(layout, null, 2)}\n`)
}

const writeDocFile = (folderName, project, id, content) => {
  const dir = join(sandbox.storeDir, folderName, project)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `${id}.md`)
  writeFileSync(path, content)
  return path
}

const PLAN_LAYOUT = JSON.parse(readFileSync(LAYOUT_OF('plan'), 'utf8'))
const GOALS_LAYOUT = JSON.parse(readFileSync(LAYOUT_OF('goals'), 'utf8'))
const DAY_LAYOUT = JSON.parse(readFileSync(LAYOUT_OF('day'), 'utf8'))
const EPIC_LAYOUT = JSON.parse(readFileSync(LAYOUT_OF('epic'), 'utf8'))
const LOG_LAYOUT = JSON.parse(readFileSync(LAYOUT_OF('log'), 'utf8'))

const makePlanDoc = ({
  title = 'Improve search speed',
  project = 'acme-api',
  branch = 'feat/search',
  created = '2026-12-24T09:00:00+0000',
  extraFrontMatter = '',
  goal = 'Make search instant.',
  steps = '- [ ] 1. Build search index (about 20 minutes)\n  - Done when: index builds cleanly.',
  lineEnding = '\n',
} = {}) =>
  [
    '---',
    `title: ${JSON.stringify(title)}`,
    `project: ${project}`,
    `branch: ${branch}`,
    'commit: abc1234',
    `created: ${created}`,
    ...(extraFrontMatter ? [extraFrontMatter] : []),
    '---',
    '',
    `# ${title}`,
    '',
    '## Goal',
    '',
    goal,
    '',
    '## Background',
    '',
    '- Read from `src/search.ts`.',
    '',
    '## Scope',
    '',
    '- In scope: search index.',
    '',
    '## Approach',
    '',
    'Use in-memory lookup.',
    '',
    '## Steps',
    '',
    steps,
    '',
    '## Risks',
    '',
    '- Cache staleness.',
    '',
    '## Checks',
    '',
    '- Run unit tests.',
    '',
    '## Open questions',
    '',
    'None.',
    '',
  ].join(lineEnding)

beforeEach(() => {
  sandbox = createSandbox()
  savedEnv = {
    HOME: process.env.HOME,
    CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR,
    CLAUDE_CONFIG_DIRS: process.env.CLAUDE_CONFIG_DIRS,
    CLAUDE_WORKDESK_DIR: process.env.CLAUDE_WORKDESK_DIR,
    CLAUDE_HANDOFFS_DIR: process.env.CLAUDE_HANDOFFS_DIR,
    LOCO_HOME: process.env.LOCO_HOME,
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    WORKDESK_NO_GH: process.env.WORKDESK_NO_GH,
  }
  process.env.HOME = sandbox.homeDir
  process.env.CLAUDE_CONFIG_DIR = sandbox.claudeConfigDir
  process.env.CLAUDE_CONFIG_DIRS = sandbox.env.CLAUDE_CONFIG_DIRS
  process.env.CLAUDE_WORKDESK_DIR = sandbox.storeDir
  process.env.CLAUDE_HANDOFFS_DIR = sandbox.handoffsDir
  process.env.LOCO_HOME = sandbox.env.LOCO_HOME
  process.env.XDG_CONFIG_HOME = sandbox.env.XDG_CONFIG_HOME
  process.env.WORKDESK_NO_GH = '1'
  invalidateDocumentCache()
})

afterEach(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }
  invalidateDocumentCache()
  rmSync(sandbox.dir, { recursive: true, force: true })
})

test('list --fast skips refiling and change log updates while listing documents', () => {
  writeLayout('Plans', PLAN_LAYOUT)
  writeLayout('Epics', EPIC_LAYOUT)
  writeDocFile('Plans', 'acme-api', '2026-12-24-090000-fast-plan', makePlanDoc())
  const unfiledEpicPath = writeDocFile(
    'Epics',
    'acme-api',
    '2026-12-24-090100-billing-epic',
    [
      '---',
      'title: "Billing Epic"',
      'project: acme-api',
      'branch: main',
      'commit: abc1234',
      'created: 2026-12-24T09:01:00+0000',
      '---',
      '',
      '# Billing Epic',
      '',
      '## Summary',
      '',
      'Billing work.',
      '',
    ].join('\n'),
  )

  const fastList = runWorkdesk(['list', '--fast'])
  assert.equal(fastList.status, 0, fastList.stderr)
  assert.match(fastList.stdout, /2026-12-24-090000-fast-plan/)
  assert.equal(existsSync(unfiledEpicPath), true, '--fast does not refile epics')
  assert.equal(existsSync(join(sandbox.storeDir, '.changes')), false, '--fast does not write .changes')

  const normalList = runWorkdesk(['list'])
  assert.equal(normalList.status, 0, normalList.stderr)
  assert.equal(existsSync(unfiledEpicPath), false, 'normal list refiles epics')
  assert.equal(existsSync(join(sandbox.storeDir, 'Epics', 'Workdesk', '2026-12-24-090100-billing-epic.md')), true)
  assert.equal(existsSync(join(sandbox.storeDir, '.changes')), true, 'normal list writes .changes')

  // Verify completions and help expose --fast and the new commands
  const helpOut = runWorkdesk(['help']).stdout
  for (const cmd of ['park', 'collect-day', 'digest-days', 'spend']) {
    assert.match(helpOut, new RegExp(`^  ${cmd}\\b`, 'm'))
  }
  assert.match(runWorkdesk(['completions', 'bash']).stdout, /--fast/)
  assert.match(runWorkdesk(['completions', 'zsh']).stdout, /--fast/)
  assert.match(runWorkdesk(['completions', 'fish']).stdout, /-l fast/)
})

test('readDocument caches unchanged files and invalidates on edit or deletion', () => {
  writeLayout('Plans', PLAN_LAYOUT)
  const id = '2026-12-24-091000-cache-test'
  const filePath = writeDocFile('Plans', 'acme-api', id, makePlanDoc({ title: 'Cache v1' }))

  const first = readDocument('plan', 'acme-api', id)
  const second = readDocument('plan', 'acme-api', id)
  assert.equal(first, second, 'second read returns exact cached object when unchanged')
  assert.equal(first.title, 'Cache v1')

  // Same-size edit ("Cache v1" -> "Cache v2")
  const editedContent = readFileSync(filePath, 'utf8').replaceAll('Cache v1', 'Cache v2')
  const future = new Date(Date.now() + 2000)
  writeFileSync(filePath, editedContent)
  utimesSync(filePath, future, future)

  const third = readDocument('plan', 'acme-api', id)
  assert.notEqual(third, first, 'cache invalidates on file change')
  assert.equal(third.title, 'Cache v2')

  rmSync(filePath)
  assert.equal(readDocument('plan', 'acme-api', id), undefined, 'cache invalidates on delete')
})

test('findBacklinks preserves active-only and unique cross-project semantics', () => {
  writeLayout('Plans', PLAN_LAYOUT)
  const targetId = '2026-12-24-092000-target-plan'
  const sameProjId = '2026-12-24-092100-same-project'
  const otherProjId = '2026-12-24-092200-other-project'
  const archivedId = '2026-12-24-092300-archived-linker'

  writeDocFile('Plans', 'acme-api', targetId, makePlanDoc({ title: 'Target Plan' }))
  writeDocFile(
    'Plans',
    'acme-api',
    sameProjId,
    makePlanDoc({ title: 'Same Project Linker', goal: `Depends on #plan:${targetId}.` }),
  )
  writeDocFile(
    'Plans',
    'billing',
    otherProjId,
    makePlanDoc({ project: 'billing', title: 'Other Project Linker', goal: `Links to #plan:${targetId}.` }),
  )
  writeDocFile(
    'Plans',
    'acme-api',
    archivedId,
    makePlanDoc({
      title: 'Archived Linker',
      extraFrontMatter: 'archived: 2026-12-24T10:00:00+0000',
      goal: `Old link to #plan:${targetId}.`,
    }),
  )

  const described = describeDocument(readDocument('plan', 'acme-api', targetId))
  assert.deepEqual(
    described.backlinks.map(b => `${b.project}/${b.id}`).sort(),
    [`acme-api/${sameProjId}`, `billing/${otherProjId}`].sort(),
  )

  // If a second project also has the same targetId, cross-project ref from a third project becomes ambiguous
  writeDocFile('Plans', 'payments', targetId, makePlanDoc({ project: 'payments', title: 'Duplicate ID Plan' }))
  const describedAfterDup = describeDocument(readDocument('plan', 'acme-api', targetId))
  assert.deepEqual(
    describedAfterDup.backlinks.map(b => `${b.project}/${b.id}`),
    [`acme-api/${sameProjId}`],
    'ambiguous cross-project id is not attributed as a backlink',
  )
})

test('setTaskDone toggles tasks accurately in CRLF files without offset drift', () => {
  writeLayout('Plans', PLAN_LAYOUT)
  const id = '2026-12-24-093000-crlf-plan'
  const steps = [
    '- [ ] 1. First CRLF step (about 10 minutes)',
    '  - Done when: step one works.',
    '- [ ] 2. Second CRLF step (about 15 minutes)',
    '  - Done when: step two works.',
  ].join('\r\n')
  const filePath = writeDocFile('Plans', 'acme-api', id, makePlanDoc({ title: 'CRLF Plan', steps, lineEnding: '\r\n' }))

  assert.ok(readFileSync(filePath, 'utf8').includes('\r\n'), 'file uses CRLF')

  // Section 4 is "## Steps" (0: Goal, 1: Background, 2: Scope, 3: Approach, 4: Steps)
  const ticked = setTaskDone('plan', 'acme-api', id, { sectionNumber: 4, taskNumber: 0, isDone: true })
  assert.ok(ticked, 'first task ticked')
  const rawAfterTick = readFileSync(filePath, 'utf8')
  assert.match(rawAfterTick, /- \[x\] 1\. First CRLF step/)
  assert.match(rawAfterTick, /- \[ \] 2\. Second CRLF step/)
  assert.ok(rawAfterTick.includes('\r\n'), 'CRLF preserved')

  const tickedSecond = setTaskDone('plan', 'acme-api', id, { sectionNumber: 4, taskNumber: 1, isDone: true })
  assert.ok(tickedSecond, 'second task ticked')
  assert.match(readFileSync(filePath, 'utf8'), /- \[x\] 2\. Second CRLF step/)

  const unticked = setTaskDone('plan', 'acme-api', id, { sectionNumber: 4, taskNumber: 0, isDone: false })
  assert.ok(unticked, 'first task unticked')
  assert.match(readFileSync(filePath, 'utf8'), /- \[ \] 1\. First CRLF step/)
})

test('describeIndex enriches documents with updatedAt, nextStep, minutesLeft, and hasUnestimatedSteps', () => {
  // Unit check time-estimate parser edge cases
  assert.equal(estimateStepMinutes('Write migration (about 15 minutes)'), 15)
  assert.equal(estimateStepMinutes('Refactor auth (~2 h)'), 120)
  assert.equal(estimateStepMinutes('Write tests (20 to 30 min)'), 30)
  assert.equal(estimateStepMinutes('Migrate schema - half a day'), 240)
  assert.equal(estimateStepMinutes('Update docs: 20 min'), 20)
  assert.equal(estimateStepMinutes('Configure Redis TTL (about 24 hours)'), undefined)
  assert.equal(estimateStepMinutes('Set request timeout (30 seconds)'), undefined)
  assert.equal(estimateStepMinutes('Set TTL (about 24 hours) (about 15 min)'), 15)

  writeLayout('Plans', PLAN_LAYOUT)
  const blockedId = '2026-12-24-094000-plan-with-deps'
  const allEstimatedId = '2026-12-24-094100-all-estimated'
  const doneId = '2026-12-24-094200-all-done'

  writeDocFile(
    'Plans',
    'acme-api',
    blockedId,
    makePlanDoc({
      title: 'Blocked Step Plan',
      steps: [
        '- [ ] 1. **Wait on step 2** (about 15 minutes)',
        '  - Depends on: step 2',
        '- [ ] 2. **Run migration** with `TTL (about 24 hours)` (~2 h)',
        '- [ ] 3. Set request timeout (30 seconds)',
        '- [x] 4. Already finished (about 45 minutes)',
      ].join('\n'),
    }),
  )

  writeDocFile(
    'Plans',
    'acme-api',
    allEstimatedId,
    makePlanDoc({
      title: 'All Estimated Plan',
      steps: [
        '- [ ] 1. Write parser: 20 min',
        '- [ ] 2. Ship release - half a day',
      ].join('\n'),
    }),
  )

  writeDocFile(
    'Plans',
    'acme-api',
    doneId,
    makePlanDoc({
      title: 'Done Plan',
      steps: '- [x] 1. Finished everything (about 30 minutes)',
    }),
  )

  const index = describeIndex()
  const blockedDoc = index.documents.find(d => d.id === blockedId)
  assert.ok(blockedDoc.updatedAt && !Number.isNaN(Date.parse(blockedDoc.updatedAt)), 'has valid ISO updatedAt')
  assert.deepEqual(blockedDoc.nextStep, {
    number: 2,
    text: 'Run migration with `TTL (about 24 hours)`',
  })
  // Step 1 (15) + Step 2 (120) = 135; Step 3 has no valid estimate (30 seconds ignored) -> hasUnestimatedSteps: true
  assert.equal(blockedDoc.minutesLeft, 135)
  assert.equal(blockedDoc.hasUnestimatedSteps, true)

  const allEstDoc = index.documents.find(d => d.id === allEstimatedId)
  assert.equal(allEstDoc.minutesLeft, 260)
  assert.equal(Object.hasOwn(allEstDoc, 'hasUnestimatedSteps'), false)
  assert.deepEqual(allEstDoc.nextStep, { number: 1, text: 'Write parser: 20 min' })

  const doneDoc = index.documents.find(d => d.id === doneId)
  assert.equal(Object.hasOwn(doneDoc, 'nextStep'), false)
  assert.equal(Object.hasOwn(doneDoc, 'minutesLeft'), false)
  assert.equal(Object.hasOwn(doneDoc, 'hasUnestimatedSteps'), false)
})

test('searchDocuments and GET /api/search match bodies and metadata with snippets and archive filter', async t => {
  writeLayout('Plans', PLAN_LAYOUT)
  const activeId = '2026-12-24-095000-active-search'
  const archivedId = '2026-12-24-095100-archived-search'
  const oldId = '2026-12-24-094900-old-version'
  const newId = '2026-12-24-095200-new-version'

  writeDocFile(
    'Plans',
    'acme-api',
    activeId,
    makePlanDoc({
      title: 'Token Bucket Limiter',
      branch: 'feat/rate-limit',
      goal: 'Protect the checkout endpoint with a distributed Redis token bucket limiter against burst traffic.',
    }),
  )
  writeDocFile(
    'Plans',
    'acme-api',
    archivedId,
    makePlanDoc({
      title: 'Archived Redis Work',
      extraFrontMatter: 'archived: 2026-12-24T11:00:00+0000',
      goal: 'Old Redis token bucket experiment.',
    }),
  )
  writeDocFile('Plans', 'acme-api', oldId, makePlanDoc({ title: 'Old Redis Draft', goal: 'Superseded Redis idea.' }))
  writeDocFile(
    'Plans',
    'acme-api',
    newId,
    makePlanDoc({ title: 'New Draft', extraFrontMatter: `replaces: ${oldId}`, goal: 'No cache mention here.' }),
  )

  assert.deepEqual(searchDocuments('   '), { query: '', results: [] })

  const activeOnly = searchDocuments('REDIS')
  assert.equal(activeOnly.query, 'REDIS')
  assert.equal(activeOnly.results.length, 1)
  assert.equal(activeOnly.results[0].id, activeId)
  assert.match(activeOnly.results[0].snippet, /Redis token bucket/i)
  assert.ok(activeOnly.results[0].snippet.length <= 125)

  const withArchived = searchDocuments('redis', { includeArchived: true })
  assert.deepEqual(
    withArchived.results.map(r => r.id),
    [archivedId, activeId],
    'includes archived when requested, still excludes replaced',
  )

  // Branch match
  assert.equal(searchDocuments('feat/rate-limit').results[0]?.id, activeId)

  // HTTP endpoint check
  const baseUrl = await startServer(t)
  const resp = await fetch(`${baseUrl}/api/search?q=redis&archived=false`)
  assert.equal(resp.status, 200)
  const payload = await resp.json()
  assert.equal(payload.results.length, 1)
  assert.equal(payload.results[0].id, activeId)

  const respArchived = await fetch(`${baseUrl}/api/search?q=redis&archived=true`)
  const payloadArchived = await respArchived.json()
  assert.equal(payloadArchived.results.length, 2)
})

test('workdesk park CLI and POST /api/park store thoughts securely in Parking Lot', async t => {
  // Empty listing initially
  const emptyList = runWorkdesk(['park', '--list'])
  assert.equal(emptyList.status, 0, emptyList.stderr)
  assert.equal(emptyList.stdout, 'Parking lot is empty.\n')

  // Park via CLI with default project
  const parkedCli = runWorkdesk(['park', 'Check', 'flaky', 'billing', 'webhook'])
  assert.equal(parkedCli.status, 0, parkedCli.stderr)
  assert.match(parkedCli.stdout, /^Parked: \d{4}-\d{2}-\d{2} \d{2}:\d{2} Check flaky billing webhook \(acme-api\)\nFile: /)
  assert.equal(existsSync(join(sandbox.storeDir, 'Parking Lot', 'layout.json')), true)
  assert.equal(existsSync(parkingLotPath()), true)
  assert.equal(existsSync(join(sandbox.storeDir, '.changes', 'parking-lot', 'Workdesk', 'parking-lot.json')), true)

  // Park via CLI with --no-project
  const parkedNoProj = runWorkdesk(['park', '--no-project', 'Buy standing desk mat'])
  assert.equal(parkedNoProj.status, 0, parkedNoProj.stderr)
  assert.match(parkedNoProj.stdout, /Buy standing desk mat\n/)
  assert.doesNotMatch(parkedNoProj.stdout, /\(acme-api\)/)

  // List parked items
  const listed = runWorkdesk(['park'])
  assert.equal(listed.status, 0)
  assert.match(listed.stdout, /Check flaky billing webhook/)
  assert.match(listed.stdout, /Buy standing desk mat/)

  // Replace "None." when parking lot was cleared
  writeFileSync(
    parkingLotPath(),
    readFileSync(parkingLotPath(), 'utf8').replace(/## Items[\s\S]*$/, '## Items\n\nNone.\n'),
  )
  invalidateDocumentCache(parkingLotPath())
  parkThought('Fresh thought after None', { project: 'ops' })
  const rawLot = readFileSync(parkingLotPath(), 'utf8')
  assert.doesNotMatch(rawLot, /^None\.$/m)
  assert.match(rawLot, /- \[ \] \d{4}-\d{2}-\d{2} \d{2}:\d{2} Fresh thought after None \(ops\)/)
  assert.equal(listParked().length, 1)

  // HTTP POST /api/park + security checks
  const baseUrl = await startServer(t)

  // Missing Origin -> 403
  assert.equal(
    (
      await fetch(`${baseUrl}/api/park`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'No origin' }),
      })
    ).status,
    403,
  )

  // Wrong Origin -> 403
  assert.equal(
    (
      await fetch(`${baseUrl}/api/park`, {
        method: 'POST',
        headers: { Origin: 'http://evil.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Bad origin' }),
      })
    ).status,
    403,
  )

  // Wrong Content-Type -> 415
  assert.equal(
    (
      await fetch(`${baseUrl}/api/park`, {
        method: 'POST',
        headers: { Origin: baseUrl, 'Content-Type': 'text/plain' },
        body: 'plain',
      })
    ).status,
    415,
  )

  // Empty text -> 400
  assert.equal(
    (
      await fetch(`${baseUrl}/api/park`, {
        method: 'POST',
        headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: '   ' }),
      })
    ).status,
    400,
  )

  // Text > 500 chars -> 400
  assert.equal(
    (
      await fetch(`${baseUrl}/api/park`, {
        method: 'POST',
        headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'a'.repeat(501) }),
      })
    ).status,
    400,
  )

  // Body > 1024 bytes -> 413
  assert.equal(
    (
      await fetch(`${baseUrl}/api/park`, {
        method: 'POST',
        headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'x'.repeat(1100) }),
      })
    ).status,
    413,
  )

  // POST to another route -> 405
  assert.equal((await fetch(`${baseUrl}/api/index`, { method: 'POST' })).status, 405)

  // Valid POST /api/park -> 200
  const okResp = await fetch(`${baseUrl}/api/park`, {
    method: 'POST',
    headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Add dark mode toggle shortcut', project: 'web-ui' }),
  })
  assert.equal(okResp.status, 200)
  const okJson = await okResp.json()
  assert.equal(okJson.kind, 'parking-lot')
  assert.equal(okJson.project, 'Workdesk')
  assert.equal(okJson.id, 'parking-lot')
  assert.match(okJson.item, /Add dark mode toggle shortcut \(web-ui\)$/)
})

test('workdesk collect-day and digest-days gather deterministic day evidence and weekday gaps', () => {
  writeLayout('Goals', GOALS_LAYOUT)
  writeLayout('Day Records', DAY_LAYOUT)
  writeLayout('Work Logs', LOG_LAYOUT)

  // Init a git repo with a commit on 2026-12-22
  const gitEnv = {
    ...sandbox.env,
    GIT_AUTHOR_NAME: 'Dev User',
    GIT_AUTHOR_EMAIL: 'dev@example.com',
    GIT_COMMITTER_NAME: 'Dev User',
    GIT_COMMITTER_EMAIL: 'dev@example.com',
    GIT_AUTHOR_DATE: '2026-12-22T14:30:00+0000',
    GIT_COMMITTER_DATE: '2026-12-22T14:30:00+0000',
  }
  assert.equal(spawnSync('git', ['init'], { cwd: sandbox.repoDir, env: gitEnv }).status, 0)
  assert.equal(spawnSync('git', ['config', 'user.email', 'dev@example.com'], { cwd: sandbox.repoDir, env: gitEnv }).status, 0)
  assert.equal(spawnSync('git', ['config', 'user.name', 'Dev User'], { cwd: sandbox.repoDir, env: gitEnv }).status, 0)
  writeFileSync(join(sandbox.repoDir, 'app.js'), 'export const ok = true\n')
  assert.equal(spawnSync('git', ['add', 'app.js'], { cwd: sandbox.repoDir, env: gitEnv }).status, 0)
  assert.equal(spawnSync('git', ['commit', '-m', 'Add health endpoint'], { cwd: sandbox.repoDir, env: gitEnv }).status, 0)

  // Goals document
  writeDocFile(
    'Goals',
    'Workdesk',
    '2026-10-01-090000-q4-goals',
    [
      '---',
      'title: "Goals for Q4 2026"',
      'project: Workdesk',
      'branch: none',
      'commit: none',
      'created: 2026-10-01T09:00:00+0000',
      '---',
      '',
      '# Goals for Q4 2026',
      '',
      '## Period',
      '',
      '2026-10-01 to 2026-12-31',
      '',
      '## Goals',
      '',
      '### Faster Checkout',
      '',
      'Cut p95 latency in half.',
      '',
      '### Reliability',
      '',
      'Zero Sev-1 outages.',
      '',
    ].join('\n'),
  )

  // Work log from 2026-12-22
  writeDocFile(
    'Work Logs',
    'acme-api',
    '2026-12-22-110000-health-check',
    [
      '---',
      'title: "Health Check Work"',
      'project: acme-api',
      'branch: feat/health',
      'commit: abc1234',
      'created: 2026-12-22T11:00:00+0000',
      `cwd: ${sandbox.repoDir}`,
      '---',
      '',
      '# Health Check Work',
      '',
      '## Summary',
      '',
      'Added health endpoint and verified response headers.',
      '',
      '## Done',
      '',
      '- [x] 1. Add /health handler',
      '- [ ] 2. Add metrics',
      '',
    ].join('\n'),
  )

  // Parked item dated 2026-12-22
  parkThought('Follow up on cache TTL', { project: 'acme-api' })
  writeFileSync(
    parkingLotPath(),
    readFileSync(parkingLotPath(), 'utf8').replace(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/, '2026-12-22 15:00'),
  )
  invalidateDocumentCache(parkingLotPath())

  // Existing day records for 2026-12-21 (Mon) and 2026-12-22 (Tue), leaving 2026-12-23 (Wed) and 2026-12-24 (Thu) as gaps
  writeDocFile(
    'Day Records',
    'Workdesk',
    '2026-12-21-170000-checkout-cache',
    [
      '---',
      'title: "2026-12-21: Checkout cache shipped"',
      'project: Workdesk',
      'branch: none',
      'commit: none',
      'created: 2026-12-21T17:00:00+0000',
      '---',
      '',
      '# 2026-12-21: Checkout cache shipped',
      '',
      '## Summary',
      '',
      'Shipped checkout cache.',
      '',
      '## Work by goal',
      '',
      '### Faster Checkout',
      '',
      '- Shipped Redis cache for cart totals (`abc111`).',
      '',
      '## Other work',
      '',
      '- Reviewed onboarding PR.',
      '',
      '## Not checked',
      '',
      'None.',
      '',
    ].join('\n'),
  )

  writeDocFile(
    'Day Records',
    'Workdesk',
    '2026-12-22-170000-health-endpoint',
    [
      '---',
      'title: "2026-12-22: Health endpoint added"',
      'project: Workdesk',
      'branch: none',
      'commit: none',
      'created: 2026-12-22T17:00:00+0000',
      '---',
      '',
      '# 2026-12-22: Health endpoint added',
      '',
      '## Summary',
      '',
      'Added health endpoint.',
      '',
      '## Work by goal',
      '',
      '### Faster Checkout',
      '',
      '- Tuned connection pool size (`def222`).',
      '',
      '## Other work',
      '',
      'None.',
      '',
      '## Not checked',
      '',
      'None.',
      '',
    ].join('\n'),
  )

  // Test collect-day via CLI
  const collected = runWorkdesk(['collect-day', '2026-12-22'])
  assert.equal(collected.status, 0, collected.stderr)
  assert.match(collected.stdout, /# Day collection: 2026-12-22/)
  assert.match(collected.stdout, /### Faster Checkout/)
  assert.match(collected.stdout, /### Reliability/)
  assert.match(collected.stdout, /2026-12-22-170000-health-endpoint/)
  assert.match(collected.stdout, /2026-12-22-110000-health-check/)
  assert.match(collected.stdout, /Added health endpoint and verified response headers/)
  assert.match(collected.stdout, /Follow up on cache TTL/)
  assert.match(collected.stdout, /Add health endpoint/)
  assert.match(collected.stdout, /WORKDESK_NO_GH=1/)

  // Also test direct export
  assert.match(collectDay('2026-12-22'), /# Day collection: 2026-12-22/)

  // Test digest-days via CLI (Mon 2026-12-19 is Sat, 20 Sun, 21 Mon, 22 Tue, 23 Wed, 24 Thu)
  const digested = runWorkdesk(['digest-days', '--since', '2026-12-19', '--until', '2026-12-24'])
  assert.equal(digested.status, 0, digested.stderr)
  assert.match(digested.stdout, /Days recorded: 2/)
  assert.match(digested.stdout, /### Faster Checkout[\s\S]*- 2026-12-21: Shipped Redis cache[\s\S]*- 2026-12-22: Tuned connection pool/)
  assert.match(digested.stdout, /### Reliability\n\nNone\./)
  assert.match(digested.stdout, /## Other work\n\n- 2026-12-21: Reviewed onboarding PR\./)
  assert.match(digested.stdout, /2026-12-23 \(Wed\)/)
  assert.match(digested.stdout, /2026-12-24 \(Thu\)/)
  assert.doesNotMatch(digested.stdout, /- 2026-12-19/)
  assert.doesNotMatch(digested.stdout, /- 2026-12-20/)
  assert.match(digestDays({ since: '2026-12-21', until: '2026-12-22' }), /## Weekday gaps\n\nNone\./)
})

test('spend tracker deduplicates streamed chunks, computes costs, serves /api/spend, and annotates /api/doc', async t => {
  writeLayout('Plans', PLAN_LAYOUT)
  const trackedDocId = '2026-12-24-100000-tracked-plan'
  const untrackedDocId = '2026-12-24-100100-untracked-plan'
  writeDocFile('Plans', 'acme-api', trackedDocId, makePlanDoc({ title: 'Tracked Plan' }))
  writeDocFile('Plans', 'acme-api', untrackedDocId, makePlanDoc({ title: 'Untracked Plan' }))

  const sessionsDir = join(sandbox.claudeConfigDir, 'projects', 'acme-api')
  mkdirSync(sessionsDir, { recursive: true })

  // Session 1: mentions trackedDocId, has duplicate streamed message.id (keep final chunk) + Opus + Sonnet
  const session1Path = join(sessionsDir, 'session-1.jsonl')
  writeFileSync(
    session1Path,
    [
      JSON.stringify({ type: 'user', message: { content: `Working on #plan:${trackedDocId}` } }),
      // Chunk 1 of msg-1 (partial output_tokens: 1000) — should be superseded by chunk 2
      JSON.stringify({
        type: 'assistant',
        message: {
          id: 'msg-1',
          model: 'claude-sonnet-4-5',
          usage: { input_tokens: 100_000, cache_read_input_tokens: 900_000, cache_creation_input_tokens: 0, output_tokens: 1_000 },
        },
      }),
      // Chunk 2 of msg-1 (final output_tokens: 20_000)
      // Legacy Sonnet 4.5 long-context tier: 0.1*6 + 0.9*0.60 + 0.02*22.50 = 0.60 + 0.54 + 0.45 = 1.59
      JSON.stringify({
        type: 'assistant',
        message: {
          id: 'msg-1',
          model: 'claude-sonnet-4-5',
          usage: { input_tokens: 100_000, cache_read_input_tokens: 900_000, cache_creation_input_tokens: 0, output_tokens: 20_000 },
        },
      }),
      // Opus message msg-2
      // Opus cost: 0.05*15 + 0.05*18.75 + 0.01*75 = 0.75 + 0.9375 + 0.75 = 2.4375
      JSON.stringify({
        type: 'assistant',
        message: {
          id: 'msg-2',
          model: 'claude-opus-4-5',
          usage: { input_tokens: 50_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 50_000, output_tokens: 10_000 },
        },
      }),
      'not valid json line',
    ].join('\n') + '\n',
  )

  // Session 2: unrelated doc, Haiku + local/unknown model
  // Haiku cost: 0.5*0.80 + 0.5*0.08 + 0.1*4 = 0.40 + 0.04 + 0.40 = 0.84
  const session2Path = join(sessionsDir, 'session-2.jsonl')
  writeFileSync(
    session2Path,
    [
      JSON.stringify({
        type: 'assistant',
        message: {
          id: 'msg-h1',
          model: 'claude-haiku-4-5',
          usage: { input_tokens: 500_000, cache_read_input_tokens: 500_000, cache_creation_input_tokens: 0, output_tokens: 100_000 },
        },
      }),
      JSON.stringify({
        type: 'assistant',
        message: {
          id: 'msg-local',
          model: 'local-llama',
          usage: { input_tokens: 100_000, output_tokens: 100_000 },
        },
      }),
    ].join('\n') + '\n',
  )

  // Direct summarizeSpend across all recent sessions
  // Sonnet (msg-1): 0.1*6 + 0.9*0.60 + 0.02*22.50 = 1.59
  // Opus 4.5 (msg-2): 0.05*5 + 0.05*6.25 + 0.01*25 = 0.8125
  // Haiku 4.5 (msg-h1): 0.5*1 + 0.5*0.10 + 0.1*5 = 1.05
  // Local (msg-local): unpriced, 200_000 tokens
  const allSpend = summarizeSpend({ days: 7 })
  assert.equal(allSpend.days, 7)
  assert.equal(allSpend.isEstimate, true)
  assert.equal(allSpend.sessions, 2)
  assert.equal(allSpend.totalUsd, 3.4525) // 1.59 + 0.8125 + 1.05
  assert.equal(allSpend.unattributedUsd, 1.05)
  assert.equal(allSpend.unpricedTokens, 200_000)
  assert.deepEqual(allSpend.unpricedModels, ['local-llama'])
  assert.deepEqual(allSpend.byModel, {
    sonnet: { usd: 1.59, inputTokens: 100_000, outputTokens: 20_000, cacheReadTokens: 900_000, cacheWriteTokens: 0 },
    opus: { usd: 0.8125, inputTokens: 50_000, outputTokens: 10_000, cacheReadTokens: 0, cacheWriteTokens: 50_000 },
    haiku: { usd: 1.05, inputTokens: 500_000, outputTokens: 100_000, cacheReadTokens: 500_000, cacheWriteTokens: 0 },
  })
  // Priced totalInput = (100k+900k) + (50k+50k) + (500k+500k) = 2,100,000; cacheRead = 1,400,000 -> 0.6667
  assert.equal(allSpend.cacheHitRate, 0.6667)

  // Document-attributed spend
  const docSpend = summarizeSpend({ documentId: trackedDocId })
  assert.equal(docSpend.isEstimate, true)
  assert.equal(docSpend.sessions, 1)
  assert.equal(docSpend.totalUsd, 2.4025) // 1.59 + 0.8125
  assert.equal(docSpend.unattributedUsd, 0)
  assert.equal(docSpend.unpricedTokens, 0)
  assert.deepEqual(docSpend.unpricedModels, [])
  assert.deepEqual(docSpend.byModel, {
    sonnet: { usd: 1.59, inputTokens: 100_000, outputTokens: 20_000, cacheReadTokens: 900_000, cacheWriteTokens: 0 },
    opus: { usd: 0.8125, inputTokens: 50_000, outputTokens: 10_000, cacheReadTokens: 0, cacheWriteTokens: 50_000 },
  })

  // CLI workdesk spend
  const cliSpend = runWorkdesk(['spend', '--days', '7'])
  assert.equal(cliSpend.status, 0, cliSpend.stderr)
  assert.match(cliSpend.stdout, /\$3\.4525 across 2 sessions/)
  assert.match(cliSpend.stdout, /Cache hit rate: 66\.7%/)

  const cliDocSpend = runWorkdesk(['spend', trackedDocId])
  assert.equal(cliDocSpend.status, 0, cliDocSpend.stderr)
  assert.match(cliDocSpend.stdout, /\$2\.4025 across 1 session/)

  // HTTP /api/spend and /api/doc spend attribution
  const baseUrl = await startServer(t)
  const spendResp = await fetch(`${baseUrl}/api/spend?days=7`)
  assert.equal(spendResp.status, 200)
  const spendJson = await spendResp.json()
  assert.equal(spendJson.totalUsd, 3.4525)
  assert.equal(spendJson.sessions, 2)

  const trackedResp = await fetch(`${baseUrl}/api/doc/plan/acme-api/${trackedDocId}`)
  assert.equal(trackedResp.status, 200)
  const trackedJson = await trackedResp.json()
  assert.equal(trackedJson.spend?.totalUsd, 2.4025)
  assert.equal(trackedJson.spend?.sessions, 1)

  const untrackedResp = await fetch(`${baseUrl}/api/doc/plan/acme-api/${untrackedDocId}`)
  assert.equal(untrackedResp.status, 200)
  const untrackedJson = await untrackedResp.json()
  assert.equal(Object.hasOwn(untrackedJson, 'spend'), false, 'omits spend when no sessions reference document')
})

test('project spend follows a bare repository and all its worktrees across CLI and API, without double-counting sessions', async t => {
  const baseDir = realpathSync(sandbox.dir)
  const project = join(baseDir, 'work trees', 'release-helper')
  const bare = join(project, '.bare')
  const main = join(project, 'main')
  const feature = join(project, 'feature', 'logs')
  const featureSubdir = join(feature, 'src')
  const retired = join(project, 'retired')
  const alias = join(baseDir, 'alias checkout')
  const other = join(baseDir, 'other company', 'release-helper')
  const unrelated = join(baseDir, 'release-helper-tools')

  const git = (cwd, ...args) => {
    const result = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
      cwd, env: sandbox.env, encoding: 'utf8',
    })
    assert.equal(result.status, 0, result.stderr)
  }
  for (const dir of [other, unrelated]) {
    mkdirSync(dir, { recursive: true })
    git(dir, 'init', '-q', '-b', 'main')
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'initial')
  }
  mkdirSync(project, { recursive: true })
  git(project, 'clone', '-q', '--bare', other, bare)
  git(bare, 'remote', 'set-url', 'origin', 'https://example.com/our/release-helper.git')
  writeFileSync(join(project, '.git'), 'gitdir: ./.bare\n')
  git(project, 'worktree', 'add', '-q', main, 'main')
  git(project, 'worktree', 'add', '-q', '-b', 'feature/logs', feature)
  git(project, 'worktree', 'add', '-q', '-b', 'retired', retired)
  git(project, 'worktree', 'remove', retired)
  mkdirSync(featureSubdir)
  symlinkSync(feature, alias)

  const timestamp = new Date().toISOString()
  const oldTimestamp = new Date(Date.now() - 12 * 86400000).toISOString()
  const projectFolder = cwd => cwd.replace(/[^a-zA-Z0-9]/g, '-')
  const docId = '2026-12-24-100000-bare-plan'
  const usage = (sessionId, cwd, inputTokens, { time = timestamp, id = 'message', model = 'claude-sonnet-4-5' } = {}) => ({
    type: 'assistant', sessionId, cwd, timestamp: time,
    message: { id, role: 'assistant', model, usage: { input_tokens: inputTokens, output_tokens: 0 } },
  })
  const writeTranscript = (dir, file, entries) => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, file), `${entries.map(entry => JSON.stringify(entry)).join('\n')}\n`)
  }
  const sessionsDir = cwd => join(sandbox.claudeConfigDir, 'projects', projectFolder(cwd))
  const mainEntries = [
    usage('main', main, 100_000, { time: oldTimestamp, id: 'old' }),
    { type: 'user', sessionId: 'main', cwd: main, timestamp, message: { role: 'user', content: `Work on #plan:${docId}` } },
    usage('main', main, 1_000), // superseded by the final streamed chunk
    usage('main', main, 10_000),
  ]
  writeTranscript(sessionsDir(main), 'main.jsonl', mainEntries)
  // A copied transcript under another configured root is the same session and charge.
  writeTranscript(join(sandbox.env.LOCO_HOME, 'claude-code', 'projects', projectFolder(main)), 'main.jsonl', mainEntries)
  for (const [id, cwd, tokens] of [
    ['feature', feature, 20_000], ['subdirectory', featureSubdir, 30_000], ['parent', project, 40_000],
    ['bare', bare, 50_000], ['retired', retired, 60_000], ['alias', alias, 70_000],
    ['other', other, 80_000], ['unrelated', unrelated, 90_000],
  ]) {
    const entries = [usage(id, cwd, tokens)]
    if (id === 'feature') entries.push(usage(id, cwd, 4_000, { id: 'local', model: 'local-model' }))
    writeTranscript(sessionsDir(cwd), `${id}.jsonl`, entries)
  }
  // No cwd in a subagent is normal; use its parent session in the worktree.
  writeTranscript(join(sessionsDir(main), 'main', 'subagents'), 'agent.jsonl', [
    usage('main', undefined, 80_000, { id: 'subagent', model: 'claude-haiku-4-5' }),
  ])
  // Legacy encoded folder names without cwd do not prove an absolute repository path.
  writeTranscript(sessionsDir(join(baseDir, 'old location', 'release-helper')), 'legacy.jsonl', [usage('legacy', undefined, 100_000)])

  for (const selector of [project, bare, main, feature, featureSubdir, alias]) {
    const summary = summarizeSpend({ days: 7, project: selector })
    assert.equal(summary.totalUsd, 0.92, selector) // 280k Sonnet input ($0.84) + 80k Haiku input ($0.08)
    assert.equal(summary.sessions, 8, selector)
    assert.equal(summary.unpricedTokens, 4_000, selector)
    assert.equal(summary.byModel.sonnet.inputTokens, 280_000, selector)
  }
  assert.equal(summarizeSpend({ days: 7, project: other }).totalUsd, 0.24, 'the same folder name in another checkout is distinct')
  assert.equal(summarizeSpend({ days: 7, project: unrelated }).totalUsd, 0.27)
  assert.equal(summarizeSpend({ days: 7 }).totalUsd, 1.73, 'global totals still include unrelated and legacy transcripts')
  assert.equal(summarizeSpend({ documentId: docId }).totalUsd, 0.11, 'document spend stays independently attributed')
  const audit = auditSpend({ days: 7, project })
  assert.equal(audit.totalUsd, 0.92)
  assert.equal(audit.sessions, 8)
  assert.equal(audit.subagentUsd, 0.08)

  for (const cwd of [project, featureSubdir]) {
    const result = runWorkdesk(['spend', '--project', cwd, '--days', '7'], { cwd })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /\$0\.9200 across 8 sessions/)
  }
  const baseUrl = await startServer(t)
  const projectResponse = await fetch(`${baseUrl}/api/spend?days=7&project=${encodeURIComponent(project)}`)
  assert.equal(projectResponse.status, 200)
  const projectSpend = await projectResponse.json()
  assert.equal(projectSpend.totalUsd, 0.92)
  assert.deepEqual(projectSpend.projects, ['release-helper', 'release-helper-tools'])
  const allResponse = await fetch(`${baseUrl}/api/spend?days=7`)
  assert.equal(allResponse.status, 200)
  const allSpend = await allResponse.json()
  assert.equal(allSpend.totalUsd, 1.73)
  assert.deepEqual(allSpend.projects, projectSpend.projects)
  assert.equal(allSpend.unknownProjectUsd, 0.3)

  // A legacy transcript without cwd can also be attributed when its exact folder is a registered worktree.
  const legacyCheckout = join(project, 'legacy checkout')
  git(project, 'worktree', 'add', '-q', '-b', 'legacy', legacyCheckout)
  writeTranscript(sessionsDir(legacyCheckout), 'legacy-worktree.jsonl', [usage('legacy-worktree', undefined, 10_000)])
  assert.equal(summarizeSpend({ days: 7, project }).totalUsd, 0.95)
  assert.equal(summarizeSpend({ days: 7, project }).sessions, 9)
})

test('spend engine filters by event timestamp, isolates active document turns, prices 4.5/1h models, and attributes subagents', () => {
  const idA = '2026-12-24-101000-plan-a'
  const idB = '2026-12-24-102000-handoff-b'
  const idC = '2026-12-24-103000-plan-c'
  const idOld = '2026-12-12-090000-old-plan'

  const nowMs = Date.now()
  const twelveDaysAgoIso = new Date(nowMs - 12 * 24 * 60 * 60 * 1000).toISOString()
  const twoHoursAgoIso = new Date(nowMs - 2 * 60 * 60 * 1000).toISOString()
  const oneHourAgoIso = new Date(nowMs - 1 * 60 * 60 * 1000).toISOString()
  const thirtyMinAgoIso = new Date(nowMs - 30 * 60 * 1000).toISOString()

  const sessionsDir = join(sandbox.claudeConfigDir, 'projects', 'acme-api')
  mkdirSync(sessionsDir, { recursive: true })

  // Single .jsonl touched today mixing a 12-day-old event, `workdesk list` mentioning Plan C,
  // Plan A (#plan:<idA>), Handoff B (tool_result File: .../<idB>.md), and unpriced qwen3-coder.
  const mixedSessionId = 'mixed-session'
  const mixedPath = join(sessionsDir, `${mixedSessionId}.jsonl`)
  writeFileSync(
    mixedPath,
    [
      // 12 days ago: legacy claude-opus-4-20250514 (1M input @ $15/MTok = $15.00)
      JSON.stringify({
        type: 'user',
        timestamp: twelveDaysAgoIso,
        message: { role: 'user', content: `Legacy work on #plan:${idOld}` },
      }),
      JSON.stringify({
        type: 'assistant',
        timestamp: twelveDaysAgoIso,
        message: {
          id: 'msg-old',
          role: 'assistant',
          model: 'claude-opus-4-20250514',
          usage: { input_tokens: 1_000_000, output_tokens: 0 },
        },
      }),
      // Today: `workdesk list` tool_result mentioning Plan C — MUST NOT switch activeDocId
      JSON.stringify({
        type: 'assistant',
        timestamp: twoHoursAgoIso,
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'tu-list', name: 'Bash', input: { command: 'workdesk list --fast' } }],
        },
      }),
      JSON.stringify({
        type: 'user',
        timestamp: twoHoursAgoIso,
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'tu-list',
              content: `plan  ${sandbox.storeDir}/Plans/acme-api/${idC}.md  Plan C\n`,
            },
          ],
        },
      }),
      // Today: Plan A loaded via #plan:<idA>, costing $0.30 (100k sonnet input @ $3/MTok)
      JSON.stringify({
        type: 'user',
        timestamp: oneHourAgoIso,
        message: { role: 'user', content: `Execute #plan:${idA}` },
      }),
      JSON.stringify({
        type: 'assistant',
        timestamp: oneHourAgoIso,
        message: {
          id: 'msg-plan-a',
          role: 'assistant',
          model: 'claude-sonnet-4-5',
          usage: { input_tokens: 100_000, output_tokens: 0 },
        },
      }),
      // Today: Handoff B loaded via `workdesk show` tool_result `File: .../<idB>.md`, costing $0.60
      JSON.stringify({
        type: 'user',
        timestamp: thirtyMinAgoIso,
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'tu-show',
              content: `File: ${sandbox.handoffsDir}/acme-api/${idB}.md\n\n# Handoff B\n`,
            },
          ],
        },
      }),
      JSON.stringify({
        type: 'assistant',
        timestamp: thirtyMinAgoIso,
        message: {
          id: 'msg-handoff-b',
          role: 'assistant',
          model: 'claude-sonnet-4-5',
          usage: { input_tokens: 200_000, output_tokens: 0 },
        },
      }),
      // Today: unpriced local model qwen3-coder with 5000 tokens
      JSON.stringify({
        type: 'assistant',
        timestamp: thirtyMinAgoIso,
        message: {
          id: 'msg-qwen',
          role: 'assistant',
          model: 'qwen3-coder',
          usage: { input_tokens: 3_000, output_tokens: 2_000 },
        },
      }),
    ].join('\n') + '\n',
  )

  const weekSummary = summarizeSpend({ days: 7 })
  assert.equal(weekSummary.isEstimate, true)
  assert.equal(weekSummary.totalUsd, 0.9)
  assert.equal(weekSummary.unpricedTokens, 5000)
  assert.deepEqual(weekSummary.unpricedModels, ['qwen3-coder'])
  assert.equal(weekSummary.sessions, 1)
  assert.equal(weekSummary.cacheHitRate, 0)
  assert.deepEqual(weekSummary.byModel, {
    sonnet: { usd: 0.9, inputTokens: 300_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  })

  // Document-level attribution without `days` includes lifetime spend (including 12-day-old doc)
  const spendA = summarizeSpend({ documentId: idA })
  assert.equal(spendA.totalUsd, 0.3)
  assert.equal(spendA.sessions, 1)

  const spendB = summarizeSpend({ documentId: idB })
  assert.equal(spendB.totalUsd, 0.6)
  assert.equal(spendB.sessions, 1)

  const spendC = summarizeSpend({ documentId: idC })
  assert.equal(spendC.totalUsd, 0)
  assert.equal(spendC.sessions, 0)

  const spendOld = summarizeSpend({ documentId: idOld })
  assert.equal(spendOld.totalUsd, 15)
  assert.equal(spendOld.sessions, 1)

  // Verify Opus 4.5 ($5/$25 + 1h cache write $10) and Haiku 4.5 ($1/$5) pricing + subagent inheritance + XDG_CONFIG_HOME
  const xdgConfigDir = join(sandbox.dir, 'xdg-config')
  const xdgProjectsDir = join(xdgConfigDir, 'loco', 'claude-code', 'projects', 'acme-api')
  mkdirSync(xdgProjectsDir, { recursive: true })
  const savedXdg = process.env.XDG_CONFIG_HOME
  process.env.XDG_CONFIG_HOME = xdgConfigDir

  try {
    const pricingSessionId = 'pricing-parent'
    const pricingPath = join(xdgProjectsDir, `${pricingSessionId}.jsonl`)
    const subagentsDir = join(xdgProjectsDir, pricingSessionId, 'subagents')
    mkdirSync(subagentsDir, { recursive: true })

    writeFileSync(
      pricingPath,
      [
        JSON.stringify({
          type: 'assistant',
          timestamp: oneHourAgoIso,
          message: {
            role: 'assistant',
            content: [
              { type: 'tool_use', id: 'tu-read', name: 'Read', input: { file_path: `${sandbox.storeDir}/Plans/acme-api/${idA}.md` } },
            ],
          },
        }),
        // Opus 4.5: 1M input ($5) + 1M output ($25) + 1M 1h cache write ($10) = $40
        JSON.stringify({
          type: 'assistant',
          timestamp: oneHourAgoIso,
          message: {
            id: 'msg-opus-45',
            role: 'assistant',
            model: 'claude-opus-4-5-20251101',
            usage: {
              input_tokens: 1_000_000,
              output_tokens: 1_000_000,
              cache_creation_input_tokens: 1_000_000,
              cache_creation: { ephemeral_1h_input_tokens: 1_000_000, ephemeral_5m_input_tokens: 0 },
            },
          },
        }),
      ].join('\n') + '\n',
    )

    // Subagent under pricing-parent/subagents/ has no doc ID of its own -> inherits idA from parent
    // Haiku 4.5: 1M input ($1) + 1M output ($5) = $6
    writeFileSync(
      join(subagentsDir, 'agent-1.jsonl'),
      JSON.stringify({
        type: 'assistant',
        timestamp: thirtyMinAgoIso,
        sessionId: pricingSessionId,
        message: {
          id: 'msg-haiku-45',
          role: 'assistant',
          model: 'claude-haiku-4-5-20251001',
          usage: { input_tokens: 1_000_000, output_tokens: 1_000_000 },
        },
      }) + '\n',
    )

    const spendAWithSubagent = summarizeSpend({ documentId: idA })
    // 0.30 (mixed) + 40.00 (opus 4.5) + 6.00 (haiku 4.5 subagent) = 46.30
    assert.equal(spendAWithSubagent.totalUsd, 46.3)
    assert.equal(spendAWithSubagent.sessions, 3)
    assert.equal(spendAWithSubagent.byModel.opus.usd, 40)
    assert.equal(spendAWithSubagent.byModel.haiku.usd, 6)
    assert.equal(spendAWithSubagent.byModel.sonnet.usd, 0.3)
  } finally {
    if (savedXdg === undefined) {
      delete process.env.XDG_CONFIG_HOME
    } else {
      process.env.XDG_CONFIG_HOME = savedXdg
    }
  }
})

test('checklist tick PUT enforces optimistic concurrency via revision and leaves file untouched on 409', async t => {
  writeLayout('Plans', PLAN_LAYOUT)
  const id = '2026-12-24-120000-revision-plan'
  const filePath = writeDocFile(
    'Plans',
    'acme-api',
    id,
    makePlanDoc({
      title: 'Revision Guard Plan',
      steps: [
        '- [ ] 1. First step (about 10 minutes)',
        '  - Done when: step one passes.',
        '- [ ] 2. Second step (about 10 minutes)',
        '  - Done when: step two passes.',
      ].join('\n'),
    }),
  )

  const baseUrl = await startServer(t)
  const docResp = await fetch(`${baseUrl}/api/doc/plan/acme-api/${id}`)
  assert.equal(docResp.status, 200)
  const initialDoc = await docResp.json()
  assert.match(initialDoc.revision, /^[0-9a-f]{16}$/)
  assert.equal(initialDoc.revision, revisionOf(filePath))

  const taskUrl = `${baseUrl}/api/doc/plan/acme-api/${id}/sections/4/tasks/0`

  // Invalid revision type -> 400
  const badRevResp = await fetch(taskUrl, {
    method: 'PUT',
    headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
    body: JSON.stringify({ isDone: true, revision: 12345 }),
  })
  assert.equal(badRevResp.status, 400)

  // Matching revision -> 200 with a new revision
  const okResp = await fetch(taskUrl, {
    method: 'PUT',
    headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
    body: JSON.stringify({ isDone: true, revision: initialDoc.revision }),
  })
  assert.equal(okResp.status, 200)
  const updatedDoc = await okResp.json()
  assert.match(updatedDoc.revision, /^[0-9a-f]{16}$/)
  assert.notEqual(updatedDoc.revision, initialDoc.revision)
  assert.equal(updatedDoc.revision, revisionOf(filePath))

  const bytesBeforeConflict = readFileSync(filePath)

  // Stale revision -> 409 Conflict and zero bytes modified on disk
  const conflictResp = await fetch(`${baseUrl}/api/doc/plan/acme-api/${id}/sections/4/tasks/1`, {
    method: 'PUT',
    headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
    body: JSON.stringify({ isDone: true, revision: initialDoc.revision }),
  })
  assert.equal(conflictResp.status, 409)
  const conflictBody = await conflictResp.json()
  assert.equal(
    conflictBody.error,
    'This document changed since you opened it. Reloading it now — tick that item again.',
  )
  assert.equal(readFileSync(filePath).equals(bytesBeforeConflict), true, 'zero bytes changed on 409')

  // Omitting revision remains backwards-compatible
  const noRevResp = await fetch(taskUrl, {
    method: 'PUT',
    headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
    body: JSON.stringify({ isDone: false }),
  })
  assert.equal(noRevResp.status, 200)
})

test('same-second replacements work regardless of slug order and replacement cycles never hide all docs or loop', async t => {
  writeLayout('Plans', PLAN_LAYOUT)
  const zuluId = '2026-12-24-120000-zulu-plan'
  const alphaId = '2026-12-24-120000-alpha-plan'

  writeDocFile('Plans', 'acme-api', zuluId, makePlanDoc({ title: 'Zulu Plan' }))
  writeDocFile(
    'Plans',
    'acme-api',
    alphaId,
    makePlanDoc({ title: 'Alpha Plan', extraFrontMatter: `replaces: ${zuluId}` }),
  )

  const listed = listDocuments({ kind: 'plan', project: 'acme-api' })
  const alpha = listed.find(doc => doc.id === alphaId)
  const zulu = listed.find(doc => doc.id === zuluId)
  assert.equal(isActive(alpha), true, 'alpha-plan is active')
  assert.equal(isActive(zulu), false, 'zulu-plan is hidden as replaced')
  assert.equal(zulu.replacedBy, alphaId)

  // Mutual same-second cycle: both point to each other
  const cycleAlpha = '2026-12-24-120100-alpha-cycle'
  const cycleZulu = '2026-12-24-120100-zulu-cycle'
  writeDocFile(
    'Plans',
    'acme-api',
    cycleAlpha,
    makePlanDoc({ title: 'Cycle Alpha', extraFrontMatter: `replaces: ${cycleZulu}` }),
  )
  writeDocFile(
    'Plans',
    'acme-api',
    cycleZulu,
    makePlanDoc({ title: 'Cycle Zulu', extraFrontMatter: `replaces: ${cycleAlpha}` }),
  )

  // 3-node same-second cycle: a -> b -> c -> a
  const cycleA = '2026-12-24-120200-a-tri'
  const cycleB = '2026-12-24-120200-b-tri'
  const cycleC = '2026-12-24-120200-c-tri'
  writeDocFile('Plans', 'acme-api', cycleA, makePlanDoc({ title: 'Tri A', extraFrontMatter: `replaces: ${cycleB}` }))
  writeDocFile('Plans', 'acme-api', cycleB, makePlanDoc({ title: 'Tri B', extraFrontMatter: `replaces: ${cycleC}` }))
  writeDocFile('Plans', 'acme-api', cycleC, makePlanDoc({ title: 'Tri C', extraFrontMatter: `replaces: ${cycleA}` }))

  const allPlans = listDocuments({ kind: 'plan', project: 'acme-api' })
  const activeIds = allPlans.filter(isActive).map(doc => doc.id)
  assert.ok(activeIds.includes(alphaId), 'same-second replacement keeps alpha active')
  assert.ok(!activeIds.includes(zuluId), 'same-second replacement hides zulu')
  assert.ok(activeIds.includes(cycleZulu), '2-node cycle keeps lexicographically greater id active')
  assert.ok(!activeIds.includes(cycleAlpha), '2-node cycle marks smaller id as replaced')
  assert.ok(activeIds.includes(cycleC), '3-node cycle keeps lexicographically greatest id active')

  const baseUrl = await startServer(t)
  const alphaResp = await fetch(`${baseUrl}/api/doc/plan/acme-api/${alphaId}`)
  assert.equal(alphaResp.status, 200)
  const alphaJson = await alphaResp.json()
  assert.deepEqual(alphaJson.earlierVersions, [{ id: zuluId, title: 'Zulu Plan' }])

  const cycleZuluResp = await fetch(`${baseUrl}/api/doc/plan/acme-api/${cycleZulu}`)
  assert.equal(cycleZuluResp.status, 200)
  const cycleZuluJson = await cycleZuluResp.json()
  assert.deepEqual(cycleZuluJson.earlierVersions, [{ id: cycleAlpha, title: 'Cycle Alpha' }])
  assert.equal(cycleZuluJson.replacedBy, undefined)

  const cycleAlphaResp = await fetch(`${baseUrl}/api/doc/plan/acme-api/${cycleAlpha}`)
  assert.equal(cycleAlphaResp.status, 200)
  const cycleAlphaJson = await cycleAlphaResp.json()
  assert.equal(cycleAlphaJson.earlierVersions, undefined)
  assert.deepEqual(cycleAlphaJson.replacedBy, { id: cycleZulu, title: 'Cycle Zulu' })
})

test('workdesk check --no-open updates .changes and collect-day surfaces observed changes on older documents', () => {
  writeLayout('Plans', PLAN_LAYOUT)

  // Separate git repo referenced only by Monday plan's cwd
  const olderRepoDir = join(sandbox.dir, 'older-service')
  mkdirSync(olderRepoDir, { recursive: true })
  const gitEnv = {
    ...sandbox.env,
    GIT_AUTHOR_NAME: 'Dev User',
    GIT_AUTHOR_EMAIL: 'dev@example.com',
    GIT_COMMITTER_NAME: 'Dev User',
    GIT_COMMITTER_EMAIL: 'dev@example.com',
    GIT_AUTHOR_DATE: '2026-12-22T15:00:00+0000',
    GIT_COMMITTER_DATE: '2026-12-22T15:00:00+0000',
  }
  assert.equal(spawnSync('git', ['init'], { cwd: olderRepoDir, env: gitEnv }).status, 0)
  assert.equal(spawnSync('git', ['config', 'user.email', 'dev@example.com'], { cwd: olderRepoDir, env: gitEnv }).status, 0)
  assert.equal(spawnSync('git', ['config', 'user.name', 'Dev User'], { cwd: olderRepoDir, env: gitEnv }).status, 0)
  writeFileSync(join(olderRepoDir, 'index.js'), 'export const v = 1\n')
  assert.equal(spawnSync('git', ['add', 'index.js'], { cwd: olderRepoDir, env: gitEnv }).status, 0)
  assert.equal(spawnSync('git', ['commit', '-m', 'Ship Tuesday fix in older-service'], { cwd: olderRepoDir, env: gitEnv }).status, 0)

  const mondayPlanId = '2026-12-21-090000-monday-plan'
  const mondayPlanPath = writeDocFile(
    'Plans',
    'older-service',
    mondayPlanId,
    makePlanDoc({
      title: 'Monday Migration Plan',
      project: 'older-service',
      created: '2026-12-21T09:00:00+0000',
      extraFrontMatter: `cwd: ${olderRepoDir}`,
      steps: [
        '- [ ] 1. Wire retry middleware (about 15 minutes)',
        '  - Done when: retries pass.',
        '- [ ] 2. Clean up legacy route (about 10 minutes)',
        '  - Done when: route removed.',
      ].join('\n'),
    }),
  )

  // Baseline .changes entry recorded on Monday
  const mondayDoc = readDocument('plan', 'older-service', mondayPlanId)
  recordChanges(mondayDoc)
  assert.equal(readChanges(mondayDoc).length, 1)

  // On Tuesday, tick step 1 on disk and run `workdesk check --no-open`
  const tickedContent = readFileSync(mondayPlanPath, 'utf8').replace(
    '- [ ] 1. Wire retry middleware',
    '- [x] 1. Wire retry middleware',
  )
  writeFileSync(mondayPlanPath, tickedContent)
  const tuesdayTime = new Date('2026-12-22T14:00:00Z')
  utimesSync(mondayPlanPath, tuesdayTime, tuesdayTime)

  const checked = runWorkdesk(['check', '--no-open', LAYOUT_OF('plan'), mondayPlanPath])
  assert.equal(checked.status, 0, checked.stderr)

  const entries = readChanges(mondayDoc)
  assert.equal(entries.length, 2, 'check --no-open appended change log entry')
  assert.match(entries[1].at, /^2026-12-22/)
  assert.ok(entries[1].changes.some(c => c.includes('Ticked: 1. Wire retry middleware')))

  // Run collect-day for Tuesday from sandbox.repoDir (not a git repo)
  const collected = runWorkdesk(['collect-day', '2026-12-22'])
  assert.equal(collected.status, 0, collected.stderr)
  assert.match(collected.stdout, /## Observed changes on older documents/)
  assert.match(collected.stdout, /#plan:2026-12-21-090000-monday-plan/)
  assert.match(collected.stdout, /Ticked: 1\. Wire retry middleware/)
  assert.match(collected.stdout, /Ship Tuesday fix in older-service/)
})

test('distinct epics with colliding slugs get isolated raw folders and replacements inherit the isolated folder', () => {
  writeLayout('Epics', EPIC_LAYOUT)
  const makeEpicBody = (title, extraLink = '') =>
    [
      `# ${title}`,
      '',
      '## Epic link',
      '',
      'None.',
      '',
      '## Goal',
      '',
      'Migrate payment processing cleanly.',
      '',
      '## Background',
      '',
      '- Legacy gateway is deprecated.',
      '',
      '## Repositories',
      '',
      '- `acme-api`: payment service.',
      '',
      '## Documents',
      '',
      extraLink || 'None.',
      '',
      '## Notes',
      '',
      'None.',
      '',
      '## Open questions',
      '',
      'None.',
      '',
    ].join('\n')

  // Epic 1 already saved at an earlier second with slug `payment-migration`
  const epic1Id = '2026-12-24-110000-payment-migration'
  const epic1Path = writeDocFile(
    'Epics',
    'Workdesk',
    epic1Id,
    [
      '---',
      'title: "Payment: Migration"',
      'project: Workdesk',
      'branch: none',
      'commit: none',
      'created: 2026-12-24T11:00:00+0000',
      '---',
      '',
      makeEpicBody('Payment: Migration'),
    ].join('\n'),
  )
  mkdirSync(join(sandbox.storeDir, 'Raw', 'payment-migration'), { recursive: true })
  assert.equal(rawFolderNameOf(epic1Path), 'payment-migration')

  // External file named by Epic 2 should land inside its isolated Raw/payment-migration-2 folder
  const downloadsDir = join(sandbox.dir, 'Downloads')
  mkdirSync(downloadsDir, { recursive: true })
  const briefPath = join(downloadsDir, 'migration-brief.txt')
  writeFileSync(briefPath, 'Payment migration details.\n')

  // Save Epic 2 ("Payment Migration") which produces the same slug `payment-migration`
  const saveEpic2 = runWorkdesk(['save', '--no-open', LAYOUT_OF('epic')], {
    input: makeEpicBody('Payment Migration', `- See \`${briefPath}\`.`),
  })
  assert.equal(saveEpic2.status, 0, saveEpic2.stderr)
  const epic2Path = /^Saved epic: (.+)$/m.exec(saveEpic2.stdout)?.[1]
  assert.ok(epic2Path, saveEpic2.stdout)
  const epic2Id = epic2Path.split('/').at(-1).replace(/\.md$/, '')

  assert.equal(rawFolderNameOf(epic1Path), 'payment-migration')
  assert.equal(rawFolderNameOf(epic2Path), 'payment-migration-2')
  assert.match(readFileSync(epic2Path, 'utf8'), /^raw_folder: payment-migration-2$/m)
  assert.doesNotMatch(readFileSync(epic1Path, 'utf8'), /^raw_folder:/m)
  assert.ok(
    existsSync(join(sandbox.storeDir, 'Raw', 'payment-migration-2', 'migration-brief.txt')),
    'named file copied into isolated Raw/payment-migration-2 folder',
  )
  assert.equal(
    existsSync(join(sandbox.storeDir, 'Raw', 'payment-migration', 'migration-brief.txt')),
    false,
    'Epic 1 raw folder stays isolated',
  )

  // Replacing Epic 2 inherits `payment-migration-2`
  const saveEpic2v2 = runWorkdesk(['save', '--no-open', '--replaces', epic2Id, LAYOUT_OF('epic')], {
    input: makeEpicBody('Payment Migration Rollout'),
  })
  assert.equal(saveEpic2v2.status, 0, saveEpic2v2.stderr)
  const epic2v2Path = /^Saved epic: (.+)$/m.exec(saveEpic2v2.stdout)?.[1]
  assert.ok(epic2v2Path, saveEpic2v2.stdout)
  assert.equal(rawFolderNameOf(epic2v2Path), 'payment-migration-2')
  assert.ok(saveEpic2v2.stdout.includes(join('Raw', 'payment-migration-2')))
  assert.equal(existsSync(join(sandbox.storeDir, 'Raw', 'payment-migration-3')), false)
})

test('scripts remain Node 18 compatible without Node 20+ array copy methods', () => {
  const scriptsDir = join(PLUGIN_DIR, 'scripts')
  const scriptFiles = readdirSync(scriptsDir).filter(name => name.endsWith('.mjs'))
  assert.ok(scriptFiles.length > 0)

  for (const fileName of scriptFiles) {
    const source = readFileSync(join(scriptsDir, fileName), 'utf8')
    assert.doesNotMatch(source, /\.toReversed\(/, `${fileName} must not use .toReversed()`)
    assert.doesNotMatch(source, /\.toSorted\(/, `${fileName} must not use .toSorted()`)
    assert.doesNotMatch(source, /\.toSpliced\(/, `${fileName} must not use .toSpliced()`)
    assert.doesNotMatch(source, /\.findLast\(/, `${fileName} must not use .findLast()`)
  }
})

test('indented and nested code fences with checklist examples are skipped by tasksOf, setTaskDone, and describeIndex', () => {
  writeLayout('Plans', PLAN_LAYOUT)
  const id = '2026-12-24-130000-nested-fence-plan'
  const steps = [
    '- [x] 1. Document fence examples, takes 20 min',
    '  - [ ] Write markdown parser note, 15 mins',
    '  ````markdown',
    '  ```',
    '  - [ ] Fake task inside nested backtick fence (~30 min)',
    '  ```',
    '  ~~~',
    '  - [ ] Fake task inside tilde fence (~45 min)',
    '  ~~~',
    '  ````',
    '- [ ] 2. Real second step (about 10 minutes)',
    '  - Done when: real second step passes.',
  ].join('\n')
  const filePath = writeDocFile('Plans', 'acme-api', id, makePlanDoc({ title: 'Nested Fence Plan', steps }))

  const doc = readDocument('plan', 'acme-api', id)
  const stepsSection = doc.sections.find(section => section.name === 'Steps')
  assert.deepEqual(
    tasksOf(stepsSection.body),
    [
      { text: '1. Document fence examples, takes 20 min', isDone: true },
      { text: 'Write markdown parser note, 15 mins', isDone: false },
      { text: '2. Real second step (about 10 minutes)', isDone: false },
    ],
  )

  assert.equal(estimateStepMinutes('Document fence examples, takes 20 min'), 20)
  assert.equal(estimateStepMinutes('Write markdown parser note, 15 mins'), 15)

  const indexBefore = describeIndex()
  const entryBefore = indexBefore.documents.find(item => item.id === id)
  assert.deepEqual(entryBefore.nextStep, { number: 1, text: 'Write markdown parser note, 15 mins' })
  assert.equal(entryBefore.minutesLeft, 25)

  // Task index 2 is the real second step (skipping the fenced examples)
  const updated = setTaskDone('plan', 'acme-api', id, { sectionNumber: 4, taskNumber: 2, isDone: true })
  assert.ok(updated)
  const saved = readFileSync(filePath, 'utf8')
  assert.match(saved, /- \[x\] 2\. Real second step/)
  assert.match(saved, /- \[ \] Fake task inside nested backtick fence/)
  assert.match(saved, /- \[ \] Fake task inside tilde fence/)
})

test('corrupt .changes sidecar is quarantined without throwing and document remains readable', () => {
  writeLayout('Plans', PLAN_LAYOUT)
  const id = '2026-12-24-131000-corrupt-changes'
  writeDocFile('Plans', 'acme-api', id, makePlanDoc({ title: 'Corrupt Sidecar Plan' }))

  const changesDir = join(sandbox.storeDir, '.changes', 'plan', 'acme-api')
  mkdirSync(changesDir, { recursive: true })
  const logFile = join(changesDir, `${id}.json`)
  writeFileSync(
    logFile,
    JSON.stringify({
      seen: { title: 'Corrupt Sidecar Plan', isArchived: false, sections: [null] },
      entries: [],
    }),
  )

  const doc = readDocument('plan', 'acme-api', id)
  assert.ok(doc, 'document stays readable')
  assert.deepEqual(readChanges(doc), [])
  assert.equal(existsSync(logFile), false, 'corrupt sidecar was moved out of the way')
  assert.ok(
    readdirSync(changesDir).some(name => name.startsWith(`${id}.json.corrupt.`)),
    'quarantined corrupt file exists',
  )

  // Recording changes rebuilds a clean sidecar
  const entries = recordChanges(doc)
  assert.equal(entries.length, 1)
  assert.deepEqual(entries[0].changes, ['Saved'])
  assert.equal(existsSync(logFile), true)
})

test('archiving an epic and creating a same-title epic isolates raw folders even after restoring both', () => {
  writeLayout('Epics', EPIC_LAYOUT)
  const makeEpicBody = title =>
    [
      `# ${title}`,
      '',
      '## Epic link',
      '',
      'None.',
      '',
      '## Goal',
      '',
      'Consolidate invoice exports.',
      '',
      '## Background',
      '',
      '- Legacy exporter needs replacement.',
      '',
      '## Repositories',
      '',
      '- `acme-api`: invoice service.',
      '',
      '## Documents',
      '',
      'None.',
      '',
      '## Notes',
      '',
      'None.',
      '',
      '## Open questions',
      '',
      'None.',
      '',
    ].join('\n')

  const save1 = runWorkdesk(['save', '--no-open', LAYOUT_OF('epic')], { input: makeEpicBody('Invoice Export') })
  assert.equal(save1.status, 0, save1.stderr)
  const epic1Path = /^Saved epic: (.+)$/m.exec(save1.stdout)?.[1]
  assert.ok(epic1Path)
  const epic1Id = epic1Path.split('/').at(-1).replace(/\.md$/, '')
  const epic1RawDir = join(sandbox.storeDir, 'Raw', rawFolderNameOf(epic1Path))
  writeFileSync(join(epic1RawDir, 'old-spec.txt'), 'old spec\n')

  // Archive Epic 1
  const archived = setArchived('epic', 'Workdesk', epic1Id, true)
  assert.equal(archived.isArchived, true)

  // Create Epic 2 with the exact same title
  const save2 = runWorkdesk(['save', '--no-open', LAYOUT_OF('epic')], { input: makeEpicBody('Invoice Export') })
  assert.equal(save2.status, 0, save2.stderr)
  const epic2Path = /^Saved epic: (.+)$/m.exec(save2.stdout)?.[1]
  assert.ok(epic2Path)
  const epic2Id = epic2Path.split('/').at(-1).replace(/\.md$/, '')
  const epic2Folder = rawFolderNameOf(epic2Path)
  assert.notEqual(epic2Folder, rawFolderNameOf(epic1Path))
  const epic2RawDir = join(sandbox.storeDir, 'Raw', epic2Folder)
  writeFileSync(join(epic2RawDir, 'new-spec.txt'), 'new spec\n')

  // Restore Epic 1 and confirm both keep isolated raw folders and attachments
  const restored = setArchived('epic', 'Workdesk', epic1Id, false)
  assert.equal(restored.isArchived, false)
  assert.equal(rawFolderNameOf(epic1Path), 'invoice-export')
  assert.equal(rawFolderNameOf(epic2Path), 'invoice-export-2')
  assert.equal(existsSync(join(epic1RawDir, 'old-spec.txt')), true)
  assert.equal(existsSync(join(epic1RawDir, 'new-spec.txt')), false)
  assert.equal(existsSync(join(epic2RawDir, 'new-spec.txt')), true)
  assert.equal(existsSync(join(epic2RawDir, 'old-spec.txt')), false)
  assert.notEqual(epic1Id, epic2Id)
})

test('CRLF file refiling rewrites front matter cleanly', () => {
  writeLayout('Epics', EPIC_LAYOUT)
  const epicId = '2026-12-24-132000-crlf-epic'
  const crlfEpic = [
    '---',
    'title: "CRLF Epic"',
    'project: acme-api',
    'branch: feat/crlf',
    'commit: abc1234',
    'created: 2026-12-24T13:20:00+0000',
    `cwd: ${sandbox.repoDir}`,
    '---',
    '',
    '# CRLF Epic',
    '',
    '## Epic link',
    '',
    'None.',
    '',
    '## Goal',
    '',
    'Verify CRLF refiling.',
    '',
    '## Background',
    '',
    '- Saved from repository.',
    '',
    '## Repositories',
    '',
    '- `acme-api`: main service.',
    '',
    '## Documents',
    '',
    'None.',
    '',
    '## Notes',
    '',
    'None.',
    '',
    '## Open questions',
    '',
    'None.',
    '',
  ].join('\r\n')
  const oldPath = writeDocFile('Epics', 'acme-api', epicId, crlfEpic)

  const moved = refileDocuments(EPIC_LAYOUT)
  assert.equal(moved.length, 1)
  assert.equal(existsSync(oldPath), false)
  assert.equal(moved[0].project, 'Workdesk')

  const movedText = readFileSync(moved[0].path, 'utf8')
  assert.match(movedText, /^project: Workdesk$/m)
  assert.match(movedText, /^branch: none$/m)
  assert.match(movedText, /^commit: none$/m)
  assert.doesNotMatch(movedText, /^cwd:/m)
})

test('backdated day record does not collide with today collect-day and invalid calendar dates are rejected', () => {
  writeLayout('Day Records', DAY_LAYOUT)
  writeDocFile(
    'Day Records',
    'Workdesk',
    '2026-12-23-090000-yesterday-summary',
    [
      '---',
      'title: "2026-12-22: Yesterday work recorded today"',
      'project: Workdesk',
      'branch: none',
      'commit: none',
      'created: 2026-12-23T09:00:00+0000',
      '---',
      '',
      '# 2026-12-22: Yesterday work recorded today',
      '',
      '## Summary',
      '',
      'Backdated record.',
      '',
      '## Work by goal',
      '',
      'None.',
      '',
      '## Other work',
      '',
      'None.',
      '',
      '## Not checked',
      '',
      'None.',
      '',
    ].join('\n'),
  )

  const dec23 = collectDay('2026-12-23')
  assert.match(dec23, /## Existing day record\n\nNone\./)

  const dec22 = collectDay('2026-12-22')
  assert.match(dec22, /## Existing day record\n\n- `#day:2026-12-23-090000-yesterday-summary`: 2026-12-22: Yesterday work recorded today/)

  assert.throws(() => collectDay('2026-02-31'), /valid day/)
  assert.throws(() => digestDays({ since: '2026-02-31' }), /valid date/)
  assert.throws(() => digestDays({ until: '2026-04-31' }), /valid date/)
  assert.equal(runWorkdesk(['collect-day', '2026-02-31']).status, 2)
})

test('digestDays preserves indented sub-bullets and numbered items under goals', () => {
  writeLayout('Goals', GOALS_LAYOUT)
  writeLayout('Day Records', DAY_LAYOUT)
  writeDocFile(
    'Goals',
    'Workdesk',
    '2026-10-01-090000-goals',
    [
      '---',
      'title: "Q4 Goals"',
      'project: Workdesk',
      'branch: none',
      'commit: none',
      'created: 2026-10-01T09:00:00+0000',
      '---',
      '',
      '# Q4 Goals',
      '',
      '## Period',
      '',
      '2026-10-01 to 2026-12-31',
      '',
      '## Goals',
      '',
      '### Faster Checkout',
      '',
      'Speed up checkout.',
      '',
    ].join('\n'),
  )
  writeDocFile(
    'Day Records',
    'Workdesk',
    '2026-12-22-170000-work',
    [
      '---',
      'title: "2026-12-22: Work"',
      'project: Workdesk',
      'branch: none',
      'commit: none',
      'created: 2026-12-22T17:00:00+0000',
      '---',
      '',
      '# 2026-12-22: Work',
      '',
      '## Summary',
      '',
      'Worked on checkout.',
      '',
      '## Work by goal',
      '',
      '### Faster Checkout',
      '',
      '1. Optimized cart query.',
      '  - Cut SQL round-trips in half.',
      '  - Added query timing metric.',
      '',
      '## Other work',
      '',
      '- Reviewed team PRs.',
      '  - Left notes on retry backoff.',
      '',
      '## Not checked',
      '',
      'None.',
      '',
    ].join('\n'),
  )

  const digest = digestDays({ since: '2026-12-22', until: '2026-12-22' })
  assert.match(
    digest,
    /### Faster Checkout\n\n- 2026-12-22: Optimized cart query\.\n  - Cut SQL round-trips in half\.\n  - Added query timing metric\./,
  )
  assert.match(
    digest,
    /## Other work\n\n- 2026-12-22: Reviewed team PRs\.\n  - Left notes on retry backoff\./,
  )
  assert.doesNotMatch(digest, /- 2026-12-22: Cut SQL round-trips/)
  assert.doesNotMatch(digest, /- 2026-12-22: Left notes on retry backoff/)
})

test('PUT task toggle rejects non-checklist sections with 400 and leaves file untouched', async t => {
  writeLayout('Plans', PLAN_LAYOUT)
  const id = '2026-12-24-133000-non-checklist-put'
  const filePath = writeDocFile(
    'Plans',
    'acme-api',
    id,
    makePlanDoc({
      title: 'Non Checklist Toggle Guard',
      goal: '- [ ] Pretend checkbox inside Goal section.',
    }),
  )
  const bytesBefore = readFileSync(filePath)
  const baseUrl = await startServer(t)

  // Section 0 is ## Goal (not a checklist section)
  const resp = await fetch(`${baseUrl}/api/doc/plan/acme-api/${id}/sections/0/tasks/0`, {
    method: 'PUT',
    headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
    body: JSON.stringify({ isDone: true }),
  })
  assert.equal(resp.status, 400)
  const body = await resp.json()
  assert.match(body.error, /not a checklist/i)
  assert.equal(readFileSync(filePath).equals(bytesBefore), true)
})

test('standalone skills fork context, interactive skills remain inline, log stays on session model, and park and voice limit tool costs', () => {
  const readSkill = name => readFileSync(join(PLUGIN_DIR, 'skills', name, 'SKILL.md'), 'utf8')
  const frontMatterOf = text => /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? ''

  const standaloneSkills = ['context', 'goals', 'progress', 'pr-guide', 'review', 'tidy', 'voice']
  for (const name of standaloneSkills) {
    assert.match(frontMatterOf(readSkill(name)), /^context: fork$/m, `${name} sets context: fork`)
  }

  const inlineSkills = ['handoff', 'pickup', 'plan', 'build', 'verify', 'log', 'day', 'draft', 'ticket', 'epic', 'tool', 'setup']
  for (const name of inlineSkills) {
    assert.doesNotMatch(frontMatterOf(readSkill(name)), /^context:\s*fork$/m, `${name} remains inline`)
  }

  assert.doesNotMatch(frontMatterOf(readSkill('log')), /^model:\s*sonnet$/m, 'log stays on warm session model')

  const parkFrontMatter = frontMatterOf(readSkill('park'))
  assert.match(parkFrontMatter, /^name: park$/m)
  assert.match(parkFrontMatter, /^disable-model-invocation: true$/m)
  assert.match(parkFrontMatter, /^allowed-tools: Bash\(workdesk \*\)$/m)

  const voiceSkill = readSkill('voice')
  assert.doesNotMatch(frontMatterOf(voiceSkill), /^allowed-tools:.*gh api/m, 'voice prompts before gh api')
  assert.doesNotMatch(frontMatterOf(voiceSkill), /Bash\(gh pr view \*\)/, 'voice removes unused gh pr view *')
  assert.match(voiceSkill, /first: 50/)
  assert.match(voiceSkill, /first: 15/)
  assert.match(voiceSkill, /comments\(last: 20\)/)
})
