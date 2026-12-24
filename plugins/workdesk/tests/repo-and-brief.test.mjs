import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { describeDocument } from '../scripts/api.mjs'
import {
  invalidateDocumentCache,
  readDocument,
  refileDocuments,
  resolveRepoIdentity,
  splitFrontMatter,
} from '../scripts/documents.mjs'

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const WORKDESK_SCRIPT = join(PLUGIN_DIR, 'scripts', 'workdesk.mjs')
const PLAN_LAYOUT_FILE = join(PLUGIN_DIR, 'layouts', 'plan.json')
const EPIC_LAYOUT = JSON.parse(readFileSync(join(PLUGIN_DIR, 'layouts', 'epic.json'), 'utf8'))

let sandbox
let savedCwd
let savedEnv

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

const initRepo = (dir, remoteUrl) => {
  mkdirSync(dir, { recursive: true })
  assert.equal(runGit(dir, 'init', '-q', '-b', 'main').status, 0)
  assert.equal(runGit(dir, 'commit', '-q', '--allow-empty', '-m', 'initial').status, 0)
  if (remoteUrl !== undefined) {
    assert.equal(runGit(dir, 'remote', 'add', 'origin', remoteUrl).status, 0)
  }
}

const runWorkdesk = (args, { input = '', cwd, env = sandbox.env } = {}) =>
  spawnSync(process.execPath, [WORKDESK_SCRIPT, ...args], {
    input,
    cwd,
    env,
    encoding: 'utf8',
  })

beforeEach(() => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'workdesk-repo-brief-')))
  const homeDir = join(dir, 'home')
  const storeDir = join(dir, 'store')
  const handoffsDir = join(dir, 'handoffs')
  mkdirSync(homeDir, { recursive: true })
  mkdirSync(storeDir, { recursive: true })
  mkdirSync(handoffsDir, { recursive: true })

  savedCwd = process.cwd()
  savedEnv = {
    HOME: process.env.HOME,
    CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR,
    CLAUDE_WORKDESK_DIR: process.env.CLAUDE_WORKDESK_DIR,
    CLAUDE_HANDOFFS_DIR: process.env.CLAUDE_HANDOFFS_DIR,
  }

  const env = {
    ...process.env,
    HOME: homeDir,
    CLAUDE_CONFIG_DIR: join(homeDir, '.claude'),
    CLAUDE_WORKDESK_DIR: storeDir,
    CLAUDE_HANDOFFS_DIR: handoffsDir,
    WORKDESK_PORT: '4998',
    WORKDESK_BROWSER: 'true',
  }

  process.env.HOME = env.HOME
  process.env.CLAUDE_CONFIG_DIR = env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_WORKDESK_DIR = env.CLAUDE_WORKDESK_DIR
  process.env.CLAUDE_HANDOFFS_DIR = env.CLAUDE_HANDOFFS_DIR
  invalidateDocumentCache()

  sandbox = { dir, homeDir, storeDir, handoffsDir, env }
})

afterEach(() => {
  process.chdir(savedCwd)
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

const makePlanMarkdown = (stepsBlock, title = 'Harden API Gateway Routing') => `# ${title}

## Goal

Ensure gateway routing handles multi-tenant traffic safely and deterministically.

## Background

- \`src/router.ts\` dispatches incoming requests by prefix.
- \`src/auth.ts\` verifies bearer tokens on every edge hop.

## Scope

- In: prefix normalization, tenant isolation, and retry budget enforcement.
- Out: billing webhooks and legacy SOAP endpoints.

## Approach

Normalize tenant prefixes before lookup, enforce per-tenant circuit breakers, and verify end-to-end with integration tests.

## Steps

${stepsBlock}

## Risks

- Misconfigured tenant prefix could route traffic to the default pool; mitigated by strict allowlist tests.

## Checks

- \`npm test\` passes with zero failures.

## Open questions

None.
`

test('same-name repos get distinct repo identities while worktrees of the same repo share one', () => {
  const repoA = join(sandbox.dir, 'org-a', 'api')
  const repoB = join(sandbox.dir, 'org-b', 'api')
  const worktreeA = join(sandbox.dir, 'worktrees', 'api-wt')

  initRepo(repoA, 'https://token123@github.com/Org-A/API.git')
  initRepo(repoB, 'git@github.com:org-b/api.git')
  assert.equal(runGit(repoA, 'worktree', 'add', '-q', '-b', 'feat/wt', worktreeA).status, 0)

  process.chdir(repoA)
  assert.equal(resolveRepoIdentity(), 'github.com/org-a/api')
  process.chdir(worktreeA)
  assert.equal(resolveRepoIdentity(), 'github.com/org-a/api')
  process.chdir(repoB)
  assert.equal(resolveRepoIdentity(), 'github.com/org-b/api')

  // Local repos without origin also distinguish paths and share across worktrees
  const localA = join(sandbox.dir, 'local-a', 'api')
  const localB = join(sandbox.dir, 'local-b', 'api')
  const localAWorktree = join(sandbox.dir, 'local-a-wt')
  initRepo(localA)
  initRepo(localB)
  assert.equal(runGit(localA, 'worktree', 'add', '-q', '-b', 'feat/local-wt', localAWorktree).status, 0)

  process.chdir(localA)
  const localAId = resolveRepoIdentity()
  process.chdir(localAWorktree)
  assert.equal(resolveRepoIdentity(), localAId)
  process.chdir(localB)
  assert.notEqual(resolveRepoIdentity(), localAId)
  assert.match(localAId, /^local:/)

  // Save in repoA and worktreeA vs repoB: front matter records distinct repo values
  const simplePlan = makePlanMarkdown(
    '- [ ] 1. Update router (about 10 minutes)\n  - Done when: router test passes.\n',
  )
  const saveA = runWorkdesk(['save', '--no-open', PLAN_LAYOUT_FILE], { input: simplePlan, cwd: repoA })
  assert.equal(saveA.status, 0, saveA.stderr)
  const pathA = /^Saved plan: (.+)$/m.exec(saveA.stdout)?.[1]
  assert.equal(splitFrontMatter(readFileSync(pathA, 'utf8')).fields.repo, 'github.com/org-a/api')

  const saveWt = runWorkdesk(['save', '--no-open', PLAN_LAYOUT_FILE], {
    input: makePlanMarkdown(
      '- [ ] 1. Update router in worktree (about 10 minutes)\n  - Done when: router test passes.\n',
      'Worktree Plan',
    ),
    cwd: worktreeA,
  })
  assert.equal(saveWt.status, 0, saveWt.stderr)
  const pathWt = /^Saved plan: (.+)$/m.exec(saveWt.stdout)?.[1]
  assert.equal(splitFrontMatter(readFileSync(pathWt, 'utf8')).fields.repo, 'github.com/org-a/api')

  const saveB = runWorkdesk(['save', '--no-open', PLAN_LAYOUT_FILE], {
    input: makePlanMarkdown(
      '- [ ] 1. Update billing router (about 10 minutes)\n  - Done when: billing test passes.\n',
      'Billing API Plan',
    ),
    cwd: repoB,
  })
  assert.equal(saveB.status, 0, saveB.stderr)
  const pathB = /^Saved plan: (.+)$/m.exec(saveB.stdout)?.[1]
  assert.equal(splitFrontMatter(readFileSync(pathB, 'utf8')).fields.repo, 'github.com/org-b/api')
})

test('workdesk show outputs Repo and Repo mismatch when viewed from another repo with the same folder name', () => {
  const repoA = join(sandbox.dir, 'team-a', 'api')
  const repoB = join(sandbox.dir, 'team-b', 'api')
  initRepo(repoA, 'ssh://git@github.com/team-a/api.git')
  initRepo(repoB, 'https://github.com/team-b/api.git')

  const planText = makePlanMarkdown(
    '- [ ] 1. Add tenant header check (about 10 minutes)\n  - Done when: header test passes.\n',
  )
  const saved = runWorkdesk(['save', '--no-open', PLAN_LAYOUT_FILE], { input: planText, cwd: repoA })
  assert.equal(saved.status, 0, saved.stderr)
  const savedPath = /^Saved plan: (.+)$/m.exec(saved.stdout)?.[1]
  const planId = savedPath.split('/').at(-1).replace(/\.md$/, '')

  // Same repo: shows Repo: and NO Repo mismatch:
  const shownSame = runWorkdesk(['show', 'plan', planId], { cwd: repoA })
  assert.equal(shownSame.status, 0, shownSame.stderr)
  assert.match(shownSame.stdout, /^Repo: github\.com\/team-a\/api$/m)
  assert.doesNotMatch(shownSame.stdout, /^Repo mismatch:/m)

  // Wrong `api` repo (also on clean `main`): catches mismatch immediately
  const shownWrong = runWorkdesk(['show', 'plan', planId], { cwd: repoB })
  assert.equal(shownWrong.status, 0, shownWrong.stderr)
  assert.match(shownWrong.stdout, /^Repo: github\.com\/team-a\/api$/m)
  assert.match(
    shownWrong.stdout,
    /^Repo mismatch: saved in github\.com\/team-a\/api, current checkout is github\.com\/team-b\/api$/m,
  )
})

test('workdesk show --step projects step N with transitive dependencies and 1-line summaries', () => {
  const repoDir = join(sandbox.dir, 'acme-api')
  initRepo(repoDir, 'https://github.com/acme/api.git')
  mkdirSync(join(repoDir, 'src'), { recursive: true })
  for (let i = 1; i <= 6; i += 1) {
    writeFileSync(join(repoDir, 'src', `step-${i}.ts`), `export const step${i} = ${i}\n`)
  }

  const detailedNote = index =>
    `  - Read: \`src/step-${index}.ts\` and verify all edge cases around timeout handling, backoff, and tenant isolation.\n` +
    `  - Implementation detail: emit structured audit telemetry with correlation ID, tenant slug, and retry count for step ${index}.\n` +
    `  - Edge cases: handle empty headers, expired tokens, malformed payloads, and upstream 503 responses cleanly for step ${index}.\n`

  const stepsBlock = [
    '- [x] 1. Define shared tenant error types (about 10 minutes)',
    detailedNote(1) + '  - Done when: error types compile cleanly.',
    '- [ ] 2. Build prefix normalizer helper (about 15 minutes)',
    '  - Depends on: step 1',
    detailedNote(2) + '  - Done when: unit tests for prefix normalizer pass.',
    '- [x] 3. Unrelated metrics collector setup (about 15 minutes)',
    detailedNote(3) + '  - Done when: metrics registry exports counters.',
    '- [ ] 4. Unrelated admin dashboard route (about 20 minutes)',
    '  - Depends on: step 3',
    detailedNote(4) + '  - Done when: admin route returns 200.',
    '- [ ] 5. Wire tenant router middleware (about 25 minutes)',
    '  - Depends on: step 2',
    detailedNote(5) + '  - Done when: integration tests for tenant routing pass.',
    '- [ ] 6. Remove deprecated fallback route (about 10 minutes)',
    '  - Depends on: step 5',
    detailedNote(6) + '  - Done when: legacy fallback route test fails with 404.',
  ].join('\n')

  const saved = runWorkdesk(['save', '--no-open', PLAN_LAYOUT_FILE], {
    input: makePlanMarkdown(stepsBlock),
    cwd: repoDir,
  })
  assert.equal(saved.status, 0, saved.stderr)
  const savedPath = /^Saved plan: (.+)$/m.exec(saved.stdout)?.[1]
  const planId = savedPath.split('/').at(-1).replace(/\.md$/, '')

  const fullOut = runWorkdesk(['show', 'plan', planId], { cwd: repoDir })
  assert.equal(fullOut.status, 0, fullOut.stderr)

  const briefOut = runWorkdesk(['show', 'plan', planId, '--step', '5'], { cwd: repoDir })
  assert.equal(briefOut.status, 0, briefOut.stderr)

  // Non-step sections are kept in full
  for (const sectionHeading of ['## Goal', '## Background', '## Scope', '## Approach', '## Risks', '## Checks', '## Open questions']) {
    assert.ok(briefOut.stdout.includes(sectionHeading), `includes ${sectionHeading}`)
  }

  // Step 5 and its transitive dependencies (step 2 -> step 1) are included in full
  assert.ok(briefOut.stdout.includes('Implementation detail: emit structured audit telemetry with correlation ID, tenant slug, and retry count for step 5.'))
  assert.ok(briefOut.stdout.includes('Implementation detail: emit structured audit telemetry with correlation ID, tenant slug, and retry count for step 2.'))
  assert.ok(briefOut.stdout.includes('Implementation detail: emit structured audit telemetry with correlation ID, tenant slug, and retry count for step 1.'))

  // Unrelated steps 3, 4, 6 are compacted to 1-line summaries (without indented details)
  assert.match(briefOut.stdout, /^- \[x\] 3\. Unrelated metrics collector setup \(about 15 minutes\)$/m)
  assert.match(briefOut.stdout, /^- \[ \] 4\. Unrelated admin dashboard route \(about 20 minutes\) \(Depends on: step 3\)$/m)
  assert.match(briefOut.stdout, /^- \[ \] 6\. Remove deprecated fallback route \(about 10 minutes\) \(Depends on: step 5\)$/m)
  assert.doesNotMatch(briefOut.stdout, /for step 3\./)
  assert.doesNotMatch(briefOut.stdout, /for step 4\./)
  assert.doesNotMatch(briefOut.stdout, /for step 6\./)

  // Significantly smaller in bytes than full output
  assert.ok(
    Buffer.byteLength(briefOut.stdout, 'utf8') < Buffer.byteLength(fullOut.stdout, 'utf8') * 0.75,
    `expected brief (${Buffer.byteLength(briefOut.stdout)}B) to be significantly smaller than full (${Buffer.byteLength(fullOut.stdout)}B)`,
  )

  // Invalid or missing step exits with code 2
  const missingStep = runWorkdesk(['show', 'plan', planId, '--step', '99'], { cwd: repoDir })
  assert.equal(missingStep.status, 2)
  assert.match(missingStep.stderr, /Step 99 does not exist/)

  const badStep = runWorkdesk(['show', 'plan', planId, '--step', '0'], { cwd: repoDir })
  assert.equal(badStep.status, 2)
})

test('workdesk show tracks Verification: pending vs Verified: <sha> and describeDocument exposes repo and verifiedCommit', () => {
  const repoDir = join(sandbox.dir, 'acme-api')
  initRepo(repoDir, 'https://github.com/acme/api.git')
  const headSha = runGit(repoDir, 'rev-parse', '--short', 'HEAD').stdout.trim()

  const planText = makePlanMarkdown(
    '- [x] 1. Ship verification check (about 10 minutes)\n  - Done when: check passes.\n',
  )
  const saved = runWorkdesk(['save', '--no-open', PLAN_LAYOUT_FILE], { input: planText, cwd: repoDir })
  assert.equal(saved.status, 0, saved.stderr)
  const savedPath = /^Saved plan: (.+)$/m.exec(saved.stdout)?.[1]
  const planId = savedPath.split('/').at(-1).replace(/\.md$/, '')

  // All steps ticked without verified_commit -> Verification: pending
  const pendingOut = runWorkdesk(['show', 'plan', planId], { cwd: repoDir })
  assert.equal(pendingOut.status, 0, pendingOut.stderr)
  assert.match(pendingOut.stdout, /^Verification: pending$/m)
  assert.doesNotMatch(pendingOut.stdout, /^Verified:/m)

  // describeDocument includes repo, omits verifiedCommit before verification
  const docBefore = readDocument('plan', 'acme-api', planId)
  const describedBefore = describeDocument(docBefore)
  assert.equal(describedBefore.repo, 'github.com/acme/api')
  assert.equal(Object.hasOwn(describedBefore, 'verifiedCommit'), false)

  // Run mark-verified -> records HEAD short sha and updates show + describeDocument
  const marked = runWorkdesk(['mark-verified', savedPath], { cwd: repoDir })
  assert.equal(marked.status, 0, marked.stderr)
  assert.equal(marked.stdout, `Verified: ${headSha}\n`)

  const verifiedOut = runWorkdesk(['show', 'plan', planId], { cwd: repoDir })
  assert.equal(verifiedOut.status, 0, verifiedOut.stderr)
  assert.match(verifiedOut.stdout, new RegExp(`^Verified: ${headSha}$`, 'm'))
  assert.doesNotMatch(verifiedOut.stdout, /^Verification: pending$/m)

  const docAfter = readDocument('plan', 'acme-api', planId)
  const describedAfter = describeDocument(docAfter)
  assert.equal(describedAfter.repo, 'github.com/acme/api')
  assert.equal(describedAfter.verifiedCommit, headSha)

  // Explicit commit arg works too
  const explicit = runWorkdesk(['mark-verified', savedPath, 'deadbeef'], { cwd: repoDir })
  assert.equal(explicit.status, 0, explicit.stderr)
  assert.equal(explicit.stdout, 'Verified: deadbeef\n')
  assert.match(runWorkdesk(['show', 'plan', planId], { cwd: repoDir }).stdout, /^Verified: deadbeef$/m)
})

test('refileDocuments strips repo front-matter field alongside cwd, branch, and commit', () => {
  const epicsDir = join(sandbox.storeDir, 'Epics', 'acme-api')
  mkdirSync(epicsDir, { recursive: true })
  const epicId = '2026-12-24-140000-refile-repo'
  const oldPath = join(epicsDir, `${epicId}.md`)

  writeFileSync(
    oldPath,
    [
      '---',
      'title: "Refile Repo Epic"',
      'project: acme-api',
      'branch: feat/test',
      'commit: abc1234',
      'created: 2026-12-24T14:00:00+0000',
      'cwd: /tmp/acme-api',
      'repo: github.com/acme/api',
      '---',
      '',
      '# Refile Repo Epic',
      '',
      '## Epic link',
      '',
      'None.',
      '',
      '## Goal',
      '',
      'Test refiling.',
      '',
      '## Background',
      '',
      'None.',
      '',
      '## Repositories',
      '',
      'None.',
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
    ].join('\n'),
  )

  const moved = refileDocuments(EPIC_LAYOUT)
  assert.equal(moved.length, 1)
  assert.equal(existsSync(oldPath), false)

  const movedText = readFileSync(moved[0].path, 'utf8')
  assert.match(movedText, /^project: Workdesk$/m)
  assert.match(movedText, /^branch: none$/m)
  assert.match(movedText, /^commit: none$/m)
  assert.doesNotMatch(movedText, /^cwd:/m)
  assert.doesNotMatch(movedText, /^repo:/m)
})
