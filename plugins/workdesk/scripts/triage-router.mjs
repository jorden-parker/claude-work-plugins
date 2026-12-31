// Front-door task classifier (`workdesk start`) for Agent Graph Phase 2.
// Applies 0-token deterministic pre-rules for #plan: and fully Haiku-ready
// #handoff: targets before falling back to a bare 0-tool Haiku classifier
// with asymmetric safety bias and 1-key confirmation.
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { extractFencedWorkdeskResult, installAgentInterruptGuard, loadClaudeAuthConfig, runClaudeHeadless, } from './claude-driver.mjs';
import { findReferencedDocument, isActive, isPlanCommand, listDocuments, } from './documents.mjs';
import { pickDocumentInteractively } from './doc-picker.mjs';
import { resolveProjectName } from './projects.mjs';
import { hydrateShortcutContext, normalizeTicketCliArgs, pickShortcutStoryInteractively, } from './shortcut.mjs';
import { priceUsage } from './spend.mjs';
export const ROUTE_TABLE = {
    build_graph: {
        route: 'build_graph',
        key: null,
        label: 'Build Graph',
        estimatedUsd: '~$0.15–$0.35',
        summary: 'Run an existing saved plan through Stage 2 Build Graph.',
    },
    direct_haiku: {
        route: 'direct_haiku',
        key: '1',
        label: 'Direct Haiku',
        estimatedUsd: '~$0.05–$0.08',
        summary: 'Clear 1–2 file fix, copy tweak, config, or isolated test (Haiku fast-plan -> Build Graph).',
    },
    plan_and_build: {
        route: 'plan_and_build',
        key: '2',
        label: 'Plan & Build',
        estimatedUsd: '~$0.25–$0.40',
        summary: 'Multi-file feature or ticket via Stage 1 Plan Graph -> Stage 2 Build Graph.',
    },
    investigate: {
        route: 'investigate',
        key: '3',
        label: 'Investigate',
        estimatedUsd: '~$0.15',
        summary: 'Debugging, Q&A, or root-cause analysis via CODE_SCOUT + Opus synthesis.',
    },
    direct_opus: {
        route: 'direct_opus',
        key: '4',
        label: 'Direct Opus',
        estimatedUsd: '~$0.60+',
        summary: 'High-risk auth, data migration, or deep architecture refactor.',
    },
};
const KEY_TO_ROUTE = {
    '1': 'direct_haiku',
    '2': 'plan_and_build',
    '3': 'investigate',
    '4': 'direct_opus',
};
const CLASSIFIER_ROUTES = new Set([
    'direct_haiku',
    'plan_and_build',
    'investigate',
    'direct_opus',
]);
const PLAN_REF_PATTERN = /^#?plan:([A-Za-z0-9._-]+)$/;
const HANDOFF_REF_PATTERN = /^#?handoff:([A-Za-z0-9._-]+)$/;
const ANY_PLAN_REF_PATTERN = /#plan:([A-Za-z0-9._-]+)/;
const HANDOFF_CHECK_COMMAND_PATTERN = /\bCheck:\s*`[^`\n]+`/i;
const HANDOFF_NEEDS_OPUS_PATTERN = /\bNeeds Opus:/i;
const HANDOFF_LINKED_PLAN_PATTERN = /#plan:\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+/;
const KNOWN_SLASHLESS_FILE_EXTS = new Set([
    'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts',
    'json', 'jsonc', 'md', 'mdx', 'yml', 'yaml', 'toml',
    'sh', 'bash', 'zsh', 'fish', 'py', 'rb', 'go', 'rs',
    'java', 'kt', 'swift', 'c', 'cc', 'cpp', 'h', 'hpp',
    'cs', 'php', 'sql', 'html', 'css', 'scss', 'less',
    'xml', 'svg', 'txt', 'env', 'ini', 'cfg', 'conf', 'lock',
]);
const TRIAGE_SYSTEM_PROMPT = `You are TRIAGE_ROUTER, Workdesk's fast front-door task router.
Classify the user's task into EXACTLY ONE of 4 routes:
1. direct_haiku (~$0.02): Clear, low-risk 1-2 file fix, copy tweak, small config update, or isolated unit test.
2. plan_and_build (~$0.25-$0.40): Multi-file feature, ticket, UI+API change, or task with multiple steps or unclear scope.
3. investigate (~$0.15): Debugging, root-cause analysis, codebase Q&A, or reproducing an unknown failure before editing.
4. direct_opus (~$0.60+): High-risk authentication/authorization, security boundaries, data migrations, destructive changes, or deep architectural refactors.

ASYYMETRIC SAFETY BIAS (MANDATORY):
- NEVER route auth, permissions, tokens/secrets, payments, database/data migrations, destructive operations, or ambiguous specifications to direct_haiku.
- When uncertain between direct_haiku and plan_and_build, choose plan_and_build.
- When uncertain between plan_and_build and direct_opus on auth, migration, or deep architecture work, choose direct_opus.

Respond with ONLY a single fenced JSON block:
\`\`\`workdesk-result
{"route":"plan_and_build","rationale":"One concise sentence explaining why."}
\`\`\``;
const emptyUsage = () => ({
    input: 0,
    cacheWrite5m: 0,
    cacheWrite1h: 0,
    cacheRead: 0,
    output: 0,
    webSearchRequests: 0,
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
const sanitizeOneLine = (text, maxLength = 160) => {
    const collapsed = text.replace(/\s+/g, ' ').trim();
    if (collapsed.length <= maxLength)
        return collapsed;
    return `${collapsed.slice(0, maxLength - 3).trimEnd()}...`;
};
const hasBacktickedFilePath = (textWithoutCheck, cwd) => {
    for (const match of textWithoutCheck.matchAll(/`([^`\n\s]+)`/g)) {
        const token = match[1] ?? '';
        if (token === '' ||
            token.startsWith('-') ||
            token.startsWith('/') ||
            token.includes('://') ||
            /^v?\d+(?:\.\d+)+$/i.test(token)) {
            continue;
        }
        const extMatch = /\.([A-Za-z][A-Za-z0-9]{0,7})$/.exec(token);
        if (extMatch?.[1] !== undefined && KNOWN_SLASHLESS_FILE_EXTS.has(extMatch[1].toLowerCase())) {
            return true;
        }
        if (/[/\\]/.test(token) && !token.endsWith('/') && existsSync(join(cwd, token))) {
            return true;
        }
    }
    return false;
};
export const countHandoffHaikuReadyItems = (body, cwd = process.cwd()) => {
    const start = body.search(/^## Next steps\s*$/m);
    if (start === -1)
        return { ready: 0, open: 0 };
    const after = body.slice(start).replace(/^## Next steps[^\n]*\r?\n?/, '');
    const nextHeading = after.search(/^## /m);
    const section = nextHeading === -1 ? after : after.slice(0, nextHeading);
    if (section.trim() === '')
        return { ready: 0, open: 0 };
    const items = [];
    for (const line of section.split(/\r?\n/)) {
        const topMatch = /^- \[([ xX])\]\s+(.*)$/.exec(line);
        if (topMatch !== null) {
            items.push({ checked: topMatch[1] !== ' ', text: topMatch[2] ?? '' });
        }
        else if (items.length > 0 && (/^\s+/.test(line) || line.trim() === '')) {
            items[items.length - 1].text += `\n${line}`;
        }
    }
    let open = 0;
    let ready = 0;
    for (const item of items) {
        if (item.checked)
            continue;
        open += 1;
        const checkMatch = HANDOFF_CHECK_COMMAND_PATTERN.exec(item.text);
        const checkCmd = checkMatch === null ? undefined : /`([^`\n]+)`/.exec(checkMatch[0])?.[1];
        if (!HANDOFF_NEEDS_OPUS_PATTERN.test(item.text) &&
            !HANDOFF_LINKED_PLAN_PATTERN.test(item.text) &&
            checkCmd !== undefined &&
            isPlanCommand(checkCmd) &&
            hasBacktickedFilePath(item.text.replace(/\bCheck:\s*`[^`\n]+`/gi, ''), cwd)) {
            ready += 1;
        }
    }
    return { ready, open };
};
const hasLinkedPlanOnHandoff = (doc) => {
    const continuedBy = (doc.fields.continued_by ?? '')
        .split(',')
        .map(part => part.trim())
        .filter(part => part !== '' && part.toLowerCase() !== 'none');
    if (continuedBy.length > 0) {
        const allPlans = listDocuments({ kind: 'plan' });
        if (allPlans.length === 0) {
            return true;
        }
        const planById = new Map(allPlans.map(plan => [plan.id, plan]));
        for (const rawId of continuedBy) {
            let current = planById.get(rawId);
            if (current === undefined) {
                return true;
            }
            const visited = new Set();
            while (current !== undefined && current.replacedBy !== undefined && !visited.has(current.id)) {
                visited.add(current.id);
                current = planById.get(current.replacedBy);
            }
            if (current !== undefined && isActive(current)) {
                return true;
            }
        }
    }
    return ANY_PLAN_REF_PATTERN.test(doc.body);
};
const expandPathInput = (raw, cwd) => {
    const expanded = raw.startsWith('~/') ? join(homedir(), raw.slice(2)) : raw;
    return isAbsolute(expanded) ? resolve(expanded) : resolve(cwd, expanded);
};
const looksLikeFilePath = (raw) => raw.endsWith('.md') ||
    raw.startsWith('/') ||
    raw.startsWith('./') ||
    raw.startsWith('../') ||
    raw.startsWith('~/');
const resolvePlanFromPath = (rawPath, cwd) => {
    if (!looksLikeFilePath(rawPath) || /\s/.test(rawPath)) {
        return undefined;
    }
    const candidate = expandPathInput(rawPath, cwd);
    if (!existsSync(candidate)) {
        return undefined;
    }
    let stat;
    try {
        stat = lstatSync(candidate);
    }
    catch {
        return undefined;
    }
    if (!stat.isFile()) {
        return undefined;
    }
    let realCandidate = candidate;
    try {
        realCandidate = realpathSync(candidate);
    }
    catch {
        // Keep resolved path when realpath fails.
    }
    const savedPlan = listDocuments({ kind: 'plan' }).find(doc => doc.path === candidate || doc.path === realCandidate);
    if (savedPlan !== undefined) {
        return { path: savedPlan.path, id: savedPlan.id };
    }
    try {
        const content = readFileSync(candidate, 'utf8');
        if (/^##\s+Goal\s*$/m.test(content) && /^##\s+Steps\s*$/m.test(content)) {
            return { path: candidate };
        }
    }
    catch {
        return undefined;
    }
    return undefined;
};
const resolveHandoffByRef = (id, cwd) => {
    const project = resolveProjectName(cwd);
    const referenced = findReferencedDocument('handoff', project, id);
    if (referenced !== undefined)
        return referenced;
    return listDocuments({ kind: 'handoff' }).find(doc => doc.id === id);
};
const resolvePlanByRef = (id, cwd) => {
    const project = resolveProjectName(cwd);
    const referenced = findReferencedDocument('plan', project, id);
    if (referenced !== undefined)
        return referenced;
    return listDocuments({ kind: 'plan' }).find(doc => doc.id === id);
};
const commandForRoute = (route, input, targetRef) => {
    switch (route) {
        case 'build_graph':
            return `workdesk run ${targetRef ?? input}`;
        case 'direct_haiku':
            return targetRef?.startsWith('#handoff:')
                ? `workdesk pickup-haiku ${targetRef.slice('#handoff:'.length)}`
                : `workdesk plan --fast ${JSON.stringify(input)}`;
        case 'plan_and_build':
            return `workdesk plan ${JSON.stringify(input)}`;
        case 'investigate':
            return `workdesk ask --opus ${JSON.stringify(input)}`;
        case 'direct_opus':
            return `claude (opus) ${JSON.stringify(input)}`;
    }
};
const parseClassifierOutput = (text) => {
    const fenced = extractFencedWorkdeskResult(text);
    let candidate = fenced;
    if (candidate === null) {
        const jsonMatch = /\{[\s\S]*\}/.exec(text.trim());
        if (jsonMatch !== null) {
            try {
                const parsed = JSON.parse(jsonMatch[0]);
                if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
                    candidate = parsed;
                }
            }
            catch {
                candidate = null;
            }
        }
    }
    if (candidate === null) {
        return null;
    }
    const rawRoute = typeof candidate.route === 'string' ? candidate.route.trim() : '';
    if (!CLASSIFIER_ROUTES.has(rawRoute)) {
        return null;
    }
    const route = rawRoute;
    const rawRationale = typeof candidate.rationale === 'string' ? candidate.rationale : '';
    const rationale = sanitizeOneLine(rawRationale) || ROUTE_TABLE[route].summary;
    return { route, rationale };
};
const buildClassifierPrompt = (trimmedInput, handoffContext, shortcutContext = '') => {
    const parts = [`Task request:\n${trimmedInput}`];
    if (shortcutContext !== '') {
        parts.push(`Referenced Shortcut ticket (read-only):\n${shortcutContext}`);
    }
    if (handoffContext !== undefined) {
        const excerpt = handoffContext.body.slice(0, 1800);
        parts.push(`Referenced handoff (${handoffContext.id}):\n${excerpt}`);
    }
    return parts.join('\n\n');
};
export const triageTask = async (input, options = {}) => {
    const trimmed = input.trim();
    if (trimmed === '') {
        throw new Error('Provide a task description, #plan:<id>, #handoff:<id>, or path to a saved plan.');
    }
    const cwd = options.cwd ?? process.cwd();
    // 0-Token Pre-Rule 1: #plan:<id> or path to a saved plan -> build_graph
    const planRefMatch = PLAN_REF_PATTERN.exec(trimmed);
    if (planRefMatch !== null) {
        const refId = planRefMatch[1];
        const resolved = resolvePlanByRef(refId, cwd);
        const targetRef = `#plan:${resolved?.id ?? refId}`;
        return {
            route: 'build_graph',
            rationale: `Saved plan ${targetRef} routes straight to Stage 2 Build Graph.`,
            estimatedUsd: ROUTE_TABLE.build_graph.estimatedUsd,
            triageUsd: 0,
            usedPreRule: true,
            preRule: 'plan_reference',
            command: commandForRoute('build_graph', trimmed, resolved?.path ?? targetRef),
            targetRef,
            responseModel: null,
            usage: emptyUsage(),
        };
    }
    const planPathMatch = resolvePlanFromPath(trimmed, cwd);
    if (planPathMatch !== undefined) {
        const targetRef = planPathMatch.id !== undefined ? `#plan:${planPathMatch.id}` : planPathMatch.path;
        return {
            route: 'build_graph',
            rationale: 'Saved plan file routes straight to Stage 2 Build Graph.',
            estimatedUsd: ROUTE_TABLE.build_graph.estimatedUsd,
            triageUsd: 0,
            usedPreRule: true,
            preRule: 'plan_reference',
            command: commandForRoute('build_graph', trimmed, planPathMatch.path),
            targetRef,
            responseModel: null,
            usage: emptyUsage(),
        };
    }
    // 0-Token Pre-Rule 2: #handoff:<id> with Haiku-ready N/N, < 10 open items, and no linked #plan:
    let resolvedHandoff;
    const handoffRefMatch = HANDOFF_REF_PATTERN.exec(trimmed);
    if (handoffRefMatch !== null) {
        const handoffId = handoffRefMatch[1];
        resolvedHandoff = resolveHandoffByRef(handoffId, cwd);
        if (resolvedHandoff !== undefined) {
            const counts = countHandoffHaikuReadyItems(resolvedHandoff.body, cwd);
            const hasLinkedPlan = hasLinkedPlanOnHandoff(resolvedHandoff);
            if (counts.open > 0 && counts.open < 10 && counts.ready === counts.open && !hasLinkedPlan) {
                const targetRef = `#handoff:${resolvedHandoff.id}`;
                return {
                    route: 'direct_haiku',
                    rationale: `Handoff ${targetRef} is ${counts.ready}/${counts.open} Haiku-ready (<10 open, no linked plan).`,
                    estimatedUsd: ROUTE_TABLE.direct_haiku.estimatedUsd,
                    triageUsd: 0,
                    usedPreRule: true,
                    preRule: 'handoff_haiku_ready',
                    command: commandForRoute('direct_haiku', trimmed, targetRef),
                    targetRef,
                    responseModel: null,
                    usage: emptyUsage(),
                };
            }
        }
    }
    // 0-token Shortcut hydration ONLY when an explicit sc-<id>, Shortcut URL, or ticketRef is present.
    const shortcutHydrated = hydrateShortcutContext(trimmed, {
        cwd,
        env: options.env ?? process.env,
        execShort: options.execShort,
        ...(options.ticketRef ? { explicitTickets: [options.ticketRef] } : {}),
    });
    const shortcutTitle = shortcutHydrated.stories[0]?.title ?? shortcutHydrated.epics[0]?.name ?? undefined;
    // Bare 0-tool Haiku classifier (TRIAGE_ROUTER)
    const authConfig = options.authConfig ?? loadClaudeAuthConfig(cwd, options.env ?? process.env);
    const runner = options.claudeRunner ?? runClaudeHeadless;
    const pricer = options.pricer ?? spendPricer;
    const guard = installAgentInterruptGuard({ enabled: options.claudeRunner === undefined });
    let res;
    try {
        res = await runner({
            prompt: buildClassifierPrompt(trimmed, resolvedHandoff, shortcutHydrated.promptBlock),
            cwd,
            authConfig,
            modelFamily: 'haiku',
            modelOverride: options.modelOverride,
            isolation: 'bare',
            tools: [],
            allowedTools: [],
            permissionMode: 'default',
            maxTurns: 1,
            effort: 'low',
            systemPrompt: TRIAGE_SYSTEM_PROMPT,
            persistSession: false,
            pricer,
            signal: guard.signal,
            timeoutMs: 30_000,
        });
        if (guard.isInterrupted() || res.aborted) {
            throw new Error(`Interrupted by user (${guard.interruptedSignal() ?? 'SIGINT'})`);
        }
    }
    finally {
        guard.dispose();
    }
    if (res.isError && res.text.trim() === '') {
        const detail = sanitizeOneLine(res.errorText || res.subtype || `exit ${res.exitCode ?? 'unknown'}`);
        throw new Error(`Triage classifier failed: ${detail}`);
    }
    const parsed = parseClassifierOutput(res.text);
    const route = parsed?.route ?? 'plan_and_build';
    const rationale = parsed?.rationale ??
        'Classifier output was ambiguous; defaulting safely to Plan & Build.';
    return {
        route,
        rationale,
        estimatedUsd: ROUTE_TABLE[route].estimatedUsd,
        triageUsd: res.totalUsd,
        usedPreRule: false,
        command: commandForRoute(route, trimmed),
        ...(resolvedHandoff !== undefined ? { targetRef: `#handoff:${resolvedHandoff.id}` } : {}),
        ...(shortcutHydrated.hasTickets ? { shortcutRefs: shortcutHydrated.refs } : {}),
        ...(shortcutTitle !== undefined ? { shortcutTitle } : {}),
        responseModel: res.responseModel,
        usage: res.usage,
    };
};
const START_OPTIONS = {
    ticket: { type: 'string', short: 't' },
    'pick-ticket': { type: 'boolean' },
    'no-exec': { type: 'boolean' },
    json: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
};
export const START_USAGE = `Usage: workdesk start [options] <task | sc-<id> | #plan:id | #handoff:id | plan-path>

Classify a task or Shortcut ticket at the front door using 0-token pre-rules or bare 0-tool Haiku,
then show the recommended route, rationale, estimated cost, and triage cost
with 1-key confirmation ([Enter] confirm, [1-4] override, [q] cancel).

Options:
  -t, --ticket [id]   Hydrate a Shortcut story/epic at $0 (omit id to pick from your queue)
  --no-exec           Print the confirmed command without launching it
  --dry-run           Classify without prompting for confirmation
  --json              Print machine-readable JSON output
  -h, --help          Show this help message

Routes:
  [1] direct_haiku    (~$0.05-$0.08) Clear 1-2 file fix -> Haiku fast-plan -> Build Graph
  [2] plan_and_build  (~$0.25-$0.40) Multi-file feature/ticket -> Plan Graph -> Build Graph
  [3] investigate     (~$0.15)       Debugging, Q&A, or RCA -> workdesk ask --opus
  [4] direct_opus     (~$0.60+)      High-risk auth, data migration, or deep refactor
`;
const fmtExactUsd = (usd) => `$${usd.toFixed(4)}`;
const readOneKeyFromStdin = async () => {
    if (process.stdin.isTTY && typeof process.stdin.setRawMode === 'function') {
        return await new Promise(resolveKey => {
            const wasRaw = process.stdin.isRaw;
            process.stdin.setRawMode(true);
            process.stdin.resume();
            const cleanup = () => {
                process.stdin.removeListener('data', onData);
                process.stdin.removeListener('end', onEnd);
                try {
                    process.stdin.setRawMode(Boolean(wasRaw));
                }
                catch {
                    // Ignore restore errors on closed streams.
                }
                process.stdin.pause();
            };
            const onData = (buf) => {
                cleanup();
                resolveKey(buf.toString('utf8'));
            };
            const onEnd = () => {
                cleanup();
                resolveKey('q');
            };
            process.stdin.once('data', onData);
            process.stdin.once('end', onEnd);
        });
    }
    return await new Promise(resolveKey => {
        const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
        let settled = false;
        rl.once('line', line => {
            settled = true;
            rl.close();
            resolveKey(line);
        });
        rl.once('close', () => {
            if (!settled) {
                settled = true;
                resolveKey('q');
            }
        });
    });
};
const formatDecisionSummary = (decision) => {
    const meta = ROUTE_TABLE[decision.route];
    const triageMode = decision.usedPreRule ? '0-token pre-rule' : 'TRIAGE_ROUTER (haiku)';
    return [
        ...(decision.shortcutRefs && decision.shortcutRefs.length > 0
            ? [
                `Shortcut:  ${decision.shortcutRefs.join(', ')}${decision.shortcutTitle ? ` — ${decision.shortcutTitle}` : ''}`,
            ]
            : []),
        `Route:     ${decision.route} (${meta.label})`,
        `Rationale: ${decision.rationale}`,
        `Est. run:  ${decision.estimatedUsd}`,
        `Triage $:  ${fmtExactUsd(decision.triageUsd)} (${triageMode})`,
        `Next:      ${decision.command}`,
    ].join('\n');
};
export const runStartCommand = async (args, deps = {}) => {
    const writeOut = deps.stdout ?? ((chunk) => process.stdout.write(chunk));
    const writeErr = deps.stderr ?? ((chunk) => process.stderr.write(chunk));
    let values;
    let positionals;
    try {
        ;
        ({ values, positionals } = parseArgs({
            args: normalizeTicketCliArgs(args),
            options: START_OPTIONS,
            allowPositionals: true,
        }));
    }
    catch (error) {
        writeErr(`${error instanceof Error ? error.message : String(error)}\n${START_USAGE}`);
        return { exitCode: 2, confirmed: false, cancelled: false, dryRun: false };
    }
    if (values.help) {
        writeOut(START_USAGE);
        return { exitCode: 0, confirmed: false, cancelled: false, dryRun: false };
    }
    let input = positionals.join(' ').trim();
    let explicitTicket = values.ticket?.trim() || undefined;
    const isInteractive = deps.isTTY ?? (typeof deps.readLine === 'function' ? true : Boolean(process.stdin.isTTY));
    if (values['pick-ticket'] && !explicitTicket) {
        const pickedTicket = await pickShortcutStoryInteractively({
            title: 'Pick a Shortcut story to start:',
            cwd: deps.cwd,
            env: deps.env,
            execShort: deps.execShort,
            allowNone: false,
            isTTY: isInteractive,
            readLine: deps.readLine,
            write: writeOut,
        });
        if (pickedTicket.status === 'cancelled') {
            return { exitCode: 0, confirmed: false, cancelled: true, dryRun: values['dry-run'] === true };
        }
        if (pickedTicket.status === 'non_tty') {
            writeErr(`${pickedTicket.message}\n`);
            return { exitCode: 2, confirmed: false, cancelled: false, dryRun: values['dry-run'] === true };
        }
        if (pickedTicket.status === 'unavailable') {
            writeErr(`${pickedTicket.error}\n`);
            return { exitCode: 1, confirmed: false, cancelled: false, dryRun: values['dry-run'] === true };
        }
        if (pickedTicket.status === 'picked') {
            explicitTicket = pickedTicket.story.url || pickedTicket.story.ref;
        }
    }
    if (input === '' && explicitTicket) {
        input = explicitTicket;
    }
    if (input === '' && isInteractive && values.json !== true) {
        const picked = await pickDocumentInteractively({
            title: 'Pick a document to start from:',
            kinds: ['plan', 'handoff', 'doc'],
            cwd: deps.cwd,
            allowNone: true,
            noneLabel: 'None (type a task)',
            isTTY: isInteractive,
            readLine: deps.readLine,
            write: writeOut,
        });
        if (picked.status === 'cancelled') {
            return { exitCode: 0, confirmed: false, cancelled: true, dryRun: values['dry-run'] === true };
        }
        if (picked.status === 'picked') {
            input = picked.candidate.ref;
        }
        else if (picked.status === 'none') {
            const askTask = deps.readLine ??
                (async (prompt) => {
                    writeOut(prompt);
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
                });
            input = (await askTask('Task description: ')).trim();
            if (input === '') {
                return { exitCode: 0, confirmed: false, cancelled: true, dryRun: values['dry-run'] === true };
            }
        }
    }
    if (input === '') {
        writeErr(`Missing task description or reference.\n${START_USAGE}`);
        return { exitCode: 2, confirmed: false, cancelled: false, dryRun: false };
    }
    const dryRun = values['dry-run'] === true;
    const asJson = values.json === true;
    let decision;
    try {
        decision = await triageTask(input, {
            cwd: deps.cwd,
            env: deps.env,
            claudeRunner: deps.claudeRunner,
            execShort: deps.execShort,
            ticketRef: explicitTicket,
            authConfig: deps.authConfig,
        });
    }
    catch (error) {
        writeErr(`${error instanceof Error ? error.message : String(error)}\n`);
        return { exitCode: 1, confirmed: false, cancelled: false, dryRun };
    }
    if (asJson) {
        writeOut(`${JSON.stringify({
            ...decision,
            selectedRoute: decision.route,
            confirmed: false,
            dryRun,
        }, null, 2)}\n`);
        return {
            exitCode: 0,
            decision,
            selectedRoute: decision.route,
            confirmed: false,
            cancelled: false,
            dryRun,
        };
    }
    writeOut(`${formatDecisionSummary(decision)}\n`);
    if (dryRun) {
        writeOut('[dry-run] Prompt: [Enter] confirm · [1] direct_haiku · [2] plan_and_build · [3] investigate · [4] direct_opus · [q] cancel\n');
        return {
            exitCode: 0,
            decision,
            selectedRoute: decision.route,
            confirmed: false,
            cancelled: false,
            dryRun: true,
        };
    }
    const readKey = deps.readKey ?? readOneKeyFromStdin;
    writeOut('Confirm [Enter] or pick [1] direct_haiku · [2] plan_and_build · [3] investigate · [4] direct_opus · [q] cancel: ');
    let selectedRoute;
    while (selectedRoute === undefined) {
        const rawKey = await readKey();
        const key = rawKey.replace(/[\r\n]+$/, '');
        if (key === '') {
            selectedRoute = decision.route;
            break;
        }
        if (key === '\u0003' || key.toLowerCase() === 'q') {
            writeOut('\nCancelled.\n');
            return {
                exitCode: 0,
                decision,
                confirmed: false,
                cancelled: true,
                dryRun: false,
            };
        }
        if (key === '1' || key === '2' || key === '3' || key === '4') {
            selectedRoute = KEY_TO_ROUTE[key];
            break;
        }
        writeOut('\nPress [Enter], [1-4], or [q]: ');
    }
    const command = selectedRoute === decision.route
        ? decision.command
        : commandForRoute(selectedRoute, input, decision.targetRef);
    writeOut(`\nConfirmed: ${selectedRoute} (${ROUTE_TABLE[selectedRoute].label}) -> ${command}\n`);
    if (deps.onConfirm) {
        await deps.onConfirm({
            decision,
            selectedRoute,
            command,
            input,
            ...(explicitTicket ? { ticketRef: explicitTicket } : {}),
            noExec: values['no-exec'] === true,
        });
    }
    return {
        exitCode: 0,
        decision,
        selectedRoute,
        confirmed: true,
        cancelled: false,
        dryRun: false,
    };
};
export const startCommand = async (...args) => {
    const res = await runStartCommand(args, {
        onConfirm: async ({ decision, selectedRoute, input, ticketRef, noExec }) => {
            if (noExec)
                return;
            if (selectedRoute === 'build_graph') {
                const target = decision.targetRef ?? input;
                const { runCommand } = await import('./build-graph.mjs');
                await runCommand(target);
                return;
            }
            if (selectedRoute === 'direct_haiku') {
                if (decision.targetRef?.startsWith('#handoff:')) {
                    return;
                }
                const { planGraphCommand } = await import('./plan-graph.mjs');
                const planArgs = ['--fast', '--run', ...(ticketRef ? ['--ticket', ticketRef] : []), input];
                await planGraphCommand(...planArgs);
                return;
            }
            if (selectedRoute === 'plan_and_build') {
                const { planGraphCommand } = await import('./plan-graph.mjs');
                const planArgs = [...(ticketRef ? ['--ticket', ticketRef] : []), input];
                await planGraphCommand(...planArgs);
                return;
            }
            if (selectedRoute === 'investigate') {
                const { askCommand } = await import('./ask-graph.mjs');
                const askArgs = ['--opus', '--no-doc', ...(ticketRef ? ['--ticket', ticketRef] : []), input];
                await askCommand(...askArgs);
            }
        },
    });
    if (res.exitCode !== 0 && process.exitCode === undefined) {
        process.exitCode = res.exitCode;
    }
};
