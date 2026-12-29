import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, existsSync, fchmodSync, fstatSync, linkSync, lstatSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync, } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { readDocument, resolveProjectName, splitFrontMatter, workdeskRootDir } from './documents.mjs';
const PREFIX = 'workdesk-plan-draft-';
const DRAFT_NAME = 'plan.md';
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const errorCodeOf = (error) => error !== null && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;
const tempRoot = () => realpathSync(process.env.CLAUDE_CODE_TMPDIR || tmpdir());
const owner = (stats) => process.getuid === undefined || stats.uid === process.getuid();
const hash = (text) => createHash('sha256').update(text).digest('hex');
const canonicalStore = (cwd) => {
    const requested = resolve(cwd, workdeskRootDir());
    let existing = requested;
    while (!existsSync(existing) && dirname(existing) !== existing)
        existing = dirname(existing);
    return resolve(realpathSync(existing), relative(existing, requested));
};
const context = (checkout) => {
    if (!isAbsolute(checkout))
        throw new Error('Give the absolute checkout directory with --in.');
    const cwd = realpathSync(checkout);
    if (!lstatSync(cwd).isDirectory())
        throw new Error('Give a checkout directory with --in.');
    return { cwd, store: canonicalStore(cwd), project: resolveProjectName(cwd) };
};
const createPrivate = (path, content) => {
    const temp = `${path}.${randomUUID()}.tmp`;
    try {
        writeFileSync(temp, content, { flag: 'wx', mode: 0o600 });
        linkSync(temp, path);
    }
    finally {
        rmSync(temp, { force: true });
    }
};
const readPrivate = (path, makePrivate = true) => {
    const file = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        const stats = fstatSync(file);
        if (!stats.isFile() || stats.nlink !== 1 || !owner(stats)) {
            throw new Error('The draft must be a private regular file owned by you.');
        }
        // Some native file tools replace a file with a new default mode. The parent
        // directory is already private; make the file private too before reading it.
        if (makePrivate && (stats.mode & 0o077) !== 0)
            fchmodSync(file, 0o600);
        return readFileSync(file, 'utf8');
    }
    finally {
        closeSync(file);
    }
};
const readJson = (path) => JSON.parse(readPrivate(path));
const readJsonIfPresent = (path) => {
    try {
        return readJson(path);
    }
    catch (error) {
        if (errorCodeOf(error) !== 'ENOENT')
            throw error;
        return undefined;
    }
};
export const allocatePlanDraft = (checkout) => {
    const scope = context(checkout);
    const directory = mkdtempSync(join(tempRoot(), PREFIX));
    try {
        createPrivate(join(directory, 'scope.json'), JSON.stringify({ ...scope, token: randomUUID().replaceAll('-', '') }));
        return join(directory, DRAFT_NAME);
    }
    catch (error) {
        rmSync(directory, { recursive: true, force: true });
        throw error;
    }
};
const activeProcess = (pid) => {
    if (pid === 0)
        return false;
    if (!Number.isSafeInteger(pid) || pid < 1)
        throw new Error('The draft save lock is invalid.');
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
        throw error;
    }
};
// An exclusive, numbered claim makes concurrent retry safe. Finished or dead
// owners can be superseded without deleting a lock another process just took.
const takeClaim = (directory) => {
    const latest = Math.max(0, ...readdirSync(directory).flatMap(name => {
        const match = /^attempt-(\d+)$/.exec(name);
        return match === null ? [] : [Number(match[1])];
    }));
    if (latest > 0 && activeProcess(Number(readPrivate(join(directory, `attempt-${latest}`))))) {
        throw new Error('This draft is already being saved. Retry the same short command after it finishes.');
    }
    const claim = join(directory, `attempt-${latest + 1}`);
    try {
        createPrivate(claim, String(process.pid));
    }
    catch (error) {
        if (errorCodeOf(error) === 'EEXIST') {
            throw new Error('This draft is already being saved. Retry the same short command after it finishes.');
        }
        throw error;
    }
    return () => {
        const finished = `${claim}.finished`;
        writeFileSync(finished, '0', { flag: 'wx', mode: 0o600 });
        renameSync(finished, claim);
    };
};
const asStoredScope = (value) => {
    if (!isRecord(value)) {
        throw new Error('This draft belongs to a different checkout or Workdesk store.');
    }
    return {
        cwd: value.cwd,
        store: value.store,
        project: value.project,
        token: value.token,
    };
};
export const withPlanDraft = (path, checkout, replaces, save) => {
    const parent = dirname(path);
    if (!isAbsolute(path) ||
        basename(path) !== DRAFT_NAME ||
        dirname(parent) !== tempRoot() ||
        !new RegExp(`^${PREFIX}[A-Za-z0-9]{6}$`).test(basename(parent))) {
        throw new Error('Use the exact path printed by workdesk plan-draft.');
    }
    const stats = lstatSync(parent);
    if (!stats.isDirectory() || !owner(stats) || (stats.mode & 0o077) !== 0 || realpathSync(parent) !== parent) {
        throw new Error('The draft directory must be private and owned by you.');
    }
    const scope = asStoredScope(readJson(join(parent, 'scope.json')));
    const expected = context(checkout);
    if (scope.cwd !== expected.cwd ||
        scope.store !== expected.store ||
        scope.project !== expected.project ||
        typeof scope.token !== 'string' ||
        !/^[a-f0-9]{32}$/.test(scope.token)) {
        throw new Error('This draft belongs to a different checkout or Workdesk store.');
    }
    const validToken = scope.token;
    const replacedId = replaces === undefined ? null : basename(replaces, '.md');
    const reservationPath = join(parent, 'reservation.json');
    const receiptPath = join(parent, 'saved.json');
    const publicationPath = join(parent, 'published.json');
    const assertId = id => {
        if (typeof id !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+$/.test(id) ||
            !id.endsWith(`-${validToken.slice(0, 12)}`) ||
            id.length > 95) {
            throw new Error('The draft receipt has an invalid saved plan id.');
        }
    };
    const savedResult = (rawReceipt) => {
        if (!isRecord(rawReceipt)) {
            throw new Error('The draft receipt has an invalid saved plan id.');
        }
        assertId(rawReceipt.id);
        if (rawReceipt.replaces !== replacedId) {
            throw new Error('Retry with the same --replaces option used when the draft was saved.');
        }
        const documentPath = readDocument('plan', expected.project, rawReceipt.id)?.path;
        const documentStats = documentPath === undefined ? undefined : lstatSync(documentPath, { throwIfNoEntry: false });
        const fields = documentPath !== undefined && documentStats?.isFile()
            ? splitFrontMatter(readPrivate(documentPath, false)).fields
            : undefined;
        if (documentPath === undefined || fields?.plan_draft !== validToken || fields?.cwd !== expected.cwd) {
            throw new Error('This draft was already saved, but the saved plan moved or was removed. No new plan was made.');
        }
        const replaced = replacedId === null ? undefined : readDocument('plan', expected.project, replacedId);
        return {
            saved: { problems: [], path: documentPath, project: expected.project, id: rawReceipt.id, replacedPath: replaced?.path },
            digest: typeof rawReceipt.digest === 'string' ? rawReceipt.digest : '',
        };
    };
    const removeDraft = (digest) => {
        const draftStats = lstatSync(path, { throwIfNoEntry: false });
        if (draftStats === undefined || !draftStats.isFile() || !owner(draftStats) || draftStats.nlink !== 1)
            return;
        // A new file placed at the former draft path does not belong to this save.
        if (hash(readPrivate(path, false)) === digest)
            rmSync(path);
    };
    const completed = readJsonIfPresent(receiptPath);
    if (completed !== undefined) {
        const { saved, digest } = savedResult(completed);
        removeDraft(digest);
        return save({ completed: saved });
    }
    const release = takeClaim(parent);
    try {
        // Another process may have completed while we were taking the claim.
        const completedAfterClaim = readJsonIfPresent(receiptPath);
        if (completedAfterClaim !== undefined) {
            const { saved, digest } = savedResult(completedAfterClaim);
            removeDraft(digest);
            return save({ completed: saved });
        }
        const markdown = readPrivate(path);
        const digest = hash(markdown);
        let reservation = readJsonIfPresent(reservationPath);
        const draft = {
            token: validToken,
            markdown,
            reserve(idBase) {
                if (reservation === undefined) {
                    reservation = { id: `${idBase}-${validToken.slice(0, 12)}`, replaces: replacedId, digest };
                    createPrivate(reservationPath, JSON.stringify(reservation));
                }
                const reservationObj = isRecord(reservation) ? reservation : undefined;
                const reservationId = reservationObj?.id;
                assertId(reservationId);
                if (reservationObj === undefined || reservationObj.replaces !== replacedId || reservationObj.digest !== digest) {
                    throw new Error('This save was already started with other draft contents or a different --replaces option. The draft was retained; inspect the saved plan before retrying.');
                }
                return reservationId;
            },
            publish(filePath, content) {
                if (readJsonIfPresent(publicationPath) !== undefined && !existsSync(filePath)) {
                    throw new Error('The draft was published, but the saved plan moved or was removed. No new plan was made.');
                }
                try {
                    createPrivate(filePath, content);
                }
                catch (error) {
                    if (errorCodeOf(error) !== 'EEXIST')
                        throw error;
                    const { fields } = splitFrontMatter(readPrivate(filePath, false));
                    if (fields.plan_draft !== validToken || fields.cwd !== expected.cwd) {
                        throw new Error('The reserved plan path is already occupied by a different document.');
                    }
                }
                if (readJsonIfPresent(publicationPath) === undefined) {
                    const reservationId = isRecord(reservation) ? reservation.id : undefined;
                    if (typeof reservationId !== 'string') {
                        throw new Error('The draft must be reserved before publishing.');
                    }
                    createPrivate(publicationPath, JSON.stringify({ id: reservationId }));
                }
            },
            complete(saved) {
                createPrivate(receiptPath, JSON.stringify({ id: saved.id, replaces: replacedId, digest }));
                removeDraft(digest);
            },
        };
        return save(draft);
    }
    finally {
        release();
    }
};
