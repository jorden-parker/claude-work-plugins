#!/usr/bin/env node
// Fast, deterministic staged-file test selector for .githooks/pre-commit.
// Uses the static import graph across plugins/workdesk/src/*.mts and
// plugins/workdesk/tests/*.test.mjs so commits only run affected tests
// (set WORKDESK_PRECOMMIT_FULL=1 or run `npm run check` for the full suite).

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const REPO_ROOT = process.cwd()
const SRC_DIR = join(REPO_ROOT, 'plugins/workdesk/src')
const TESTS_DIR = join(REPO_ROOT, 'plugins/workdesk/tests')
const BROWSER_TEST = 'plugins/workdesk/tests/browser.test.mjs'

const CORE_CLI_MODULES = new Set([
  'workdesk',
  'documents',
  'kept-files',
  'changes',
  'format',
  'names',
  'layouts',
])

const BROWSER_CORE_MODULES = new Set([
  'browser',
  'browser-actions',
  'browser-allow',
  'browser-cdp',
  'browser-png',
  'browser-session',
])

const shQuote = value => `'${String(value).replace(/'/g, "'\\''")}'`

const extractRelativeImports = (source, prefix) => {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(?:from\\s+|import\\s*\\(\\s*)['"]${escaped}([A-Za-z0-9._-]+)\\.mjs['"]`, 'g')
  const found = new Set()
  let match
  while ((match = re.exec(source)) !== null) {
    found.add(match[1])
  }
  return found
}

const buildDependencyMaps = () => {
  // reverseSrcDeps: moduleName -> Set<moduleName that imports it> (excluding workdesk.mts dispatcher)
  const reverseSrcDeps = new Map()
  if (existsSync(SRC_DIR)) {
    for (const file of readdirSync(SRC_DIR)) {
      if (!file.endsWith('.mts')) continue
      const mod = file.slice(0, -4)
      if (mod === 'workdesk') continue
      const content = readFileSync(join(SRC_DIR, file), 'utf8')
      for (const dep of extractRelativeImports(content, './')) {
        if (!reverseSrcDeps.has(dep)) reverseSrcDeps.set(dep, new Set())
        reverseSrcDeps.get(dep).add(mod)
      }
    }
  }

  // testsByModule: moduleName -> Set<testFilePath>
  // testsByHelper: helperBaseName -> Set<testFilePath>
  const testsByModule = new Map()
  const testsByHelper = new Map()
  const allTestFiles = []
  if (existsSync(TESTS_DIR)) {
    for (const file of readdirSync(TESTS_DIR).sort()) {
      if (!file.endsWith('.test.mjs')) continue
      const relPath = `plugins/workdesk/tests/${file}`
      allTestFiles.push(relPath)
      const content = readFileSync(join(TESTS_DIR, file), 'utf8')
      for (const mod of extractRelativeImports(content, '../scripts/')) {
        if (!testsByModule.has(mod)) testsByModule.set(mod, new Set())
        testsByModule.get(mod).add(relPath)
      }
      for (const helper of extractRelativeImports(content, './')) {
        if (!testsByHelper.has(helper)) testsByHelper.set(helper, new Set())
        testsByHelper.get(helper).add(relPath)
      }
    }
  }

  return { reverseSrcDeps, testsByModule, testsByHelper, allTestFiles }
}

const reverseClosure = (startMod, reverseSrcDeps) => {
  const visited = new Set([startMod])
  const queue = [startMod]
  while (queue.length > 0) {
    const cur = queue.shift()
    const dependents = reverseSrcDeps.get(cur)
    if (!dependents) continue
    for (const dep of dependents) {
      if (!visited.has(dep)) {
        visited.add(dep)
        queue.push(dep)
      }
    }
  }
  return visited
}

export const selectPreCommitPlan = (stagedFiles, env = process.env) => {
  const { reverseSrcDeps, testsByModule, testsByHelper, allTestFiles } = buildDependencyMaps()
  const nonBrowserTests = allTestFiles.filter(f => f !== BROWSER_TEST)

  const lintTargets = new Set()
  const typecheckTargets = new Set()
  const plan = {
    runLint: false,
    runTypecheck: false,
    buildScripts: false,
    buildWeb: false,
    runApp: false,
    runHooks: false,
    runInstall: false,
    scriptTests: new Set(),
  }

  if (env.WORKDESK_PRECOMMIT_FULL === '1') {
    lintTargets.add('app')
    lintTargets.add('hooks')
    lintTargets.add('src')
    typecheckTargets.add('app')
    typecheckTargets.add('hooks')
    typecheckTargets.add('scripts')
    plan.runLint = true
    plan.runTypecheck = true
    plan.runApp = true
    plan.runHooks = true
    plan.runInstall = true
    for (const f of allTestFiles) plan.scriptTests.add(f)
    for (const file of stagedFiles) {
      if (file.startsWith('plugins/workdesk/src/')) plan.buildScripts = true
      if (file.startsWith('plugins/workdesk/app/')) plan.buildWeb = true
    }
    return {
      ...plan,
      lintTargets: [...lintTargets].sort(),
      typecheckTargets: [...typecheckTargets].sort(),
      scriptTests: [...plan.scriptTests].sort(),
    }
  }

  let browserCoreTouched = false

  for (const raw of stagedFiles) {
    const file = raw.trim()
    if (!file) continue

    if (file.startsWith('plugins/workdesk/src/')) {
      lintTargets.add('src')
      typecheckTargets.add('scripts')
      plan.buildScripts = true
      if (file.endsWith('.mts')) {
        const mod = basename(file, '.mts')
        if (BROWSER_CORE_MODULES.has(mod)) {
          browserCoreTouched = true
          plan.scriptTests.add(BROWSER_TEST)
        }
        if (CORE_CLI_MODULES.has(mod)) {
          for (const t of nonBrowserTests) plan.scriptTests.add(t)
        } else {
          const affected = reverseClosure(mod, reverseSrcDeps)
          for (const affectedMod of affected) {
            if (BROWSER_CORE_MODULES.has(affectedMod)) browserCoreTouched = true
            const tests = testsByModule.get(affectedMod)
            if (tests) {
              for (const t of tests) {
                if (t === BROWSER_TEST && !browserCoreTouched) continue
                plan.scriptTests.add(t)
              }
            }
          }
        }
      }
      continue
    }

    if (file.startsWith('plugins/workdesk/app/')) {
      lintTargets.add('app')
      typecheckTargets.add('app')
      plan.buildWeb = true
      plan.runApp = true
      continue
    }

    if (file.startsWith('plugins/workdesk/web/')) {
      plan.runApp = true
      continue
    }

    if (file.startsWith('plugins/workdesk/hooks/')) {
      lintTargets.add('hooks')
      typecheckTargets.add('hooks')
      plan.runHooks = true
      continue
    }

    if (file.startsWith('plugins/workdesk/tests/')) {
      if (file.endsWith('.test.mjs')) {
        if (existsSync(join(REPO_ROOT, file))) {
          plan.scriptTests.add(file)
        }
      } else if (file.endsWith('.mjs')) {
        const helper = basename(file, '.mjs')
        const dependents = testsByHelper.get(helper)
        if (dependents) {
          for (const t of dependents) plan.scriptTests.add(t)
        }
      }
      continue
    }

    if (file.startsWith('plugins/workdesk/layouts/')) {
      plan.scriptTests.add('plugins/workdesk/tests/save-and-layouts.test.mjs')
      plan.scriptTests.add('plugins/workdesk/tests/contracts.test.mjs')
      continue
    }

    if (
      file.startsWith('plugins/workdesk/skills/') ||
      file.startsWith('plugins/workdesk/agents/') ||
      file === 'plugins/workdesk/.claude-plugin/plugin.json'
    ) {
      plan.scriptTests.add('plugins/workdesk/tests/contracts.test.mjs')
      continue
    }

    if (file === 'install.sh' || file === 'tests/install.test.sh') {
      plan.runInstall = true
      continue
    }

    if (file === '.githooks/select-tests.mjs' || file === '.githooks/pre-commit') {
      if (existsSync(join(REPO_ROOT, 'plugins/workdesk/tests/pre-commit-select.test.mjs'))) {
        plan.scriptTests.add('plugins/workdesk/tests/pre-commit-select.test.mjs')
      }
    }
  }

  plan.runLint = lintTargets.size > 0
  plan.runTypecheck = typecheckTargets.size > 0

  return {
    ...plan,
    lintTargets: [...lintTargets].sort(),
    typecheckTargets: [...typecheckTargets].sort(),
    scriptTests: [...plan.scriptTests].sort(),
  }
}

export const formatShellPlan = plan => {
  const lintSet = new Set(plan.lintTargets ?? [])
  const tscSet = new Set(plan.typecheckTargets ?? [])
  // build:scripts already runs tsc -p tsconfig.scripts.json; build:web already runs tsc --noEmit in app/.
  const tscScripts = tscSet.has('scripts') && !plan.buildScripts
  const tscApp = tscSet.has('app') && !plan.buildWeb
  const tscHooks = tscSet.has('hooks')

  const parts = []
  if (lintSet.size > 0) parts.push(`lint(${[...lintSet].sort().join(',')})`)
  const standaloneTsc = [
    ...(tscScripts ? ['scripts'] : []),
    ...(tscHooks ? ['hooks'] : []),
    ...(tscApp ? ['app'] : []),
  ]
  if (standaloneTsc.length > 0) parts.push(`typecheck(${standaloneTsc.join(',')})`)
  if (plan.buildScripts) parts.push('build:scripts')
  if (plan.buildWeb) parts.push('build:web')
  if (plan.runApp) parts.push('test:app')
  if (plan.runHooks) parts.push('test:hooks')
  if (plan.runInstall) parts.push('test:install')
  const names = plan.scriptTests.map(f => f.split('/').pop())
  if (names.length > 0) {
    parts.push(`scripts(${names.length}): ${names.slice(0, 5).join(', ')}${names.length > 5 ? ', ...' : ''}`)
  }
  const summary = parts.join(' · ') || 'no code/test checks needed'

  const vars = {
    lint_src: lintSet.has('src') ? '1' : '0',
    lint_hooks: lintSet.has('hooks') ? '1' : '0',
    lint_app: lintSet.has('app') ? '1' : '0',
    tsc_scripts: tscScripts ? '1' : '0',
    tsc_hooks: tscHooks ? '1' : '0',
    tsc_app: tscApp ? '1' : '0',
    build_scripts: plan.buildScripts ? '1' : '0',
    build_web: plan.buildWeb ? '1' : '0',
    run_app: plan.runApp ? '1' : '0',
    run_hooks: plan.runHooks ? '1' : '0',
    run_install: plan.runInstall ? '1' : '0',
    script_tests: plan.scriptTests.join('\n'),
    summary,
  }

  return `${Object.entries(vars).map(([k, v]) => `${k}=${shQuote(v)}`).join('\n')}\n`
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const input = readFileSync(0, 'utf8')
  const files = input
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
  const plan = selectPreCommitPlan(files)
  if (process.argv.includes('--shell')) {
    process.stdout.write(formatShellPlan(plan))
  } else {
    process.stdout.write(`${JSON.stringify(plan)}\n`)
  }
}
