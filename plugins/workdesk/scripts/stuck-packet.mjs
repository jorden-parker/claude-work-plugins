import { spawnSync } from 'node:child_process';
import { closeSync, lstatSync, mkdtempSync, openSync, readFileSync, readSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { findSavedPlanOrHandoff, isFromRemovedCheckoutOf } from './build-lessons.mjs';
import { latestFailingReceipt, latestStepCheckpoint } from './check-runner.mjs';
import { allKinds, isActive, projectDocumentStep, readLayout, resolveRepoIdentity, splitFrontMatter } from './documents.mjs';
const MAX_PACKET_BYTES = 48 * 1024;
const MAX_PACKET_LINES = 1400;
const MAX_PLAN_STEP_BYTES = 10 * 1024;
const MAX_PLAN_REVIEW_BYTES = 14 * 1024;
const MAX_LOG_BYTES = 8 * 1024;
const MAX_LOG_HEAD_BYTES = 2 * 1024;
const MAX_LOG_TAIL_BYTES = 6 * 1024;
const MAX_LOG_SCAN_BYTES = 64 * 1024;
const MAX_DIFF_BYTES = 18 * 1024;
const MAX_SLICE_BYTES = 12 * 1024;
const MAX_FILE_READ_BYTES = 512 * 1024;
const MAX_FINDING_BYTES = 4 * 1024;
const SLICE_RADIUS = 40;
const MAX_SLICE_WINDOWS = 12;
const COMMIT_PATTERN = /^[a-f0-9]{4,64}$/;
// oxlint-disable-next-line no-control-regex
const ANSI_ESCAPE_PATTERN = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
// oxlint-disable-next-line no-control-regex
const UNSAFE_CONTROL_PATTERN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const SECRET_TEXT = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,}|xox[baprs]-[A-Za-z0-9-]{12,}|(?:AKIA|ASIA)[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/gi;
const SECRET_ASSIGNMENT = /(\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|client[_-]?secret)\s*[:=]\s*['"])[^'"\s]{8,}(['"])/gi;
const SENSITIVE_PATH_PATTERN = /(?:^|\/)(?:\.git|\.env(?:\.[^/]+)?|id_(?:rsa|ed25519)|[^/]+\.(?:pem|p12|pfx|key))(?=\/|$)/i;
const SKIP_SLICE_PATH_PATTERN = /(?:^|\/)(?:node_modules|\.git|dist|build|coverage|\.next)(?:\/|$)/i;
const gitOverrides = new Map();
const runGit = (cwd, args) => {
    const pathOptions = args[0] === 'check-ignore' || args[0] === 'config' ? [] : ['--literal-pathspecs'];
    const ran = spawnSync('git', ['-C', cwd, '-c', 'core.fsmonitor=false', ...(gitOverrides.get(cwd) ?? []), ...pathOptions, ...args], {
        encoding: 'utf8',
        maxBuffer: 4 * 1024 * 1024,
        timeout: 10_000,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    });
    return { status: ran.status, stdout: ran.stdout ?? '', stderr: ran.stderr ?? '' };
};
const disableGitFilters = (root) => {
    const listed = runGit(root, ['config', '--name-only', '--get-regexp', '^filter\\.']);
    if (listed.status !== 0 && listed.status !== 1)
        return;
    const filters = [...new Set(listed.stdout
            .trim()
            .split('\n')
            .filter(Boolean)
            .map(name => /^filter\.([\w.-]+)\.(?:clean|smudge|process|required)$/i.exec(name)?.[1])
            .filter((name) => name !== undefined))];
    gitOverrides.set(root, filters.flatMap(filter => [
        '-c', `filter.${filter}.clean=`,
        '-c', `filter.${filter}.smudge=`,
        '-c', `filter.${filter}.process=`,
        '-c', `filter.${filter}.required=false`,
    ]));
};
const sanitizeText = (text) => text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(ANSI_ESCAPE_PATTERN, '')
    .replace(UNSAFE_CONTROL_PATTERN, '')
    .replace(SECRET_TEXT, '[REDACTED]')
    .replace(SECRET_ASSIGNMENT, '$1[REDACTED]$2');
const truncateBytes = (text, maxBytes, marker = '\n... [truncated]') => {
    if (Buffer.byteLength(text, 'utf8') <= maxBytes)
        return text;
    const markerBytes = Buffer.byteLength(marker, 'utf8');
    const budget = Math.max(0, maxBytes - markerBytes);
    const buf = Buffer.from(text, 'utf8');
    let slice = buf.subarray(0, budget).toString('utf8');
    while (slice.endsWith('\uFFFD'))
        slice = slice.slice(0, -1);
    const lastNewline = slice.lastIndexOf('\n');
    if (lastNewline > slice.length * 0.6) {
        slice = slice.slice(0, lastNewline);
    }
    return `${slice}${marker}`;
};
const truncateHeadTailBytes = (text, maxBytes, headBytes, tailBytes) => {
    const totalBytes = Buffer.byteLength(text, 'utf8');
    if (totalBytes <= maxBytes)
        return text;
    const buf = Buffer.from(text, 'utf8');
    let head = buf.subarray(0, headBytes).toString('utf8');
    while (head.endsWith('\uFFFD'))
        head = head.slice(0, -1);
    const headNl = head.lastIndexOf('\n');
    if (headNl > 0)
        head = head.slice(0, headNl);
    let tail = buf.subarray(Math.max(0, buf.length - tailBytes)).toString('utf8');
    while (tail.startsWith('\uFFFD'))
        tail = tail.slice(1);
    const tailNl = tail.indexOf('\n');
    if (tailNl !== -1 && tailNl < tail.length - 1)
        tail = tail.slice(tailNl + 1);
    const omitted = Math.max(0, totalBytes - Buffer.byteLength(head, 'utf8') - Buffer.byteLength(tail, 'utf8'));
    return `${head}\n... [truncated ${omitted} bytes] ...\n${tail}`;
};
const isBinaryBuffer = (buf) => {
    const limit = Math.min(buf.length, 8192);
    for (let i = 0; i < limit; i += 1) {
        if (buf[i] === 0)
            return true;
    }
    return false;
};
const readBoundedLogFile = (logPath) => {
    const resolved = resolve(logPath);
    const stats = lstatSync(resolved, { throwIfNoEntry: false });
    if (stats === undefined || !stats.isFile()) {
        throw new Error(`Log file is missing or not a regular file: ${logPath}`);
    }
    if (stats.size <= MAX_LOG_SCAN_BYTES) {
        const raw = readFileSync(resolved);
        if (isBinaryBuffer(raw)) {
            return { rawForScan: '', excerpt: '[binary log omitted]' };
        }
        const clean = sanitizeText(raw.toString('utf8'));
        return {
            rawForScan: clean,
            excerpt: truncateHeadTailBytes(clean, MAX_LOG_BYTES, MAX_LOG_HEAD_BYTES, MAX_LOG_TAIL_BYTES),
        };
    }
    const fd = openSync(resolved, 'r');
    try {
        const headLen = Math.min(16 * 1024, stats.size);
        const tailLen = Math.min(48 * 1024, stats.size - headLen);
        const headBuf = Buffer.alloc(headLen);
        const tailBuf = Buffer.alloc(tailLen);
        readSync(fd, headBuf, 0, headLen, 0);
        if (tailLen > 0) {
            readSync(fd, tailBuf, 0, tailLen, stats.size - tailLen);
        }
        if (isBinaryBuffer(headBuf) || isBinaryBuffer(tailBuf)) {
            return { rawForScan: '', excerpt: '[binary log omitted]' };
        }
        const headText = sanitizeText(headBuf.toString('utf8'));
        const tailText = sanitizeText(tailBuf.toString('utf8'));
        const combined = `${headText}\n... [truncated ${stats.size - headLen - tailLen} bytes] ...\n${tailText}`;
        return {
            rawForScan: combined,
            excerpt: truncateHeadTailBytes(combined, MAX_LOG_BYTES, MAX_LOG_HEAD_BYTES, MAX_LOG_TAIL_BYTES),
        };
    }
    finally {
        closeSync(fd);
    }
};
const isInsideRoot = (candidateRealPath, realRoot) => candidateRealPath === realRoot || candidateRealPath.startsWith(`${realRoot}${sep}`);
const toRepoRelativePath = (rawPath, realRoot) => {
    let cleaned = rawPath.trim().replace(/^["'`(<[]+/, '').replace(/["'`)>\].,;]+$/, '');
    if (cleaned === '')
        return undefined;
    if (cleaned.startsWith('file://')) {
        try {
            cleaned = decodeURIComponent(new URL(cleaned).pathname);
        }
        catch {
            return undefined;
        }
    }
    if (cleaned.startsWith('./')) {
        cleaned = cleaned.slice(2);
    }
    const abs = isAbsolute(cleaned) ? cleaned : join(realRoot, cleaned);
    const stats = lstatSync(abs, { throwIfNoEntry: false });
    if (stats === undefined || !stats.isFile() || stats.size > MAX_FILE_READ_BYTES) {
        return undefined;
    }
    let realFile;
    try {
        realFile = realpathSync(abs);
    }
    catch {
        return undefined;
    }
    if (!isInsideRoot(realFile, realRoot))
        return undefined;
    const rel = relative(realRoot, realFile).split(sep).join('/');
    if (rel === '' || rel.startsWith('..') || SENSITIVE_PATH_PATTERN.test(rel)) {
        return undefined;
    }
    return rel;
};
const extractLineReferences = (text, realRoot) => {
    const refs = [];
    const seen = new Set();
    const add = (rawPath, rawLine) => {
        const line = Number.parseInt(rawLine, 10);
        if (!Number.isInteger(line) || line <= 0)
            return;
        const rel = toRepoRelativePath(rawPath, realRoot);
        if (rel === undefined || SKIP_SLICE_PATH_PATTERN.test(rel))
            return;
        const key = `${rel}:${line}`;
        if (!seen.has(key)) {
            seen.add(key);
            refs.push({ path: rel, line });
        }
    };
    // Python tracebacks: File "path/to/file.py", line 42
    for (const match of text.matchAll(/File\s+"([^"\n]+)",\s*line\s+(\d+)/g)) {
        add(match[1], match[2]);
    }
    // TypeScript tsc diagnostics: path/to/file.ts(42,10)
    for (const match of text.matchAll(/(?:^|[\s([{"'])((?:file:\/\/\/|\/|\.\.?\/)?[A-Za-z0-9_@./-]+\.[A-Za-z0-9]+)\((\d+),\d+\)/gm)) {
        add(match[1], match[2]);
    }
    // Standard path:line(:col) matches (Node, Jest, Vitest, Go, Rust, Ruby, ESLint, etc.)
    for (const match of text.matchAll(/(?:^|[\s([{"'])((?:file:\/\/\/|\/|\.\.?\/)?[A-Za-z0-9_@./-]+\.[A-Za-z0-9]+):(\d+)(?::\d+)?(?=$|[\s)\]}"',;])/gm)) {
        add(match[1], match[2]);
    }
    return refs;
};
const extractCitedPaths = (text, realRoot) => {
    const found = new Set();
    for (const match of text.matchAll(/`([^`\n]+)`/g)) {
        const token = match[1].trim();
        const pathMatch = /^([^\s:]+?\.[A-Za-z0-9]+)(?::\d+(?:-\d+)?)?$/.exec(token);
        if (pathMatch === null)
            continue;
        const rel = toRepoRelativePath(pathMatch[1], realRoot);
        if (rel !== undefined)
            found.add(rel);
    }
    return found;
};
const buildSourceSlices = (refs, realRoot, maxBytes) => {
    if (refs.length === 0)
        return 'None.';
    const byFile = new Map();
    for (const ref of refs) {
        const list = byFile.get(ref.path) ?? [];
        list.push(ref.line);
        byFile.set(ref.path, list);
    }
    const blocks = [];
    let usedBytes = 0;
    let windowsAdded = 0;
    for (const [relPath, lineNumbers] of byFile) {
        if (windowsAdded >= MAX_SLICE_WINDOWS || usedBytes >= maxBytes)
            break;
        const absPath = join(realRoot, relPath);
        const raw = readFileSync(absPath);
        if (isBinaryBuffer(raw))
            continue;
        const lines = sanitizeText(raw.toString('utf8')).split('\n');
        const sorted = [...new Set(lineNumbers)].sort((a, b) => a - b);
        const windows = [];
        for (const line of sorted) {
            if (line > lines.length)
                continue;
            const start = Math.max(1, line - SLICE_RADIUS);
            const end = Math.min(lines.length, line + SLICE_RADIUS);
            const prev = windows.at(-1);
            if (prev !== undefined && start <= prev.end + 1) {
                prev.end = Math.max(prev.end, end);
                prev.citedLines.add(line);
            }
            else {
                windows.push({ start, end, citedLines: new Set([line]) });
            }
        }
        for (const win of windows) {
            if (windowsAdded >= MAX_SLICE_WINDOWS || usedBytes >= maxBytes)
                break;
            const renderedLines = lines
                .slice(win.start - 1, win.end)
                .map((content, idx) => {
                const lineNo = win.start + idx;
                const marker = win.citedLines.has(lineNo) ? '>>>' : '   ';
                return `${marker} ${String(lineNo).padStart(4)}: ${content}`;
            })
                .join('\n');
            const block = `## ${relPath} (lines ${win.start}-${win.end})\n${renderedLines}`;
            const blockBytes = Buffer.byteLength(block, 'utf8') + 2;
            if (usedBytes + blockBytes > maxBytes) {
                if (blocks.length === 0) {
                    blocks.push(truncateBytes(block, maxBytes));
                    usedBytes = maxBytes;
                }
                break;
            }
            blocks.push(block);
            usedBytes += blockBytes;
            windowsAdded += 1;
        }
    }
    return blocks.length === 0 ? 'None.' : blocks.join('\n\n');
};
const buildRelevantDiff = (realRoot, baseline, priorityPaths, maxBytes) => {
    const trackedNames = runGit(realRoot, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z', baseline, '--'])
        .stdout.split('\0')
        .filter(Boolean);
    const untrackedFiles = runGit(realRoot, ['ls-files', '--others', '--exclude-standard', '-z'])
        .stdout.split('\0')
        .filter(Boolean);
    const untrackedSet = new Set(untrackedFiles);
    const allNames = [...new Set([...trackedNames, ...untrackedFiles])];
    allNames.sort((a, b) => {
        const aPri = priorityPaths.has(a) ? 0 : 1;
        const bPri = priorityPaths.has(b) ? 0 : 1;
        return aPri !== bPri ? aPri - bPri : a.localeCompare(b);
    });
    const patches = [];
    const omittedFiles = [];
    let usedBytes = 0;
    for (const relPath of allNames) {
        if (SENSITIVE_PATH_PATTERN.test(relPath)) {
            omittedFiles.push(`${relPath} (sensitive path omitted)`);
            continue;
        }
        let patch = '';
        if (untrackedSet.has(relPath)) {
            const absPath = join(realRoot, relPath);
            const stats = lstatSync(absPath, { throwIfNoEntry: false });
            if (stats === undefined || !stats.isFile() || stats.size > MAX_FILE_READ_BYTES) {
                omittedFiles.push(`${relPath} (untracked non-regular or oversized)`);
                continue;
            }
            const raw = readFileSync(absPath);
            if (isBinaryBuffer(raw)) {
                omittedFiles.push(`${relPath} (binary untracked file)`);
                continue;
            }
            const body = sanitizeText(raw.toString('utf8'))
                .split('\n')
                .map(line => `+${line}`)
                .join('\n');
            patch = `--- /dev/null\n+++ b/${relPath}\n@@ -0,0 +1,${body.split('\n').length} @@\n${body}`;
        }
        else {
            const ran = runGit(realRoot, [
                'diff',
                '--no-ext-diff',
                '--no-textconv',
                '--no-renames',
                '--no-color',
                '--unified=4',
                baseline,
                '--',
                relPath,
            ]);
            if (ran.status !== 0 || ran.stdout.trim() === '')
                continue;
            if (/^Binary files /m.test(ran.stdout)) {
                omittedFiles.push(`${relPath} (binary diff)`);
                continue;
            }
            patch = sanitizeText(ran.stdout).trimEnd();
        }
        const patchBytes = Buffer.byteLength(patch, 'utf8') + 2;
        if (usedBytes + patchBytes > maxBytes) {
            const remaining = maxBytes - usedBytes;
            if (remaining >= 1024 && patches.length < 3) {
                patches.push(truncateBytes(patch, remaining, `\n... [${relPath} diff truncated]`));
                usedBytes = maxBytes;
            }
            else {
                omittedFiles.push(`${relPath} (budget limit)`);
            }
            continue;
        }
        patches.push(patch);
        usedBytes += patchBytes;
    }
    return {
        diffText: patches.length === 0 ? 'No working-tree or baseline diff.' : patches.join('\n\n'),
        trackedCount: trackedNames.length,
        untrackedFiles,
        omittedFiles,
    };
};
const resolveBaseline = (realRoot, requestedBaseline, planCommit) => {
    if (requestedBaseline !== undefined) {
        if (!COMMIT_PATTERN.test(requestedBaseline)) {
            throw new Error(`Invalid --baseline commit: ${requestedBaseline}`);
        }
        const verified = runGit(realRoot, ['rev-parse', '--verify', `${requestedBaseline}^{commit}`]);
        if (verified.status !== 0 || verified.stdout.trim() === '') {
            throw new Error(`Baseline commit not found in this repository: ${requestedBaseline}`);
        }
        return verified.stdout.trim();
    }
    if (planCommit !== undefined && COMMIT_PATTERN.test(planCommit)) {
        const verified = runGit(realRoot, ['rev-parse', '--verify', `${planCommit}^{commit}`]);
        const commit = verified.stdout.trim();
        if (verified.status === 0 && commit !== '' && runGit(realRoot, ['merge-base', '--is-ancestor', commit, 'HEAD']).status === 0) {
            return commit;
        }
    }
    const head = runGit(realRoot, ['rev-parse', '--verify', 'HEAD^{commit}']);
    if (head.status !== 0 || head.stdout.trim() === '') {
        throw new Error('Could not resolve HEAD commit in this repository.');
    }
    return head.stdout.trim();
};
export const createStuckPacket = (options) => {
    const { file, step, review = false, baseline: requestedBaseline, fromLedger = false, finding, pluginDir } = options;
    let { command, exitCode, logFile } = options;
    if ((step === undefined) === !review) {
        throw new Error('Pass either --step <N> or --review (not both).');
    }
    if (step !== undefined && (!Number.isInteger(step) || step <= 0)) {
        throw new Error('--step takes a positive integer.');
    }
    if (exitCode !== undefined && (!Number.isInteger(exitCode) || exitCode < 0 || exitCode > 255)) {
        throw new Error('--exit-code takes an integer between 0 and 255.');
    }
    const { plan } = findSavedPlanOrHandoff(file);
    if (!isActive(plan)) {
        throw new Error('That plan or handoff is archived or replaced. Use the active document.');
    }
    if (plan.fields.repo !== undefined && plan.fields.repo !== resolveRepoIdentity()) {
        throw new Error('The plan belongs to a different repository.');
    }
    const topLevel = runGit(process.cwd(), ['rev-parse', '--show-toplevel']);
    if (topLevel.status !== 0 || topLevel.stdout.trim() === '') {
        throw new Error('Run stuck-packet inside a Git checkout of the plan repository.');
    }
    const realRoot = realpathSync(topLevel.stdout.trim());
    disableGitFilters(realRoot);
    const commonDirRun = runGit(realRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    const commonDir = commonDirRun.status === 0 && commonDirRun.stdout.trim() !== '' ? realpathSync(commonDirRun.stdout.trim()) : '';
    const planCwdCommon = plan.fields.cwd !== undefined && isAbsolute(plan.fields.cwd)
        ? runGit(plan.fields.cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
        : undefined;
    const matchesRepo = commonDir !== '' &&
        (isFromRemovedCheckoutOf(plan.fields, commonDir) ||
            (planCwdCommon?.status === 0 &&
                planCwdCommon.stdout.trim() !== '' &&
                realpathSync(planCwdCommon.stdout.trim()) === commonDir));
    if (!matchesRepo) {
        throw new Error('The saved plan does not belong to this repository checkout.');
    }
    const docText = readFileSync(plan.path, 'utf8');
    let planFocus;
    if (step !== undefined) {
        const docLayout = allKinds()[plan.kind] ??
            (pluginDir !== undefined ? readLayout(join(pluginDir, 'layouts', `${plan.kind}.json`)) : undefined);
        const projected = projectDocumentStep(docText, docLayout, plan, step);
        if (projected.error !== undefined) {
            throw new Error(projected.error);
        }
        planFocus = truncateBytes(sanitizeText(splitFrontMatter(projected.text ?? docText).body.trim()), MAX_PLAN_STEP_BYTES);
    }
    else {
        planFocus = truncateBytes(sanitizeText(splitFrontMatter(docText).body.trim()), MAX_PLAN_REVIEW_BYTES);
    }
    if (fromLedger && (command === undefined || logFile === undefined || exitCode === undefined)) {
        const receipt = latestFailingReceipt(plan.path, step);
        if (receipt !== undefined) {
            command = command ?? receipt.command;
            exitCode = exitCode ?? receipt.exitCode;
            logFile = logFile ?? receipt.logFile;
        }
    }
    const checkpointRef = requestedBaseline === undefined && step !== undefined
        ? latestStepCheckpoint(plan.path, step)?.snapshotRef
        : undefined;
    const baseline = resolveBaseline(realRoot, requestedBaseline ?? checkpointRef, plan.fields.commit);
    const head = runGit(realRoot, ['rev-parse', '--verify', 'HEAD^{commit}']).stdout.trim();
    const statusShort = sanitizeText(runGit(realRoot, ['status', '--short', '--branch']).stdout.trim());
    const diffStat = sanitizeText(runGit(realRoot, ['diff', '--stat', baseline, '--']).stdout.trim());
    const cleanFinding = finding !== undefined && finding.trim() !== '' ? truncateBytes(sanitizeText(finding.trim()), MAX_FINDING_BYTES) : undefined;
    const logData = logFile !== undefined ? readBoundedLogFile(logFile) : undefined;
    const scanSource = [logData?.rawForScan ?? '', cleanFinding ?? ''].join('\n');
    const lineRefs = extractLineReferences(scanSource, realRoot);
    const priorityPaths = extractCitedPaths(planFocus, realRoot);
    for (const ref of lineRefs)
        priorityPaths.add(ref.path);
    const diffInfo = buildRelevantDiff(realRoot, baseline, priorityPaths, MAX_DIFF_BYTES);
    const slices = buildSourceSlices(lineRefs, realRoot, MAX_SLICE_BYTES);
    const checkLines = [];
    if (cleanFinding !== undefined) {
        checkLines.push(`Verifier / review finding:\n${cleanFinding}`);
    }
    if (command !== undefined && command.trim() !== '') {
        checkLines.push(`Command: ${sanitizeText(command.trim())}`);
    }
    if (exitCode !== undefined) {
        checkLines.push(`Exit code: ${exitCode}`);
    }
    if (logData !== undefined) {
        checkLines.push(`Raw output excerpt (${logFile}):\n${logData.excerpt || '(empty)'}`);
    }
    const checkSection = checkLines.length === 0 ? 'No failing command or log supplied.' : checkLines.join('\n\n');
    const checkoutMeta = [
        `Mode: ${step !== undefined ? `step ${step}` : 'review'}`,
        `Plan: ${plan.id} (${plan.path})`,
        `Baseline commit: ${baseline}`,
        `Current HEAD: ${head}`,
        `Status:\n${statusShort || '(clean)'}`,
        `Diff stat (${diffInfo.trackedCount} tracked changed, ${diffInfo.untrackedFiles.length} untracked):\n${diffStat || '(no tracked diff)'}`,
        ...(diffInfo.untrackedFiles.length > 0 ? [`Untracked files:\n${diffInfo.untrackedFiles.join('\n')}`] : []),
        ...(diffInfo.omittedFiles.length > 0 ? [`Omitted from diff:\n${diffInfo.omittedFiles.join('\n')}`] : []),
    ].join('\n\n');
    let packet = [
        `# Stuck diagnostic packet (${step !== undefined ? `Step ${step}` : 'Review'})`,
        `# Plan focus\n\n${planFocus}`,
        `# Failing check & verifier context\n\n${checkSection}`,
        `# Checkout & diff summary\n\n${checkoutMeta}`,
        `# Relevant diff\n\n${diffInfo.diffText}`,
        `# Error & stack-trace source slices (±${SLICE_RADIUS} lines)\n\n${slices}`,
    ].join('\n\n') + '\n';
    const packetLines = packet.split('\n');
    if (packetLines.length > MAX_PACKET_LINES) {
        packet = `${packetLines.slice(0, MAX_PACKET_LINES - 1).join('\n')}\n... [packet truncated to ${MAX_PACKET_LINES} lines]\n`;
    }
    if (Buffer.byteLength(packet, 'utf8') > MAX_PACKET_BYTES) {
        packet = `${truncateBytes(packet, MAX_PACKET_BYTES - 1, '\n... [packet truncated to 48 KB]')}\n`;
    }
    let directory;
    try {
        directory = mkdtempSync(join(tmpdir(), 'workdesk-stuck-packet-'));
        const outPath = join(directory, 'packet.md');
        writeFileSync(outPath, packet, { mode: 0o600, flag: 'wx' });
        return {
            path: outPath,
            bytes: Buffer.byteLength(packet, 'utf8'),
            lines: packet.split('\n').length,
        };
    }
    catch (error) {
        if (directory !== undefined)
            rmSync(directory, { recursive: true, force: true });
        throw error;
    }
};
