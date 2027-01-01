// Stage 2 Build Graph (`workdesk run <plan>`).
// Implements deterministic step execution, adaptive TDD + byte-level test locks,
// 4-tool Haiku FIGMA_FETCH, 60s-debounced PreToolUse(Bash) hook bridge,
// single-write OPUS_RESCUE, universal verification fingerprint + bare VERIFIER (Haiku routine / Sonnet deep),
// live Cost HUD, and Ctrl-C steer menu.
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync, } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { findSavedPlan, isFromRemovedCheckoutOf, listBuildLessons, recordBuildLesson } from './build-lessons.mjs';
import { pickDocumentInteractively } from './doc-picker.mjs';
import { buildPacket } from './build-packet.mjs';
import { computeWorkingTreeHash, findPassingReceipt, inspectPlanScreenshotStatus, latestFailingReceipt, readCheckLedger, runCheck, validateReceiptLog, } from './check-runner.mjs';
import { extractFencedWorkdeskResult, killAllActiveClaudeProcesses, loadClaudeAuthConfig, runClaudeHeadless, runPreToolUseBashHooks, runSessionStartHooks, } from './claude-driver.mjs';
import { allKinds, attachScreenshotsToDocument, documentProgress, extractPlanChecks, findProblemsInFile, finishCheckedFile, isActive, isPlanCommand, listDocuments, nonFencedBody, readLayout, resolveProjectName, resolveRepoIdentity, revisionOf, setFrontMatterFields, setStepsDone, splitFrontMatter, stepDependenciesOf, stepsOf, } from './documents.mjs';
import { discoverFigmaMcp, withFigmaMcpConfigFile } from './figma-mcp.mjs';
import { acquireRepoLock, defineGraph, listCheckpoints, loadCheckpoint, releaseRepoLock, runGraph, runsDirOf, saveCheckpoint, } from './graph-runtime.mjs';
import { appendActivityEvent, formatLiveTickerLine, sanitizeActivityEvents, sanitizeActivityTitle, } from './run-ledger.mjs';
import { priceUsage } from './spend.mjs';
import { createStuckPacket } from './stuck-packet.mjs';
const MAX_CLAUDE_MD_BYTES = 4096;
const MAX_RECIPE_BYTES = 1024;
const HOOK_DEBOUNCE_MS = 60_000;
const HAIKU_ROTATE_TOKENS = 55_000;
const TEST_AUTHOR_ROTATE_TOKENS = 50_000;
const WARM_IDLE_ROTATE_MS = 4 * 60 * 1000 + 15 * 1000; // 4m15s
const DEFAULT_MAX_RUN_USD = 2.5;
const DEFAULT_MAX_SUPERSTEPS = 60;
const PLAN_REF_OR_ID_PATTERN = /^(?:#?plan:)?(\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+)$/i;
const FIGMA_URL_PATTERN = /https?:\/\/(?:www\.)?figma\.com\/(?:file|design|proto|board|make)\//i;
const RISKY_PATH_PATTERN = /(?:^|[/._ -])(?:auth(?:entication|orization)?|security|secrets?|credentials?|passwords?|(?:auth|access|refresh|session|api)[._ -]?tokens?|permissions?|crypto(?:graphy)?|migrations?|deploy(?:ment)?|infra(?:structure)?|payments?|billing|lockfiles?)(?:$|[/._ -])|(?:^|\/)(?:package-lock\.json|Cargo\.lock|go\.sum|Dockerfile|Makefile)$/i;
const AUTH_RETRY_PATTERN = /\b(?:401|403|ExpiredToken|Unauthorized|InvalidClientTokenId|AccessDenied)\b/i;
const ENV_BLOCKER_OUTPUT_PATTERN = /\b(?:ECONNREFUSED|command not found|ENOENT)\b/i;
const COMPILE_RED_PATTERN = /\b(?:error TS\d+|Cannot find module|ERR_MODULE_NOT_FOUND|does not provide an export named|ModuleNotFoundError|ImportError|undefined symbol|cannot find package|unresolved import)\b/i;
const CORE_FIGMA_TOOL_SUFFIXES = [
    'get_design_context',
    'get_screenshot',
    'get_metadata',
    'get_variable_defs',
];
const NON_CORE_FIGMA_TOOL_SUFFIXES = [
    'get_code_connect_map',
    'get_figjam',
    'whoami',
    'add_code_connect_map',
    'create_design_system_rules',
    'generate_diagram',
    'post_comment',
    'reply_to_comment',
    'resolve_comment',
    'delete_comment',
    'create_variable',
    'update_variable',
    'delete_variable',
    'get_comments',
    'get_dev_resources',
    'create_dev_resource',
    'update_dev_resource',
    'delete_dev_resource',
    'get_library_analytics',
    'get_styles',
    'get_components',
    'use_figma',
    'create_new_file',
];
const POLYGLOT_TEST_PATTERNS = [
    /(?:^|\/)__tests__\/.+/i,
    /\.(?:test|spec)\.[cm]?[jt]sx?$/i,
    /(?:^|\/)(?:test_[^/]+\.py|[^/]+_test\.py)$/i,
    /_test\.go$/,
    /(?:^|\/)tests\/.*\.rs$/,
    /(?:Tests?)\.(?:java|kt|swift|cs)$/i,
];
const RUN_CLI_OPTIONS = {
    resume: { type: 'boolean' },
    'run-id': { type: 'string' },
    'strict-tdd': { type: 'boolean' },
    figma: { type: 'boolean' },
    'full-verify': { type: 'boolean' },
    'approve-opus': { type: 'boolean' },
    'no-approve-opus': { type: 'boolean' },
    'max-budget': { type: 'string' },
    'max-supersteps': { type: 'string' },
    'with-lsp': { type: 'boolean' },
    yes: { type: 'boolean' },
    json: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
};
const RUN_CLI_USAGE = `Usage: workdesk run <plan-file|#plan:id> [options]

Execute Stage 2 Build Graph for an approved Workdesk plan.

Options:
  --resume               Resume the latest paused/running checkpoint for this plan
  --run-id <id>          Resume a specific run checkpoint ID
  --strict-tdd           Force Opus 5.5 for TEST_AUTHOR on every Test: step
  --figma                Force 4-tool Haiku FIGMA_FETCH pre-fetch if Figma MCP is configured
  --full-verify          Start VERIFIER directly in deep Sonnet mode (Read, Glob, Grep)
  --approve-opus         Prompt before running OPUS_RESCUE (default ON in TTY)
  --no-approve-opus      Allow OPUS_RESCUE without interactive approval prompt
  --max-budget <usd>     Max run USD budget before pausing (default 2.50)
  --max-supersteps <n>   Max graph supersteps before pausing (default 60)
  --with-lsp             Keep LSP enabled on editor nodes
  --yes                  Non-interactive mode (accept defaults without TTY prompt)
  --json                 Emit machine-readable JSON result summary
  -h, --help             Show this help message
`;
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const fmtUsd = (value) => `$${value.toFixed(4)}`;
const fmtTok = (value) => value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value);
const spendPricer = input => {
    const res = priceUsage({
        model: input.model,
        fallbackFamily: input.fallbackFamily,
        input: input.input,
        cacheWrite5m: input.cacheWrite5m,
        cacheWrite1h: input.cacheWrite1h,
        cacheRead: input.cacheRead,
        output: input.output,
        webSearchRequests: input.webSearchRequests,
        speed: input.speed,
        inferenceGeo: input.inferenceGeo,
    });
    return {
        usd: res.usd,
        promptTokens: res.promptTokens,
        pricedBy: res.pricedBy,
    };
};
const getPluginDir = () => {
    const here = dirname(fileURLToPath(import.meta.url));
    return resolve(here, '..');
};
const getPlanLayout = () => {
    const kinds = allKinds();
    if (kinds.plan)
        return kinds.plan;
    return readLayout(join(getPluginDir(), 'layouts', 'plan.json'));
};
const runGit = (cwd, args, extraEnv) => {
    const res = spawnSync('git', ['-C', cwd, '-c', 'core.fsmonitor=false', ...args], {
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
        timeout: 15_000,
        env: { ...process.env, ...extraEnv, GIT_OPTIONAL_LOCKS: '0' },
    });
    return { status: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
};
const validateHaikuModelId = (model, requireExact55 = false) => {
    if (!model || model.trim() === '')
        return { valid: true };
    const lower = model.trim().toLowerCase();
    if (/(?:haiku-4|claude-3(?:-5)?-haiku|haiku-3)/.test(lower)) {
        return { valid: false, reason: `Refusing non-5.5 Haiku model "${model}" (Haiku 4.5 is 10x pricier than Haiku 5.5).` };
    }
    if (requireExact55 && !lower.includes('haiku-5-5')) {
        return {
            valid: false,
            reason: `Proxy Haiku model resolved to "${model}" instead of claude-haiku-5-5.`,
        };
    }
    return { valid: true };
};
const checkPreflightHaikuGate = (authConfig) => {
    if (authConfig.isLocal)
        return;
    const explicitHaiku = (authConfig.mergedEnv.ANTHROPIC_DEFAULT_HAIKU_MODEL ?? '').trim();
    if (explicitHaiku !== '') {
        const check = validateHaikuModelId(explicitHaiku);
        if (!check.valid)
            throw new Error(check.reason);
        if (!explicitHaiku.toLowerCase().includes('haiku-5-5') && !authConfig.hasProxyBaseUrl) {
            throw new Error(`ANTHROPIC_DEFAULT_HAIKU_MODEL="${explicitHaiku}" does not reference claude-haiku-5-5. Set ANTHROPIC_DEFAULT_HAIKU_MODEL to a Haiku 5.5 model or WORKDESK_HAIKU_WORKER=1.`);
        }
        return;
    }
    const workerPin = authConfig.mergedEnv.WORKDESK_HAIKU_WORKER === '1';
    if (workerPin || authConfig.hasProxyBaseUrl || authConfig.modelByFamily.haiku === 'haiku') {
        // Allowed in proxy mode; Turn 1 init responseModel will confirm claude-haiku-5-5.
        return;
    }
    throw new Error('Haiku 5.5 gate: set ANTHROPIC_DEFAULT_HAIKU_MODEL (claude-haiku-5-5), WORKDESK_HAIKU_WORKER=1, or a proxy ANTHROPIC_BASE_URL.');
};
export const computeVerifyFingerprint = (planPath, repoRoot) => {
    const realRoot = realpathSync(resolve(repoRoot));
    const rev = revisionOf(planPath);
    const { treeHash } = computeWorkingTreeHash(realRoot);
    return createHash('sha256').update(JSON.stringify([rev, treeHash])).digest('hex');
};
const resolvePlanFile = (rawTarget) => {
    let targetPath = rawTarget.trim();
    const refMatch = PLAN_REF_OR_ID_PATTERN.exec(targetPath);
    if (refMatch !== null) {
        const planId = refMatch[1];
        const project = resolveProjectName();
        const matches = listDocuments({ kind: 'plan' }).filter(doc => doc.id === planId);
        const inProject = matches.filter(doc => doc.project === project || doc.repositories.includes(project));
        const candidates = inProject.length > 0 ? inProject : matches;
        if (candidates.length === 0)
            throw new Error(`No plan has id ${planId}.`);
        if (candidates.length > 1)
            throw new Error(`${planId} matches ${candidates.length} plans. Pass the exact plan file path.`);
        targetPath = candidates[0].path;
    }
    const { plan } = findSavedPlan(targetPath);
    if (!isActive(plan))
        throw new Error('That plan is archived or replaced. Run against the active plan.');
    if (plan.fields.repo !== undefined && plan.fields.repo !== resolveRepoIdentity()) {
        throw new Error('The saved plan belongs to a different repository.');
    }
    return plan;
};
const verifyPlanRepoCheckout = (plan) => {
    const top = runGit(process.cwd(), ['rev-parse', '--show-toplevel']);
    if (top.status !== 0 || top.stdout.trim() === '') {
        throw new Error('workdesk run must be executed inside a Git checkout of the plan repository.');
    }
    const realRoot = realpathSync(top.stdout.trim());
    const commonRes = runGit(realRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    const commonDir = commonRes.status === 0 && commonRes.stdout.trim() !== '' ? realpathSync(commonRes.stdout.trim()) : '';
    const planCwdCommon = plan.fields.cwd !== undefined && isAbsolute(plan.fields.cwd)
        ? runGit(plan.fields.cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
        : undefined;
    const matches = commonDir !== '' &&
        (isFromRemovedCheckoutOf(plan.fields, commonDir) ||
            (planCwdCommon?.status === 0 &&
                planCwdCommon.stdout.trim() !== '' &&
                realpathSync(planCwdCommon.stdout.trim()) === commonDir));
    if (!matches) {
        throw new Error('The saved plan does not belong to this repository checkout.');
    }
    return realRoot;
};
const listDirtyPaths = (repoRoot) => {
    const res = runGit(repoRoot, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']);
    if (res.status !== 0)
        return [];
    return res.stdout
        .split('\0')
        .filter(Boolean)
        .map(entry => entry.slice(3));
};
const inlineCodeSpans = (text) => Array.from(text.matchAll(/`([^`\n]+)`/g), match => match[1].trim()).filter(Boolean);
const parsePlanStepsMeta = (plan, repoRoot) => {
    const stepsSection = plan.sections.find(section => section.name === 'Steps');
    if (!stepsSection)
        return [];
    return stepsOf(stepsSection).map(step => {
        const lines = Array.isArray(step.lines) ? step.lines.filter((l) => typeof l === 'string') : [];
        const stepText = lines.join('\n');
        const nonFenced = nonFencedBody(stepText);
        const testLines = lines.filter(line => /^\s*[-*+]\s+\**Test:/i.test(line));
        const runLines = lines.filter(line => /^\s*[-*+]\s+\**Run:/i.test(line));
        const doneWhenLines = lines.filter(line => /\bDone when(?::|\s+`)/i.test(line));
        const readLines = lines.filter(line => /^\s*[-*+]\s+\**Read:/i.test(line));
        const testTargets = [...new Set(testLines.flatMap(inlineCodeSpans))];
        const runCommands = [...new Set(runLines.flatMap(inlineCodeSpans).filter(cmd => isPlanCommand(cmd) || cmd.length > 0))];
        const doneWhenCommands = [...new Set(doneWhenLines.flatMap(inlineCodeSpans).filter(isPlanCommand))];
        const readPaths = [...new Set(readLines.flatMap(inlineCodeSpans).map(p => p.replace(/:\d+(?:-\d+)?$/, '')))];
        const allCitedPaths = [...new Set([...readPaths, ...testTargets, ...inlineCodeSpans(stepText).filter(s => !isPlanCommand(s) && s.includes('/'))])];
        const hasRiskyPath = allCitedPaths.some(p => RISKY_PATH_PATTERN.test(p));
        const needsJudgement = /\bNeeds judgement\b/i.test(nonFenced);
        const hasFigmaUrl = FIGMA_URL_PATTERN.test(stepText);
        const isUiStep = hasFigmaUrl || /!\[|\b(?:screenshot|browser verify|visual|figma|ui|layout|css)\b/i.test(nonFenced);
        const createsNewFileOrExport = /\b(?:add|create|new|implement|export(?:s|ing)?|introduce)\b/i.test(nonFenced) ||
            allCitedPaths.some(p => /\.[a-z0-9]+$/i.test(p) && !existsSync(join(repoRoot, p)));
        return {
            number: step.number,
            isDone: step.isDone,
            text: step.text,
            lines,
            hasTest: testLines.length > 0,
            testTargets,
            runCommands,
            doneWhenCommands,
            readPaths,
            needsJudgement,
            hasRiskyPath,
            hasFigmaUrl,
            isUiStep,
            createsNewFileOrExport,
        };
    });
};
const nextSelectableStep = (plan, repoRoot) => {
    const stepsSection = plan.sections.find(s => s.name === 'Steps');
    if (!stepsSection)
        return null;
    const metas = parsePlanStepsMeta(plan, repoRoot);
    const deps = stepDependenciesOf(stepsSection);
    const doneSet = new Set(metas.filter(m => m.isDone).map(m => m.number));
    for (const meta of metas) {
        if (meta.isDone)
            continue;
        const needed = deps[meta.number] ?? [];
        if (needed.every(dep => doneSet.has(dep))) {
            return meta;
        }
    }
    return metas.find(m => !m.isDone) ?? null;
};
const readBoundedClaudeMd = (repoRoot) => {
    const candidate = join(repoRoot, 'CLAUDE.md');
    if (!existsSync(candidate))
        return '';
    try {
        const raw = readFileSync(candidate, 'utf8');
        if (Buffer.byteLength(raw, 'utf8') <= MAX_CLAUDE_MD_BYTES)
            return raw.trim();
        const buf = Buffer.from(raw, 'utf8').subarray(0, MAX_CLAUDE_MD_BYTES - 48);
        let slice = buf.toString('utf8');
        while (slice.endsWith('\uFFFD'))
            slice = slice.slice(0, -1);
        const nl = slice.lastIndexOf('\n');
        if (nl > slice.length * 0.6)
            slice = slice.slice(0, nl);
        return `${slice}\n... [CLAUDE.md truncated to 4 KB]`;
    }
    catch {
        return '';
    }
};
export const isTestFilePath = (relPath, explicitTargets = []) => {
    const norm = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
    if (explicitTargets.some(t => t.replace(/\\/g, '/').replace(/^\.\//, '') === norm)) {
        return true;
    }
    return POLYGLOT_TEST_PATTERNS.some(pattern => pattern.test(norm));
};
// Untracked-aware snapshot via temporary GIT_INDEX_FILE + git write-tree.
const captureUntrackedAwareTree = (repoRoot) => {
    const tempDir = mkdtempSync(join(tmpdir(), 'workdesk-idx-'));
    const tempIndex = join(tempDir, 'index');
    try {
        const gitDirRes = runGit(repoRoot, ['rev-parse', '--absolute-git-dir']);
        const gitDir = gitDirRes.status === 0 ? gitDirRes.stdout.trim() : join(repoRoot, '.git');
        const realIndex = join(gitDir, 'index');
        if (existsSync(realIndex)) {
            copyFileSync(realIndex, tempIndex);
        }
        const env = { GIT_INDEX_FILE: tempIndex };
        const addRes = runGit(repoRoot, ['add', '-A'], env);
        if (addRes.status !== 0) {
            throw new Error(`Failed to stage snapshot index: ${addRes.stderr}`);
        }
        const treeRes = runGit(repoRoot, ['write-tree'], env);
        if (treeRes.status !== 0 || !/^[a-f0-9]{40,64}$/.test(treeRes.stdout.trim())) {
            throw new Error(`Failed to write snapshot tree: ${treeRes.stderr}`);
        }
        return treeRes.stdout.trim();
    }
    finally {
        rmSync(tempDir, { recursive: true, force: true });
    }
};
const changedFilesBetweenTrees = (repoRoot, beforeTreeOid, afterTreeOid) => {
    if (beforeTreeOid === afterTreeOid)
        return [];
    const res = runGit(repoRoot, ['diff-tree', '-r', '--name-only', '-z', '--no-renames', beforeTreeOid, afterTreeOid]);
    if (res.status !== 0)
        return [];
    return res.stdout.split('\0').filter(Boolean);
};
const restoreFilesFromTree = (repoRoot, treeOid, paths) => {
    for (const relPath of paths) {
        const absPath = join(repoRoot, relPath);
        const ls = runGit(repoRoot, ['ls-tree', '-z', treeOid, '--', relPath]);
        if (ls.status === 0 && ls.stdout.trim() !== '') {
            const cat = spawnSync('git', ['-C', repoRoot, 'cat-file', 'blob', `${treeOid}:${relPath}`], {
                maxBuffer: 16 * 1024 * 1024,
            });
            if (cat.status === 0) {
                mkdirSync(dirname(absPath), { recursive: true });
                writeFileSync(absPath, cat.stdout);
            }
        }
        else {
            rmSync(absPath, { force: true });
        }
    }
};
const lockTestFilesForStep = (repoRoot, docId, stepNumber, testPaths, existingLocks, env) => {
    const lockDir = join(runsDirOf(env), docId, 'locked-tests');
    mkdirSync(lockDir, { recursive: true, mode: 0o700 });
    const nextLocks = { ...existingLocks };
    for (const relPath of testPaths) {
        const absPath = join(repoRoot, relPath);
        if (!existsSync(absPath))
            continue;
        const buf = readFileSync(absPath);
        const digest = sha256(buf);
        const blobPath = join(lockDir, `${sha256(relPath)}.bin`);
        const tmp = join(lockDir, `.${process.pid}.${randomUUID()}.tmp`);
        try {
            writeFileSync(tmp, buf, { mode: 0o600, flag: 'wx' });
            renameSync(tmp, blobPath);
            chmodSync(blobPath, 0o600);
        }
        finally {
            rmSync(tmp, { force: true });
        }
        nextLocks[relPath] = {
            relPath,
            blobPath,
            sha256: digest,
            lockedAtStep: stepNumber,
        };
    }
    return nextLocks;
};
const guardLockedTestFiles = (repoRoot, lockedTests) => {
    const restored = [];
    for (const entry of Object.values(lockedTests)) {
        if (!existsSync(entry.blobPath))
            continue;
        const lockedBytes = readFileSync(entry.blobPath);
        const absPath = join(repoRoot, entry.relPath);
        const diskBytes = existsSync(absPath) ? readFileSync(absPath) : null;
        if (!diskBytes || !diskBytes.equals(lockedBytes)) {
            mkdirSync(dirname(absPath), { recursive: true });
            const tmp = join(dirname(absPath), `.${basename(absPath)}.${process.pid}.${randomUUID()}.tmp`);
            try {
                writeFileSync(tmp, lockedBytes, { flag: 'wx' });
                renameSync(tmp, absPath);
            }
            finally {
                rmSync(tmp, { force: true });
            }
            restored.push(entry.relPath);
        }
    }
    return restored;
};
const writeBytesAtomic = (targetPath, bytes) => {
    const tmp = join(dirname(targetPath), `.${basename(targetPath)}.${process.pid}.${randomUUID()}.tmp`);
    try {
        writeFileSync(tmp, bytes, { flag: 'wx' });
        renameSync(tmp, targetPath);
    }
    finally {
        rmSync(tmp, { force: true });
    }
};
const guardPlanFileBytes = (planPath, expectedBytes) => {
    const current = readFileSync(planPath);
    if (current.equals(expectedBytes))
        return false;
    writeBytesAtomic(planPath, expectedBytes);
    return true;
};
const classifyRedResult = (exitCode, output, stepMeta) => {
    if (exitCode === 0) {
        return { verdict: 'hard_reject', reason: 'Test check exited 0 before implementation.' };
    }
    if (exitCode === 127 || /\bECONNREFUSED\b|command not found/i.test(output)) {
        return { verdict: 'env_blocker', reason: `Environment blocker during red check (exit ${exitCode}).` };
    }
    if (exitCode === 126) {
        return { verdict: 'hard_reject', reason: 'Test command could not be invoked (exit 126).' };
    }
    if (COMPILE_RED_PATTERN.test(output)) {
        if (stepMeta.createsNewFileOrExport) {
            return { verdict: 'lock', reason: 'Missing file/export compile red allowed for new file/export step.' };
        }
        return {
            verdict: 'hard_reject',
            reason: 'Compile/missing-export red is only allowed when creating a new file or new export.',
        };
    }
    if (/\bSyntaxError\b/.test(output)) {
        return { verdict: 'hard_reject', reason: 'Test failed with SyntaxError.' };
    }
    if (/^1\.\.0\s*$/m.test(output) ||
        /^[ℹ#]\s+tests\s+0\b/m.test(output) ||
        /\b0 tests?\s+(?:ran|found|collected|executed)\b/i.test(output) ||
        /\bcollected 0 items\b/i.test(output) ||
        /\bno tests? (?:found|ran|matched)\b/i.test(output)) {
        return { verdict: 'hard_reject', reason: '0 tests ran during red check.' };
    }
    return { verdict: 'lock', reason: 'Behavioral/runtime red failure verified.' };
};
const recipesPathOf = (repoRoot, env) => {
    const canonical = realpathSync(resolve(repoRoot));
    return join(runsDirOf(env), 'recipes', `${sha256(canonical).slice(0, 16)}.json`);
};
export const readRepoRecipes = (repoRoot, env = process.env) => {
    const filePath = recipesPathOf(repoRoot, env);
    if (!existsSync(filePath))
        return null;
    try {
        const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
        if (!isRecord(parsed) || !Array.isArray(parsed.commands))
            return null;
        return parsed;
    }
    catch {
        return null;
    }
};
const updateRepoRecipe = (repoRoot, command, durationMs, env) => {
    const filePath = recipesPathOf(repoRoot, env);
    const dir = dirname(filePath);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const existing = readRepoRecipes(repoRoot, env);
    const now = new Date().toISOString();
    const filtered = (existing?.commands ?? []).filter(c => c.command !== command);
    const nextCommands = [{ command, lastPassedAt: now, durationMs }, ...filtered];
    // Strictly keep recipes.json <= 1 KB by dropping oldest entries first.
    while (nextCommands.length > 0) {
        const payload = `${JSON.stringify({ repoRoot: realpathSync(resolve(repoRoot)), updatedAt: now, commands: nextCommands }, null, 2)}\n`;
        if (Buffer.byteLength(payload, 'utf8') <= MAX_RECIPE_BYTES) {
            const tmp = join(dir, `.${basename(filePath)}.${process.pid}.${randomUUID()}.tmp`);
            try {
                writeFileSync(tmp, payload, { mode: 0o600, flag: 'wx' });
                renameSync(tmp, filePath);
                chmodSync(filePath, 0o600);
            }
            finally {
                rmSync(tmp, { force: true });
            }
            return;
        }
        nextCommands.pop();
    }
};
const applyStepReplaceInPlan = (planPath, stepNumber, replacementMarkdown, layout) => {
    if (/^#{1,2}\s+(?:Goal|Scope)\b/im.test(replacementMarkdown)) {
        return { ok: false, error: 'planReplace cannot modify ## Goal or ## Scope.' };
    }
    const originalBytes = readFileSync(planPath);
    const text = originalBytes.toString('utf8').replace(/\r/g, '');
    const lines = text.split('\n');
    let inSteps = false;
    let currentStep = 0;
    let startIdx = -1;
    let endIdx = -1;
    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const secMatch = /^##(?!#)\s*(.+)$/.exec(line.trim());
        if (secMatch) {
            if (inSteps && startIdx !== -1 && endIdx === -1) {
                endIdx = i;
                break;
            }
            inSteps = secMatch[1].trim() === 'Steps';
            continue;
        }
        if (inSteps && /^[-*+]\s+\[[ xX]\]\s/.test(line)) {
            currentStep += 1;
            if (currentStep === stepNumber) {
                startIdx = i;
            }
            else if (startIdx !== -1 && endIdx === -1) {
                endIdx = i;
                break;
            }
        }
    }
    if (startIdx === -1) {
        return { ok: false, error: `Step ${stepNumber} not found in ## Steps.` };
    }
    if (endIdx === -1)
        endIdx = lines.length;
    const replacementLines = replacementMarkdown.replace(/\r/g, '').trim().split('\n');
    const updated = [...lines.slice(0, startIdx), ...replacementLines, ...lines.slice(endIdx)].join('\n');
    try {
        writeBytesAtomic(planPath, Buffer.from(updated, 'utf8'));
        const problems = findProblemsInFile(layout, planPath);
        if (problems.length > 0) {
            writeBytesAtomic(planPath, originalBytes);
            return { ok: false, error: `planReplace failed validation: ${problems.join('; ')}` };
        }
        finishCheckedFile(layout, planPath);
        return { ok: true };
    }
    catch (error) {
        writeBytesAtomic(planPath, originalBytes);
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
};
const buildFallbackVerifyPacket = (plan, repoRoot, figmaDir) => {
    const dir = mkdtempSync(join(tmpdir(), 'workdesk-verify-packet-'));
    const outPath = join(dir, 'packet.md');
    const text = readFileSync(plan.path, 'utf8');
    const { body } = splitFrontMatter(text);
    const diffRes = runGit(repoRoot, ['diff', '--no-ext-diff', '--no-color', '--unified=4', plan.fields.commit ?? 'HEAD', '--']);
    const diffText = diffRes.status === 0 ? diffRes.stdout : '';
    const diffBytes = Buffer.byteLength(diffText, 'utf8');
    const boundedDiff = diffBytes <= 24_000 ? diffText : `${diffText.slice(0, 24_000)}\n... [diff truncated from ${diffBytes} bytes]`;
    const ledger = readCheckLedger(plan.path);
    const receiptBlocks = [];
    let hasScreenshots = false;
    if (ledger) {
        for (const receipt of ledger.receipts.slice(-12)) {
            const logCheck = validateReceiptLog(receipt, plan.path);
            const excerpt = logCheck.valid && logCheck.raw ? logCheck.raw.slice(-2000) : '(log unavailable)';
            if (receipt.screenshots && receipt.screenshots.length > 0)
                hasScreenshots = true;
            receiptBlocks.push(`Command: ${receipt.command}\nExit: ${receipt.exitCode} | Red: ${receipt.red} | Tree: ${receipt.treeHash.slice(0, 12)}\n${receipt.screenshots?.map(s => `Screenshot: ${s.path}`).join('\n') ?? ''}\nOutput:\n${excerpt}`);
        }
    }
    const figmaInfo = [];
    if (figmaDir && existsSync(join(figmaDir, 'design-context.md'))) {
        figmaInfo.push(`Figma design context: ${join(figmaDir, 'design-context.md')}`);
    }
    if (figmaDir && existsSync(join(figmaDir, 'reference.png'))) {
        figmaInfo.push(`Figma reference PNG: ${join(figmaDir, 'reference.png')}`);
    }
    const packet = [
        '# Graph Verification Packet (Full/UI)',
        `Plan: ${plan.id} (${plan.path})`,
        ...(figmaInfo.length > 0 ? [`# Figma Artifacts\n\n${figmaInfo.join('\n')}`] : []),
        `# Plan Body\n\n${body.trim()}`,
        `# Working-Tree Diff\n\n${boundedDiff || '(no tracked diff)'}`,
        `# Check Receipts\n\n${receiptBlocks.join('\n\n') || '(none)'}`,
    ].join('\n\n');
    writeFileSync(outPath, `${packet}\n`, { mode: 0o600 });
    return { path: outPath, diffBytes, hasScreenshots };
};
const stripLeadingEnvAssignments = (cmd) => {
    const env = {};
    let rest = cmd.trimStart();
    while (true) {
        const m = /^([A-Za-z_][A-Za-z0-9_]*)=(?:"([^"]*)"|'([^']*)'|([^\s]+))\s+(.*)$/.exec(rest);
        if (!m)
            break;
        env[m[1]] = m[2] ?? m[3] ?? m[4] ?? '';
        rest = m[5];
    }
    return { env, command: rest };
};
const createHookBridge = (authConfig, repoRoot, baseEnv, state, commandRunner) => {
    const inMemoryEnv = { ...authConfig.mergedEnv };
    const skipHooks = baseEnv.WORKDESK_GRAPH_SKIP_ENV_HOOKS === '1';
    const refreshSessionStart = async () => {
        if (skipHooks || authConfig.sessionStartHooks.length === 0)
            return;
        const res = await runSessionStartHooks(authConfig.sessionStartHooks, repoRoot, inMemoryEnv);
        Object.assign(inMemoryEnv, res.envUpdates);
    };
    const prepareBashHooks = async (command, forceRefresh) => {
        if (skipHooks || authConfig.preToolUseBashHooks.length === 0) {
            return { allowed: true, denyReason: null, effectiveCommand: command, rewrittenEnv: {} };
        }
        const now = Date.now();
        if (!forceRefresh && state.lastHookRefreshAt > 0 && now - state.lastHookRefreshAt < HOOK_DEBOUNCE_MS) {
            return { allowed: true, denyReason: null, effectiveCommand: command, rewrittenEnv: {} };
        }
        const res = await runPreToolUseBashHooks(authConfig.preToolUseBashHooks, command, repoRoot, inMemoryEnv);
        Object.assign(inMemoryEnv, res.envUpdates);
        state.lastHookRefreshAt = Date.now();
        if (!res.allowed) {
            return { allowed: false, denyReason: res.denyReason, effectiveCommand: command, rewrittenEnv: {} };
        }
        if (res.commandWasUpdated) {
            const stripped = stripLeadingEnvAssignments(res.effectiveCommand);
            return {
                allowed: true,
                denyReason: null,
                effectiveCommand: stripped.command || command,
                rewrittenEnv: stripped.env,
            };
        }
        return { allowed: true, denyReason: null, effectiveCommand: command, rewrittenEnv: {} };
    };
    const withAppliedProcessEnv = (extra, fn) => {
        const merged = { ...inMemoryEnv, ...extra };
        const saved = new Map();
        for (const [k, v] of Object.entries(merged)) {
            saved.set(k, process.env[k]);
            process.env[k] = v;
        }
        try {
            return fn();
        }
        finally {
            for (const [k, prev] of saved.entries()) {
                if (prev === undefined)
                    delete process.env[k];
                else
                    process.env[k] = prev;
            }
        }
    };
    const runShellCommand = async (command, options = {}) => {
        const execOnce = async (force) => {
            const hook = await prepareBashHooks(command, force);
            if (!hook.allowed) {
                return { blocked: hook.denyReason ?? 'PreToolUse(Bash) hook denied command', exitCode: 1, output: '', durationMs: 0 };
            }
            const runEnv = { ...inMemoryEnv, ...hook.rewrittenEnv };
            if (commandRunner) {
                const res = await commandRunner(hook.effectiveCommand, repoRoot, runEnv);
                return { exitCode: res.exitCode, output: `${res.stdout}\n${res.stderr}`.trim(), durationMs: res.durationMs };
            }
            const started = Date.now();
            const ran = spawnSync('/bin/sh', ['-c', hook.effectiveCommand], {
                cwd: repoRoot,
                encoding: 'utf8',
                timeout: 600_000,
                env: { ...process.env, ...runEnv },
            });
            return {
                exitCode: typeof ran.status === 'number' ? ran.status : 1,
                output: `${ran.stdout ?? ''}\n${ran.stderr ?? ''}`.trim(),
                durationMs: Math.max(0, Date.now() - started),
            };
        };
        const first = await execOnce(Boolean(options.forceRefresh));
        if (!first.blocked && first.exitCode !== 0 && AUTH_RETRY_PATTERN.test(first.output)) {
            return await execOnce(true);
        }
        return first;
    };
    const runChecked = async (planPath, step, red, command, options = {}) => {
        const execOnce = async (force) => {
            const hook = await prepareBashHooks(command, force);
            if (!hook.allowed) {
                return { blocked: hook.denyReason ?? 'PreToolUse(Bash) hook denied command', output: '' };
            }
            if (commandRunner) {
                const res = await commandRunner(hook.effectiveCommand, repoRoot, { ...inMemoryEnv, ...hook.rewrittenEnv });
                const out = `${res.stdout}\n${res.stderr}`.trim();
                const { head, treeHash } = computeWorkingTreeHash(repoRoot);
                const synthetic = {
                    seq: Date.now(),
                    ts: new Date().toISOString(),
                    docId: basename(planPath, '.md'),
                    docKind: 'plan',
                    docRevision: revisionOf(planPath),
                    ...(step === undefined ? {} : { step }),
                    red,
                    command,
                    exitCode: res.exitCode,
                    durationMs: res.durationMs,
                    head,
                    treeHash,
                    logFile: '',
                    logBytes: Buffer.byteLength(out, 'utf8'),
                    logSha256: sha256(out),
                };
                return { receipt: synthetic, output: out };
            }
            const result = withAppliedProcessEnv(hook.rewrittenEnv, () => runCheck({ file: planPath, step, red, command }));
            const validated = validateReceiptLog(result.receipt, planPath);
            return {
                receipt: result.receipt,
                output: validated.valid && validated.raw !== undefined ? validated.raw : result.summary,
            };
        };
        const first = await execOnce(Boolean(options.forceRefresh));
        if (!first.blocked && first.receipt && first.receipt.exitCode !== 0 && AUTH_RETRY_PATTERN.test(first.output)) {
            return await execOnce(true);
        }
        return first;
    };
    return { inMemoryEnv, refreshSessionStart, runShellCommand, runChecked };
};
const formatCostLedger = (cp) => {
    const lines = [
        '',
        'Cost Ledger',
        '─'.repeat(66),
    ];
    const nodes = Object.keys(cp.telemetry.nodeCalls);
    for (const node of nodes) {
        const calls = cp.telemetry.nodeCalls[node] ?? 0;
        const turns = cp.telemetry.nodeTurns[node] ?? 0;
        const usd = cp.telemetry.nodeUsd[node] ?? 0;
        if (turns === 0 && usd === 0)
            continue;
        lines.push(`  ${node.padEnd(16)} calls=${String(calls).padEnd(3)} turns=${String(turns).padEnd(3)} cost=${fmtUsd(usd)}`);
    }
    const cacheTotal = cp.telemetry.cacheReadTokens + cp.telemetry.cacheWriteTokens;
    const cacheHitPct = cacheTotal > 0 ? Math.round((cp.telemetry.cacheReadTokens / cacheTotal) * 100) : 0;
    lines.push('─'.repeat(66));
    lines.push(`Total: ${fmtUsd(cp.totalUsd)} · cacheRead=${fmtTok(cp.telemetry.cacheReadTokens)} · cacheWrite=${fmtTok(cp.telemetry.cacheWriteTokens)} (${cacheHitPct}% hit) · status=${cp.status}`);
    return lines.join('\n');
};
export const runBuildGraph = async (options) => {
    const env = options.env ?? process.env;
    const log = options.onLog ?? (options.json ? () => { } : (line) => process.stdout.write(`${line}\n`));
    const claudeRunner = options.claudeRunner ?? runClaudeHeadless;
    const previousCwd = process.cwd();
    if (options.cwd && resolve(options.cwd) !== resolve(previousCwd)) {
        process.chdir(options.cwd);
    }
    let repoLockPath = null;
    let activeNodeAbort = null;
    let sigintCount = 0;
    let pendingSteer = null;
    let steerPromptActive = false;
    let currentNodeName = 'PREFLIGHT';
    let currentStepNumber = null;
    const onSigint = () => {
        sigintCount += 1;
        if (sigintCount >= 2 && options.exitOnDoubleSigint !== false) {
            killAllActiveClaudeProcesses('SIGKILL');
            process.exit(130);
        }
        if (activeNodeAbort && !activeNodeAbort.signal.aborted) {
            activeNodeAbort.abort(new Error('Interrupted by user (SIGINT)'));
        }
    };
    const onSigterm = () => {
        if (activeNodeAbort && !activeNodeAbort.signal.aborted) {
            activeNodeAbort.abort(new Error('Interrupted by signal (SIGTERM)'));
        }
        killAllActiveClaudeProcesses('SIGTERM');
    };
    process.on('SIGINT', onSigint);
    process.on('SIGTERM', onSigterm);
    try {
        const plan = resolvePlanFile(options.plan);
        const repoRoot = verifyPlanRepoCheckout(plan);
        const authConfig = loadClaudeAuthConfig(repoRoot, env);
        checkPreflightHaikuGate(authConfig);
        const { head, treeHash } = computeWorkingTreeHash(repoRoot);
        const planRevision = revisionOf(plan.path);
        const planLayout = getPlanLayout();
        const planProblems = findProblemsInFile(planLayout, plan.path);
        if (planProblems.length > 0) {
            throw new Error(`Plan has layout problems: ${planProblems.join('; ')}`);
        }
        const claudeMdExcerpt = readBoundedClaudeMd(repoRoot);
        const preRunDirtyPaths = listDirtyPaths(repoRoot);
        const stepsMeta = parsePlanStepsMeta(plan, repoRoot);
        const figmaNeeded = options.figma === true ||
            FIGMA_URL_PATTERN.test(readFileSync(plan.path, 'utf8')) ||
            stepsMeta.some(s => s.hasFigmaUrl);
        // Warn if pre-existing dirty files overlap planned step targets.
        const plannedFiles = new Set(stepsMeta.flatMap(s => [...s.readPaths, ...s.testTargets]));
        const dirtyOverlap = preRunDirtyPaths.filter(p => plannedFiles.has(p));
        if (dirtyOverlap.length > 0) {
            log(`! Dirty tree overlaps planned paths (will not revert pre-existing changes): ${dirtyOverlap.join(', ')}`);
        }
        let resumeCp = null;
        if (options.runId) {
            resumeCp = loadCheckpoint(options.runId, env);
            if (!resumeCp) {
                throw new Error(`Checkpoint not found for runId "${options.runId}"`);
            }
        }
        else if (options.resume) {
            const existing = listCheckpoints(env).find(cp => cp.graphName === 'build' && cp.docId === plan.id && cp.status !== 'completed');
            if (!existing) {
                throw new Error(`No resumable build checkpoint found for plan ${plan.id}`);
            }
            resumeCp = loadCheckpoint(existing.runId, env);
        }
        const runId = resumeCp?.runId ?? `build-${plan.id}-${randomUUID().slice(0, 6)}`;
        repoLockPath = acquireRepoLock(repoRoot, runId, env);
        let initialState;
        let forceFirstHookRefresh = false;
        if (resumeCp) {
            forceFirstHookRefresh = true;
            const prevState = resumeCp.state;
            const treeChanged = prevState.lastKnownTreeHash !== treeHash;
            const planChanged = prevState.lastKnownPlanRevision !== planRevision;
            const invalidateSessions = prevState.activeTurnInterrupted || treeChanged || planChanged;
            // Reconcile locked test files if user manually edited them during pause.
            const nextLockedTests = { ...prevState.lockedTests };
            if (treeChanged) {
                for (const [relPath, entry] of Object.entries(nextLockedTests)) {
                    const abs = join(repoRoot, relPath);
                    if (existsSync(abs)) {
                        const diskDigest = sha256(readFileSync(abs));
                        if (diskDigest !== entry.sha256) {
                            delete nextLockedTests[relPath];
                        }
                    }
                }
            }
            initialState = {
                ...prevState,
                lockedTests: nextLockedTests,
                testAuthorSessionId: invalidateSessions ? null : prevState.testAuthorSessionId,
                stepEditorSessionId: invalidateSessions ? null : prevState.stepEditorSessionId,
                activeTurnInterrupted: false,
                lastKnownTreeHash: treeHash,
                lastKnownPlanRevision: planRevision,
            };
            // If paused mid-step, resume safely at SELECT_STEP if node was an editor/author interrupted.
            if (resumeCp.status === 'paused' && (resumeCp.pauseReason?.kind === 'user_pause' || resumeCp.pauseReason?.kind === 'approve_opus')) {
                if (resumeCp.pauseReason?.kind === 'approve_opus') {
                    resumeCp.currentNode = 'CIRCUIT_BREAKER';
                }
                else {
                    resumeCp.currentNode = 'SELECT_STEP';
                }
            }
        }
        else {
            initialState = {
                planId: plan.id,
                planPath: plan.path,
                baselineCommit: plan.fields.commit && /^[a-f0-9]{4,64}$/i.test(plan.fields.commit) ? plan.fields.commit : head,
                preRunDirtyPaths,
                figmaNeeded,
                figmaFetched: false,
                figmaDir: null,
                currentStep: null,
                completedSteps: stepsMeta.filter(s => s.isDone).map(s => s.number),
                stepSnapshots: {},
                lockedTests: {},
                stepTestLocked: {},
                stepAttempts: {},
                stepTestRedRetries: {},
                stepTestBugBounces: {},
                stepErrorHistory: {},
                stepTreeHistory: {},
                stepHadOpusAssist: {},
                stepHints: {},
                currentTestAuthorFamily: null,
                testAuthorSessionId: null,
                testAuthorSessionModel: null,
                testAuthorPromptTokens: 0,
                testAuthorLastTurnAt: null,
                stepEditorSessionId: null,
                stepEditorPromptTokens: 0,
                stepEditorLastTurnAt: null,
                unplannedOpusCount: 0,
                opusRequestedForStep: false,
                opusIsPlannedJudgement: false,
                opusTriggerReason: null,
                opusStuckPacketPath: null,
                verifyFingerprint: null,
                verifyPacketPath: null,
                verifierForceDeep: false,
                verifyWidenThisPass: 0,
                verifyRepairsCount: 0,
                activeTurnInterrupted: false,
                steerCount: 0,
                lastKnownTreeHash: treeHash,
                lastKnownPlanRevision: planRevision,
                haikuModelVerified: false,
                lastHookRefreshAt: 0,
            };
        }
        const hookBridge = createHookBridge(authConfig, repoRoot, env, initialState, options.commandRunner);
        await hookBridge.refreshSessionStart();
        const planTitle = sanitizeActivityTitle(plan.title);
        let liveEvents = sanitizeActivityEvents(resumeCp?.events ?? []);
        let latestCheckpoint = resumeCp;
        let liveWriteTimer;
        let lastLiveWriteAt = 0;
        let liveDirty = false;
        const clearLiveTimer = () => {
            if (liveWriteTimer !== undefined) {
                clearTimeout(liveWriteTimer);
                liveWriteTimer = undefined;
            }
            liveDirty = false;
        };
        const flushBuildLiveCheckpoint = () => {
            clearLiveTimer();
            if (!latestCheckpoint)
                return;
            lastLiveWriteAt = Date.now();
            latestCheckpoint.title = planTitle;
            latestCheckpoint.startedAt = latestCheckpoint.startedAt ?? latestCheckpoint.createdAt;
            latestCheckpoint.updatedAt = new Date().toISOString();
            latestCheckpoint.events = [...liveEvents];
            try {
                saveCheckpoint(latestCheckpoint, env);
            }
            catch {
                // Never crash graph execution on live telemetry writes.
            }
        };
        const scheduleBuildLiveWrite = () => {
            if (!latestCheckpoint)
                return;
            liveDirty = true;
            const elapsed = Date.now() - lastLiveWriteAt;
            if (elapsed >= 150) {
                flushBuildLiveCheckpoint();
                return;
            }
            if (liveWriteTimer === undefined) {
                liveWriteTimer = setTimeout(() => {
                    liveWriteTimer = undefined;
                    if (liveDirty) {
                        flushBuildLiveCheckpoint();
                    }
                }, Math.max(1, 150 - elapsed));
                liveWriteTimer.unref?.();
            }
        };
        const pushBuildActivity = (input, immediate = false) => {
            liveEvents = appendActivityEvent(liveEvents, input);
            if (immediate) {
                flushBuildLiveCheckpoint();
            }
            else {
                scheduleBuildLiveWrite();
            }
        };
        let liveCombinedUsd = resumeCp?.totalUsd ?? 0;
        const runClaudeNode = async (nodeLabel, runOpts, graphSignal) => {
            activeNodeAbort = new AbortController();
            const onParentAbort = () => {
                activeNodeAbort?.abort(graphSignal.reason);
            };
            if (graphSignal.aborted)
                onParentAbort();
            else
                graphSignal.addEventListener('abort', onParentAbort, { once: true });
            pushBuildActivity({
                node: nodeLabel,
                kind: 'node_start',
                summary: `Started ${nodeLabel}`,
                model: runOpts.modelOverride ?? runOpts.modelFamily,
            }, true);
            const baseUsdBeforeNode = liveCombinedUsd;
            try {
                const res = await claudeRunner({
                    ...runOpts,
                    cwd: runOpts.cwd ?? repoRoot,
                    authConfig: {
                        ...authConfig,
                        mergedEnv: {
                            ...hookBridge.inMemoryEnv,
                            ...(options.withLsp ? {} : { CLAUDE_CODE_DISABLE_LSP: '1' }),
                        },
                    },
                    pricer: spendPricer,
                    priorRunUsd: baseUsdBeforeNode,
                    claudeBinary: options.claudeBinary,
                    signal: activeNodeAbort.signal,
                    onEvent: (evt) => {
                        if (evt.type === 'init') {
                            pushBuildActivity({
                                node: nodeLabel,
                                kind: 'node_start',
                                summary: `Init ${evt.model ?? 'claude'} (${evt.tools.length} tools, ${evt.mcpCount} MCP)`,
                                ...(evt.model ? { model: evt.model } : {}),
                            });
                        }
                        else if (evt.type === 'tool_use') {
                            pushBuildActivity({
                                node: nodeLabel,
                                kind: 'tool',
                                tool: evt.toolName,
                                summary: evt.summary || evt.toolName,
                                turn: evt.turnIndex,
                            });
                        }
                        else if (evt.type === 'text') {
                            pushBuildActivity({
                                node: nodeLabel,
                                kind: 'text',
                                summary: evt.preview,
                                turn: evt.turnIndex,
                            });
                        }
                        const tickerLine = formatLiveTickerLine(nodeLabel, evt);
                        if (tickerLine !== null) {
                            log(tickerLine);
                        }
                    },
                    onTurn: (turn) => {
                        liveCombinedUsd = turn.runUsd;
                        const tools = turn.tools.length > 0 ? turn.tools.join(',') : 'none';
                        log(`  [${nodeLabel} t${turn.turnIndex}] tools=${tools} ctx=${fmtTok(turn.promptTokens)} ${turn.isWarm ? 'warm' : 'cold'} turn=${fmtUsd(turn.turnUsd)} total=${fmtUsd(turn.runUsd)}`);
                    },
                });
                if (res.turns.length === 0 && res.totalUsd > 0) {
                    liveCombinedUsd += res.totalUsd;
                }
                return res;
            }
            finally {
                graphSignal.removeEventListener('abort', onParentAbort);
                activeNodeAbort = null;
            }
        };
        const handleSigintSteer = async () => {
            if (pendingSteer) {
                const res = pendingSteer;
                pendingSteer = null;
                return res;
            }
            if (options.steerHandler) {
                return await options.steerHandler({ stepNumber: currentStepNumber, currentNode: currentNodeName });
            }
            if (!process.stdin.isTTY || options.yes || steerPromptActive) {
                return { action: 'q' };
            }
            steerPromptActive = true;
            const rl = createInterface({ input: process.stdin, output: process.stdout });
            try {
                log('\nInterrupted. Choose: [s] Steer · [o] Escalate to OPUS_RESCUE · [i] Interactive takeover · [q] Checkpoint & exit');
                const answer = (await rl.question('> ')).trim().toLowerCase();
                if (answer === 's') {
                    const hint = (await rl.question('1-line hint: ')).trim();
                    return { action: 's', hint };
                }
                if (answer === 'o')
                    return { action: 'o' };
                if (answer === 'i')
                    return { action: 'i' };
                return { action: 'q' };
            }
            finally {
                steerPromptActive = false;
                rl.close();
            }
        };
        const promptOpusApproval = async (stepNumber, reason, isPlannedJudgement) => {
            if (options.promptHandler) {
                return await options.promptHandler({ stepNumber, reason, isPlannedJudgement });
            }
            const approveOn = options.approveOpus ?? process.stdin.isTTY;
            if (!approveOn) {
                return { choice: 'approve' };
            }
            if (!process.stdin.isTTY || options.yes) {
                return { choice: 'pause' };
            }
            const rl = createInterface({ input: process.stdin, output: process.stdout });
            try {
                log(`\nStep ${stepNumber} requests OPUS_RESCUE (~$0.16): ${reason}`);
                log('  [Enter] Run OPUS_RESCUE · [s] 1-line hint for Haiku STEP_EDITOR · [q] Checkpoint & pause');
                const ans = (await rl.question('> ')).trim().toLowerCase();
                if (ans === 's') {
                    const hint = (await rl.question('Hint for Haiku: ')).trim();
                    return { choice: 'steer', hint };
                }
                if (ans === 'q')
                    return { choice: 'pause' };
                return { choice: 'approve' };
            }
            finally {
                rl.close();
            }
        };
        const turnTelemetryDelta = (res) => ({
            usd: res.totalUsd,
            turns: res.turns.length,
            cacheReadTokens: res.usage.cacheRead,
            cacheWriteTokens: res.usage.cacheWrite5m + res.usage.cacheWrite1h,
        });
        const handleInterruptedTurn = async (state, res, fallbackNext) => {
            if (!res.aborted && sigintCount === 0)
                return { interrupted: false };
            sigintCount = 0;
            state.activeTurnInterrupted = true;
            state.testAuthorSessionId = null;
            state.stepEditorSessionId = null;
            const decision = await handleSigintSteer();
            return { interrupted: true, outcome: buildPauseOrSteerOutcome(state, res, decision, fallbackNext) };
        };
        function buildPauseOrSteerOutcome(state, res, decision, _fallbackNext) {
            const delta = turnTelemetryDelta(res);
            if (decision.action === 's' && state.currentStep !== null) {
                if (decision.hint)
                    state.stepHints[state.currentStep] = decision.hint;
                state.steerCount += 1;
                return { type: 'next', to: 'STEP_EDITOR', loopKey: 'steer', state, ...delta };
            }
            if (decision.action === 'o' && state.currentStep !== null) {
                state.opusRequestedForStep = true;
                state.opusTriggerReason = 'Escalated by user via Ctrl-C menu.';
                return { type: 'next', to: 'CIRCUIT_BREAKER', loopKey: 'steer', state, ...delta };
            }
            const pauseMsg = decision.action === 'i'
                ? `Paused for interactive takeover. Run \`workdesk run "${state.planPath}" --resume\` when ready.`
                : 'Paused by user (Ctrl-C).';
            return {
                type: 'pause',
                reason: {
                    kind: 'user_pause',
                    message: pauseMsg,
                    ...(state.currentStep === null ? {} : { stepNumber: state.currentStep }),
                },
                state,
                ...delta,
            };
        }
        const graph = defineGraph({
            name: 'build',
            start: 'PREFLIGHT',
            loopCaps: {
                stepLoop: 60,
                testRed: 60,
                testBug: 60,
                stepAttempt: 60,
                opusCheck: 60,
                steer: 20,
                verifyWiden: 4,
                verifyRepair: 2,
            },
            edges: [
                { from: 'PREFLIGHT', to: 'FIGMA_FETCH' },
                { from: 'PREFLIGHT', to: 'SELECT_STEP' },
                { from: 'FIGMA_FETCH', to: 'SELECT_STEP' },
                { from: 'SELECT_STEP', to: 'TEST_AUTHOR' },
                { from: 'SELECT_STEP', to: 'STEP_EDITOR' },
                { from: 'SELECT_STEP', to: 'OPUS_RESCUE' },
                { from: 'SELECT_STEP', to: 'VERIFY_GATE_1' },
                { from: 'TEST_AUTHOR', to: 'TEST_RED_CHECK' },
                { from: 'TEST_AUTHOR', to: 'STEP_EDITOR', loopKey: 'steer' },
                { from: 'TEST_AUTHOR', to: 'CIRCUIT_BREAKER', loopKey: 'steer' },
                { from: 'TEST_RED_CHECK', to: 'TEST_AUTHOR', loopKey: 'testRed' },
                { from: 'TEST_RED_CHECK', to: 'STEP_EDITOR' },
                { from: 'TEST_RED_CHECK', to: 'OPUS_RESCUE' },
                { from: 'TEST_RED_CHECK', to: 'CIRCUIT_BREAKER' },
                { from: 'STEP_EDITOR', to: 'TEST_AUTHOR', loopKey: 'testBug' },
                { from: 'STEP_EDITOR', to: 'STEP_CHECK' },
                { from: 'STEP_EDITOR', to: 'CIRCUIT_BREAKER' },
                { from: 'STEP_EDITOR', to: 'STEP_EDITOR', loopKey: 'steer' },
                { from: 'STEP_CHECK', to: 'STEP_EDITOR', loopKey: 'stepAttempt' },
                { from: 'STEP_CHECK', to: 'CIRCUIT_BREAKER' },
                { from: 'STEP_CHECK', to: 'SELECT_STEP', loopKey: 'stepLoop' },
                { from: 'CIRCUIT_BREAKER', to: 'OPUS_RESCUE' },
                { from: 'CIRCUIT_BREAKER', to: 'STEP_EDITOR', loopKey: 'steer' },
                { from: 'OPUS_RESCUE', to: 'STEP_CHECK', loopKey: 'opusCheck' },
                { from: 'OPUS_RESCUE', to: 'STEP_EDITOR', loopKey: 'steer' },
                { from: 'OPUS_RESCUE', to: 'CIRCUIT_BREAKER', loopKey: 'steer' },
                { from: 'VERIFY_GATE_1', to: 'VERIFIER' },
                { from: 'VERIFIER', to: 'VERIFIER', loopKey: 'verifyWiden' },
                { from: 'VERIFIER', to: 'SELECT_STEP', loopKey: 'verifyRepair' },
                { from: 'VERIFIER', to: 'VERIFY_GATE_3' },
                { from: 'VERIFIER', to: 'STEP_EDITOR', loopKey: 'steer' },
                { from: 'VERIFIER', to: 'CIRCUIT_BREAKER', loopKey: 'steer' },
                { from: 'VERIFY_GATE_3', to: '__end__' },
            ],
            nodes: {
                PREFLIGHT: async (ctx) => {
                    currentNodeName = 'PREFLIGHT';
                    const { state } = ctx;
                    if (state.figmaNeeded && !state.figmaFetched) {
                        return { type: 'next', to: 'FIGMA_FETCH', state };
                    }
                    return { type: 'next', to: 'SELECT_STEP', state };
                },
                FIGMA_FETCH: async (ctx) => {
                    currentNodeName = 'FIGMA_FETCH';
                    const { state, signal } = ctx;
                    const figma = discoverFigmaMcp(repoRoot, { claudeConfigDir: authConfig.claudeConfigDir });
                    if (!figma) {
                        if (options.figma) {
                            return {
                                type: 'pause',
                                reason: {
                                    kind: 'env_blocker',
                                    message: 'Figma MCP server was not found in local Claude MCP configs (--figma requested).',
                                },
                                state,
                            };
                        }
                        log('  · Figma URL detected, but no local Figma MCP config found — continuing without Figma pre-fetch.');
                        state.figmaFetched = true;
                        return { type: 'next', to: 'SELECT_STEP', state };
                    }
                    const figmaDir = join(runsDirOf(env), state.planId, 'figma');
                    mkdirSync(figmaDir, { recursive: true, mode: 0o700 });
                    const normServer = figma.serverName.replace(/[^a-zA-Z0-9_]/g, '_');
                    const prefixes = [...new Set([`mcp__${figma.serverName}__`, `mcp__${normServer}__`])];
                    const allowedTools = [
                        'Write',
                        ...prefixes.flatMap(p => CORE_FIGMA_TOOL_SUFFIXES.map(s => `${p}${s}`)),
                    ];
                    const disallowedTools = prefixes.flatMap(p => NON_CORE_FIGMA_TOOL_SUFFIXES.map(s => `${p}${s}`));
                    const planText = readFileSync(state.planPath, 'utf8');
                    const urls = [...new Set(planText.match(/https?:\/\/(?:www\.)?figma\.com\/[^\s)>\]]+/gi) ?? [])];
                    log('▸ [FIGMA_FETCH] Pre-fetching design context via 4-tool Haiku...');
                    const { treeHash: treeHashBefore } = computeWorkingTreeHash(repoRoot);
                    const res = await withFigmaMcpConfigFile(figma, async (mcpConfigPath) => runClaudeNode('FIGMA_FETCH', {
                        prompt: [
                            `Fetch Figma design context and screenshot for: ${urls.join(', ') || 'the plan URLs'}.`,
                            `Use ONLY get_design_context, get_screenshot, get_metadata, get_variable_defs.`,
                            `Save a concise design brief to "${join(figmaDir, 'design-context.md')}" and screenshot metadata/image to "${join(figmaDir, 'reference.png')}" using Write.`,
                        ].join('\n'),
                        cwd: figmaDir,
                        modelFamily: 'haiku',
                        isolation: 'clean-oauth',
                        mcpConfigPath,
                        tools: ['Write'],
                        allowedTools,
                        disallowedTools,
                        addDirs: [figmaDir],
                        permissionMode: 'acceptEdits',
                        maxTurns: 2,
                        effort: 'low',
                        persistSession: false,
                        systemPrompt: 'You fetch Figma design context concisely and write local reference artifacts. Do not edit repository code.',
                    }, signal));
                    const { treeHash: treeHashAfter } = computeWorkingTreeHash(repoRoot);
                    if (treeHashAfter !== treeHashBefore) {
                        throw new Error('Security error: FIGMA_FETCH modified repository working tree unexpectedly.');
                    }
                    if (!authConfig.isLocal) {
                        const requireProxy55 = !(authConfig.mergedEnv.ANTHROPIC_DEFAULT_HAIKU_MODEL ?? '').trim() &&
                            authConfig.mergedEnv.WORKDESK_HAIKU_WORKER !== '1';
                        const haikuCheck = validateHaikuModelId(res.responseModel, requireProxy55);
                        if (!haikuCheck.valid) {
                            return { type: 'fail', error: haikuCheck.reason ?? 'Invalid Haiku response model', state, ...turnTelemetryDelta(res) };
                        }
                    }
                    if (res.responseModel)
                        state.haikuModelVerified = true;
                    state.figmaFetched = true;
                    state.figmaDir = figmaDir;
                    return { type: 'next', to: 'SELECT_STEP', state, ...turnTelemetryDelta(res) };
                },
                SELECT_STEP: async (ctx) => {
                    currentNodeName = 'SELECT_STEP';
                    const { state } = ctx;
                    const latestPlan = resolvePlanFile(state.planPath);
                    const next = nextSelectableStep(latestPlan, repoRoot);
                    if (!next) {
                        currentStepNumber = null;
                        state.currentStep = null;
                        return { type: 'next', to: 'VERIFY_GATE_1', state };
                    }
                    currentStepNumber = next.number;
                    state.currentStep = next.number;
                    state.opusRequestedForStep = false;
                    state.opusIsPlannedJudgement = next.needsJudgement;
                    state.opusTriggerReason = null;
                    state.opusStuckPacketPath = null;
                    if (!state.stepSnapshots[next.number]) {
                        const treeOid = captureUntrackedAwareTree(repoRoot);
                        state.stepSnapshots[next.number] = {
                            step: next.number,
                            treeOid,
                            capturedAt: new Date().toISOString(),
                        };
                    }
                    log(`\n▸ Step ${next.number}: ${next.text}`);
                    if (next.hasTest && !state.stepTestLocked[next.number]) {
                        return { type: 'next', to: 'TEST_AUTHOR', state };
                    }
                    if (next.needsJudgement) {
                        state.opusIsPlannedJudgement = true;
                        state.opusTriggerReason = 'Planned Needs judgement step.';
                        return { type: 'next', to: 'OPUS_RESCUE', state };
                    }
                    return { type: 'next', to: 'STEP_EDITOR', state };
                },
                TEST_AUTHOR: async (ctx) => {
                    currentNodeName = 'TEST_AUTHOR';
                    const { state, signal } = ctx;
                    const latestPlan = resolvePlanFile(state.planPath);
                    const stepMeta = parsePlanStepsMeta(latestPlan, repoRoot).find(s => s.number === state.currentStep);
                    if (!stepMeta)
                        return { type: 'fail', error: `Step ${state.currentStep} missing.`, state };
                    const modelFamily = options.strictTdd || stepMeta.needsJudgement || stepMeta.hasRiskyPath ? 'opus' : 'haiku';
                    state.currentTestAuthorFamily = modelFamily;
                    const now = Date.now();
                    const canWarm = state.testAuthorSessionId !== null &&
                        state.testAuthorSessionModel === modelFamily &&
                        state.testAuthorPromptTokens < TEST_AUTHOR_ROTATE_TOKENS &&
                        state.testAuthorLastTurnAt !== null &&
                        now - state.testAuthorLastTurnAt <= WARM_IDLE_ROTATE_MS &&
                        !state.activeTurnInterrupted;
                    const planBeforeBytes = readFileSync(state.planPath);
                    const beforeTurnTree = captureUntrackedAwareTree(repoRoot);
                    const prompt = [
                        `Write failing regression test(s) for Step ${stepMeta.number} ONLY (do not write production code).`,
                        `Step specification:\n${stepMeta.lines.join('\n')}`,
                        ...(state.stepHints[stepMeta.number] ? [`User hint: ${state.stepHints[stepMeta.number]}`] : []),
                        `Write or update ONLY test files (${stepMeta.testTargets.join(', ') || 'matching project test conventions'}).`,
                        `Return a fenced \`\`\`workdesk-result JSON block: {"outcome":"ok","testFiles":["..."]}.`,
                    ].join('\n\n');
                    const res = await runClaudeNode(`TEST_AUTHOR(${modelFamily})`, {
                        prompt,
                        modelFamily,
                        isolation: 'bare',
                        tools: ['Read', 'Edit', 'Write'],
                        allowedTools: ['Read', 'Edit', 'Write'],
                        permissionMode: 'acceptEdits',
                        maxTurns: 4,
                        effort: 'medium',
                        keepWarm: true,
                        systemPromptSnapshot: 'on',
                        ...(canWarm && state.testAuthorSessionId ? { resumeSessionId: state.testAuthorSessionId } : {}),
                        systemPrompt: [
                            'You are TEST_AUTHOR. Write minimal, high-signal failing tests for the specified step ONLY. Never edit production files or the plan file.',
                            ...(claudeMdExcerpt ? [`Repo CLAUDE.md:\n${claudeMdExcerpt}`] : []),
                        ].join('\n\n'),
                    }, signal);
                    guardPlanFileBytes(state.planPath, planBeforeBytes);
                    if (modelFamily === 'haiku') {
                        if (!authConfig.isLocal) {
                            const requireProxy55 = !(authConfig.mergedEnv.ANTHROPIC_DEFAULT_HAIKU_MODEL ?? '').trim() &&
                                authConfig.mergedEnv.WORKDESK_HAIKU_WORKER !== '1';
                            const check = validateHaikuModelId(res.responseModel, requireProxy55);
                            if (!check.valid) {
                                return { type: 'fail', error: check.reason ?? 'Invalid Haiku model', state, ...turnTelemetryDelta(res) };
                            }
                        }
                        if (res.responseModel)
                            state.haikuModelVerified = true;
                    }
                    const interrupted = await handleInterruptedTurn(state, res, 'TEST_AUTHOR');
                    if (interrupted.interrupted)
                        return interrupted.outcome;
                    const afterTurnTree = captureUntrackedAwareTree(repoRoot);
                    const touched = changedFilesBetweenTrees(repoRoot, beforeTurnTree, afterTurnTree);
                    const nonTestTouched = touched.filter(p => !isTestFilePath(p, stepMeta.testTargets));
                    if (nonTestTouched.length > 0) {
                        // Revert ONLY non-test files touched by TEST_AUTHOR, never touching pre-existing dirty files.
                        restoreFilesFromTree(repoRoot, beforeTurnTree, nonTestTouched);
                        log(`  ! TEST_AUTHOR touched non-test file(s) (${nonTestTouched.join(', ')}) — reverted.`);
                    }
                    state.testAuthorSessionId = res.sessionId;
                    state.testAuthorSessionModel = modelFamily;
                    state.testAuthorLastTurnAt = Date.now();
                    state.testAuthorPromptTokens =
                        res.turns.length > 0 ? res.turns[res.turns.length - 1].promptTokens : 0;
                    return { type: 'next', to: 'TEST_RED_CHECK', state, ...turnTelemetryDelta(res) };
                },
                TEST_RED_CHECK: async (ctx) => {
                    currentNodeName = 'TEST_RED_CHECK';
                    const { state } = ctx;
                    const latestPlan = resolvePlanFile(state.planPath);
                    const stepMeta = parsePlanStepsMeta(latestPlan, repoRoot).find(s => s.number === state.currentStep);
                    if (!stepMeta)
                        return { type: 'fail', error: `Step ${state.currentStep} missing.`, state };
                    const stepSnap = state.stepSnapshots[stepMeta.number];
                    const currentTree = captureUntrackedAwareTree(repoRoot);
                    const touchedSinceStep = stepSnap
                        ? changedFilesBetweenTrees(repoRoot, stepSnap.treeOid, currentTree)
                        : [];
                    const touchedTests = touchedSinceStep.filter(p => isTestFilePath(p, stepMeta.testTargets));
                    const explicitExistingTests = stepMeta.testTargets.filter(p => existsSync(join(repoRoot, p)));
                    const candidateTestFiles = [...new Set([...touchedTests, ...explicitExistingTests])];
                    const maxRedRetries = state.currentTestAuthorFamily === 'opus' ? 1 : 2;
                    const currentRedRetries = state.stepTestRedRetries[stepMeta.number] ?? 0;
                    if (candidateTestFiles.length === 0) {
                        if (currentRedRetries >= maxRedRetries) {
                            state.opusRequestedForStep = true;
                            state.opusTriggerReason = 'TEST_AUTHOR produced no test files.';
                            return { type: 'next', to: 'CIRCUIT_BREAKER', state };
                        }
                        state.stepTestRedRetries[stepMeta.number] = currentRedRetries + 1;
                        return { type: 'next', to: 'TEST_AUTHOR', loopKey: 'testRed', state };
                    }
                    if (stepMeta.doneWhenCommands.length === 0) {
                        return { type: 'fail', error: `Step ${stepMeta.number} has Test: without a Done when: command.`, state };
                    }
                    let lastRejectReason = '';
                    let lockedAny = false;
                    for (const cmd of stepMeta.doneWhenCommands) {
                        const checkRes = await hookBridge.runChecked(state.planPath, stepMeta.number, true, cmd, {
                            forceRefresh: forceFirstHookRefresh,
                        });
                        forceFirstHookRefresh = false;
                        if (checkRes.blocked) {
                            return {
                                type: 'pause',
                                reason: { kind: 'env_blocker', message: checkRes.blocked, stepNumber: stepMeta.number },
                                state,
                            };
                        }
                        const exitCode = checkRes.receipt?.exitCode ?? 1;
                        const classified = classifyRedResult(exitCode, checkRes.output, stepMeta);
                        if (classified.verdict === 'env_blocker') {
                            return {
                                type: 'pause',
                                reason: { kind: 'env_blocker', message: classified.reason, stepNumber: stepMeta.number },
                                state,
                            };
                        }
                        if (classified.verdict === 'hard_reject') {
                            lastRejectReason = classified.reason;
                            lockedAny = false;
                            break;
                        }
                        lockedAny = true;
                    }
                    if (!lockedAny) {
                        log(`  ✗ Red check rejected: ${lastRejectReason}`);
                        if (currentRedRetries >= maxRedRetries) {
                            state.opusRequestedForStep = true;
                            state.opusTriggerReason = `Red check rejected ${maxRedRetries + 1}x: ${lastRejectReason}`;
                            return { type: 'next', to: 'CIRCUIT_BREAKER', state };
                        }
                        state.stepTestRedRetries[stepMeta.number] = currentRedRetries + 1;
                        return { type: 'next', to: 'TEST_AUTHOR', loopKey: 'testRed', state };
                    }
                    state.lockedTests = lockTestFilesForStep(repoRoot, state.planId, stepMeta.number, candidateTestFiles, state.lockedTests, env);
                    state.stepTestLocked[stepMeta.number] = true;
                    log(`  ✓ Locked ${candidateTestFiles.length} test file(s) after verified red.`);
                    if (stepMeta.needsJudgement) {
                        state.opusIsPlannedJudgement = true;
                        state.opusTriggerReason = 'Planned Needs judgement step.';
                        return { type: 'next', to: 'OPUS_RESCUE', state };
                    }
                    return { type: 'next', to: 'STEP_EDITOR', state };
                },
                STEP_EDITOR: async (ctx) => {
                    currentNodeName = 'STEP_EDITOR';
                    const { state, signal } = ctx;
                    const latestPlan = resolvePlanFile(state.planPath);
                    const stepMeta = parsePlanStepsMeta(latestPlan, repoRoot).find(s => s.number === state.currentStep);
                    if (!stepMeta)
                        return { type: 'fail', error: `Step ${state.currentStep} missing.`, state };
                    const now = Date.now();
                    const canWarm = state.stepEditorSessionId !== null &&
                        state.stepEditorPromptTokens < HAIKU_ROTATE_TOKENS &&
                        state.stepEditorLastTurnAt !== null &&
                        now - state.stepEditorLastTurnAt <= WARM_IDLE_ROTATE_MS &&
                        !state.activeTurnInterrupted;
                    const planBeforeBytes = readFileSync(state.planPath);
                    const addDirs = [];
                    if (state.figmaDir && existsSync(state.figmaDir))
                        addDirs.push(state.figmaDir);
                    const promptParts = [
                        `Implement Step ${stepMeta.number} of the plan:`,
                        stepMeta.lines.join('\n'),
                        ...(state.stepHints[stepMeta.number] ? [`Guidance / hint: ${state.stepHints[stepMeta.number]}`] : []),
                        ...(state.figmaDir && stepMeta.isUiStep
                            ? [`Figma design brief & screenshot are saved in "${state.figmaDir}" (design-context.md, reference.png). Read them with Read.`]
                            : []),
                        `Rules: Do NOT edit the plan file or any locked test files (${Object.keys(state.lockedTests).join(', ') || 'none'}).`,
                        `When finished, emit a fenced \`\`\`workdesk-result JSON block with outcome "ok" | "test_bug" | "blocked_missing_fact" | "needs_judgement".`,
                    ];
                    const res = await runClaudeNode('STEP_EDITOR', {
                        prompt: promptParts.join('\n\n'),
                        modelFamily: 'haiku',
                        isolation: 'bare',
                        tools: ['Read', 'Edit', 'Write'],
                        allowedTools: ['Read', 'Edit', 'Write'],
                        addDirs,
                        permissionMode: 'acceptEdits',
                        maxTurns: 6,
                        effort: 'medium',
                        keepWarm: true,
                        systemPromptSnapshot: 'on',
                        ...(canWarm && state.stepEditorSessionId ? { resumeSessionId: state.stepEditorSessionId } : {}),
                        systemPrompt: [
                            'You are STEP_EDITOR. Implement one step cleanly and concisely using Read, Edit, Write. Zero Bash, zero MCP.',
                            ...(claudeMdExcerpt ? [`Repo CLAUDE.md:\n${claudeMdExcerpt}`] : []),
                        ].join('\n\n'),
                    }, signal);
                    if (!authConfig.isLocal) {
                        const requireProxy55 = !(authConfig.mergedEnv.ANTHROPIC_DEFAULT_HAIKU_MODEL ?? '').trim() &&
                            authConfig.mergedEnv.WORKDESK_HAIKU_WORKER !== '1';
                        const checkHaiku = validateHaikuModelId(res.responseModel, requireProxy55);
                        if (!checkHaiku.valid) {
                            return { type: 'fail', error: checkHaiku.reason ?? 'Invalid Haiku model', state, ...turnTelemetryDelta(res) };
                        }
                    }
                    if (res.responseModel)
                        state.haikuModelVerified = true;
                    // Guard plan file and locked test files atomically after every turn.
                    if (guardPlanFileBytes(state.planPath, planBeforeBytes)) {
                        log('  ! STEP_EDITOR modified plan file — restored original plan bytes.');
                    }
                    const restoredTests = guardLockedTestFiles(repoRoot, state.lockedTests);
                    if (restoredTests.length > 0) {
                        log(`  ! STEP_EDITOR touched locked test file(s) (${restoredTests.join(', ')}) — restored locked bytes.`);
                    }
                    const interrupted = await handleInterruptedTurn(state, res, 'STEP_EDITOR');
                    if (interrupted.interrupted)
                        return interrupted.outcome;
                    state.stepEditorSessionId = res.sessionId;
                    state.stepEditorLastTurnAt = Date.now();
                    state.stepEditorPromptTokens =
                        res.turns.length > 0 ? res.turns[res.turns.length - 1].promptTokens : 0;
                    const parsed = extractFencedWorkdeskResult(res.text);
                    const outcome = typeof parsed?.outcome === 'string' ? parsed.outcome : 'ok';
                    if (outcome === 'test_bug' && stepMeta.hasTest) {
                        const bounces = state.stepTestBugBounces[stepMeta.number] ?? 0;
                        if (bounces < 1) {
                            state.stepTestBugBounces[stepMeta.number] = bounces + 1;
                            state.stepTestLocked[stepMeta.number] = false;
                            log(`  ↻ STEP_EDITOR reported test_bug (1/1 bounce) — routing back to TEST_AUTHOR.`);
                            return { type: 'next', to: 'TEST_AUTHOR', loopKey: 'testBug', state, ...turnTelemetryDelta(res) };
                        }
                        state.opusRequestedForStep = true;
                        state.opusTriggerReason = 'Second test_bug bounce exceeded 1/step limit.';
                        return { type: 'next', to: 'CIRCUIT_BREAKER', state, ...turnTelemetryDelta(res) };
                    }
                    if (outcome === 'blocked_missing_fact' || outcome === 'needs_judgement' || res.isTurnCapExhausted) {
                        state.opusRequestedForStep = true;
                        state.opusTriggerReason =
                            res.isTurnCapExhausted ? 'turn_cap_exhausted' : outcome;
                        return { type: 'next', to: 'CIRCUIT_BREAKER', state, ...turnTelemetryDelta(res) };
                    }
                    return { type: 'next', to: 'STEP_CHECK', loopKey: 'opusCheck', state, ...turnTelemetryDelta(res) };
                },
                STEP_CHECK: async (ctx) => {
                    currentNodeName = 'STEP_CHECK';
                    const { state } = ctx;
                    const latestPlan = resolvePlanFile(state.planPath);
                    const stepMeta = parsePlanStepsMeta(latestPlan, repoRoot).find(s => s.number === state.currentStep);
                    if (!stepMeta)
                        return { type: 'fail', error: `Step ${state.currentStep} missing.`, state };
                    // 1. Run declared Run: build/codegen commands strictly BEFORE run-check.
                    for (const runCmd of stepMeta.runCommands) {
                        log(`  ▸ Run: ${runCmd}`);
                        const runRes = await hookBridge.runShellCommand(runCmd, { forceRefresh: forceFirstHookRefresh });
                        forceFirstHookRefresh = false;
                        if (runRes.blocked) {
                            return {
                                type: 'pause',
                                reason: { kind: 'env_blocker', message: runRes.blocked, stepNumber: stepMeta.number },
                                state,
                            };
                        }
                        if (runRes.exitCode === 127 || ENV_BLOCKER_OUTPUT_PATTERN.test(runRes.output)) {
                            return {
                                type: 'pause',
                                reason: {
                                    kind: 'env_blocker',
                                    message: `Environment blocker in Run: \`${runCmd}\` (exit ${runRes.exitCode}).`,
                                    stepNumber: stepMeta.number,
                                },
                                state,
                            };
                        }
                        if (runRes.exitCode !== 0) {
                            const sig = sha256(`run:${runCmd}:${runRes.output.slice(0, 200)}`).slice(0, 16);
                            return handleStepCheckFailure(state, stepMeta, sig);
                        }
                    }
                    // 2. Run Done when: checks sequentially.
                    for (const cmd of stepMeta.doneWhenCommands) {
                        const checkRes = await hookBridge.runChecked(state.planPath, stepMeta.number, false, cmd, {
                            forceRefresh: forceFirstHookRefresh,
                        });
                        forceFirstHookRefresh = false;
                        if (checkRes.blocked) {
                            pushBuildActivity({ node: 'STEP_CHECK', kind: 'pause', summary: checkRes.blocked }, true);
                            return {
                                type: 'pause',
                                reason: { kind: 'env_blocker', message: checkRes.blocked, stepNumber: stepMeta.number },
                                state,
                            };
                        }
                        const exitCode = checkRes.receipt?.exitCode ?? 1;
                        pushBuildActivity({
                            node: 'STEP_CHECK',
                            kind: 'check',
                            summary: `${exitCode === 0 ? 'PASS' : 'FAIL'}: ${cmd}`,
                        });
                        if (exitCode === 127 || ENV_BLOCKER_OUTPUT_PATTERN.test(checkRes.output)) {
                            return {
                                type: 'pause',
                                reason: {
                                    kind: 'env_blocker',
                                    message: `Environment blocker in check \`${cmd}\` (exit ${exitCode}).`,
                                    stepNumber: stepMeta.number,
                                },
                                state,
                            };
                        }
                        if (exitCode !== 0) {
                            const sig = checkRes.receipt?.errorSignature ?? sha256(checkRes.output.slice(0, 200)).slice(0, 16);
                            return handleStepCheckFailure(state, stepMeta, sig);
                        }
                        updateRepoRecipe(repoRoot, cmd, checkRes.receipt?.durationMs ?? 0, env);
                    }
                    // All checks passed! Tick step and advance.
                    const tickRes = setStepsDone(latestPlan.kind, latestPlan.project, latestPlan.id, [stepMeta.number], true, allKinds());
                    if ('error' in tickRes) {
                        return { type: 'fail', error: tickRes.error, state };
                    }
                    const updatedTree = computeWorkingTreeHash(repoRoot).treeHash;
                    state.lastKnownTreeHash = updatedTree;
                    state.lastKnownPlanRevision = revisionOf(state.planPath);
                    if (!state.completedSteps.includes(stepMeta.number)) {
                        state.completedSteps.push(stepMeta.number);
                    }
                    log(`  ✓ Step ${stepMeta.number} passed and ticked.`);
                    return { type: 'next', to: 'SELECT_STEP', loopKey: 'stepLoop', state };
                },
                CIRCUIT_BREAKER: async (ctx) => {
                    currentNodeName = 'CIRCUIT_BREAKER';
                    const { state } = ctx;
                    const stepNum = state.currentStep ?? 0;
                    if (!state.opusIsPlannedJudgement && state.unplannedOpusCount >= 1) {
                        return {
                            type: 'pause',
                            reason: {
                                kind: 'human_gate',
                                message: `Step ${stepNum} tripped circuit breaker (${state.opusTriggerReason ?? 'stuck'}), and unplanned OPUS_RESCUE ceiling (1/build) is already reached.`,
                                stepNumber: stepNum,
                            },
                            state,
                        };
                    }
                    // Build stuck diagnostic packet if a failing receipt exists.
                    try {
                        const failing = latestFailingReceipt(state.planPath, stepNum);
                        if (failing) {
                            const pkt = createStuckPacket({
                                file: state.planPath,
                                step: stepNum,
                                fromLedger: true,
                                pluginDir: getPluginDir(),
                            });
                            state.opusStuckPacketPath = pkt.path;
                        }
                    }
                    catch {
                        // Best-effort stuck packet; OPUS_RESCUE still runs with step focus.
                    }
                    const approval = await promptOpusApproval(stepNum, state.opusTriggerReason ?? 'step failed', state.opusIsPlannedJudgement);
                    if (approval.choice === 'pause') {
                        return {
                            type: 'pause',
                            reason: {
                                kind: 'approve_opus',
                                message: `Awaiting approval to run OPUS_RESCUE on step ${stepNum}: ${state.opusTriggerReason ?? 'stuck'}`,
                                choices: ['approve', 'steer', 'pause'],
                                stepNumber: stepNum,
                            },
                            state,
                        };
                    }
                    if (approval.choice === 'steer') {
                        if (approval.hint)
                            state.stepHints[stepNum] = approval.hint;
                        state.stepAttempts[stepNum] = Math.max(0, (state.stepAttempts[stepNum] ?? 0) - 1);
                        return { type: 'next', to: 'STEP_EDITOR', loopKey: 'steer', state };
                    }
                    return { type: 'next', to: 'OPUS_RESCUE', state };
                },
                OPUS_RESCUE: async (ctx) => {
                    currentNodeName = 'OPUS_RESCUE';
                    const { state, signal } = ctx;
                    const latestPlan = resolvePlanFile(state.planPath);
                    const stepMeta = parsePlanStepsMeta(latestPlan, repoRoot).find(s => s.number === state.currentStep);
                    if (!stepMeta)
                        return { type: 'fail', error: `Step ${state.currentStep} missing.`, state };
                    const planBeforeBytes = readFileSync(state.planPath);
                    const addDirs = [];
                    if (state.opusStuckPacketPath)
                        addDirs.push(dirname(state.opusStuckPacketPath));
                    if (state.figmaDir && existsSync(state.figmaDir))
                        addDirs.push(state.figmaDir);
                    const prompt = [
                        `Resolve Step ${stepMeta.number} in a single focused pass:`,
                        stepMeta.lines.join('\n'),
                        ...(state.opusTriggerReason ? [`Trigger: ${state.opusTriggerReason}`] : []),
                        ...(state.opusStuckPacketPath ? [`Diagnostic stuck packet: "${state.opusStuckPacketPath}" (read via Read).`] : []),
                        `Do NOT edit locked test files (${Object.keys(state.lockedTests).join(', ') || 'none'}).`,
                        `Emit a fenced \`\`\`workdesk-result JSON block: {"outcome":"ok"|"needs_user"|"plan_replace","summary":"...","planReplace":{"step":${stepMeta.number},"markdown":"- [ ] ..."},"question":"..."}.`,
                    ].join('\n\n');
                    const runOpus = async (p, resumeId) => runClaudeNode('OPUS_RESCUE', {
                        prompt: p,
                        modelFamily: 'opus',
                        isolation: 'bare',
                        tools: ['Read', 'Edit', 'Write'],
                        allowedTools: ['Read', 'Edit', 'Write'],
                        addDirs,
                        permissionMode: 'acceptEdits',
                        maxTurns: 6,
                        effort: 'medium',
                        persistSession: resumeId !== undefined,
                        ...(resumeId ? { resumeSessionId: resumeId, systemPromptSnapshot: 'on' } : {}),
                        systemPrompt: [
                            'You are OPUS_RESCUE. Diagnose and fix the stuck step or implement the Needs judgement step cleanly. Zero Bash, zero MCP.',
                            ...(claudeMdExcerpt ? [`Repo CLAUDE.md:\n${claudeMdExcerpt}`] : []),
                        ].join('\n\n'),
                    }, signal);
                    let res = await runOpus(prompt);
                    const interrupted = await handleInterruptedTurn(state, res, 'OPUS_RESCUE');
                    if (interrupted.interrupted) {
                        guardPlanFileBytes(state.planPath, planBeforeBytes);
                        guardLockedTestFiles(repoRoot, state.lockedTests);
                        return interrupted.outcome;
                    }
                    let parsed = extractFencedWorkdeskResult(res.text);
                    if (!parsed && res.sessionId) {
                        // 1-turn format-repair retry on missing/malformed structured JSON.
                        const repair = await runOpus('Your previous response omitted the required ```workdesk-result JSON block. Output ONLY the valid ```workdesk-result JSON block now.', res.sessionId);
                        res = {
                            ...repair,
                            totalUsd: res.totalUsd + repair.totalUsd,
                            turns: [...res.turns, ...repair.turns],
                            usage: {
                                input: res.usage.input + repair.usage.input,
                                cacheWrite5m: res.usage.cacheWrite5m + repair.usage.cacheWrite5m,
                                cacheWrite1h: res.usage.cacheWrite1h + repair.usage.cacheWrite1h,
                                cacheRead: res.usage.cacheRead + repair.usage.cacheRead,
                                output: res.usage.output + repair.usage.output,
                                webSearchRequests: res.usage.webSearchRequests + repair.usage.webSearchRequests,
                            },
                        };
                        parsed = extractFencedWorkdeskResult(repair.text);
                    }
                    guardLockedTestFiles(repoRoot, state.lockedTests);
                    guardPlanFileBytes(state.planPath, planBeforeBytes);
                    if (!state.opusIsPlannedJudgement) {
                        state.unplannedOpusCount += 1;
                    }
                    state.stepHadOpusAssist[stepMeta.number] = true;
                    const outcome = typeof parsed?.outcome === 'string' ? parsed.outcome : 'ok';
                    if (outcome === 'needs_user') {
                        const question = typeof parsed?.question === 'string' && parsed.question.trim() !== ''
                            ? parsed.question.trim()
                            : typeof parsed?.summary === 'string'
                                ? parsed.summary
                                : `OPUS_RESCUE needs user decision on step ${stepMeta.number}.`;
                        return {
                            type: 'pause',
                            reason: { kind: 'needs_user', message: question, stepNumber: stepMeta.number },
                            state,
                            ...turnTelemetryDelta(res),
                        };
                    }
                    if (outcome === 'plan_replace' && isRecord(parsed?.planReplace)) {
                        const targetStep = typeof parsed.planReplace.step === 'number' ? parsed.planReplace.step : stepMeta.number;
                        const md = typeof parsed.planReplace.markdown === 'string' ? parsed.planReplace.markdown : '';
                        const replaced = applyStepReplaceInPlan(state.planPath, targetStep, md, planLayout);
                        if (!replaced.ok) {
                            return {
                                type: 'pause',
                                reason: {
                                    kind: 'human_gate',
                                    message: replaced.error ?? 'planReplace failed validation (rolled back atomically).',
                                    stepNumber: stepMeta.number,
                                },
                                state,
                                ...turnTelemetryDelta(res),
                            };
                        }
                        state.lastKnownPlanRevision = revisionOf(state.planPath);
                    }
                    return { type: 'next', to: 'STEP_CHECK', loopKey: 'opusCheck', state, ...turnTelemetryDelta(res) };
                },
                VERIFY_GATE_1: async (ctx) => {
                    currentNodeName = 'VERIFY_GATE_1';
                    const { state } = ctx;
                    const latestPlan = resolvePlanFile(state.planPath);
                    const checks = extractPlanChecks(latestPlan);
                    const steps = parsePlanStepsMeta(latestPlan, repoRoot);
                    // Run step Run: commands if needed before final checks, then all Checks commands sequentially.
                    const { treeHash: preVerifyTree } = computeWorkingTreeHash(repoRoot);
                    for (const entry of checks.commands) {
                        const existingPass = !entry.fromFinalChecks ? findPassingReceipt(state.planPath, entry.command, preVerifyTree) : undefined;
                        if (existingPass)
                            continue;
                        const checkRes = await hookBridge.runChecked(state.planPath, undefined, false, entry.command, {
                            forceRefresh: forceFirstHookRefresh,
                        });
                        forceFirstHookRefresh = false;
                        if (checkRes.blocked) {
                            pushBuildActivity({ node: 'VERIFY_GATE_1', kind: 'pause', summary: checkRes.blocked }, true);
                            return {
                                type: 'pause',
                                reason: { kind: 'env_blocker', message: checkRes.blocked },
                                state,
                            };
                        }
                        const exitCode = checkRes.receipt?.exitCode ?? 1;
                        pushBuildActivity({
                            node: 'VERIFY_GATE_1',
                            kind: 'check',
                            summary: `${exitCode === 0 ? 'PASS' : 'FAIL'}: ${entry.command}`,
                        });
                        if (exitCode === 127 || ENV_BLOCKER_OUTPUT_PATTERN.test(checkRes.output)) {
                            return {
                                type: 'pause',
                                reason: {
                                    kind: 'env_blocker',
                                    message: `Environment blocker during verification check \`${entry.command}\` (exit ${exitCode}).`,
                                },
                                state,
                            };
                        }
                        if (exitCode !== 0) {
                            if (state.verifyRepairsCount >= 2) {
                                return {
                                    type: 'pause',
                                    reason: {
                                        kind: 'verify_fail',
                                        message: `Check \`${entry.command}\` failed after ${state.verifyRepairsCount} repair cycles.`,
                                    },
                                    state,
                                };
                            }
                            state.verifyRepairsCount += 1;
                            const lastStep = steps.at(-1)?.number;
                            if (lastStep !== undefined) {
                                setStepsDone(latestPlan.kind, latestPlan.project, latestPlan.id, [lastStep], false, allKinds());
                            }
                            return { type: 'next', to: 'SELECT_STEP', loopKey: 'verifyRepair', state };
                        }
                        updateRepoRecipe(repoRoot, entry.command, checkRes.receipt?.durationMs ?? 0, env);
                    }
                    // Check locked test integrity before building packet.
                    const tampered = guardLockedTestFiles(repoRoot, state.lockedTests);
                    if (tampered.length > 0) {
                        log(`  ! Restored tampered locked test(s) before verification: ${tampered.join(', ')}`);
                    }
                    // Attach any unattached screenshots from passing browser verify receipts.
                    const ssStatus = inspectPlanScreenshotStatus(latestPlan, repoRoot);
                    if (ssStatus.unattachedLedger.length > 0) {
                        try {
                            attachScreenshotsToDocument(planLayout, latestPlan.path, ssStatus.unattachedLedger);
                        }
                        catch {
                            // Non-fatal if screenshot attachment cannot run in synthetic test setup.
                        }
                    }
                    const refreshedPlan = resolvePlanFile(state.planPath);
                    const rev = revisionOf(refreshedPlan.path);
                    const pkt = buildPacket({
                        file: refreshedPlan.path,
                        revision: rev,
                        baseline: state.baselineCommit,
                        fromLedger: true,
                    });
                    let packetPath;
                    let isLargeOrUi = false;
                    if (pkt.mode === 'focused' && pkt.path !== undefined) {
                        packetPath = pkt.path;
                    }
                    else {
                        const fallback = buildFallbackVerifyPacket(refreshedPlan, repoRoot, state.figmaDir);
                        packetPath = fallback.path;
                        isLargeOrUi = fallback.diffBytes > 24_000 || fallback.hasScreenshots;
                    }
                    state.verifyPacketPath = packetPath;
                    state.verifyFingerprint = computeVerifyFingerprint(refreshedPlan.path, repoRoot);
                    state.verifyWidenThisPass = 0;
                    state.verifierForceDeep =
                        Boolean(options.fullVerify) ||
                            isLargeOrUi ||
                            steps.some(s => s.needsJudgement || s.hasRiskyPath);
                    return { type: 'next', to: 'VERIFIER', state };
                },
                VERIFIER: async (ctx) => {
                    currentNodeName = 'VERIFIER';
                    const { state, signal } = ctx;
                    const isDeep = state.verifierForceDeep;
                    const verifierModelFamily = isDeep ? 'sonnet' : 'haiku';
                    const tools = isDeep ? ['Read', 'Glob', 'Grep'] : ['Read'];
                    const maxTurns = isDeep ? 8 : 3;
                    const effort = isDeep ? 'medium' : 'low';
                    const addDirs = [];
                    if (state.verifyPacketPath)
                        addDirs.push(dirname(state.verifyPacketPath));
                    if (state.figmaDir && existsSync(state.figmaDir))
                        addDirs.push(state.figmaDir);
                    const rubric = [
                        'Anti-slop audit rubric (check ALL 4):',
                        '1. No weakened, skipped, or tautological test assertions.',
                        '2. No dead code, stubbed handlers, or unimplemented branches.',
                        '3. No missing callers or disconnected integration points.',
                        '4. No skipped edge cases, error handling gaps, or UI/visual regressions.',
                    ].join('\n');
                    const prompt = [
                        `Independently verify the build using the verification packet: "${state.verifyPacketPath ?? ''}".`,
                        ...(state.figmaDir
                            ? [`Figma reference files are in "${state.figmaDir}" (design-context.md, reference.png). Compare rendered screenshots if present.`]
                            : []),
                        rubric,
                        `Emit a fenced \`\`\`workdesk-result JSON block:`,
                        `{"verdict":"PASS"|"FAIL"|"NEEDS_CONTEXT","summary":"...","failedSteps":[1],"lesson":{"context":"review","why":"...","lesson":"...","category":"other"}}`,
                    ].join('\n\n');
                    const runVerify = async (p, resumeId) => runClaudeNode(isDeep ? 'VERIFIER(deep)' : 'VERIFIER', {
                        prompt: p,
                        modelFamily: verifierModelFamily,
                        isolation: 'bare',
                        tools,
                        allowedTools: tools,
                        addDirs,
                        permissionMode: 'default',
                        maxTurns,
                        effort,
                        persistSession: resumeId !== undefined,
                        ...(resumeId ? { resumeSessionId: resumeId, systemPromptSnapshot: 'on' } : {}),
                        systemPrompt: [
                            'You are VERIFIER. Perform an adversarial read-only verification audit. Zero Bash, zero Edit, zero Write, zero MCP.',
                            ...(claudeMdExcerpt ? [`Repo CLAUDE.md:\n${claudeMdExcerpt}`] : []),
                        ].join('\n\n'),
                    }, signal);
                    let res = await runVerify(prompt);
                    const interrupted = await handleInterruptedTurn(state, res, 'VERIFIER');
                    if (interrupted.interrupted)
                        return interrupted.outcome;
                    let parsed = extractFencedWorkdeskResult(res.text);
                    if (!parsed && res.sessionId) {
                        const repair = await runVerify('Your previous response omitted the required ```workdesk-result JSON block. Output ONLY the valid ```workdesk-result JSON block now.', res.sessionId);
                        res = {
                            ...repair,
                            totalUsd: res.totalUsd + repair.totalUsd,
                            turns: [...res.turns, ...repair.turns],
                            usage: {
                                input: res.usage.input + repair.usage.input,
                                cacheWrite5m: res.usage.cacheWrite5m + repair.usage.cacheWrite5m,
                                cacheWrite1h: res.usage.cacheWrite1h + repair.usage.cacheWrite1h,
                                cacheRead: res.usage.cacheRead + repair.usage.cacheRead,
                                output: res.usage.output + repair.usage.output,
                                webSearchRequests: res.usage.webSearchRequests + repair.usage.webSearchRequests,
                            },
                        };
                        parsed = extractFencedWorkdeskResult(repair.text);
                    }
                    const verdict = typeof parsed?.verdict === 'string' ? parsed.verdict.toUpperCase() : 'FAIL';
                    const summary = typeof parsed?.summary === 'string' ? parsed.summary : 'Verification failed.';
                    if (verdict === 'NEEDS_CONTEXT' && !isDeep && state.verifyWidenThisPass < 1) {
                        state.verifyWidenThisPass += 1;
                        state.verifierForceDeep = true;
                        return { type: 'next', to: 'VERIFIER', loopKey: 'verifyWiden', state, ...turnTelemetryDelta(res) };
                    }
                    if (verdict === 'PASS') {
                        return { type: 'next', to: 'VERIFY_GATE_3', state, ...turnTelemetryDelta(res) };
                    }
                    // FAIL (or NEEDS_CONTEXT after widen cap exhausted)
                    if (isRecord(parsed?.lesson)) {
                        const why = typeof parsed.lesson.why === 'string' ? parsed.lesson.why : summary;
                        const lesson = typeof parsed.lesson.lesson === 'string' ? parsed.lesson.lesson : summary;
                        const context = typeof parsed.lesson.context === 'string' ? parsed.lesson.context : 'review';
                        const category = typeof parsed.lesson.category === 'string' ? parsed.lesson.category : undefined;
                        try {
                            recordBuildLesson({
                                file: state.planPath,
                                context,
                                from: 'haiku',
                                to: 'sonnet',
                                input: JSON.stringify({ why: why.slice(0, 200), lesson: lesson.slice(0, 200), ...(category ? { category } : {}) }),
                            });
                        }
                        catch {
                            // Best-effort lesson recording (never fail graph on lesson text validation).
                        }
                    }
                    if (state.verifyRepairsCount >= 2) {
                        return {
                            type: 'pause',
                            reason: {
                                kind: 'verify_fail',
                                message: `Verification failed after 2 repair cycles: ${summary}`,
                            },
                            state,
                            ...turnTelemetryDelta(res),
                        };
                    }
                    state.verifyRepairsCount += 1;
                    const latestPlan = resolvePlanFile(state.planPath);
                    const steps = parsePlanStepsMeta(latestPlan, repoRoot);
                    const rawFailed = Array.isArray(parsed?.failedSteps)
                        ? parsed.failedSteps.filter((n) => typeof n === 'number' && Number.isInteger(n) && n > 0)
                        : [];
                    const toUntick = rawFailed.length > 0 ? rawFailed : steps.length > 0 ? [steps[steps.length - 1].number] : [];
                    if (toUntick.length > 0) {
                        setStepsDone(latestPlan.kind, latestPlan.project, latestPlan.id, toUntick, false, allKinds());
                        for (const stepNum of toUntick) {
                            state.stepAttempts[stepNum] = 0;
                            state.stepErrorHistory[stepNum] = [];
                            state.stepTreeHistory[stepNum] = [];
                        }
                    }
                    return { type: 'next', to: 'SELECT_STEP', loopKey: 'verifyRepair', state, ...turnTelemetryDelta(res) };
                },
                VERIFY_GATE_3: async (ctx) => {
                    currentNodeName = 'VERIFY_GATE_3';
                    const { state } = ctx;
                    const latestPlan = resolvePlanFile(state.planPath);
                    const currentFp = computeVerifyFingerprint(latestPlan.path, repoRoot);
                    if (state.verifyFingerprint !== currentFp) {
                        return {
                            type: 'pause',
                            reason: {
                                kind: 'verify_fail',
                                message: 'Plan or working tree changed during verification (fingerprint mismatch). Re-run verification.',
                            },
                            state,
                        };
                    }
                    const progress = documentProgress(latestPlan);
                    if (progress === undefined || progress.done !== progress.total) {
                        return {
                            type: 'pause',
                            reason: {
                                kind: 'verify_fail',
                                message: 'All plan steps must be ticked before marking verified.',
                            },
                            state,
                        };
                    }
                    const headCommit = runGit(repoRoot, ['rev-parse', '--short', 'HEAD']).stdout.trim() || 'verified';
                    const verifiedTree = computeWorkingTreeHash(repoRoot).treeHash.slice(0, 16);
                    setFrontMatterFields(latestPlan.path, {
                        verified_commit: headCommit,
                        verified_revision: latestPlan.bodyRevision,
                        verified_tree: verifiedTree,
                    }, revisionOf(latestPlan.path));
                    log(`\n✓ Verified: ${headCommit} (fingerprint ${currentFp.slice(0, 12)})`);
                    return { type: 'done', state };
                },
            },
        });
        function handleStepCheckFailure(state, stepMeta, errorSignature) {
            const n = stepMeta.number;
            const nextAttempts = (state.stepAttempts[n] ?? 0) + 1;
            state.stepAttempts[n] = nextAttempts;
            const errHist = [...(state.stepErrorHistory[n] ?? []), errorSignature];
            state.stepErrorHistory[n] = errHist;
            const { treeHash: curTree } = computeWorkingTreeHash(repoRoot);
            const treeHist = [...(state.stepTreeHistory[n] ?? []), curTree];
            state.stepTreeHistory[n] = treeHist;
            const repeatedSig = errHist.filter(s => s === errorSignature).length >= 2;
            const oscillated = treeHist.length >= 3 &&
                treeHist[treeHist.length - 1] === treeHist[treeHist.length - 3] &&
                treeHist[treeHist.length - 1] !== treeHist[treeHist.length - 2];
            const attemptLimit = state.stepHadOpusAssist[n] ? 1 : 2;
            if (repeatedSig || oscillated || nextAttempts >= attemptLimit) {
                state.opusRequestedForStep = true;
                state.opusTriggerReason = repeatedSig
                    ? `Repeated errorSignature (${errorSignature}) 2x`
                    : oscillated
                        ? 'Working treeHash oscillation (A -> B -> A)'
                        : `Step attempts reached ${nextAttempts}/${attemptLimit}`;
                return { type: 'next', to: 'CIRCUIT_BREAKER', state, errorSignature };
            }
            return {
                type: 'next',
                to: 'STEP_EDITOR',
                loopKey: 'stepAttempt',
                state,
                errorSignature,
            };
        }
        const result = await runGraph(graph, {
            runId,
            title: planTitle,
            docId: plan.id,
            planPath: plan.path,
            repoRoot,
            initialState,
            resumeCheckpoint: resumeCp ?? undefined,
            maxSupersteps: options.maxSupersteps ?? DEFAULT_MAX_SUPERSTEPS,
            maxRunUsd: options.maxBudget ?? DEFAULT_MAX_RUN_USD,
            env,
            signal: options.signal,
            beforeSave: cp => {
                clearLiveTimer();
                lastLiveWriteAt = Date.now();
                cp.title = planTitle;
                cp.startedAt = cp.startedAt ?? cp.createdAt;
                cp.events = [...liveEvents];
                latestCheckpoint = cp;
            },
            onPause: cp => {
                if (cp.pauseReason) {
                    pushBuildActivity({
                        node: cp.currentNode,
                        kind: 'pause',
                        summary: cp.pauseReason.message,
                    }, true);
                }
            },
        });
        clearLiveTimer();
        if (result.status === 'completed') {
            pushBuildActivity({ node: result.checkpoint.currentNode, kind: 'node_end', summary: 'Build completed' }, true);
        }
        else if (result.status === 'failed') {
            pushBuildActivity({ node: result.checkpoint.currentNode, kind: 'error', summary: result.error ?? 'Build failed' }, true);
        }
        const cpPath = join(runsDirOf(env), `${result.checkpoint.runId}.json`);
        if (result.status === 'paused' && result.checkpoint.pauseReason) {
            log(`\n⏸ Paused (${result.checkpoint.pauseReason.kind}): ${result.checkpoint.pauseReason.message}`);
            log(`Resume: workdesk run "${plan.path}" --resume`);
        }
        else if (result.status === 'failed') {
            log(`\n✗ Failed: ${result.error ?? 'Unknown error'}`);
        }
        log(formatCostLedger(result.checkpoint));
        // Also inspect lessons count quietly if helpful? Already saved via recordBuildLesson.
        void listBuildLessons;
        return {
            status: result.status,
            exitCode: result.exitCode,
            runId: result.checkpoint.runId,
            checkpointPath: cpPath,
            checkpoint: result.checkpoint,
            ...(result.error ? { error: result.error } : {}),
        };
    }
    finally {
        process.off('SIGINT', onSigint);
        process.off('SIGTERM', onSigterm);
        if (repoLockPath) {
            releaseRepoLock(repoLockPath);
        }
        if (options.cwd && resolve(previousCwd) !== resolve(process.cwd())) {
            try {
                process.chdir(previousCwd);
            }
            catch {
                // ignore if previous cwd was removed
            }
        }
    }
};
export const runCommand = async (...args) => {
    let values;
    let positionals;
    try {
        ;
        ({ values, positionals } = parseArgs({
            args,
            options: RUN_CLI_OPTIONS,
            allowPositionals: true,
        }));
    }
    catch (error) {
        process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n${RUN_CLI_USAGE}`);
        process.exitCode = 2;
        return;
    }
    if (values.help) {
        process.stdout.write(RUN_CLI_USAGE);
        return;
    }
    let plan = positionals[0];
    const resumeRunIdFromPositional = values.resume === true && positionals.length === 2 && !values['run-id'] ? positionals[1] : undefined;
    if (!plan && positionals.length === 0 && process.stdin.isTTY && values.json !== true) {
        const picked = await pickDocumentInteractively({
            title: 'Pick a plan to run:',
            kinds: ['plan'],
        });
        if (picked.status === 'cancelled') {
            return;
        }
        if (picked.status === 'picked') {
            plan = picked.candidate.ref;
        }
    }
    if (!plan || (positionals.length > 1 && resumeRunIdFromPositional === undefined)) {
        process.stderr.write(RUN_CLI_USAGE);
        process.exitCode = 2;
        return;
    }
    const maxBudget = values['max-budget'] !== undefined ? Number(values['max-budget']) : undefined;
    if (maxBudget !== undefined && (!Number.isFinite(maxBudget) || maxBudget <= 0)) {
        process.stderr.write(`Invalid --max-budget "${values['max-budget']}": expected a positive number.\n`);
        process.exitCode = 2;
        return;
    }
    const maxSupersteps = values['max-supersteps'] !== undefined ? Number(values['max-supersteps']) : undefined;
    if (maxSupersteps !== undefined && (!Number.isInteger(maxSupersteps) || maxSupersteps <= 0)) {
        process.stderr.write(`Invalid --max-supersteps "${values['max-supersteps']}": expected a positive integer.\n`);
        process.exitCode = 2;
        return;
    }
    const approveOpus = values['no-approve-opus'] === true
        ? false
        : values['approve-opus'] === true
            ? true
            : undefined;
    try {
        const result = await runBuildGraph({
            plan,
            resume: values.resume === true,
            runId: values['run-id'] ?? resumeRunIdFromPositional,
            strictTdd: values['strict-tdd'] === true,
            figma: values.figma === true,
            fullVerify: values['full-verify'] === true,
            approveOpus,
            maxBudget,
            maxSupersteps,
            withLsp: values['with-lsp'] === true,
            yes: values.yes === true,
            json: values.json === true,
        });
        if (values.json) {
            process.stdout.write(`${JSON.stringify({
                status: result.status,
                exitCode: result.exitCode,
                runId: result.runId,
                checkpointPath: result.checkpointPath,
                totalUsd: result.checkpoint.totalUsd,
                pauseReason: result.checkpoint.pauseReason,
                ...(result.error ? { error: result.error } : {}),
            }, null, 2)}\n`);
        }
        process.exitCode = result.exitCode;
    }
    catch (error) {
        process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
        process.exitCode = 1;
    }
};
