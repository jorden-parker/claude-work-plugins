import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'

import { WORKDESK_SCRIPT } from './helpers/sandbox.mjs'

let tempDir
let trimFile
let catalogFile

const runTrim = (args, { input } = {}) =>
  spawnSync(process.execPath, [WORKDESK_SCRIPT, 'trim', ...args], {
    encoding: 'utf8',
    input,
    env: { ...process.env, WORKDESK_TRIM_FILE: trimFile },
  })

const SAMPLE_CATALOG = [
  { name: 'Read', description: 'Reads a file from disk.', mcp: false },
  { name: 'Bash', description: 'Executes a shell command.', mcp: false },
  { name: 'LSP', description: 'Language server queries.', mcp: false },
  { name: 'Artifact', description: 'Publishes an HTML artifact to claude.ai.', mcp: false },
  { name: 'NotebookEdit', description: 'Edits Jupyter notebooks.', mcp: false },
  { name: 'WebSearch', description: 'Searches the web.', mcp: false },
  { name: 'WebFetch', description: 'Fetches a URL.', mcp: false },
  { name: 'BrandNewFutureTool', description: 'Some brand new tool added in a future Claude Code update.', mcp: false },
  { name: 'mcp__github__get_pr', description: 'Get PR details.', mcp: true },
  { name: 'mcp__github__delete_repo', description: 'Delete a repo.', mcp: true },
  { name: 'mcp__slack__post_message', description: 'Post to Slack.', mcp: true },
]

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'workdesk-trim-test-'))
  trimFile = join(tempDir, 'trimmed-tools.json')
  catalogFile = join(tempDir, 'tool-catalog.json')
})

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true })
})

test('status reports empty denylist state and snapshot hint before any files exist', () => {
  const res = runTrim(['status'])
  assert.equal(res.status, 0, res.stderr)
  assert.match(res.stdout, /Mode: denylist/)
  assert.match(res.stdout, /no snapshot yet/i)
  assert.equal(existsSync(trimFile), false)

  const jsonRes = runTrim(['status', '--json'])
  assert.equal(jsonRes.status, 0)
  assert.deepEqual(JSON.parse(jsonRes.stdout), {
    version: 2,
    mode: 'denylist',
    disabled: [],
    allowed: [],
    catalogCount: 0,
    catalogUpdatedAt: null,
  })
})

test('snapshot stores live tool catalog atomically with 0600 mode and skips redundant rewrites', () => {
  const first = runTrim(['snapshot', '--json'], { input: JSON.stringify(SAMPLE_CATALOG) })
  assert.equal(first.status, 0, first.stderr)
  const firstData = JSON.parse(first.stdout)
  assert.equal(firstData.count, SAMPLE_CATALOG.length)
  assert.equal(firstData.changed, true)
  assert.equal(statSync(catalogFile).mode & 0o777, 0o600)

  const second = runTrim(['snapshot', '--json'], { input: JSON.stringify(SAMPLE_CATALOG) })
  assert.equal(second.status, 0, second.stderr)
  assert.equal(JSON.parse(second.stdout).changed, false)

  const status = runTrim(['status'])
  assert.equal(status.status, 0)
  assert.match(status.stdout, /Live tools: 11 total \(11 kept, 0 trimmed\)/)
  assert.match(status.stdout, /Artifact — Publishes an HTML artifact/)
  assert.match(status.stdout, /BrandNewFutureTool/)
  assert.match(status.stdout, /mcp__github \(2 tools\) \[kept\]/)
})

test('apply enables allowlist mode, auto-trims unknown future tools, and keeps core tools + --web', () => {
  assert.equal(runTrim(['snapshot'], { input: JSON.stringify(SAMPLE_CATALOG) }).status, 0)

  const applied = runTrim(['apply', '--json'])
  assert.equal(applied.status, 0, applied.stderr)
  const appliedData = JSON.parse(applied.stdout)
  assert.equal(appliedData.config.mode, 'allowlist')
  assert.deepEqual(appliedData.config.allowed, [])
  assert.equal(statSync(trimFile).mode & 0o777, 0o600)

  const status = runTrim(['status'])
  assert.equal(status.status, 0)
  assert.match(status.stdout, /Mode: allowlist/)
  assert.match(status.stdout, /Live tools: 11 total \(3 kept, 8 trimmed\)/)
  assert.match(status.stdout, /BrandNewFutureTool/)
  assert.match(status.stdout, /mcp__github \(2 tools\) \[trimmed\]/)

  const withWeb = runTrim(['apply', '--web', '--json'])
  assert.equal(withWeb.status, 0, withWeb.stderr)
  assert.deepEqual(JSON.parse(withWeb.stdout).config.allowed, ['WebFetch', 'WebSearch'])
})

test('allow and off support server prefixes, exact-tool overrides, and always protect core tools', () => {
  assert.equal(runTrim(['snapshot'], { input: JSON.stringify(SAMPLE_CATALOG) }).status, 0)
  assert.equal(runTrim(['apply']).status, 0)

  // Allow an MCP server (with wildcard normalization) and a built-in tool
  const allowRes = runTrim(['allow', 'mcp__github__*', 'WebSearch', '--json'])
  assert.equal(allowRes.status, 0, allowRes.stderr)
  assert.deepEqual(JSON.parse(allowRes.stdout).config.allowed, ['WebSearch', 'mcp__github'])

  // Disable one dangerous tool inside the allowed MCP server while keeping the rest
  const overrideRes = runTrim(['off', 'mcp__github__delete_repo', 'Read', 'LSP', 'bad name!', '--json'])
  assert.equal(overrideRes.status, 0, overrideRes.stderr)
  const overrideData = JSON.parse(overrideRes.stdout)
  assert.deepEqual(overrideData.added, ['mcp__github__delete_repo'])
  assert.deepEqual(overrideData.rejected, ['Read', 'LSP', 'bad name!'])

  const status = runTrim(['status'])
  assert.equal(status.status, 0)
  // Kept: Read, Bash, LSP (3 core) + WebSearch (1) + mcp__github__get_pr (1) = 5 kept, 6 trimmed
  assert.match(status.stdout, /Live tools: 11 total \(5 kept, 6 trimmed\)/)
  assert.match(status.stdout, /mcp__github \(2 tools\) \[1\/2 kept\]/)
  assert.match(status.stdout, /mcp__slack \(1 tool\) \[trimmed\]/)

  // Re-allowing the whole server clears the explicit disable override
  const reallow = runTrim(['allow', 'mcp__github', '--json'])
  assert.equal(reallow.status, 0)
  assert.deepEqual(JSON.parse(reallow.stdout).config.disabled, [])
})

test('reset returns to denylist with empty lists', () => {
  assert.equal(runTrim(['apply', '--web']).status, 0)
  assert.equal(runTrim(['allow', 'mcp__github']).status, 0)
  const res = runTrim(['reset'])
  assert.equal(res.status, 0, res.stderr)
  assert.match(res.stdout, /Reset to default/)

  const persisted = JSON.parse(readFileSync(trimFile, 'utf8'))
  assert.deepEqual(persisted, { version: 2, mode: 'denylist', disabled: [], allowed: [] })
})

test('reads legacy v1 trimmed-tools.json and strips core protected tools', () => {
  writeFileSync(trimFile, JSON.stringify({ version: 1, disabled: ['Read', 'LSP', 'ToolSearch', 'NotebookEdit'] }))
  const res = runTrim(['status', '--json'])
  assert.equal(res.status, 0)
  const data = JSON.parse(res.stdout)
  assert.equal(data.mode, 'denylist')
  assert.deepEqual(data.disabled, ['NotebookEdit'])
  assert.deepEqual(data.allowed, [])
})

test('missing args or invalid JSON snapshot or unknown subcommand exit with status 1', () => {
  assert.equal(runTrim(['off']).status, 1)
  assert.equal(runTrim(['allow']).status, 1)
  assert.equal(runTrim(['wat']).status, 1)
  assert.equal(runTrim(['snapshot'], { input: 'not-json' }).status, 1)
})
