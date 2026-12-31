// Ultra-cheap read-only Q&A (`workdesk ask`) over saved Workdesk documents or the codebase.
// Runs in --bare mode with strictly 0 MCPs and read-only tools (Read, Glob, Grep).
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { loadClaudeAuthConfig, runClaudeHeadless, } from './claude-driver.mjs';
import { pickDocumentInteractively } from './doc-picker.mjs';
import { findReferencedDocument, isKind, listDocuments, parseDocument, splitFrontMatter, } from './documents.mjs';
import { resolveProjectName } from './projects.mjs';
import { createLiveRunTracker, formatLiveTickerLine } from './run-ledger.mjs';
import { normalizeModelId, priceUsage } from './spend.mjs';
export const ASK_TOOLS = ['Read', 'Glob', 'Grep'];
const ASK_DEFAULT_KINDS = ['plan', 'handoff', 'doc'];
const DOC_REF_TOKEN_PATTERN = /^#?([a-z][a-z0-9-]*):([A-Za-z0-9._-]+)$/;
const MAX_DOC_PROMPT_CHARS = 24_000;
const ASK_OPTIONS = {
    opus: { type: 'boolean' },
    sonnet: { type: 'boolean' },
    model: { type: 'string' },
    'no-doc': { type: 'boolean' },
    json: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
};
export const ASK_USAGE = `Usage: workdesk ask [#plan:<id> | #handoff:<id> | #doc:<id> ...] [question...]

Ask a read-only question about any saved Workdesk document or the current codebase.
Defaults to Haiku 5.5 in --bare mode with Read, Glob, and Grep (0 MCPs, ~$0.002).

Options:
  --opus          Use Opus 5.5 instead of Haiku 5.5 (effort: medium)
  --sonnet        Use Sonnet 5.5 instead of Haiku 5.5
  --model <id>    Override the exact model ID
  --no-doc        Skip the interactive document picker (plain codebase Q&A)
  --json          Print machine-readable JSON output
  -h, --help      Show this help message
`;
const emptyUsage = () => ({
    input: 0,
    cacheWrite5m: 0,
    cacheWrite1h: 0,
    cacheRead: 0,
    output: 0,
    webSearchRequests: 0,
});
const addUsage = (a, b) => ({
    input: a.input + b.input,
    cacheWrite5m: a.cacheWrite5m + b.cacheWrite5m,
    cacheWrite1h: a.cacheWrite1h + b.cacheWrite1h,
    cacheRead: a.cacheRead + b.cacheRead,
    output: a.output + b.output,
    webSearchRequests: a.webSearchRequests + b.webSearchRequests,
});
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
export const formatModelLabel = (modelId, fallbackFamily) => {
    const norm = normalizeModelId(modelId);
    const match = /^claude-(opus|sonnet|haiku)-(\d+)(?:-(\d+))?$/.exec(norm);
    if (match !== null) {
        const family = match[1].charAt(0).toUpperCase() + match[1].slice(1);
        const version = match[3] !== undefined ? `${match[2]}.${match[3]}` : match[2];
        return `${family} ${version}`;
    }
    const familyLabel = fallbackFamily.charAt(0).toUpperCase() + fallbackFamily.slice(1);
    return `${familyLabel} 5.5`;
};
const inferFamilyFromModelOverride = (modelOverride) => {
    const trimmed = modelOverride?.trim();
    if (!trimmed)
        return undefined;
    if (/opus/i.test(trimmed))
        return 'opus';
    if (/sonnet/i.test(trimmed))
        return 'sonnet';
    if (/haiku/i.test(trimmed))
        return 'haiku';
    return undefined;
};
const expandPathInput = (raw, cwd) => {
    const expanded = raw.startsWith('~/') ? join(homedir(), raw.slice(2)) : raw;
    return isAbsolute(expanded) ? resolve(expanded) : resolve(cwd, expanded);
};
const isExistingMarkdownFile = (token, cwd) => {
    if (!token.toLowerCase().endsWith('.md'))
        return false;
    const candidate = expandPathInput(token, cwd);
    if (!existsSync(candidate))
        return false;
    try {
        return lstatSync(candidate).isFile();
    }
    catch {
        return false;
    }
};
export const parseAskPositionals = (positionals, cwd = process.cwd()) => {
    const docs = [];
    let idx = 0;
    while (idx < positionals.length) {
        const token = positionals[idx];
        const refMatch = DOC_REF_TOKEN_PATTERN.exec(token);
        if ((refMatch !== null && isKind(refMatch[1])) || isExistingMarkdownFile(token, cwd)) {
            docs.push(token);
            idx += 1;
            continue;
        }
        break;
    }
    return {
        docs,
        question: positionals.slice(idx).join(' ').trim(),
    };
};
const realpathSafe = (targetPath) => {
    try {
        return realpathSync(targetPath);
    }
    catch {
        return targetPath;
    }
};
export const resolveAskDocument = (token, cwd = process.cwd()) => {
    const refMatch = DOC_REF_TOKEN_PATTERN.exec(token.trim());
    if (refMatch !== null) {
        const [, kind, id] = refMatch;
        if (!isKind(kind)) {
            throw new Error(`Unknown Workdesk document kind: ${kind}`);
        }
        const project = resolveProjectName(cwd);
        const exact = findReferencedDocument(kind, project, id) ??
            listDocuments({ kind }).find(doc => doc.id === id);
        let resolved = exact;
        if (resolved === undefined) {
            const partial = listDocuments({ kind }).filter(doc => doc.id.includes(id));
            if (partial.length === 1) {
                resolved = partial[0];
            }
            else if (partial.length > 1) {
                throw new Error(`#${kind}:${id} matches ${partial.length} documents. Give more of the id:\n${partial.map(d => `  #${d.kind}:${d.id}`).join('\n')}`);
            }
        }
        if (resolved === undefined) {
            throw new Error(`Document not found: #${kind}:${id}`);
        }
        return {
            ref: `#${resolved.kind}:${resolved.id}`,
            kind: resolved.kind,
            id: resolved.id,
            title: resolved.title,
            path: resolved.path,
            content: readFileSync(resolved.path, 'utf8'),
        };
    }
    const candidate = expandPathInput(token, cwd);
    if (!existsSync(candidate) || !lstatSync(candidate).isFile()) {
        throw new Error(`Document file not found: ${token}`);
    }
    const realCandidate = realpathSafe(candidate);
    const saved = listDocuments().find(doc => doc.path === candidate || doc.path === realCandidate);
    const content = readFileSync(candidate, 'utf8');
    const parsedTitle = parseDocument(splitFrontMatter(content.replace(/\r/g, '')).body).title;
    const title = saved?.title || parsedTitle || basename(candidate, '.md');
    return {
        ref: saved ? `#${saved.kind}:${saved.id}` : candidate,
        ...(saved ? { kind: saved.kind, id: saved.id } : {}),
        title,
        path: candidate,
        content,
    };
};
const buildAskSystemPrompt = (hasDocs) => [
    'You are a fast, read-only codebase and Workdesk Q&A assistant.',
    'Give concise, scannable, factual answers.',
    'Verify claims against the repository using Read, Glob, and Grep before answering.',
    'Cite exact `file:line` paths (and symbol names) for code details you report.',
    hasDocs
        ? 'Pre-loaded Workdesk document(s) are included in the user prompt. Reference them directly and distinguish documented intent from verified code state.'
        : 'No Workdesk document was provided; answer directly from the codebase.',
    'Never modify files or claim to have run commands or tests.',
].join('\n');
const buildAskUserPrompt = (question, docs) => {
    if (docs.length === 0) {
        return `Question:\n${question}`;
    }
    const sections = docs.map(doc => {
        const trimmed = doc.content.length > MAX_DOC_PROMPT_CHARS
            ? `${doc.content.slice(0, MAX_DOC_PROMPT_CHARS)}\n\n[Truncated at ${MAX_DOC_PROMPT_CHARS} chars; full file at ${doc.path}]`
            : doc.content;
        return `### Referenced Workdesk Document: ${doc.ref} — ${doc.title}\nPath: ${doc.path}\n\n${trimmed}`;
    });
    return `${sections.join('\n\n---\n\n')}\n\n---\n\nQuestion:\n${question}`;
};
const readLineFromStdin = async (prompt, write) => {
    write(prompt);
    return await new Promise(resolveLine => {
        const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
        let settled = false;
        rl.once('line', line => {
            settled = true;
            rl.close();
            resolveLine(line);
        });
        rl.once('close', () => {
            if (!settled) {
                settled = true;
                resolveLine('');
            }
        });
    });
};
export const formatAskCostFooter = (options) => {
    const toolCount = options.toolCount ?? ASK_TOOLS.length;
    const mcpCount = options.mcpCount ?? 0;
    return `${options.modelLabel} · ${toolCount} tools · ${mcpCount} MCP · turns=${options.turns} · $${options.totalUsd.toFixed(4)}`;
};
export const runAsk = async (options = {}) => {
    const cwd = options.cwd ?? process.cwd();
    const write = options.write ?? ((text) => process.stdout.write(text));
    const hasCustomReadLine = typeof options.readLine === 'function';
    const isInteractive = options.isTTY ?? (hasCustomReadLine ? true : Boolean(process.stdin.isTTY));
    const modelFamily = options.modelFamily ?? inferFamilyFromModelOverride(options.modelOverride) ?? 'haiku';
    const resolvedDocs = [];
    const seenPaths = new Set();
    const addLoadedDoc = (doc) => {
        const canonical = realpathSafe(doc.path);
        if (!seenPaths.has(canonical)) {
            seenPaths.add(canonical);
            resolvedDocs.push(doc);
        }
    };
    for (const token of options.docs ?? []) {
        addLoadedDoc(resolveAskDocument(token, cwd));
    }
    if (resolvedDocs.length === 0 && !options.noDoc && isInteractive) {
        const picked = await pickDocumentInteractively({
            title: 'Pick a Workdesk document to ask about:',
            kinds: [...ASK_DEFAULT_KINDS],
            cwd,
            allowNone: true,
            isTTY: options.isTTY,
            readLine: options.readLine,
            write,
        });
        if (picked.status === 'cancelled') {
            return {
                status: 'cancelled',
                exitCode: 0,
                answer: '',
                footer: '',
                modelLabel: formatModelLabel(options.modelOverride, modelFamily),
                modelFamily,
                requestedModel: null,
                responseModel: null,
                docs: [],
                turns: 0,
                usage: emptyUsage(),
                totalUsd: 0,
                durationMs: 0,
            };
        }
        if (picked.status === 'picked') {
            addLoadedDoc(resolveAskDocument(picked.candidate.ref, cwd));
        }
    }
    let question = (options.question ?? '').trim();
    if (question === '') {
        if (!isInteractive) {
            throw new Error('Missing question. Pass a question on the command line or run in an interactive TTY.');
        }
        const readLineFn = options.readLine ?? ((prompt) => readLineFromStdin(prompt, write));
        question = (await readLineFn('Question: ')).trim();
        if (question === '') {
            return {
                status: 'cancelled',
                exitCode: 0,
                answer: '',
                footer: '',
                modelLabel: formatModelLabel(options.modelOverride, modelFamily),
                modelFamily,
                requestedModel: null,
                responseModel: null,
                docs: resolvedDocs.map(({ ref, kind, id, title, path }) => ({ ref, kind, id, title, path })),
                turns: 0,
                usage: emptyUsage(),
                totalUsd: 0,
                durationMs: 0,
            };
        }
    }
    const env = options.env ?? process.env;
    const authConfig = options.authConfig ?? loadClaudeAuthConfig(cwd, env);
    const runner = options.claudeRunner ?? runClaudeHeadless;
    const writeTicker = options.writeTicker ?? ((text) => process.stderr.write(text));
    const effort = modelFamily === 'opus' ? 'medium' : 'low';
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const runId = options.runId ??
        `ask-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}-${randomBytes(3).toString('hex')}`;
    const tracker = createLiveRunTracker({
        runId,
        graphName: 'ask',
        title: question,
        docId: resolvedDocs[0]?.id ?? null,
        planPath: resolvedDocs[0]?.path ?? null,
        maxRunUsd: null,
        env,
        enabled: options.trackRun !== false,
    });
    tracker.startNode('ASK', authConfig.modelByFamily[modelFamily]);
    let res;
    let answerText = '';
    let totalTurns = 0;
    let totalUsd = 0;
    let totalUsage = emptyUsage();
    let totalDurationMs = 0;
    try {
        const askSystemPrompt = buildAskSystemPrompt(resolvedDocs.length > 0);
        res = await runner({
            prompt: buildAskUserPrompt(question, resolvedDocs),
            cwd,
            authConfig,
            modelFamily,
            modelOverride: options.modelOverride,
            isolation: 'bare',
            tools: [...ASK_TOOLS],
            allowedTools: [...ASK_TOOLS],
            permissionMode: 'default',
            maxTurns: 10,
            effort,
            systemPrompt: askSystemPrompt,
            keepWarm: true,
            persistSession: true,
            pricer: spendPricer,
            onEvent: (evt) => {
                tracker.recordLiveEvent('ASK', evt);
                if (!options.json) {
                    const line = formatLiveTickerLine('ASK', evt);
                    if (line !== null)
                        writeTicker(`${line}\n`);
                }
            },
        });
        totalTurns = res.turns.length;
        totalUsd = res.totalUsd;
        totalUsage = res.usage;
        totalDurationMs = res.durationMs;
        answerText = res.text;
        if (res.isTurnCapExhausted && answerText.trim() === '' && res.sessionId) {
            const finalizeRes = await runner({
                prompt: 'Turn cap reached. Do not call any tools. Answer the question concisely using what you already read.',
                cwd,
                authConfig,
                modelFamily,
                modelOverride: options.modelOverride,
                isolation: 'bare',
                tools: [],
                allowedTools: [],
                permissionMode: 'default',
                maxTurns: 1,
                effort,
                systemPrompt: askSystemPrompt,
                resumeSessionId: res.sessionId,
                persistSession: false,
                pricer: spendPricer,
                priorRunUsd: totalUsd,
            });
            totalTurns += finalizeRes.turns.length;
            totalUsd += finalizeRes.totalUsd;
            totalUsage = addUsage(totalUsage, finalizeRes.usage);
            totalDurationMs += finalizeRes.durationMs;
            answerText = finalizeRes.text;
            if (finalizeRes.isError && answerText.trim() === '') {
                const detail = (finalizeRes.errorText || finalizeRes.subtype || `exit ${finalizeRes.exitCode ?? 'unknown'}`).trim();
                throw new Error(`Ask failed: ${detail}`);
            }
        }
        else if (res.isError && answerText.trim() === '') {
            const detail = (res.errorText || res.subtype || `exit ${res.exitCode ?? 'unknown'}`).trim();
            throw new Error(`Ask failed: ${detail}`);
        }
    }
    catch (error) {
        tracker.finish('failed', error instanceof Error ? error.message : String(error));
        throw error;
    }
    tracker.finish('completed');
    const answer = answerText.trim();
    const modelLabel = formatModelLabel(res.responseModel ?? res.requestedModel, modelFamily);
    const turns = totalTurns;
    const footer = formatAskCostFooter({
        modelLabel,
        toolCount: ASK_TOOLS.length,
        mcpCount: res.initMcpServers.length,
        turns,
        totalUsd,
    });
    const docSummaries = resolvedDocs.map(({ ref, kind, id, title, path }) => ({
        ref,
        ...(kind === undefined ? {} : { kind }),
        ...(id === undefined ? {} : { id }),
        title,
        path,
    }));
    if (options.json) {
        write(`${JSON.stringify({
            status: 'completed',
            answer,
            footer,
            model: modelLabel,
            modelFamily,
            requestedModel: res.requestedModel,
            responseModel: res.responseModel,
            docs: docSummaries,
            turns,
            usage: totalUsage,
            totalUsd,
            durationMs: totalDurationMs,
        }, null, 2)}\n`);
    }
    else {
        write(`${answer}\n\n${footer}\n`);
    }
    return {
        status: 'completed',
        exitCode: 0,
        answer,
        footer,
        modelLabel,
        modelFamily,
        requestedModel: res.requestedModel,
        responseModel: res.responseModel,
        docs: docSummaries,
        turns,
        usage: totalUsage,
        totalUsd,
        durationMs: totalDurationMs,
    };
};
export const askCommand = async (...args) => {
    let values;
    let positionals;
    try {
        ;
        ({ values, positionals } = parseArgs({
            args,
            options: ASK_OPTIONS,
            allowPositionals: true,
        }));
    }
    catch (error) {
        process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n${ASK_USAGE}`);
        process.exitCode = 2;
        return;
    }
    if (values.help) {
        process.stdout.write(ASK_USAGE);
        return;
    }
    if (values.opus && values.sonnet) {
        process.stderr.write(`Cannot combine --opus and --sonnet.\n${ASK_USAGE}`);
        process.exitCode = 2;
        return;
    }
    const modelFamily = values.opus
        ? 'opus'
        : values.sonnet
            ? 'sonnet'
            : undefined;
    const cwd = process.cwd();
    const { docs, question } = parseAskPositionals(positionals, cwd);
    if (question === '' && !process.stdin.isTTY) {
        process.stderr.write(`Missing question.\n${ASK_USAGE}`);
        process.exitCode = 2;
        return;
    }
    try {
        const result = await runAsk({
            question,
            docs,
            noDoc: values['no-doc'] === true,
            modelFamily,
            modelOverride: values.model,
            json: values.json === true,
            cwd,
        });
        process.exitCode = result.exitCode;
    }
    catch (error) {
        process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
        process.exitCode = 1;
    }
};
