import assert from 'node:assert/strict'
import { test } from 'node:test'

import { selectPreCommitPlan } from '../../../.githooks/select-tests.mjs'

test('selectPreCommitPlan runs only affected tests for focused src/ edits', () => {
  const plan = selectPreCommitPlan(['plugins/workdesk/src/terminal-markdown.mts'], {})
  assert.equal(plan.runLint, true)
  assert.equal(plan.runTypecheck, true)
  assert.equal(plan.buildScripts, true)
  assert.equal(plan.buildWeb, false)
  assert.equal(plan.runApp, false)
  assert.ok(plan.scriptTests.includes('plugins/workdesk/tests/terminal-markdown.test.mjs'))
  assert.ok(plan.scriptTests.includes('plugins/workdesk/tests/browser-driver.test.mjs'))
  assert.ok(plan.scriptTests.includes('plugins/workdesk/tests/prompt-enhancer.test.mjs'))
  assert.equal(plan.scriptTests.includes('plugins/workdesk/tests/browser.test.mjs'), false)
  assert.equal(plan.scriptTests.includes('plugins/workdesk/tests/save-and-layouts.test.mjs'), false)
})

test('selectPreCommitPlan runs Vitest without Chromium for web UI edits and runs Chromium for browser core edits', () => {
  const uiPlan = selectPreCommitPlan(['plugins/workdesk/app/src/components/runs-page.tsx'], {})
  assert.equal(uiPlan.buildWeb, true)
  assert.equal(uiPlan.runApp, true)
  assert.equal(uiPlan.scriptTests.length, 0)

  const browserCorePlan = selectPreCommitPlan(['plugins/workdesk/src/browser-cdp.mts'], {})
  assert.ok(browserCorePlan.scriptTests.includes('plugins/workdesk/tests/browser.test.mjs'))
  assert.ok(browserCorePlan.scriptTests.includes('plugins/workdesk/tests/browser-driver.test.mjs'))
})

test('selectPreCommitPlan supports WORKDESK_PRECOMMIT_FULL=1 for full suite runs', () => {
  const full = selectPreCommitPlan(['README.md'], { WORKDESK_PRECOMMIT_FULL: '1' })
  assert.equal(full.runApp, true)
  assert.equal(full.runHooks, true)
  assert.equal(full.runInstall, true)
  assert.ok(full.scriptTests.includes('plugins/workdesk/tests/browser.test.mjs'))
  assert.ok(full.scriptTests.length > 25)
})
