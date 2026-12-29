import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describeMoment, readDocument, tasksOf, withoutTaskMarks, withoutTaskNumber, workdeskRootDir } from './documents.mjs';
const LOG_FOLDER_NAME = '.changes';
const EMPHASIS_MARKS_PATTERN = /\*\*|`/g;
export const changesFolderDir = () => join(workdeskRootDir(), LOG_FOLDER_NAME);
const logFileOf = ({ kind, project, id }) => join(workdeskRootDir(), LOG_FOLDER_NAME, kind, project, `${id}.json`);
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isValidLog = (log) => isRecord(log) &&
    isRecord(log.seen) &&
    typeof log.seen.title === 'string' &&
    typeof log.seen.isArchived === 'boolean' &&
    Array.isArray(log.seen.sections) &&
    log.seen.sections.every(section => isRecord(section) && typeof section.name === 'string' && typeof section.body === 'string') &&
    Array.isArray(log.entries) &&
    log.entries.every(entry => isRecord(entry) &&
        typeof entry.at === 'string' &&
        Array.isArray(entry.changes) &&
        entry.changes.every(change => typeof change === 'string'));
const quarantineCorruptLog = (logFile) => {
    try {
        if (existsSync(logFile)) {
            renameSync(logFile, `${logFile}.corrupt.${Date.now()}`);
        }
    }
    catch {
        return;
    }
};
const readLog = (logFile) => {
    if (!existsSync(logFile)) {
        return undefined;
    }
    try {
        const parsed = JSON.parse(readFileSync(logFile, 'utf8'));
        if (isValidLog(parsed)) {
            return { seen: parsed.seen, entries: parsed.entries };
        }
    }
    catch {
        // Fall through to quarantine.
    }
    quarantineCorruptLog(logFile);
    return undefined;
};
const writeLog = (logFile, log) => {
    const unfinishedFile = `${logFile}.${process.pid}.${randomUUID()}`;
    try {
        mkdirSync(dirname(logFile), { recursive: true });
        writeFileSync(unfinishedFile, JSON.stringify(log));
        renameSync(unfinishedFile, logFile);
    }
    catch {
        try {
            rmSync(unfinishedFile, { force: true });
        }
        catch {
            // Best-effort cleanup.
        }
        return;
    }
};
export const moveChanges = ({ kind, id, oldProject, project }) => {
    const oldLogFile = logFileOf({ kind, id, project: oldProject });
    const logFile = logFileOf({ kind, id, project });
    if (!existsSync(oldLogFile) || existsSync(logFile)) {
        return;
    }
    try {
        mkdirSync(dirname(logFile), { recursive: true });
        renameSync(oldLogFile, logFile);
        rmdirSync(dirname(oldLogFile));
    }
    catch {
        return;
    }
};
const seenOf = ({ title, isArchived, sections }) => ({
    title,
    isArchived,
    sections: sections.map(({ name, body }) => ({ name, body })),
});
/** Takes a document as it is now for what was last seen, when a change is only a path to a file that moved. */
export const adoptChanges = ({ kind, project, id }) => {
    const document = readDocument(kind, project, id);
    if (document === undefined) {
        return;
    }
    const log = readLog(logFileOf(document));
    if (log !== undefined) {
        writeLog(logFileOf(document), { seen: seenOf(document), entries: log.entries });
    }
};
// A name that is taken out of a document must not live on in what the log says about it.
export const rewriteChanges = (document, rewrite) => {
    const logFile = logFileOf(document);
    const log = readLog(logFile);
    if (log === undefined) {
        return false;
    }
    const seenTitle = rewrite(log.seen.title);
    const entries = log.entries.map(entry => ({ ...entry, changes: entry.changes.map(rewrite) }));
    const isChanged = seenTitle !== log.seen.title ||
        entries.some((entry, entryIndex) => entry.changes.some((change, changeIndex) => change !== log.entries[entryIndex].changes[changeIndex]));
    if (!isChanged) {
        return false;
    }
    writeLog(logFile, {
        seen: { ...log.seen, title: seenTitle },
        entries,
    });
    return true;
};
const marksByTask = (body) => {
    const marks = new Map();
    for (const { text, isDone } of tasksOf(body)) {
        const key = withoutTaskNumber(text);
        marks.set(key, [...(marks.get(key) ?? []), { text, isDone }]);
    }
    return marks;
};
const describeTicks = (bodyBefore, bodyNow) => {
    const marksBefore = marksByTask(bodyBefore);
    return [...marksByTask(bodyNow)].flatMap(([key, marks]) => marks.flatMap(({ text, isDone }, position) => {
        const wasDone = marksBefore.get(key)?.[position]?.isDone;
        return wasDone === undefined || wasDone === isDone
            ? []
            : [`${isDone ? 'Ticked' : 'Unticked'}: ${text.replace(EMPHASIS_MARKS_PATTERN, '')}`];
    }));
};
const describeSectionChanges = (sectionsBefore, sectionsNow) => {
    const bodiesBefore = new Map(sectionsBefore.map(({ name, body }) => [name, body]));
    const namesNow = new Set(sectionsNow.map(({ name }) => name));
    return [
        ...sectionsBefore.filter(({ name }) => !namesNow.has(name)).map(({ name }) => `Removed ${name}`),
        ...sectionsNow.flatMap(({ name, body }) => {
            const bodyBefore = bodiesBefore.get(name);
            if (bodyBefore === undefined) {
                return [`Added ${name}`];
            }
            return [
                ...(withoutTaskMarks(bodyBefore) === withoutTaskMarks(body) ? [] : [`Edited ${name}`]),
                ...describeTicks(bodyBefore, body),
            ];
        }),
    ];
};
const describeChanges = (before, now) => [
    ...(before.title === now.title ? [] : [`Renamed from: ${before.title}`]),
    ...(before.isArchived === now.isArchived ? [] : [now.isArchived ? 'Archived' : 'Restored']),
    ...describeSectionChanges(before.sections, now.sections),
];
const lastEditedAt = (path) => describeMoment(statSync(path).mtime).createdAt;
export const readChanges = (document) => readLog(logFileOf(document))?.entries ?? [];
const folderProjectOf = (location) => isRecord(location) && typeof location.folderProject === 'string' ? location.folderProject : undefined;
export const recordChanges = (document) => {
    try {
        if (document === undefined) {
            return [];
        }
        const { kind, project, id, path, location, fields } = document;
        const logFile = logFileOf(document);
        const folderProject = folderProjectOf(location);
        // The log of a document in the folder of another project was kept under that project.
        if (!existsSync(logFile) && folderProject !== undefined && folderProject !== project) {
            moveChanges({ kind, id, oldProject: folderProject, project });
        }
        const log = readLog(logFile);
        const seen = seenOf(document);
        const changes = log === undefined ? ['Saved'] : describeChanges(log.seen, seen);
        if (changes.length === 0) {
            return log?.entries ?? [];
        }
        const at = log === undefined && fields.created !== undefined ? fields.created : lastEditedAt(path);
        const entries = [...(log?.entries ?? []), { at, changes }];
        writeLog(logFile, { seen, entries });
        return entries;
    }
    catch {
        return [];
    }
};
