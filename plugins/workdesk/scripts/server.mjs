import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { describeBuildLessons, describeDocument, describeIndex, describeRun, describeRuns, isValidRunId, pageAddressOf, searchDocuments, } from './api.mjs';
import { recordChanges } from './changes.mjs';
import { IMAGE_CONTENT_TYPES, allKinds, findSavedImage, readDocument, revisionOf, setArchived, setTaskDone, } from './documents.mjs';
import { parkThought } from './park.mjs';
import { abortRunById } from './run-ledger.mjs';
import { summarizeSpend } from './spend.mjs';
export const APP_NAME = 'workdesk';
export const HOST = '127.0.0.1';
export const DEFAULT_PORT = 4747;
const INLINE_SCRIPT_PATTERN = /<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g;
const WEB_FILE_NAME_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const MAX_CHANGE_BODY_BYTES = 1024;
const MAX_PARK_TEXT_LENGTH = 500;
const SAFE_PROJECT_PATTERN = /^[A-Za-z0-9._ -]{1,100}$/;
const WHOLE_NUMBER_PATTERN = /^\d+$/;
const CONTENT_SECURITY_POLICY = "default-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const SECURITY_HEADERS = {
    'Content-Security-Policy': CONTENT_SECURITY_POLICY,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
};
const HTML = 'text/html; charset=utf-8';
const PLAIN_TEXT = 'text/plain; charset=utf-8';
const JSON_TYPE = 'application/json; charset=utf-8';
export const WEB_FILE_CONTENT_TYPES = {
    '.css': 'text/css; charset=utf-8',
    '.html': HTML,
    '.js': 'text/javascript; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.txt': PLAIN_TEXT,
    '.woff2': 'font/woff2',
};
export const baseUrlOf = (port) => `http://${HOST}:${port}`;
const send = (request, response, status, contentType, body, extraHeaders = {}) => {
    response.writeHead(status, { 'Content-Type': contentType, ...SECURITY_HEADERS, ...extraHeaders });
    response.end(request.method === 'HEAD' ? undefined : body);
};
const parseAddress = (requestUrl, port) => {
    if (requestUrl === undefined) {
        return undefined;
    }
    try {
        const { pathname, searchParams } = new URL(requestUrl, baseUrlOf(port));
        return { pathname, searchParams, segments: pathname.split('/').slice(1).map(decodeURIComponent) };
    }
    catch {
        return undefined;
    }
};
const hashOfScript = (script) => `'sha256-${createHash('sha256').update(script).digest('base64')}'`;
const webPage = (webDir, name, status = 200) => {
    const body = readFileSync(join(webDir, name), 'utf8');
    const scriptHashes = [...body.matchAll(INLINE_SCRIPT_PATTERN)].map(([, script]) => hashOfScript(script));
    return {
        status,
        contentType: HTML,
        body,
        headers: { 'Content-Security-Policy': [CONTENT_SECURITY_POLICY, `script-src ${["'self'", ...scriptHashes].join(' ')}`].join('; ') },
    };
};
const webFileOf = (webDir, segments) => {
    const path = join(webDir, ...segments);
    const extension = extname(path);
    const isWebFile = segments.every(segment => WEB_FILE_NAME_PATTERN.test(segment)) &&
        Object.hasOwn(WEB_FILE_CONTENT_TYPES, extension) &&
        statSync(path, { throwIfNoEntry: false })?.isFile() === true;
    if (!isWebFile) {
        return undefined;
    }
    return extension === '.html'
        ? webPage(webDir, join(...segments))
        : { status: 200, contentType: WEB_FILE_CONTENT_TYPES[extension], body: readFileSync(path) };
};
const asJson = (status, data) => ({
    status,
    contentType: JSON_TYPE,
    body: JSON.stringify(data),
});
const notFound = (webDir, area) => area === 'api' ? asJson(404, { error: 'Nothing is saved at this address.' }) : webPage(webDir, '404.html', 404);
const redirectTo = (address) => ({
    status: 302,
    contentType: PLAIN_TEXT,
    body: '',
    headers: { Location: address },
});
const routeRead = ({ webDir, version }, { pathname, searchParams, segments }, method = 'GET') => {
    const [area, ...rest] = segments;
    if (pathname === '/') {
        return webPage(webDir, 'index.html');
    }
    if (pathname === '/runs') {
        return webPage(webDir, 'runs.html');
    }
    if (pathname === '/doc') {
        const [kind, project, id] = ['kind', 'project', 'id'].map(name => searchParams.get(name));
        if (method === 'HEAD' && !searchParams.has('kind') && !searchParams.has('project') && !searchParams.has('id')) {
            return webPage(webDir, 'doc.html');
        }
        return kind && project && id && readDocument(kind, project, id) !== undefined ? webPage(webDir, 'doc.html') : undefined;
    }
    if (pathname === '/health') {
        return asJson(200, { app: APP_NAME, version, pid: process.pid });
    }
    if (area === 'doc' && rest.length === 3) {
        const [kind, project, id] = rest;
        return readDocument(kind, project, id) === undefined ? undefined : redirectTo(pageAddressOf(kind, project, id));
    }
    if (area === 'api' && pathname === '/api/index') {
        return asJson(200, describeIndex());
    }
    if (area === 'api' && pathname === '/api/search') {
        return asJson(200, searchDocuments(searchParams.get('q') ?? '', { includeArchived: searchParams.get('archived') === 'true' }));
    }
    if (area === 'api' && pathname === '/api/build-lessons') {
        const project = searchParams.get('project') ?? undefined;
        if (project !== undefined && project !== '' && (!SAFE_PROJECT_PATTERN.test(project) || project === '.' || project === '..')) {
            return asJson(400, { error: 'Invalid project name.' });
        }
        return asJson(200, describeBuildLessons(project || undefined));
    }
    if (area === 'api' && pathname === '/api/runs') {
        const docId = searchParams.get('docId') ?? undefined;
        if (docId !== undefined && docId !== '' && !isValidRunId(docId)) {
            return asJson(400, { error: 'Invalid document id.' });
        }
        return asJson(200, describeRuns(docId || undefined));
    }
    if (area === 'api' && rest[0] === 'runs' && rest.length === 2) {
        const runId = rest[1];
        if (!isValidRunId(runId)) {
            return asJson(400, { error: 'Invalid run id.' });
        }
        const run = describeRun(runId);
        return run === undefined ? undefined : asJson(200, run);
    }
    if (area === 'api' && pathname === '/api/spend') {
        const rawDays = searchParams.get('days');
        const parsedDays = rawDays === null || rawDays === '' ? 7 : Number(rawDays);
        const days = Number.isFinite(parsedDays) && parsedDays > 0 ? parsedDays : 7;
        const project = searchParams.get('project') ?? undefined;
        return asJson(200, summarizeSpend({ days, project, includeCalendarWeek: days === 7 }));
    }
    if (area === 'api' && rest[0] === 'doc' && rest.length === 4) {
        const document = readDocument(rest[1], rest[2], rest[3]);
        return document === undefined ? undefined : asJson(200, describeDocument(document));
    }
    if (area === 'api' && rest[0] === 'doc' && rest[4] === 'images' && rest.length === 6) {
        const document = readDocument(rest[1], rest[2], rest[3]);
        const imagePath = document === undefined ? undefined : findSavedImage(document, rest[5]);
        return imagePath === undefined
            ? undefined
            : { status: 200, contentType: IMAGE_CONTENT_TYPES[extname(imagePath).toLowerCase()], body: readFileSync(imagePath) };
    }
    return webFileOf(webDir, segments);
};
const findChange = (segments) => {
    const [area, doc, kind, project, id, part, sectionNumber, tasksWord, taskNumber] = segments;
    if (area !== 'api' || doc !== 'doc') {
        return undefined;
    }
    if (segments.length === 6 && part === 'archived') {
        return {
            document: [kind, project, id],
            field: 'isArchived',
            whenMissing: 'Nothing is saved at this address.',
            apply: isArchived => setArchived(kind, project, id, isArchived),
        };
    }
    if (segments.length === 9 && part === 'sections' && tasksWord === 'tasks') {
        return {
            document: [kind, project, id],
            field: 'isDone',
            whenMissing: 'There is no box to tick at this address.',
            validate: before => {
                if (!WHOLE_NUMBER_PATTERN.test(sectionNumber)) {
                    return undefined;
                }
                const targetSection = before.sections[Number(sectionNumber)];
                if (targetSection === undefined) {
                    return undefined;
                }
                const sectionLayout = allKinds()[before.kind]?.sections?.find(section => section.name === targetSection.name);
                return sectionLayout?.isChecklist === true ? undefined : `Section "## ${targetSection.name}" is not a checklist.`;
            },
            apply: isDone => WHOLE_NUMBER_PATTERN.test(sectionNumber) && WHOLE_NUMBER_PATTERN.test(taskNumber)
                ? setTaskDone(kind, project, id, {
                    sectionNumber: Number(sectionNumber),
                    taskNumber: Number(taskNumber),
                    isDone,
                })
                : undefined,
        };
    }
    return undefined;
};
const readBody = (request) => new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_CHANGE_BODY_BYTES) {
            reject(new Error('too large'));
            request.destroy();
        }
        else {
            chunks.push(chunk);
        }
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
});
const parseChange = (text, field) => {
    try {
        const parsed = JSON.parse(text);
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return { error: `Send {"${field}": true} or {"${field}": false}.` };
        }
        const record = parsed;
        if (typeof record[field] !== 'boolean') {
            return { error: `Send {"${field}": true} or {"${field}": false}.` };
        }
        if (record.revision !== undefined && typeof record.revision !== 'string') {
            return { error: 'revision must be a string.' };
        }
        return { isOn: record[field], revision: record.revision };
    }
    catch {
        return { error: `Send {"${field}": true} or {"${field}": false}.` };
    }
};
const routeChange = async (request, { document, field, whenMissing, validate, apply }) => {
    if (request.headers.origin !== `http://${request.headers.host}`) {
        return asJson(403, { error: 'A document can be changed only from the Workdesk page.' });
    }
    if (!/^application\/json(;|$)/.test(request.headers['content-type'] ?? '')) {
        return asJson(415, { error: 'Send the change as JSON.' });
    }
    if (Number(request.headers['content-length'] ?? 0) > MAX_CHANGE_BODY_BYTES) {
        return asJson(413, { error: 'The change is too large.' });
    }
    let body;
    try {
        body = await readBody(request);
    }
    catch {
        return asJson(413, { error: 'The change is too large.' });
    }
    const parsed = parseChange(body, field);
    if (parsed.error !== undefined) {
        return asJson(400, { error: parsed.error });
    }
    const { isOn, revision } = parsed;
    const before = readDocument(...document);
    if (before !== undefined && revision !== undefined && revisionOf(before.path) !== revision) {
        return asJson(409, {
            error: 'This document changed since you opened it. Reloading it now — tick that item again.',
        });
    }
    if (before !== undefined) {
        const validationError = validate?.(before);
        if (validationError !== undefined) {
            return asJson(400, { error: validationError });
        }
        recordChanges(before);
    }
    const changed = apply(isOn);
    return changed === undefined
        ? asJson(404, { error: whenMissing })
        : asJson(200, describeDocument(changed));
};
const routePark = async (request) => {
    if (request.headers.origin !== `http://${request.headers.host}`) {
        return asJson(403, { error: 'A document can be changed only from the Workdesk page.' });
    }
    if (!/^application\/json(;|$)/.test(request.headers['content-type'] ?? '')) {
        return asJson(415, { error: 'Send the change as JSON.' });
    }
    if (Number(request.headers['content-length'] ?? 0) > MAX_CHANGE_BODY_BYTES) {
        return asJson(413, { error: 'The change is too large.' });
    }
    let body;
    try {
        body = await readBody(request);
    }
    catch {
        return asJson(413, { error: 'The change is too large.' });
    }
    let parsed;
    try {
        const raw = JSON.parse(body);
        parsed = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : undefined;
    }
    catch {
        return asJson(400, { error: 'Send {"text": "..."} with 1 to 500 characters.' });
    }
    const text = typeof parsed?.text === 'string' ? parsed.text.replace(/\s+/g, ' ').trim() : '';
    if (text.length === 0 || text.length > MAX_PARK_TEXT_LENGTH) {
        return asJson(400, { error: `Send {"text": "..."} with 1 to ${MAX_PARK_TEXT_LENGTH} characters.` });
    }
    let project;
    if (parsed?.project !== undefined && parsed.project !== null && parsed.project !== '') {
        const trimmedProject = typeof parsed.project === 'string' ? parsed.project.replace(/\s+/g, ' ').trim() : '';
        if (!SAFE_PROJECT_PATTERN.test(trimmedProject) || trimmedProject === '.' || trimmedProject === '..') {
            return asJson(400, { error: 'Invalid project name.' });
        }
        project = trimmedProject;
    }
    const parked = parkThought(text, { project });
    return asJson(200, {
        kind: parked.kind,
        project: parked.project,
        id: parked.id,
        path: parked.path,
        item: parked.item,
    });
};
const routeStopRun = (request, runId) => {
    if (request.headers.origin !== `http://${request.headers.host}`) {
        return asJson(403, { error: 'A run can be stopped only from the Workdesk page.' });
    }
    if (!isValidRunId(runId)) {
        return asJson(400, { error: 'Invalid run id.' });
    }
    const outcome = abortRunById(runId);
    if (!outcome.found || outcome.run === undefined) {
        return asJson(404, { error: 'Run not found.' });
    }
    return asJson(200, {
        stopped: true,
        signaled: outcome.signaled,
        run: outcome.run,
    });
};
export const startServer = (config) => {
    const answerRequest = async (request, response) => {
        const port = request.socket.localPort ?? config.port;
        if (![`${HOST}:${port}`, `localhost:${port}`].includes(request.headers.host ?? '')) {
            return send(request, response, 403, PLAIN_TEXT, 'This web app answers only on this computer.\n');
        }
        try {
            const address = parseAddress(request.url, port);
            const change = address === undefined ? undefined : findChange(address.segments);
            const isReading = request.method === 'GET' || request.method === 'HEAD';
            if (request.method === 'PUT' && change !== undefined) {
                const answer = await routeChange(request, change);
                return send(request, response, answer.status, answer.contentType, answer.body, answer.headers);
            }
            if (request.method === 'POST' && address?.pathname === '/api/park') {
                const answer = await routePark(request);
                return send(request, response, answer.status, answer.contentType, answer.body, answer.headers);
            }
            if (request.method === 'POST' &&
                address !== undefined &&
                address.segments.length === 4 &&
                address.segments[0] === 'api' &&
                address.segments[1] === 'runs' &&
                address.segments[3] === 'stop') {
                const answer = routeStopRun(request, address.segments[2]);
                return send(request, response, answer.status, answer.contentType, answer.body, answer.headers);
            }
            if (!isReading) {
                return send(request, response, 405, PLAIN_TEXT, 'This address can only be read.\n', { Allow: 'GET, HEAD' });
            }
            const answer = (address === undefined ? undefined : routeRead(config, address, request.method)) ?? notFound(config.webDir, address?.segments[0]);
            return send(request, response, answer.status, answer.contentType, answer.body, answer.headers);
        }
        catch (failure) {
            const message = failure instanceof Error ? failure.message : String(failure);
            return send(request, response, 500, PLAIN_TEXT, `The page could not be drawn: ${message}\n`);
        }
    };
    const server = createServer((req, res) => {
        void answerRequest(req, res);
    });
    server.on('error', (failure) => {
        config.onFatalError(1, failure.code === 'EADDRINUSE'
            ? `Port ${config.port} is already in use. Set WORKDESK_PORT to a free port and try again.\n`
            : `The web app could not start: ${failure.message}\n`);
    });
    server.listen(config.port, HOST, () => {
        const address = server.address();
        const port = typeof address === 'object' && address !== null ? address.port : config.port;
        process.stdout.write(`Workdesk: ${baseUrlOf(port)}/\n`);
    });
};
