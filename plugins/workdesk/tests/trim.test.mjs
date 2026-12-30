import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'

import { WORKDESK_SCRIPT } from './helpers/sandbox.mjs'

let tempDir
let trimFile

const runTrim = (...args) =>
  spawnSync(process.execPath, [WORKDESK_SCRIPT, 'trim', ...args], {
    encoding: 'utf8',
    env: { ...process.env, WORKDESK_TRIM_FILE: trimFile },
  })

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'workdesk-trim-test-'))
  trimFile = join(tempDir, 'trimmed-tools.json')
})

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true })
})

test('status reports empty state and recommendations before any trim file exists', () => {
  const res = runTrim('status')
  assert.equal(res.status, 0, res.stderr)
  assert.match(res.stdout, /Currently disabled: none/)
  assert.match(res.stdout, /Recommended to trim/)
  assert.match(res.stdout, /NotebookEdit/)
  assert.match(res.stdout, /EnterPlanMode/)
  assert.equal(existsSync(trimFile), false)

  const jsonRes = runTrim('status', '--json')
  assert.equal(jsonRes.status, 0)
  assert.deepEqual(JSON.parse(jsonRes.stdout), { disabled: [] })
})

test('status with --available counts live tools and summarizes MCP servers', () => {
  const available = [
    'Read',
    'Bash',
    'NotebookEdit',
    'EnterPlanMode',
    'mcp__slack__post_message',
    'mcp__slack__list_channels',
    'mcp__jira__get_issue',
  ].join(',')

  const res = runTrim('status', '--available', available)
  assert.equal(res.status, 0, res.stderr)
  assert.match(res.stdout, /Tools in session: 7 total \(0 trimmed via Workdesk\)/)
  assert.match(res.stdout, /mcp__slack \(2 tools\)/)
  assert.match(res.stdout, /mcp__jira \(1 tool\)/)
})

test('apply trims recommended tools, optionally includes --web, and respects --available', () => {
  const first = runTrim('apply', '--available', 'Read,Bash,NotebookEdit,EnterPlanMode,WebSearch', '--json')
  assert.equal(first.status, 0, first.stderr)
  const firstData = JSON.parse(first.stdout)
  assert.deepEqual(firstData.added, ['NotebookEdit', 'EnterPlanMode'])
  assert.deepEqual(firstData.disabled, ['EnterPlanMode', 'NotebookEdit'])
  assert.equal(statSync(trimFile).mode & 0o777, 0o600)

  const withWeb = runTrim('apply', '--web', '--available', 'Read,Bash,NotebookEdit,EnterPlanMode,WebSearch,WebFetch', '--json')
  assert.equal(withWeb.status, 0, withWeb.stderr)
  const withWebData = JSON.parse(withWeb.stdout)
  assert.deepEqual(withWebData.added, ['WebFetch', 'WebSearch'])
  assert.deepEqual(withWebData.disabled, ['EnterPlanMode', 'NotebookEdit', 'WebFetch', 'WebSearch'])
})

test('off disables tools and MCP server prefixes while rejecting core protected and invalid entries', () => {
  const res = runTrim('off', 'NotebookEdit', 'mcp__slack__*', 'mcp__jira__', 'Read', 'Bash', 'Agent', 'bad name!', '--json')
  assert.equal(res.status, 0, res.stderr)
  const data = JSON.parse(res.stdout)
  assert.deepEqual(data.added, ['NotebookEdit', 'mcp__slack', 'mcp__jira'])
  assert.deepEqual(data.disabled, ['NotebookEdit', 'mcp__jira', 'mcp__slack'])
  assert.deepEqual(data.rejected, ['Read', 'Bash', 'Agent', 'bad name!'])

  const status = runTrim(
    'status',
    '--available',
    'Read,NotebookEdit,mcp__slack__post,mcp__slack__list,mcp__github__pr',
  )
  assert.equal(status.status, 0)
  assert.match(status.stdout, /Tools in session: 5 total \(3 trimmed via Workdesk\)/)
  assert.match(status.stdout, /mcp__slack \(2 tools\) \[trimmed\]/)
})

test('on re-enables individual tools and clears specific tools under a re-enabled mcp__server', () => {
  assert.equal(runTrim('off', 'NotebookEdit', 'mcp__slack', 'mcp__slack__post_message', 'mcp__jira__get_issue').status, 0)

  const res = runTrim('on', 'mcp__slack', 'NotebookEdit', '--json')
  assert.equal(res.status, 0, res.stderr)
  const data = JSON.parse(res.stdout)
  assert.deepEqual(data.disabled, ['mcp__jira__get_issue'])
  assert.ok(data.removed.includes('mcp__slack'))
  assert.ok(data.removed.includes('mcp__slack__post_message'))
  assert.ok(data.removed.includes('NotebookEdit'))
})

test('reset clears all trimmed tools and reports count', () => {
  assert.equal(runTrim('off', 'NotebookEdit', 'WebSearch').status, 0)
  const res = runTrim('reset')
  assert.equal(res.status, 0, res.stderr)
  assert.match(res.stdout, /Re-enabled all 2 trimmed tools/)

  const persisted = JSON.parse(readFileSync(trimFile, 'utf8'))
  assert.deepEqual(persisted, { version: 1, disabled: [] })
})

test('read ignores core protected tools even if manually edited into the JSON file', () => {
  writeFileSync(trimFile, JSON.stringify({ version: 1, disabled: ['Read', 'Bash', 'ToolSearch', 'NotebookEdit'] }))
  const res = runTrim('status', '--json')
  assert.equal(res.status, 0)
  assert.deepEqual(JSON.parse(res.stdout), { disabled: ['NotebookEdit'] })
})

test('missing args or unknown subcommand exit with status 1', () => {
  assert.equal(runTrim('off').status, 1)
  assert.equal(runTrim('on').status, 1)
  assert.equal(runTrim('wat').status, 1)
})
