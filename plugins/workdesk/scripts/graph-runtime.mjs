// Portable durable agent graph runtime.
// Intentionally imports ONLY Node built-ins (zero Workdesk imports) so the
// state-machine kernel can be extracted into a standalone package later.
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync, } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
const SAFE_RUN_ID = /^[A-Za-z0-9._-]+$/;
const DEFAULT_MAX_SUPERSTEPS = 60;
const DEFAULT_MAX_RUN_USD = 2.5;
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const toError = (value) => value instanceof Error ? value : new Error(typeof value === 'string' ? value : String(value));
const errorCodeOf = (error) => isRecord(error) && typeof error.code === 'string' ? error.code : undefined;
const isPositiveInt = (value) => typeof value === 'number' && Number.isInteger(value) && value > 0;
export const emptyTelemetry = () => ({
    nodeCalls: {},
    nodeUsd: {},
    nodeTurns: {},
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    errorSignatures: {},
    loopCapHits: {},
});
export const runsDirOf = (env = process.env) => {
    const override = (env.WORKDESK_RUNS_DIR ?? '').trim();
    if (override !== '') {
        return resolve(override);
    }
    const xdgData = (env.XDG_DATA_HOME ?? '').trim();
    const dataBase = xdgData !== '' ? resolve(xdgData) : join(homedir(), '.local', 'share');
    return join(dataBase, 'workdesk', 'runs');
};
const assertSafeRunId = (runId) => {
    if (!SAFE_RUN_ID.test(runId) || runId.startsWith('.') || runId.includes('..')) {
        throw new Error(`Invalid runId "${runId}": must match [A-Za-z0-9._-]+ and not start with "."`);
    }
};
export const checkpointPathOf = (runId, env = process.env) => {
    assertSafeRunId(runId);
    return join(runsDirOf(env), `${runId}.json`);
};
const ensurePrivateDir = (dirPath) => {
    mkdirSync(dirPath, { recursive: true, mode: 0o700 });
    const stats = lstatSync(dirPath, { throwIfNoEntry: false });
    if (!stats?.isDirectory()) {
        throw new Error(`Expected private directory at ${dirPath}`);
    }
    if ((stats.mode & 0o077) !== 0) {
        chmodSync(dirPath, 0o700);
    }
};
export const saveCheckpoint = (cp, env = process.env) => {
    const target = checkpointPathOf(cp.runId, env);
    const dir = runsDirOf(env);
    ensurePrivateDir(dir);
    const tempPath = join(dir, `.${cp.runId}.${process.pid}.${randomUUID()}.tmp`);
    const toWrite = cp.status === 'running' ? { ...cp, pid: cp.pid ?? process.pid } : cp;
    const payload = `${JSON.stringify(toWrite, null, 2)}\n`;
    try {
        writeFileSync(tempPath, payload, { mode: 0o600, flag: 'wx' });
        renameSync(tempPath, target);
        chmodSync(target, 0o600);
    }
    finally {
        rmSync(tempPath, { force: true });
    }
    return target;
};
const isValidCheckpointShape = (value) => {
    if (!isRecord(value))
        return false;
    return (value.version === 1 &&
        typeof value.runId === 'string' &&
        typeof value.graphName === 'string' &&
        typeof value.repoRoot === 'string' &&
        (value.status === 'running' ||
            value.status === 'paused' ||
            value.status === 'completed' ||
            value.status === 'failed') &&
        typeof value.currentNode === 'string' &&
        typeof value.supersteps === 'number' &&
        typeof value.totalUsd === 'number' &&
        typeof value.maxRunUsd === 'number' &&
        isRecord(value.loopCounts) &&
        isRecord(value.telemetry) &&
        isRecord(value.state));
};
export const loadCheckpoint = (runId, env = process.env) => {
    const target = checkpointPathOf(runId, env);
    const stats = lstatSync(target, { throwIfNoEntry: false });
    if (!stats)
        return null;
    if (!stats.isFile() || stats.isSymbolicLink()) {
        throw new Error(`Checkpoint path is not a regular file: ${target}`);
    }
    const parsed = JSON.parse(readFileSync(target, 'utf8'));
    if (!isValidCheckpointShape(parsed)) {
        throw new Error(`Malformed checkpoint file: ${target}`);
    }
    return parsed;
};
export const listCheckpoints = (env = process.env) => {
    const dir = runsDirOf(env);
    if (!existsSync(dir))
        return [];
    const entries = readdirSync(dir, { withFileTypes: true });
    const out = [];
    for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name.startsWith('.')) {
            continue;
        }
        const runId = basename(entry.name, '.json');
        if (!SAFE_RUN_ID.test(runId))
            continue;
        try {
            const cp = loadCheckpoint(runId, env);
            if (cp)
                out.push(cp);
        }
        catch {
            // Ignore unreadable or non-checkpoint JSON files in the runs directory.
        }
    }
    out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return out;
};
const isPidAlive = (pid) => {
    if (!Number.isInteger(pid) || pid <= 0)
        return false;
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        const code = errorCodeOf(error);
        if (code === 'ESRCH')
            return false;
        if (code === 'EPERM')
            return true;
        return false;
    }
};
const canonicalRepoPath = (repoRoot) => {
    const resolved = resolve(repoRoot);
    try {
        return realpathSync(resolved);
    }
    catch {
        return resolved;
    }
};
export const acquireRepoLock = (repoRoot, runId, env = process.env) => {
    assertSafeRunId(runId);
    const canonicalRoot = canonicalRepoPath(repoRoot);
    const locksDir = join(runsDirOf(env), 'locks');
    ensurePrivateDir(locksDir);
    const repoHash = createHash('sha256').update(canonicalRoot).digest('hex').slice(0, 16);
    const lockPath = join(locksDir, `${repoHash}.lock`);
    const payload = `${JSON.stringify({ pid: process.pid, runId, repoRoot: canonicalRoot, acquiredAt: new Date().toISOString() })}\n`;
    for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
            writeFileSync(lockPath, payload, { flag: 'wx', mode: 0o600 });
            return lockPath;
        }
        catch (error) {
            if (errorCodeOf(error) !== 'EEXIST')
                throw error;
            let existingPid = 0;
            let existingRunId = 'unknown';
            try {
                const parsed = JSON.parse(readFileSync(lockPath, 'utf8'));
                if (isRecord(parsed)) {
                    if (typeof parsed.pid === 'number')
                        existingPid = parsed.pid;
                    if (typeof parsed.runId === 'string')
                        existingRunId = parsed.runId;
                }
            }
            catch {
                // Corrupt/empty lockfile with no readable PID -> treat as stale.
            }
            if (existingPid > 0 && isPidAlive(existingPid)) {
                throw new Error(`Repository already has an active run (pid ${existingPid}, runId ${existingRunId}) at ${canonicalRoot}`);
            }
            rmSync(lockPath, { force: true });
        }
    }
    throw new Error(`Could not acquire repository lock at ${lockPath}`);
};
export const releaseRepoLock = (lockPath) => {
    const stats = lstatSync(lockPath, { throwIfNoEntry: false });
    if (!stats?.isFile())
        return;
    try {
        const parsed = JSON.parse(readFileSync(lockPath, 'utf8'));
        if (isRecord(parsed) && typeof parsed.pid === 'number' && parsed.pid !== process.pid) {
            return;
        }
    }
    catch {
        // If unreadable, do not blindly remove another process's lock unless ours.
        return;
    }
    rmSync(lockPath, { force: true });
};
export const defineGraph = (def) => {
    if (!def.name || def.name.trim() === '') {
        throw new Error('Graph name must be a non-empty string');
    }
    if (!Object.hasOwn(def.nodes, def.start)) {
        throw new Error(`Graph "${def.name}" start node "${def.start}" does not exist in nodes`);
    }
    for (const edge of def.edges) {
        if (!Object.hasOwn(def.nodes, edge.from)) {
            throw new Error(`Graph "${def.name}" edge source "${edge.from}" does not exist in nodes`);
        }
        if (edge.to !== '__end__' && !Object.hasOwn(def.nodes, edge.to)) {
            throw new Error(`Graph "${def.name}" edge target "${edge.to}" does not exist in nodes`);
        }
        if (edge.loopKey !== undefined) {
            const cap = def.loopCaps[edge.loopKey];
            if (!isPositiveInt(cap)) {
                throw new Error(`Graph "${def.name}" edge ${edge.from} -> ${edge.to} references loopKey "${edge.loopKey}" without a positive integer loopCaps entry`);
            }
        }
    }
    // Every directed cycle in the graph MUST contain at least one edge tagged with
    // a validly capped loopKey. Equivalently, removing all validly capped edges
    // must leave a directed acyclic graph (DAG).
    const uncappedAdj = new Map();
    for (const nodeName of Object.keys(def.nodes)) {
        uncappedAdj.set(nodeName, []);
    }
    for (const edge of def.edges) {
        if (edge.to === '__end__')
            continue;
        const hasValidCap = edge.loopKey !== undefined && isPositiveInt(def.loopCaps[edge.loopKey]);
        if (!hasValidCap) {
            uncappedAdj.get(edge.from)?.push(edge.to);
        }
    }
    const color = new Map(); // 0 = unvisited, 1 = visiting, 2 = done
    const stack = [];
    const dfs = (node) => {
        color.set(node, 1);
        stack.push(node);
        for (const next of uncappedAdj.get(node) ?? []) {
            const state = color.get(next) ?? 0;
            if (state === 1) {
                const cycleStart = stack.indexOf(next);
                const cyclePath = [...stack.slice(cycleStart), next].join(' -> ');
                throw new Error(`Graph "${def.name}" contains an uncapped cycle (${cyclePath}): tag a cycle edge with loopKey and positive integer loopCaps`);
            }
            if (state === 0) {
                dfs(next);
            }
        }
        stack.pop();
        color.set(node, 2);
    };
    for (const nodeName of Object.keys(def.nodes)) {
        if ((color.get(nodeName) ?? 0) === 0) {
            dfs(nodeName);
        }
    }
    return {
        name: def.name,
        start: def.start,
        nodes: { ...def.nodes },
        edges: def.edges.map(e => ({ ...e })),
        loopCaps: { ...def.loopCaps },
    };
};
export const runParallelAllRequired = async (tasks, signal) => {
    if (signal?.aborted) {
        return {
            allOk: false,
            branches: tasks.map(() => ({ ok: false, error: new Error('Parallel barrier aborted') })),
        };
    }
    if (tasks.length === 0) {
        return { allOk: true, branches: [] };
    }
    const groupController = new AbortController();
    const onParentAbort = () => {
        groupController.abort(signal?.reason ?? new Error('Parent signal aborted'));
    };
    signal?.addEventListener('abort', onParentAbort, { once: true });
    try {
        const settled = await Promise.allSettled(tasks.map(async (task) => {
            try {
                return await task(groupController.signal);
            }
            catch (err) {
                if (!groupController.signal.aborted) {
                    groupController.abort(err);
                }
                throw err;
            }
        }));
        const branches = settled.map(item => item.status === 'fulfilled'
            ? { ok: true, value: item.value }
            : { ok: false, error: toError(item.reason) });
        const allOk = !(signal?.aborted ?? false) && branches.every(b => b.ok);
        return { allOk, branches };
    }
    finally {
        signal?.removeEventListener('abort', onParentAbort);
    }
};
const applyTelemetryDelta = (cp, nodeName, delta) => {
    if (typeof delta.usd === 'number' && Number.isFinite(delta.usd) && delta.usd > 0) {
        cp.totalUsd += delta.usd;
        cp.telemetry.nodeUsd[nodeName] = (cp.telemetry.nodeUsd[nodeName] ?? 0) + delta.usd;
    }
    if (typeof delta.turns === 'number' && Number.isFinite(delta.turns) && delta.turns > 0) {
        cp.telemetry.nodeTurns[nodeName] = (cp.telemetry.nodeTurns[nodeName] ?? 0) + delta.turns;
    }
    if (typeof delta.cacheReadTokens === 'number' && Number.isFinite(delta.cacheReadTokens) && delta.cacheReadTokens > 0) {
        cp.telemetry.cacheReadTokens += delta.cacheReadTokens;
    }
    if (typeof delta.cacheWriteTokens === 'number' && Number.isFinite(delta.cacheWriteTokens) && delta.cacheWriteTokens > 0) {
        cp.telemetry.cacheWriteTokens += delta.cacheWriteTokens;
    }
    if (typeof delta.errorSignature === 'string' && delta.errorSignature !== '') {
        cp.telemetry.errorSignatures[delta.errorSignature] =
            (cp.telemetry.errorSignatures[delta.errorSignature] ?? 0) + 1;
    }
};
const defaultRunId = (graphName) => {
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    return `${graphName}-${ts}-${randomUUID().slice(0, 8)}`;
};
export const runGraph = async (graph, options) => {
    const env = options.env ?? process.env;
    const maxSupersteps = options.maxSupersteps ?? DEFAULT_MAX_SUPERSTEPS;
    const maxRunUsd = options.maxRunUsd ?? options.resumeCheckpoint?.maxRunUsd ?? DEFAULT_MAX_RUN_USD;
    const now = new Date().toISOString();
    let checkpoint;
    if (options.resumeCheckpoint) {
        const prev = options.resumeCheckpoint;
        checkpoint = {
            ...prev,
            title: prev.title ?? options.title ?? null,
            startedAt: prev.startedAt ?? prev.createdAt ?? now,
            status: 'running',
            pauseReason: null,
            maxRunUsd,
            updatedAt: now,
            loopCounts: { ...prev.loopCounts },
            telemetry: {
                ...prev.telemetry,
                nodeCalls: { ...prev.telemetry.nodeCalls },
                nodeUsd: { ...prev.telemetry.nodeUsd },
                nodeTurns: { ...prev.telemetry.nodeTurns },
                errorSignatures: { ...prev.telemetry.errorSignatures },
                loopCapHits: { ...prev.telemetry.loopCapHits },
            },
            events: Array.isArray(prev.events) ? [...prev.events] : [],
            state: options.initialState !== undefined ? options.initialState : prev.state,
        };
    }
    else {
        if (options.initialState === undefined) {
            throw new Error('runGraph requires initialState when not resuming from a checkpoint');
        }
        checkpoint = {
            version: 1,
            runId: options.runId ?? defaultRunId(graph.name),
            graphName: graph.name,
            ...(options.title !== undefined ? { title: options.title } : {}),
            docId: options.docId ?? null,
            planPath: options.planPath ?? null,
            repoRoot: options.repoRoot,
            status: 'running',
            currentNode: graph.start,
            supersteps: 0,
            createdAt: now,
            startedAt: now,
            updatedAt: now,
            totalUsd: 0,
            maxRunUsd,
            loopCounts: {},
            pauseReason: null,
            telemetry: emptyTelemetry(),
            events: [],
            state: options.initialState,
        };
    }
    const persistCheckpoint = () => {
        options.beforeSave?.(checkpoint);
        saveCheckpoint(checkpoint, env);
    };
    persistCheckpoint();
    const internalAbort = new AbortController();
    const onAbort = () => {
        internalAbort.abort(options.signal?.reason);
    };
    if (options.signal?.aborted) {
        onAbort();
    }
    else {
        options.signal?.addEventListener('abort', onAbort, { once: true });
    }
    try {
        while (true) {
            if (internalAbort.signal.aborted) {
                checkpoint.status = 'paused';
                checkpoint.pauseReason = { kind: 'user_pause', message: 'Run paused by abort signal.' };
                checkpoint.updatedAt = new Date().toISOString();
                persistCheckpoint();
                options.onPause?.(checkpoint);
                return { status: 'paused', exitCode: 20, checkpoint };
            }
            if (checkpoint.supersteps >= maxSupersteps) {
                checkpoint.status = 'paused';
                checkpoint.pauseReason = {
                    kind: 'loop_cap',
                    message: `Maximum supersteps (${maxSupersteps}) reached.`,
                };
                checkpoint.updatedAt = new Date().toISOString();
                persistCheckpoint();
                options.onPause?.(checkpoint);
                return { status: 'paused', exitCode: 20, checkpoint };
            }
            if (checkpoint.maxRunUsd > 0 && checkpoint.totalUsd >= checkpoint.maxRunUsd) {
                checkpoint.status = 'paused';
                checkpoint.pauseReason = {
                    kind: 'budget_cap',
                    message: `Run budget $${checkpoint.totalUsd.toFixed(4)} reached maxRunUsd ($${checkpoint.maxRunUsd.toFixed(2)}).`,
                };
                checkpoint.updatedAt = new Date().toISOString();
                persistCheckpoint();
                options.onPause?.(checkpoint);
                return { status: 'paused', exitCode: 20, checkpoint };
            }
            const nodeName = checkpoint.currentNode;
            const nodeFn = Object.hasOwn(graph.nodes, nodeName) ? graph.nodes[nodeName] : undefined;
            if (!nodeFn) {
                const msg = `Unknown graph node "${nodeName}"`;
                checkpoint.status = 'failed';
                checkpoint.updatedAt = new Date().toISOString();
                persistCheckpoint();
                return { status: 'failed', exitCode: 1, checkpoint, error: msg };
            }
            checkpoint.supersteps += 1;
            checkpoint.telemetry.nodeCalls[nodeName] = (checkpoint.telemetry.nodeCalls[nodeName] ?? 0) + 1;
            let outcome;
            try {
                outcome = await nodeFn({
                    state: checkpoint.state,
                    runId: checkpoint.runId,
                    supersteps: checkpoint.supersteps,
                    totalUsd: checkpoint.totalUsd,
                    maxRunUsd: checkpoint.maxRunUsd,
                    loopCounts: { ...checkpoint.loopCounts },
                    telemetry: checkpoint.telemetry,
                    signal: internalAbort.signal,
                });
            }
            catch (error) {
                const msg = toError(error).message;
                checkpoint.status = 'failed';
                checkpoint.updatedAt = new Date().toISOString();
                persistCheckpoint();
                return { status: 'failed', exitCode: 1, checkpoint, error: msg };
            }
            applyTelemetryDelta(checkpoint, nodeName, outcome);
            if (outcome.state !== undefined) {
                checkpoint.state = outcome.state;
            }
            if (outcome.type === 'done') {
                checkpoint.status = 'completed';
                checkpoint.pauseReason = null;
                checkpoint.updatedAt = new Date().toISOString();
                persistCheckpoint();
                return { status: 'completed', exitCode: 0, checkpoint };
            }
            if (outcome.type === 'fail') {
                checkpoint.status = 'failed';
                checkpoint.pauseReason = null;
                checkpoint.updatedAt = new Date().toISOString();
                persistCheckpoint();
                return { status: 'failed', exitCode: 1, checkpoint, error: outcome.error };
            }
            if (outcome.type === 'pause') {
                checkpoint.status = 'paused';
                checkpoint.pauseReason = outcome.reason;
                if (outcome.resumeAt !== undefined) {
                    checkpoint.currentNode = outcome.resumeAt;
                }
                checkpoint.updatedAt = new Date().toISOString();
                persistCheckpoint();
                options.onPause?.(checkpoint);
                return { status: 'paused', exitCode: 20, checkpoint };
            }
            // outcome.type === 'next'
            const matchingEdge = graph.edges.find(e => e.from === nodeName && e.to === outcome.to && (outcome.loopKey === undefined || e.loopKey === outcome.loopKey)) ?? graph.edges.find(e => e.from === nodeName && e.to === outcome.to);
            if (!matchingEdge) {
                const msg = `Undeclared graph transition: ${nodeName} -> ${outcome.to}`;
                checkpoint.status = 'failed';
                checkpoint.updatedAt = new Date().toISOString();
                persistCheckpoint();
                return { status: 'failed', exitCode: 1, checkpoint, error: msg };
            }
            const effectiveLoopKey = outcome.loopKey ?? matchingEdge.loopKey;
            if (effectiveLoopKey !== undefined) {
                const nextCount = (checkpoint.loopCounts[effectiveLoopKey] ?? 0) + 1;
                const cap = graph.loopCaps[effectiveLoopKey];
                if (isPositiveInt(cap) && nextCount > cap) {
                    checkpoint.telemetry.loopCapHits[effectiveLoopKey] =
                        (checkpoint.telemetry.loopCapHits[effectiveLoopKey] ?? 0) + 1;
                    checkpoint.status = 'paused';
                    checkpoint.pauseReason = {
                        kind: 'loop_cap',
                        message: `Loop cap exceeded for "${effectiveLoopKey}" (${nextCount} > ${cap}).`,
                    };
                    checkpoint.updatedAt = new Date().toISOString();
                    persistCheckpoint();
                    options.onPause?.(checkpoint);
                    return { status: 'paused', exitCode: 20, checkpoint };
                }
                checkpoint.loopCounts[effectiveLoopKey] = nextCount;
            }
            checkpoint.currentNode = outcome.to;
            checkpoint.updatedAt = new Date().toISOString();
            persistCheckpoint();
            options.onCheckpoint?.(checkpoint);
            if (checkpoint.maxRunUsd > 0 && checkpoint.totalUsd >= checkpoint.maxRunUsd) {
                checkpoint.status = 'paused';
                checkpoint.pauseReason = {
                    kind: 'budget_cap',
                    message: `Run budget $${checkpoint.totalUsd.toFixed(4)} reached maxRunUsd ($${checkpoint.maxRunUsd.toFixed(2)}).`,
                };
                checkpoint.updatedAt = new Date().toISOString();
                persistCheckpoint();
                options.onPause?.(checkpoint);
                return { status: 'paused', exitCode: 20, checkpoint };
            }
        }
    }
    finally {
        options.signal?.removeEventListener('abort', onAbort);
    }
};
