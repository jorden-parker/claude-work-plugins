import assert from 'node:assert/strict'
import { test } from 'node:test'

import { formatShellPlan, selectPreCommitPlan } from '../../../.githooks/select-tests.mjs'

test('selectPreCommitPlan runs only affected tests and scoped lint/tsc for focused src/ edits', () => {
  const plan = selectPreCommitPlan(['plugins/workdesk/src/terminal-markdown.mts'], {})
  assert.equal(plan.runLint, true)
  assert.equal(plan.runTypecheck, true)
  assert.deepEqual(plan.lintTargets, ['src'])
  assert.deepEqual(plan.typecheckTargets, ['scripts'])
  assert.equal(plan.buildScripts, true)
  assert.equal(plan.buildWeb, false)
  assert.equal(plan.runApp, false)
  assert.ok(plan.scriptTests.includes('plugins/workdesk/tests/terminal-markdown.test.mjs'))
  assert.ok(plan.scriptTests.includes('plugins/workdesk/tests/browser-driver.test.mjs'))
  assert.ok(plan.scriptTests.includes('plugins/workdesk/tests/prompt-enhancer.test.mjs'))
  assert.equal(plan.scriptTests.includes('plugins/workdesk/tests/browser.test.mjs'), false)
  assert.equal(plan.scriptTests.includes('plugins/workdesk/tests/save-and-layouts.test.mjs'), false)

  // build:scripts already typechecks src/, so formatShellPlan skips duplicate tsc_scripts.
  const shell = formatShellPlan(plan)
  assert.match(shell, /^lint_src='1'$/m)
  assert.match(shell, /^lint_hooks='0'$/m)
  assert.match(shell, /^lint_app='0'$/m)
  assert.match(shell, /^tsc_scripts='0'$/m)
  assert.match(shell, /^tsc_hooks='0'$/m)
  assert.match(shell, /^tsc_app='0'$/m)
  assert.match(shell, /^build_scripts='1'$/m)
})

test('selectPreCommitPlan runs Vitest without Chromium for web UI edits and runs Chromium for browser core edits', () => {
  const uiPlan = selectPreCommitPlan(['plugins/workdesk/app/src/components/runs-page.tsx'], {})
  assert.equal(uiPlan.buildWeb, true)
  assert.equal(uiPlan.runApp, true)
  assert.deepEqual(uiPlan.lintTargets, ['app'])
  assert.deepEqual(uiPlan.typecheckTargets, ['app'])
  assert.equal(uiPlan.scriptTests.length, 0)
  // build:web already runs tsc --noEmit in app/, so formatShellPlan skips duplicate tsc_app.
  const uiShell = formatShellPlan(uiPlan)
  assert.match(uiShell, /^tsc_app='0'$/m)
  assert.match(uiShell, /^build_web='1'$/m)

  const browserCorePlan = selectPreCommitPlan(['plugins/workdesk/src/browser-cdp.mts'], {})
  assert.ok(browserCorePlan.scriptTests.includes('plugins/workdesk/tests/browser.test.mjs'))
  assert.ok(browserCorePlan.scriptTests.includes('plugins/workdesk/tests/browser-driver.test.mjs'))

  // Backend src/ edits like run-ledger or claude-driver should not trigger jsdom app tests.
  const backendPlan = selectPreCommitPlan(['plugins/workdesk/src/run-ledger.mts'], {})
  assert.equal(backendPlan.runApp, false)
  assert.ok(backendPlan.scriptTests.includes('plugins/workdesk/tests/run-ledger.test.mjs'))
})

test('selectPreCommitPlan supports WORKDESK_PRECOMMIT_FULL=1 for full suite runs', () => {
  const full = selectPreCommitPlan(['README.md'], { WORKDESK_PRECOMMIT_FULL: '1' })
  assert.deepEqual(full.lintTargets, ['app', 'hooks', 'src'])
  assert.deepEqual(full.typecheckTargets, ['app', 'hooks', 'scripts'])
  assert.equal(full.runApp, true)
  assert.equal(full.runHooks, true)
  assert.equal(full.runInstall, true)
  assert.ok(full.scriptTests.includes('plugins/workdesk/tests/browser.test.mjs'))
  assert.ok(full.scriptTests.length > 25)
  const fullShell = formatShellPlan(full)
  assert.match(fullShell, /^tsc_scripts='1'$/m)
  assert.match(fullShell, /^tsc_hooks='1'$/m)
  assert.match(fullShell, /^tsc_app='1'$/m)
})
