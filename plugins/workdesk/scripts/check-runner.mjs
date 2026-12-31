import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmSync, writeFileSync, } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { IMAGE_CONTENT_TYPES, describeScreenshotLabel, extractPlanChecks, findUncopiedImagesInFile, isActive, isBrowserScreenshotCommand, listDocuments, listSavedImages, nonFencedBody, planHasAfterScreenshotOrNote, resolveRepoIdentity, revisionOf, stepsOf, } from './documents.mjs';
import { isFromRemovedCheckoutOf } from './build-lessons.mjs';
const MAX_SAVED_LOG_BYTES = 512 * 1024;
const MAX_SUMMARY_LINES = 40;
const MAX_SUMMARY_BYTES = 3 * 1024;
const MAX_UNTRACKED_HASH_BYTES = 1024 * 1024;
const MAX_UNTRACKED_FILES_HASHED = 200;
const COMMAND_TIMEOUT_MS = 600_000;
const LEDGER_LOCK_WAIT_MS = 5_000;
const LEDGER_LOCK_STALE_MS = 30_000;
const LEDGER_LOCK_SLEEP_ARRAY = new Int32Array(new SharedArrayBuffer(4));
const LEDGER_PREFIX = 'workdesk-build-checks-';
const SAFE_LEDGER_NAME = /^workdesk-build-checks(?:\.[A-Za-z0-9]+|-[a-f0-9]{12,64})$/;
const SHELL_META_PATTERN = /[;&|><`$(){}[\]*?~#!\n\r\\]/;
const ENV_ASSIGNMENT_PATTERN = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;
const SENSITIVE_PATH_PATTERN = /(?:^|\/)(?:\.git|\.env(?:\.[^/]+)?|id_(?:rsa|ed25519)|[^/]+\.(?:pem|p12|pfx|key))(?=\/|$)/i;
// oxlint-disable-next-line no-control-regex
const ANSI_ESCAPE_PATTERN = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
// oxlint-disable-next-line no-control-regex
const UNSAFE_CONTROL_PATTERN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const SECRET_TEXT = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,}|xox[baprs]-[A-Za-z0-9-]{12,}|(?:AKIA|ASIA)[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/gi;
const SECRET_ASSIGNMENT_QUOTED = /(\b[A-Za-z0-9_]*(?:password|passwd|secret|api[_-]?key|access[_-]?key|access[_-]?token|bearer[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key|token)[A-Za-z0-9_]*\s*[:=]\s*['"])(?!\[REDACTED\]['"])[^'"\s]{8,}(['"])/gi;
const SECRET_ASSIGNMENT_UNQUOTED = /(\b[A-Za-z0-9_]*(?:password|passwd|secret|api[_-]?key|access[_-]?key|access[_-]?token|bearer[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key)[A-Za-z0-9_]*\s*[:=]\s*)(?!\[REDACTED\](?:[\s;,"')\]}]|$))[^\s'"`;,()[\]{}]{8,}/gi;
const ERROR_LINE_PATTERN = /(?:^\s*(?:✖|FAIL\b|ERROR\b|Error:|TypeError:|ReferenceError:|AssertionError|SyntaxError:|FAILED\b|Traceback|panic:|not ok\b|error TS\d+|error\[E\d+\])|\b(?:AssertionError|Expected|Received|found \d+ error|\d+ failed)\b)/i;
const gitOverrides = new Map();
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const runGit = (cwd, args) => {
    const pathOptions = args[0] === 'check-ignore' || args[0] === 'config' ? [] : ['--literal-pathspecs'];
    const ran = spawnSync('git', ['-C', cwd, '-c', 'core.fsmonitor=false', ...(gitOverrides.get(cwd) ?? []), ...pathOptions, ...args], {
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
        timeout: 30_000,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    });
    return { status: ran.status, stdout: ran.stdout ?? '', stderr: ran.stderr ?? '' };
};
const disableGitFilters = (root) => {
    const listed = runGit(root, ['config', '--name-only', '--get-regexp', '^filter\\.']);
    if (listed.status !== 0 && listed.status !== 1)
        return;
    const filters = [
        ...new Set(listed.stdout
            .trim()
            .split('\n')
            .filter(Boolean)
            .map(name => /^filter\.([\w.-]+)\.(?:clean|smudge|process|required)$/i.exec(name)?.[1])
            .filter((name) => name !== undefined)),
    ];
    gitOverrides.set(root, filters.flatMap(filter => [
        '-c', `filter.${filter}.clean=`,
        '-c', `filter.${filter}.smudge=`,
        '-c', `filter.${filter}.process=`,
        '-c', `filter.${filter}.required=false`,
    ]));
};
export const sanitizeCheckOutput = (text) => text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(ANSI_ESCAPE_PATTERN, '')
    .replace(UNSAFE_CONTROL_PATTERN, '')
    .replace(SECRET_TEXT, '[REDACTED]')
    .replace(SECRET_ASSIGNMENT_QUOTED, '$1[REDACTED]$2')
    .replace(SECRET_ASSIGNMENT_UNQUOTED, '$1[REDACTED]');
const shellSingleQuote = (value) => `'${value.replace(/'/g, "'\\''")}'`;
const readBoundedRawFile = (filePath, maxBytes) => {
    const stats = lstatSync(filePath);
    if (stats.size <= maxBytes) {
        return readFileSync(filePath, 'utf8');
    }
    const headBytes = Math.floor(maxBytes * 0.25);
    const tailBytes = Math.max(0, maxBytes - headBytes);
    const fd = openSync(filePath, 'r');
    try {
        const headBuf = Buffer.allocUnsafe(headBytes);
        const headRead = readSync(fd, headBuf, 0, headBytes, 0);
        const tailBuf = Buffer.allocUnsafe(tailBytes);
        const tailPos = Math.max(headRead, stats.size - tailBytes);
        const tailRead = readSync(fd, tailBuf, 0, tailBytes, tailPos);
        const omitted = Math.max(0, tailPos - headRead);
        const head = headBuf.subarray(0, headRead).toString('utf8').replace(/\uFFFD+$/, '');
        const tail = tailBuf.subarray(0, tailRead).toString('utf8').replace(/^\uFFFD+/, '');
        return `${head}\n... [${omitted} bytes omitted] ...\n${tail}`;
    }
    finally {
        closeSync(fd);
    }
};
const withLedgerLock = (dir, fn) => {
    const lockDir = join(dir, '.ledger.lock');
    const deadline = Date.now() + LEDGER_LOCK_WAIT_MS;
    let acquired = false;
    while (!acquired) {
        try {
            mkdirSync(lockDir, { mode: 0o700 });
            acquired = true;
        }
        catch (error) {
            if (error.code !== 'EEXIST') {
                throw error;
            }
            const lockStats = lstatSync(lockDir, { throwIfNoEntry: false });
            if (lockStats !== undefined && Date.now() - lockStats.mtimeMs > LEDGER_LOCK_STALE_MS) {
                rmSync(lockDir, { recursive: true, force: true });
                continue;
            }
            if (Date.now() >= deadline) {
                throw new Error(`Timed out waiting for check ledger lock: ${lockDir}`);
            }
            Atomics.wait(LEDGER_LOCK_SLEEP_ARRAY, 0, 0, 15);
        }
    }
    try {
        return fn();
    }
    finally {
        rmSync(lockDir, { recursive: true, force: true });
    }
};
const truncateUtf8Bytes = (text, maxBytes) => {
    if (Buffer.byteLength(text, 'utf8') <= maxBytes)
        return text;
    const buf = Buffer.from(text, 'utf8');
    let slice = buf.subarray(0, Math.max(0, maxBytes)).toString('utf8');
    while (slice.endsWith('\uFFFD'))
        slice = slice.slice(0, -1);
    return slice;
};
const atomicWritePrivate = (targetPath, data) => {
    const dir = dirname(targetPath);
    const tmp = join(dir, `.${basename(targetPath)}.${process.pid}.${randomUUID()}.tmp`);
    try {
        writeFileSync(tmp, data, { mode: 0o600, flag: 'wx' });
        renameSync(tmp, targetPath);
        chmodSync(targetPath, 0o600);
    }
    finally {
        rmSync(tmp, { force: true });
    }
};
export const checkLedgerDirOf = (docPath) => {
    const realDocPath = realpathSync(resolve(docPath));
    const digest = sha256(realDocPath).slice(0, 16);
    return join(tmpdir(), `${LEDGER_PREFIX}${digest}`);
};
const ensurePrivateLedgerDir = (dir, create) => {
    const name = basename(dir);
    if (!SAFE_LEDGER_NAME.test(name)) {
        throw new Error(`Refusing unsafe check ledger directory name: ${name}`);
    }
    if (realpathSync(dirname(dir)) !== realpathSync(tmpdir())) {
        throw new Error(`Refusing check ledger directory outside tmpdir: ${dir}`);
    }
    let stats = lstatSync(dir, { throwIfNoEntry: false });
    if (stats === undefined) {
        if (!create)
            return false;
        mkdirSync(dir, { mode: 0o700, recursive: false });
        chmodSync(dir, 0o700);
        stats = lstatSync(dir, { throwIfNoEntry: false });
    }
    if (stats === undefined || !stats.isDirectory()) {
        throw new Error(`Check ledger path is not a plain directory: ${dir}`);
    }
    if (process.getuid !== undefined && stats.uid !== process.getuid()) {
        throw new Error(`Check ledger directory is not owned by the current user: ${dir}`);
    }
    if ((stats.mode & 0o077) !== 0) {
        if (!create) {
            throw new Error(`Check ledger directory permissions are too open: ${dir}`);
        }
        chmodSync(dir, 0o700);
    }
    return true;
};
const readJsonFile = (path, fallback) => {
    const stats = lstatSync(path, { throwIfNoEntry: false });
    if (stats === undefined || !stats.isFile() || stats.nlink !== 1)
        return fallback;
    if (process.getuid !== undefined && stats.uid !== process.getuid())
        return fallback;
    try {
        return JSON.parse(readFileSync(path, 'utf8'));
    }
    catch {
        return fallback;
    }
};
export const computeWorkingTreeHash = (realRoot) => {
    disableGitFilters(realRoot);
    const headRes = runGit(realRoot, ['rev-parse', '--verify', 'HEAD^{commit}']);
    const head = headRes.status === 0 && headRes.stdout.trim() !== '' ? headRes.stdout.trim() : 'unborn';
    const statusRes = runGit(realRoot, [
        'status',
        '--porcelain=v1',
        '-z',
        '--untracked-files=all',
        '--no-renames',
        '--ignore-submodules=none',
    ]);
    if (statusRes.status !== 0) {
        throw new Error(`Could not compute working-tree hash: git status exited with ${String(statusRes.status)}.`);
    }
    const statusRaw = statusRes.stdout;
    const diffRes = head === 'unborn'
        ? { status: 0, stdout: '', stderr: '' }
        : runGit(realRoot, [
            'diff',
            '--no-ext-diff',
            '--no-textconv',
            '--no-renames',
            '--ignore-submodules=none',
            '--binary',
            head,
            '--',
        ]);
    if (diffRes.status !== 0) {
        throw new Error(`Could not compute working-tree hash: git diff exited with ${String(diffRes.status)}.`);
    }
    const diffRaw = diffRes.stdout;
    const stagedRes = head === 'unborn'
        ? { status: 0, stdout: '', stderr: '' }
        : runGit(realRoot, [
            'diff',
            '--cached',
            '--no-ext-diff',
            '--no-textconv',
            '--no-renames',
            '--ignore-submodules=none',
            '--binary',
            head,
            '--',
        ]);
    if (stagedRes.status !== 0) {
        throw new Error(`Could not compute working-tree hash: git diff --cached exited with ${String(stagedRes.status)}.`);
    }
    const stagedRaw = stagedRes.stdout;
    const hasher = createHash('sha256');
    hasher.update(`head:${head}\n`);
    hasher.update(`status:${statusRaw}\n`);
    hasher.update(`diff:${diffRaw}\n`);
    hasher.update(`staged:${stagedRaw}\n`);
    const untracked = statusRaw
        .split('\0')
        .filter(entry => entry.startsWith('?? '))
        .map(entry => entry.slice(3))
        .sort();
    for (let i = 0; i < untracked.length; i += 1) {
        const relPath = untracked[i];
        if (SENSITIVE_PATH_PATTERN.test(relPath)) {
            hasher.update(`untracked-sensitive:${relPath}\n`);
            continue;
        }
        const absPath = join(realRoot, relPath);
        const stats = lstatSync(absPath, { throwIfNoEntry: false });
        if (stats === undefined) {
            hasher.update(`untracked-missing:${relPath}\n`);
            continue;
        }
        if (stats.isSymbolicLink()) {
            hasher.update(`untracked-symlink:${relPath}:${stats.size}\n`);
            continue;
        }
        if (i >= MAX_UNTRACKED_FILES_HASHED) {
            hasher.update(`untracked-overflow:${relPath}:${stats.size}:${stats.mtimeMs}\n`);
            continue;
        }
        if (!stats.isFile() || stats.size > MAX_UNTRACKED_HASH_BYTES) {
            hasher.update(`untracked-stat:${relPath}:${stats.size}:${stats.mtimeMs}\n`);
            continue;
        }
        let realFile;
        try {
            realFile = realpathSync(absPath);
        }
        catch {
            hasher.update(`untracked-unreadable:${relPath}:${stats.size}:${stats.mtimeMs}\n`);
            continue;
        }
        if (!realFile.startsWith(`${realRoot}${sep}`) && realFile !== realRoot) {
            hasher.update(`untracked-outside:${relPath}\n`);
            continue;
        }
        try {
            const content = readFileSync(realFile);
            hasher.update(`untracked:${relPath}:${stats.size}:${sha256(content)}\n`);
        }
        catch {
            hasher.update(`untracked-unreadable:${relPath}:${stats.size}:${stats.mtimeMs}\n`);
        }
    }
    return { head, treeHash: hasher.digest('hex') };
};
const resolveDocAndRepo = (file) => {
    const expanded = resolve(file.replace(/^~(?=\/|$)/, homedir()));
    const dirStats = lstatSync(dirname(expanded), { throwIfNoEntry: false });
    const fileStats = lstatSync(expanded, { throwIfNoEntry: false });
    const isPlain = dirStats?.isDirectory() === true && fileStats?.isFile() === true;
    const doc = isPlain
        ? listDocuments().find(candidate => {
            try {
                return ((candidate.kind === 'plan' || candidate.kind === 'handoff') &&
                    realpathSync(candidate.path) === realpathSync(expanded));
            }
            catch {
                return false;
            }
        })
        : undefined;
    if (doc === undefined) {
        throw new Error('Give the exact saved plan or handoff file printed by workdesk show.');
    }
    if (!isActive(doc)) {
        throw new Error('That document is archived or replaced. Use the active plan or handoff.');
    }
    if (doc.fields.repo !== undefined && doc.fields.repo !== resolveRepoIdentity()) {
        throw new Error('That document belongs to a different repository.');
    }
    const topLevel = runGit(process.cwd(), ['rev-parse', '--show-toplevel']);
    if (topLevel.status !== 0 || topLevel.stdout.trim() === '') {
        throw new Error('Run this command inside a Git checkout of the document repository.');
    }
    const realRoot = realpathSync(topLevel.stdout.trim());
    disableGitFilters(realRoot);
    const commonRes = runGit(realRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    const commonDir = commonRes.status === 0 && commonRes.stdout.trim() !== '' ? realpathSync(commonRes.stdout.trim()) : '';
    const docCwdCommon = doc.fields.cwd !== undefined && isAbsolute(doc.fields.cwd)
        ? runGit(doc.fields.cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
        : undefined;
    const matchesRepo = commonDir !== '' &&
        (isFromRemovedCheckoutOf(doc.fields, commonDir) ||
            (docCwdCommon?.status === 0 &&
                docCwdCommon.stdout.trim() !== '' &&
                realpathSync(docCwdCommon.stdout.trim()) === commonDir));
    if (!matchesRepo) {
        throw new Error('The saved document does not belong to this repository checkout.');
    }
    return { doc, realRoot, commonDir };
};
export const computeErrorSignature = (output) => {
    const lines = output
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean);
    const candidate = lines.find(line => ERROR_LINE_PATTERN.test(line)) ?? lines.at(-1);
    if (candidate === undefined)
        return undefined;
    const normalized = candidate
        .replace(/\b\d{4}-\d{2}-\d{2}T[\d:.]+Z?\b/g, '<ts>')
        .replace(/\b\d+(?:\.\d+)?\s*(?:ms|s)\b/g, '<dur>')
        .replace(/\bpid[=:\s]+\d+\b/gi, 'pid=<n>')
        .replace(/\/tmp\/[^\s'":)]+|\/var\/folders\/[^\s'":)]+/g, '<tmp>')
        .replace(/\s+/g, ' ')
        .slice(0, 200);
    return sha256(normalized).slice(0, 16);
};
const normalizeDisplayCommand = (command, commandArgs) => {
    const trimmed = command?.trim();
    if (trimmed !== undefined && trimmed !== '') {
        return { display: sanitizeCheckOutput(trimmed), execMode: 'shell', execCommand: trimmed };
    }
    const parts = (commandArgs ?? []).filter(part => part.length > 0);
    if (parts.length === 0) {
        throw new Error('Provide a check command with --command "<cmd>" or -- <command>.');
    }
    const envOverrides = {};
    let idx = 0;
    while (idx < parts.length) {
        const match = ENV_ASSIGNMENT_PATTERN.exec(parts[idx]);
        if (match === null)
            break;
        envOverrides[match[1]] = match[2];
        idx += 1;
    }
    const cmdParts = parts.slice(idx);
    if (cmdParts.length === 0) {
        throw new Error('Provide an executable after leading environment assignments.');
    }
    const formattedParts = parts.map(part => {
        const envMatch = ENV_ASSIGNMENT_PATTERN.exec(part);
        if (envMatch !== null && /\s/.test(envMatch[2])) {
            return `${envMatch[1]}=${shellSingleQuote(envMatch[2])}`;
        }
        if (envMatch !== null && SHELL_META_PATTERN.test(envMatch[2])) {
            return `${envMatch[1]}=${shellSingleQuote(envMatch[2])}`;
        }
        return /\s/.test(part) || SHELL_META_PATTERN.test(part) ? shellSingleQuote(part) : part;
    });
    return {
        display: sanitizeCheckOutput(formattedParts.join(' ')),
        execMode: 'direct',
        bin: cmdParts[0],
        args: cmdParts.slice(1),
        envOverrides,
    };
};
const SCREENSHOT_LINE_PATTERN = /^Screenshot:\s*(.+\.(?:png|jpe?g|gif|webp))\s*$/i;
const MAX_SCREENSHOT_FILE_BYTES = 16 * 1024 * 1024;
export const extractBrowserScreenshots = (output) => {
    const screenshots = [];
    const seen = new Set();
    let currentVerdict;
    let currentUrl;
    let currentViewport;
    for (const rawLine of output.split('\n')) {
        const line = rawLine.trim();
        if (line === '')
            continue;
        const verdictMatch = /^Browser verification:\s*(PASS|FAIL)$/i.exec(line);
        if (verdictMatch !== null) {
            currentVerdict = verdictMatch[1].toUpperCase();
            currentUrl = undefined;
            currentViewport = undefined;
            continue;
        }
        const urlMatch = /^URL:\s*(.+)$/.exec(line);
        if (urlMatch !== null) {
            currentUrl = urlMatch[1].trim();
            continue;
        }
        const vpMatch = /^Viewport:\s*(.+)$/.exec(line);
        if (vpMatch !== null) {
            currentViewport = vpMatch[1].trim();
            continue;
        }
        const shotMatch = SCREENSHOT_LINE_PATTERN.exec(line);
        if (shotMatch !== null) {
            const shotPath = shotMatch[1].trim();
            if (currentVerdict === 'FAIL' || !isAbsolute(shotPath) || seen.has(shotPath)) {
                continue;
            }
            seen.add(shotPath);
            screenshots.push({
                path: shotPath,
                ...(currentUrl === undefined ? {} : { url: currentUrl }),
                ...(currentViewport === undefined ? {} : { viewport: currentViewport }),
                label: describeScreenshotLabel(shotPath, currentUrl, currentViewport),
            });
        }
    }
    return screenshots;
};
const isUsableScreenshotFile = (shotPath) => {
    if (!isAbsolute(shotPath) || !Object.hasOwn(IMAGE_CONTENT_TYPES, extname(shotPath).toLowerCase())) {
        return false;
    }
    const stats = lstatSync(shotPath, { throwIfNoEntry: false });
    if (stats === undefined || !stats.isFile() || stats.size === 0 || stats.size > MAX_SCREENSHOT_FILE_BYTES) {
        return false;
    }
    if (process.getuid !== undefined && stats.uid !== process.getuid()) {
        return false;
    }
    return true;
};
const extractTestSummaryLines = (lines) => {
    const summaryLines = [];
    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i] ?? '';
        if (/^[ℹ#]\s+(?:tests|pass|fail|cancelled|skipped|todo)\s+\d+/i.test(line)) {
            summaryLines.push(line);
        }
        else if (/^(?:Browser verification:|Viewport:|Checks:\s+\d+\/\d+|Screenshot:|Pixel diff:|Tests?\s+\d+\s+(?:passed|failed)|Ran\s+\d+\s+test|\d+\s+passed\b|\d+\s+failed\b|PASS\b|FAIL\b|ok\s+\S+)/i.test(line.trim())) {
            summaryLines.push(line);
        }
    }
    return summaryLines.slice(-14);
};
const formatCheckSummary = (receipt, cleanOutput) => {
    const status = receipt.exitCode === 0 ? 'PASS' : 'FAIL';
    const header = [
        `Receipt: #${receipt.seq} (${status}, exit ${receipt.exitCode}, ${receipt.durationMs}ms, tree ${receipt.treeHash.slice(0, 12)})`,
        `Log: ${receipt.logFile}`,
        ...(receipt.errorSignature === undefined ? [] : [`Error signature: ${receipt.errorSignature}`]),
    ];
    const rawLines = cleanOutput.split('\n');
    const nonEmpty = rawLines.filter(line => line.trim() !== '');
    let body;
    if (receipt.exitCode === 0) {
        const testSummaries = extractTestSummaryLines(nonEmpty);
        const tail = nonEmpty.slice(-12);
        const shotLines = (receipt.screenshots ?? []).map(shot => `Screenshot: ${shot.path}`);
        const base = [...new Set([...testSummaries, ...tail])].slice(-18);
        const missingShots = shotLines.filter(line => !base.includes(line));
        body = [...base, ...missingShots];
    }
    else {
        const firstErrIdx = nonEmpty.findIndex(line => ERROR_LINE_PATTERN.test(line));
        const tailStart = Math.max(0, nonEmpty.length - 20);
        const merged = firstErrIdx === -1
            ? nonEmpty.slice(tailStart)
            : firstErrIdx + 15 >= tailStart
                ? nonEmpty.slice(Math.min(firstErrIdx, tailStart))
                : [...nonEmpty.slice(firstErrIdx, firstErrIdx + 15), '...', ...nonEmpty.slice(tailStart)];
        body = merged.slice(0, MAX_SUMMARY_LINES - header.length);
    }
    const combined = [...header, ...(body.length === 0 ? [] : ['---', ...body])].slice(0, MAX_SUMMARY_LINES).join('\n');
    if (Buffer.byteLength(combined, 'utf8') <= MAX_SUMMARY_BYTES) {
        return `${combined}\n`;
    }
    return `${truncateUtf8Bytes(combined, MAX_SUMMARY_BYTES - 24)}\n... [summary truncated]\n`;
};
export const readCheckLedger = (docPath) => {
    const dir = checkLedgerDirOf(docPath);
    if (!existsSync(dir))
        return undefined;
    if (!ensurePrivateLedgerDir(dir, false))
        return undefined;
    const ledgerPath = join(dir, 'receipts.json');
    const parsed = readJsonFile(ledgerPath, undefined);
    if (parsed === undefined || !Array.isArray(parsed.receipts))
        return undefined;
    return parsed;
};
const writeLedger = (dir, ledger) => {
    atomicWritePrivate(join(dir, 'receipts.json'), `${JSON.stringify(ledger, null, 2)}\n`);
};
export const normalizeCommandForMatch = (cmd) => {
    const tokens = [];
    let current = '';
    let quote;
    let inToken = false;
    const flush = () => {
        if (inToken) {
            tokens.push(current);
            current = '';
            inToken = false;
        }
    };
    for (let i = 0; i < cmd.length; i += 1) {
        const ch = cmd[i];
        if (quote === "'") {
            if (ch === "'") {
                quote = undefined;
            }
            else {
                current += ch;
            }
            continue;
        }
        if (quote === '"') {
            if (ch === '\\' && i + 1 < cmd.length) {
                current += cmd[i + 1];
                i += 1;
            }
            else if (ch === '"') {
                quote = undefined;
            }
            else {
                current += ch;
            }
            continue;
        }
        if (/\s/.test(ch)) {
            flush();
            continue;
        }
        if (ch === "'" || ch === '"') {
            quote = ch;
            inToken = true;
            continue;
        }
        if (ch === '\\' && i + 1 < cmd.length) {
            current += cmd[i + 1];
            inToken = true;
            i += 1;
            continue;
        }
        if (ch === '&' || ch === '|' || ch === ';') {
            flush();
            const nextCh = cmd[i + 1];
            if ((ch === '&' || ch === '|') && nextCh === ch) {
                tokens.push(`${ch}${nextCh}`);
                i += 1;
            }
            else {
                tokens.push(ch);
            }
            continue;
        }
        current += ch;
        inToken = true;
    }
    flush();
    return tokens.join('\u001f');
};
export const findPassingReceipt = (docPath, command, treeHash) => {
    const ledger = readCheckLedger(docPath);
    if (ledger === undefined)
        return undefined;
    const wanted = normalizeCommandForMatch(command);
    for (let i = ledger.receipts.length - 1; i >= 0; i -= 1) {
        const receipt = ledger.receipts[i];
        if (receipt.manualReason === undefined &&
            receipt.treeHash === treeHash &&
            normalizeCommandForMatch(receipt.command) === wanted) {
            return receipt.exitCode === 0 ? receipt : undefined;
        }
    }
    return undefined;
};
const screenshotsOfReceipt = (receipt, docPath) => {
    if (receipt.exitCode !== 0 || receipt.red || receipt.manualReason !== undefined) {
        return [];
    }
    if (Array.isArray(receipt.screenshots)) {
        return receipt.screenshots.filter(shot => isUsableScreenshotFile(shot.path));
    }
    const validated = validateReceiptLog(receipt, docPath);
    if (!validated.valid || validated.raw === undefined) {
        return [];
    }
    return extractBrowserScreenshots(validated.raw).filter(shot => isUsableScreenshotFile(shot.path));
};
const latestActivePassingReceipts = (receipts, treeHash) => {
    const byCommand = new Map();
    for (const receipt of receipts) {
        if (receipt.manualReason !== undefined || receipt.red)
            continue;
        const key = normalizeCommandForMatch(receipt.command);
        if (receipt.exitCode === 0) {
            byCommand.set(key, receipt);
        }
        else {
            byCommand.set(key, undefined);
        }
    }
    const passing = [...byCommand.values()].filter((r) => r !== undefined);
    if (treeHash === undefined)
        return passing;
    const onTree = passing.filter(r => r.treeHash === treeHash);
    return onTree.length > 0 ? onTree : passing;
};
export const passingScreenshotsForStep = (docPath, step, stepCommands = [], treeHash) => {
    const ledger = readCheckLedger(docPath);
    if (ledger === undefined || ledger.receipts.length === 0)
        return [];
    const normalizedStepCmds = new Set(stepCommands.map(normalizeCommandForMatch));
    const relevant = ledger.receipts.filter(receipt => receipt.manualReason === undefined &&
        !receipt.red &&
        (receipt.step === step ||
            (receipt.step === undefined && normalizedStepCmds.has(normalizeCommandForMatch(receipt.command)))));
    const active = latestActivePassingReceipts(relevant, treeHash);
    const out = [];
    const seen = new Set();
    for (const receipt of active) {
        for (const shot of screenshotsOfReceipt(receipt, docPath)) {
            if (!seen.has(shot.path)) {
                seen.add(shot.path);
                out.push(shot);
            }
        }
    }
    return out;
};
export const passingScreenshotsForPlan = (docPath, plan, treeHash) => {
    const byStep = new Map();
    const checks = [];
    const ledger = readCheckLedger(docPath);
    if (ledger === undefined || ledger.receipts.length === 0) {
        return { byStep, checks };
    }
    const stepsSection = plan.sections.find(section => section.name === 'Steps');
    const parsedSteps = stepsSection === undefined ? [] : stepsOf(stepsSection);
    const doneSteps = new Set(parsedSteps.filter(step => step.isDone).map(step => step.number));
    const extracted = extractPlanChecks(plan);
    const finalCmds = new Set(extracted.finalCommands.map(normalizeCommandForMatch));
    const stepsForCommand = new Map();
    for (const entry of extracted.commands) {
        const key = normalizeCommandForMatch(entry.command);
        const nums = entry.sources
            .map(source => /^Step (\d+)$/.exec(source)?.[1])
            .filter((n) => n !== undefined)
            .map(Number);
        if (nums.length > 0)
            stepsForCommand.set(key, nums);
    }
    // Group receipts per (command, step) so step-tagged runs stay with their step and final checks stay with ## Checks
    const latestByBucket = new Map();
    for (const receipt of ledger.receipts) {
        if (receipt.manualReason !== undefined || receipt.red)
            continue;
        const cmdKey = normalizeCommandForMatch(receipt.command);
        const bucketKey = `${receipt.step ?? 'checks'}\u001e${cmdKey}`;
        if (receipt.exitCode === 0) {
            latestByBucket.set(bucketKey, receipt);
        }
        else {
            latestByBucket.set(bucketKey, undefined);
            // A newer failure for the same command also cancels older untagged passes
            if (receipt.step === undefined) {
                latestByBucket.set(`checks\u001e${cmdKey}`, undefined);
            }
        }
    }
    const seenPaths = new Set();
    for (const receipt of latestByBucket.values()) {
        if (receipt === undefined)
            continue;
        const isStepTagged = receipt.step !== undefined;
        if (!isStepTagged && receipt.treeHash !== treeHash)
            continue;
        const shots = screenshotsOfReceipt(receipt, docPath).filter(shot => !seenPaths.has(shot.path));
        if (shots.length === 0)
            continue;
        if (isStepTagged) {
            if (!doneSteps.has(receipt.step))
                continue;
            const list = byStep.get(receipt.step) ?? [];
            for (const shot of shots) {
                seenPaths.add(shot.path);
                list.push(shot);
            }
            byStep.set(receipt.step, list);
            continue;
        }
        const cmdKey = normalizeCommandForMatch(receipt.command);
        const matchedSteps = (stepsForCommand.get(cmdKey) ?? []).filter(num => doneSteps.has(num));
        if (!finalCmds.has(cmdKey) && matchedSteps.length === 1) {
            const targetStep = matchedSteps[0];
            const list = byStep.get(targetStep) ?? [];
            for (const shot of shots) {
                seenPaths.add(shot.path);
                list.push(shot);
            }
            byStep.set(targetStep, list);
            continue;
        }
        for (const shot of shots) {
            seenPaths.add(shot.path);
            checks.push(shot);
        }
    }
    return { byStep, checks };
};
export const stepHasNoScreenshotNote = (plan, stepNumber) => {
    const stepsSection = plan.sections.find(section => section.name === 'Steps' || section.name === 'Next steps');
    if (stepsSection === undefined)
        return false;
    const target = stepsOf(stepsSection).find(step => step.number === stepNumber);
    if (target === undefined)
        return false;
    return /(?:^|\n)\s*(?:[-*+]\s+)?No screenshot:/i.test(nonFencedBody(target.lines.join('\n')));
};
const readSavedBytes = (filePath) => {
    try {
        return readFileSync(filePath);
    }
    catch {
        return undefined;
    }
};
export const findUnattachedLedgerScreenshots = (docPath, plan, treeHash) => {
    const { byStep, checks } = passingScreenshotsForPlan(docPath, plan, treeHash);
    if (byStep.size === 0 && checks.length === 0) {
        return [];
    }
    const docSavedBytes = [];
    for (const section of plan.sections) {
        for (const ref of listSavedImages(plan, section.body)) {
            const bytes = readSavedBytes(ref.path);
            if (bytes !== undefined)
                docSavedBytes.push(bytes);
        }
    }
    const stepsSection = plan.sections.find(section => section.name === 'Steps' || section.name === 'Next steps');
    const stepSavedBytes = new Map();
    if (stepsSection !== undefined) {
        for (const step of stepsOf(stepsSection)) {
            const bytesList = [];
            for (const ref of listSavedImages(plan, step.lines.join('\n'))) {
                const bytes = readSavedBytes(ref.path);
                if (bytes !== undefined)
                    bytesList.push(bytes);
            }
            stepSavedBytes.set(step.number, bytesList);
        }
    }
    const unattached = [];
    const seenBytes = [];
    for (const [stepNumber, shots] of byStep.entries()) {
        if (stepHasNoScreenshotNote(plan, stepNumber))
            continue;
        const existing = stepSavedBytes.get(stepNumber) ?? [];
        for (const shot of shots) {
            const bytes = readSavedBytes(shot.path);
            if (bytes === undefined)
                continue;
            if (existing.some(buf => buf.equals(bytes)) || seenBytes.some(buf => buf.equals(bytes))) {
                continue;
            }
            seenBytes.push(bytes);
            unattached.push({
                path: shot.path,
                ...(shot.label === undefined ? {} : { label: shot.label }),
                step: stepNumber,
                section: stepsSection?.name ?? 'Steps',
            });
        }
    }
    for (const shot of checks) {
        const bytes = readSavedBytes(shot.path);
        if (bytes === undefined)
            continue;
        if (docSavedBytes.some(buf => buf.equals(bytes)) || seenBytes.some(buf => buf.equals(bytes))) {
            continue;
        }
        seenBytes.push(bytes);
        unattached.push({
            path: shot.path,
            ...(shot.label === undefined ? {} : { label: shot.label }),
            section: 'Checks',
        });
    }
    return unattached;
};
export const inspectPlanScreenshotStatus = (plan, realGitRoot) => {
    const uncopiedImages = findUncopiedImagesInFile(plan.path);
    let unattachedLedger = [];
    if (realGitRoot !== undefined && readCheckLedger(plan.path) !== undefined) {
        try {
            const { treeHash } = computeWorkingTreeHash(realGitRoot);
            unattachedLedger = findUnattachedLedgerScreenshots(plan.path, plan, treeHash);
        }
        catch {
            // Best effort if git tree hash is unavailable
        }
    }
    const requiresScreenshots = extractPlanChecks(plan).commands.some(entry => isBrowserScreenshotCommand(entry.command));
    const missingRequiredScreenshots = requiresScreenshots && !planHasAfterScreenshotOrNote(plan);
    return { uncopiedImages, unattachedLedger, missingRequiredScreenshots };
};
export const latestFailingReceipt = (docPath, step) => {
    const ledger = readCheckLedger(docPath);
    if (ledger === undefined)
        return undefined;
    const passedCommands = new Set();
    for (let i = ledger.receipts.length - 1; i >= 0; i -= 1) {
        const receipt = ledger.receipts[i];
        if (receipt.manualReason !== undefined)
            continue;
        const normalizedCmd = normalizeCommandForMatch(receipt.command);
        if (receipt.exitCode === 0) {
            passedCommands.add(normalizedCmd);
            continue;
        }
        if (receipt.red)
            continue;
        if (step !== undefined && receipt.step !== step)
            continue;
        if (passedCommands.has(normalizedCmd))
            continue;
        return receipt;
    }
    return undefined;
};
export const validateReceiptLog = (receipt, docPath) => {
    const dir = checkLedgerDirOf(docPath);
    const resolvedLog = resolve(receipt.logFile);
    if (dirname(resolvedLog) !== dir) {
        return { valid: false, reason: 'Receipt log file is outside the document check ledger directory.' };
    }
    const stats = lstatSync(resolvedLog, { throwIfNoEntry: false });
    if (stats === undefined || !stats.isFile() || stats.nlink !== 1 || (stats.mode & 0o077) !== 0) {
        return { valid: false, reason: 'Receipt log file is missing, linked, or not private.' };
    }
    if (process.getuid !== undefined && stats.uid !== process.getuid()) {
        return { valid: false, reason: 'Receipt log file is not owned by the current user.' };
    }
    const raw = readFileSync(resolvedLog, 'utf8');
    if (sha256(raw) !== receipt.logSha256) {
        return { valid: false, reason: 'Receipt log file failed SHA-256 integrity verification.' };
    }
    return { valid: true, raw };
};
export const recordStepCheckpoint = (docPath, realRoot, step) => {
    try {
        const dir = checkLedgerDirOf(docPath);
        ensurePrivateLedgerDir(dir, true);
        const { head, treeHash } = computeWorkingTreeHash(realRoot);
        const stash = runGit(realRoot, ['stash', 'create', `workdesk-step-${step}`]);
        const snapshotRef = stash.status === 0 && /^[a-f0-9]{40,64}$/.test(stash.stdout.trim()) ? stash.stdout.trim() : head;
        const cpPath = join(dir, 'checkpoints.json');
        const existing = readJsonFile(cpPath, []);
        const checkpoint = {
            step,
            ts: new Date().toISOString(),
            head,
            treeHash,
            snapshotRef,
        };
        const next = [...existing.filter(item => item.step !== step), checkpoint].sort((a, b) => a.step - b.step);
        atomicWritePrivate(cpPath, `${JSON.stringify(next, null, 2)}\n`);
        return checkpoint;
    }
    catch {
        return undefined;
    }
};
export const latestStepCheckpoint = (docPath, beforeStep) => {
    try {
        const dir = checkLedgerDirOf(docPath);
        if (!existsSync(dir))
            return undefined;
        ensurePrivateLedgerDir(dir, false);
        const existing = readJsonFile(join(dir, 'checkpoints.json'), []);
        const filtered = beforeStep === undefined ? existing : existing.filter(item => item.step < beforeStep);
        return filtered.sort((a, b) => b.step - a.step)[0];
    }
    catch {
        return undefined;
    }
};
export const recordManualCheckReceipt = (docPath, realRoot, step, reason) => {
    const dir = checkLedgerDirOf(docPath);
    ensurePrivateLedgerDir(dir, true);
    const docRev = revisionOf(docPath);
    const { head, treeHash } = computeWorkingTreeHash(realRoot);
    const realDocPath = realpathSync(docPath);
    const body = sanitizeCheckOutput(`Manual check attestation for step ${step}: ${reason.trim()}\n`);
    return withLedgerLock(dir, () => {
        const ledger = readJsonFile(join(dir, 'receipts.json'), {
            docId: basename(docPath, '.md'),
            docKind: docPath.includes(`${sep}Handoffs${sep}`) ? 'handoff' : 'plan',
            docPath: realDocPath,
            receipts: [],
        });
        const seq = (ledger.receipts.at(-1)?.seq ?? 0) + 1;
        const logFile = join(dir, `check-${seq}-${randomUUID().slice(0, 8)}.log`);
        atomicWritePrivate(logFile, body);
        const receipt = {
            seq,
            ts: new Date().toISOString(),
            docId: ledger.docId,
            docKind: ledger.docKind,
            docRevision: docRev,
            step,
            red: false,
            command: `manual:${step}`,
            exitCode: 0,
            durationMs: 0,
            head,
            treeHash,
            logFile,
            logBytes: Buffer.byteLength(body, 'utf8'),
            logSha256: sha256(body),
            manualReason: reason.trim(),
        };
        ledger.receipts.push(receipt);
        writeLedger(dir, ledger);
        return receipt;
    });
};
export const runCheck = (options) => {
    const { file, step, red = false, command, commandArgs } = options;
    if (step !== undefined && (!Number.isInteger(step) || step <= 0)) {
        throw new Error('--step takes a positive integer.');
    }
    const { doc, realRoot } = resolveDocAndRepo(file);
    const cmdSpec = normalizeDisplayCommand(command, commandArgs);
    const dir = checkLedgerDirOf(doc.path);
    ensurePrivateLedgerDir(dir, true);
    const docRevision = revisionOf(doc.path);
    const { head, treeHash } = computeWorkingTreeHash(realRoot);
    const childEnv = { ...process.env, ...cmdSpec.envOverrides };
    delete childEnv.NODE_TEST_CONTEXT;
    const rawLogTmp = join(dir, `.raw-${process.pid}-${randomUUID()}.tmp`);
    let fd;
    let exitCode = 1;
    let durationMs = 0;
    let combinedRaw = '';
    try {
        fd = openSync(rawLogTmp, 'wx', 0o600);
        const startedAt = Date.now();
        const ran = cmdSpec.execMode === 'direct' && cmdSpec.bin !== undefined
            ? spawnSync(cmdSpec.bin, cmdSpec.args ?? [], {
                cwd: realRoot,
                stdio: ['ignore', fd, fd],
                timeout: COMMAND_TIMEOUT_MS,
                env: childEnv,
            })
            : spawnSync('/bin/sh', ['-c', cmdSpec.execCommand ?? cmdSpec.display], {
                cwd: realRoot,
                stdio: ['ignore', fd, fd],
                timeout: COMMAND_TIMEOUT_MS,
                env: childEnv,
            });
        durationMs = Math.max(0, Date.now() - startedAt);
        exitCode = typeof ran.status === 'number' ? ran.status : 1;
        closeSync(fd);
        fd = undefined;
        const output = readBoundedRawFile(rawLogTmp, MAX_SAVED_LOG_BYTES * 2);
        combinedRaw = `${output}${ran.error === undefined ? '' : `\nProcess error: ${ran.error.message}\n`}`;
    }
    finally {
        if (fd !== undefined) {
            try {
                closeSync(fd);
            }
            catch {
                // ignore close errors on unwind
            }
        }
        rmSync(rawLogTmp, { force: true });
    }
    const cleanOutput = sanitizeCheckOutput(combinedRaw);
    const persisted = truncateUtf8Bytes(cleanOutput, MAX_SAVED_LOG_BYTES);
    const realDocPath = realpathSync(doc.path);
    const errorSignature = exitCode !== 0 ? computeErrorSignature(cleanOutput) : undefined;
    const screenshots = exitCode === 0 && !red ? extractBrowserScreenshots(cleanOutput) : [];
    const receipt = withLedgerLock(dir, () => {
        const ledger = readJsonFile(join(dir, 'receipts.json'), {
            docId: doc.id,
            docKind: doc.kind,
            docPath: realDocPath,
            receipts: [],
        });
        const seq = (ledger.receipts.at(-1)?.seq ?? 0) + 1;
        const logFile = join(dir, `check-${seq}-${randomUUID().slice(0, 8)}.log`);
        atomicWritePrivate(logFile, persisted);
        const entry = {
            seq,
            ts: new Date().toISOString(),
            docId: doc.id,
            docKind: doc.kind,
            docRevision,
            ...(step === undefined ? {} : { step }),
            red,
            command: cmdSpec.display,
            exitCode,
            durationMs,
            head,
            treeHash,
            logFile,
            logBytes: Buffer.byteLength(persisted, 'utf8'),
            logSha256: sha256(persisted),
            ...(errorSignature === undefined ? {} : { errorSignature }),
            ...(screenshots.length === 0 ? {} : { screenshots }),
        };
        ledger.receipts.push(entry);
        writeLedger(dir, ledger);
        return entry;
    });
    return {
        receipt,
        summary: formatCheckSummary(receipt, cleanOutput),
    };
};
export const relativePathFromRepo = (realRoot, absPath) => relative(realRoot, absPath).split(sep).join('/');
