// Prompt Enhancer (`workdesk prompt`).
// Translates a rough goal into a sharp, constraint-rich prompt and recommends
// the cheapest effective Workdesk command using --bare mode (0 MCPs), with
// default-on bounded read-only repo discovery (Read/Glob/Grep, maxTurns=8)
// and a --no-scan 0-tool opt-out (maxTurns=1).
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { formatModelLabel, parseAskPositionals, resolveAskDocument, } from './ask-graph.mjs';
import { extractFencedWorkdeskResult, installAgentInterruptGuard, loadClaudeAuthConfig, runClaudeHeadless, } from './claude-driver.mjs';
import { listCompletionCandidates, pickDocumentInteractively } from './doc-picker.mjs';
import { isActive, listDocuments, splitFrontMatter } from './documents.mjs';
import { resolveProjectName } from './projects.mjs';
import { createLiveRunTracker, formatLiveTickerLine } from './run-ledger.mjs';
import { hydrateShortcutContext, normalizeTicketCliArgs, pickShortcutStoryInteractively, } from './shortcut.mjs';
import { priceUsage } from './spend.mjs';
import { ansi, renderTerminalMarkdown, shouldUseTerminalColor, stripUnsafeTerminalControls } from './terminal-markdown.mjs';
export const PROMPT_SCAN_TOOLS = ['Read', 'Glob', 'Grep'];
export const ALLOWED_RUN_SUBCOMMANDS = new Set([
    'inspect',
    'ask',
    'plan',
    'run',
    'start',
    'shortcut',
    'show',
    'list',
    'search',
    'browser',
    'spend',
]);
export const MAX_REFINEMENTS = 5;
export const MAX_LOCAL_CONTEXT_CHARS = 2400;
export const MAX_GOALS_CONTEXT_CHARS = 500;
export const MAX_REPO_INSTRUCTIONS_CHARS = 700;
const MAX_DOC_PROMPT_CHARS = 24_000;
const WORKDESK_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'workdesk.mjs');
const VALID_INTENTS = new Set([
    'inspect',
    'ask',
    'plan',
    'run',
    'start',
    'claude_prompt',
]);
const PROMPT_OPTIONS = {
    opus: { type: 'boolean' },
    sonnet: { type: 'boolean' },
    model: { type: 'string' },
    ticket: { type: 'string', short: 't' },
    'pick-ticket': { type: 'boolean' },
    'no-doc': { type: 'boolean' },
    'no-scan': { type: 'boolean' },
    copy: { type: 'boolean' },
    'copy-cmd': { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    json: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
};
export const PROMPT_USAGE = `Usage: workdesk prompt [plan:<id> | handoff:<id> | doc:<id> | sc-<id> ...] "<what you want to do>" [options]

Translate a rough goal into a sharp, constraint-rich prompt and recommend the best Workdesk command.
Defaults to Haiku 5.5 in --bare mode with Read, Glob, and Grep (0 MCPs, ~$0.002).

Options:
  --opus          Use Opus 5.5 (effort: medium) instead of Haiku 5.5
  --sonnet        Use Sonnet 5.5 instead of Haiku 5.5
  --model <id>    Override the exact model ID
  -t, --ticket [id] Hydrate a Shortcut story/epic at $0 (omit id to pick from your queue)
  --no-doc        Skip the interactive document picker
  --no-scan       Skip read-only repo discovery (0 tools, maxTurns=1, ~$0.0005)
  --copy          Copy the enhanced prompt to clipboard automatically
  --copy-cmd      Copy the recommended command to clipboard automatically
  --dry-run       Print result without the interactive action bar
  --json          Print machine-readable JSON output
  -h, --help      Show this help message
`;
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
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
const realpathSafe = (targetPath) => {
    try {
        return realpathSync(targetPath);
    }
    catch {
        return targetPath;
    }
};
const CONTROL_OR_ESCAPE_PATTERN = new RegExp(`[${String.fromCharCode(0x00)}-${String.fromCharCode(0x1f)}${String.fromCharCode(0x7f)}-${String.fromCharCode(0x9f)}]`);
const ALLOWED_BROWSER_ALLOW_READONLY_ACTIONS = new Set([
    'list',
    'status',
]);
const ALLOWED_BROWSER_ALLOW_READONLY_FLAGS = new Set([
    '--json',
    '--plain',
    '--help',
    '-h',
]);
const sanitizeOneLine = (text) => stripUnsafeTerminalControls(text).replace(/[\t\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
const truncateText = (text, maxChars) => {
    if (text.length <= maxChars)
        return text;
    if (maxChars <= 3)
        return text.slice(0, maxChars);
    return `${text.slice(0, maxChars - 3).trimEnd()}...`;
};
const readGitBranch = (cwd) => {
    try {
        const res = spawnSync('git', ['-C', cwd, 'rev-parse', '--abbrev-ref', 'HEAD'], {
            encoding: 'utf8',
            timeout: 2000,
        });
        if (res.status === 0) {
            return res.stdout.trim();
        }
    }
    catch {
        // Silent fallback when git is unavailable or cwd is not a git repo.
    }
    return '';
};
const readRepoScriptsLine = (cwd) => {
    const pkgPath = join(cwd, 'package.json');
    try {
        if (!existsSync(pkgPath) || !lstatSync(pkgPath).isFile()) {
            return '';
        }
        const parsed = JSON.parse(readFileSync(pkgPath, 'utf8'));
        if (!isRecord(parsed) || !isRecord(parsed.scripts)) {
            return '';
        }
        const items = [];
        for (const [name, value] of Object.entries(parsed.scripts)) {
            if (typeof value !== 'string')
                continue;
            const compactVal = truncateText(sanitizeOneLine(value), 48);
            items.push(`${name}=\`${compactVal}\``);
            if (items.length >= 10)
                break;
        }
        return items.length > 0 ? `Scripts: ${items.join(', ')}` : '';
    }
    catch {
        return '';
    }
};
const extractCompactGoalsSummary = (rawContent, maxChars) => {
    const body = splitFrontMatter(rawContent.replace(/\r/g, '')).body;
    const goalsMatch = /^##\s+Goals\s*$/m.exec(body);
    const slice = goalsMatch === null
        ? body.replace(/^#\s+[^\n]*\n?/, '')
        : body.slice(goalsMatch.index + goalsMatch[0].length);
    const nextH2 = slice.search(/^##\s+/m);
    const section = nextH2 === -1 ? slice : slice.slice(0, nextH2);
    const lines = section
        .split('\n')
        .map(line => line.trim())
        .filter(line => line !== '');
    if (lines.length === 0)
        return '';
    return truncateText(lines.join('\n'), maxChars);
};
const readActiveGoalsSummary = () => {
    try {
        const activeGoals = listDocuments({ kind: 'goals' }).filter(doc => isActive(doc));
        if (activeGoals.length === 0)
            return '';
        const newest = activeGoals[0];
        if (!existsSync(newest.path))
            return '';
        const content = readFileSync(newest.path, 'utf8');
        return extractCompactGoalsSummary(content, MAX_GOALS_CONTEXT_CHARS);
    }
    catch {
        return '';
    }
};
const readRepoInstructionsSummary = (cwd) => {
    const roots = [cwd];
    try {
        const top = spawnSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], {
            encoding: 'utf8',
            timeout: 2000,
        });
        const gitRoot = top.status === 0 ? top.stdout.trim() : '';
        if (gitRoot !== '' && realpathSafe(gitRoot) !== realpathSafe(cwd)) {
            roots.push(gitRoot);
        }
    }
    catch {
        // Ignore git root lookup failures.
    }
    const seen = new Set();
    const parts = [];
    const candidates = ['CLAUDE.md', 'AGENTS.md', join('.claude', 'CLAUDE.md')];
    for (const root of roots) {
        for (const rel of candidates) {
            const fullPath = join(root, rel);
            if (!existsSync(fullPath))
                continue;
            try {
                if (!lstatSync(fullPath).isFile())
                    continue;
                const canonical = realpathSafe(fullPath);
                if (seen.has(canonical))
                    continue;
                seen.add(canonical);
                const content = readFileSync(fullPath, 'utf8').replace(/\r/g, '').trim();
                if (content === '')
                    continue;
                parts.push(`[${rel}]\n${content}`);
            }
            catch {
                // Ignore unreadable instruction files.
            }
        }
    }
    if (parts.length === 0)
        return '';
    return truncateText(parts.join('\n\n'), MAX_REPO_INSTRUCTIONS_CHARS);
};
export const buildLocalContextSnapshot = (cwd = process.cwd()) => {
    const sections = [];
    const projectName = resolveProjectName(cwd);
    const branch = readGitBranch(cwd);
    sections.push(`Project: ${projectName}${branch ? ` (branch: ${branch})` : ''}`);
    const scriptsLine = readRepoScriptsLine(cwd);
    if (scriptsLine !== '') {
        sections.push(scriptsLine);
    }
    const repoInstructions = readRepoInstructionsSummary(cwd);
    if (repoInstructions !== '') {
        sections.push(`Repo instructions (CLAUDE.md / AGENTS.md):\n${repoInstructions}`);
    }
    try {
        const candidates = listCompletionCandidates({
            cwd,
            kinds: ['plan', 'handoff', 'doc'],
            limit: 8,
        });
        if (candidates.length > 0) {
            const docLines = candidates.map(c => {
                const prog = c.progress ? ` ${c.progress}` : '';
                return `- ${c.cliRef}${prog} ${truncateText(sanitizeOneLine(c.title), 72)}`;
            });
            sections.push(`Active docs:\n${docLines.join('\n')}`);
        }
    }
    catch {
        // Skip active docs silently if store cannot be read.
    }
    const goalsSummary = readActiveGoalsSummary();
    if (goalsSummary !== '') {
        sections.push(`Active goals:\n${goalsSummary}`);
    }
    const snapshot = `### Local Context Snapshot\n${sections.join('\n')}`;
    if (snapshot.length <= MAX_LOCAL_CONTEXT_CHARS) {
        return snapshot;
    }
    const suffix = '\n...[truncated]';
    return `${snapshot.slice(0, MAX_LOCAL_CONTEXT_CHARS - suffix.length).trimEnd()}${suffix}`;
};
const buildPromptEnhancerSystemPrompt = (scanEnabled) => [
    "You are Workdesk's Prompt Enhancer (translator & router).",
    "Given the user's rough request, a compact Local Context Snapshot, and any attached Workdesk documents, choose the cheapest effective Workdesk command (or a plain Claude Code TUI prompt) and rewrite the prompt so it is sharp, concrete, and constraint-rich.",
    '',
    scanEnabled
        ? [
            'REPO DISCOVERY (MANDATORY BEFORE TRANSLATING):',
            'You have read-only Read, Glob, and Grep tools (budget: up to 8 turns; aim for 2-4 fast lookups so you finish with turns to spare).',
            'Always pass relative paths (e.g. `app/compare/page.tsx`) or exact paths returned by Glob/Grep — NEVER invent leading `/` repo paths like `/app/...`. Batch independent Read calls in parallel.',
            "BEFORE translating, use Glob/Grep/Read to look up what the user's mentioned feature, component, route, or bug actually does in this repository — discover real routes, UI controls, state fields, event/message names, ports/origins, or edge cases so `enhancedPrompt` and `recommendedCommand` contain specific, concrete test cases and real symbol/file references from the codebase (NO vague `<fill in>` placeholders!).",
        ].join('\n')
        : 'NO-SCAN MODE (0 TOOLS): Rely strictly on the Local Context Snapshot, attached documents, and the user request. Do not invent file paths or document IDs.',
    '',
    'WORKDESK CAPABILITY CATALOG:',
    '- workdesk inspect <url> "<goal>" — General-purpose 1-tool Sonnet browser tester/debugger with automatic pre-flight repo context brief (clicks, fills, scrolls, handles iframes natively with frame URL & scroll sync diffs, captures console/network errors, saves replayable export-check specs; flags: --headed, --max-turns <n>, --haiku, --allow-origin <url>, --trace / --opus-trace, --save-spec <file>). Avoid --full unless explicitly asked to crawl every unrelated route.',
    '- workdesk ask [plan:<id>|handoff:<id>|doc:<id>|sc-<id>] "<question>" — 3-tool read-only Q&A (--opus for deep analysis).',
    '- workdesk plan [handoff:<id>|doc:<id>|sc-<id>] "<goal>" — Stage 1 Plan Graph (--fast for cheap Haiku-drafted tiny plans, --run to build after approval, --ticket-search "<query>" for Shortcut search).',
    '- workdesk run plan:<id> — Stage 2 Build Graph (--figma, --strict-tdd, --full-verify, --resume).',
    '- workdesk start "<task|sc-id>" — Front-door triage router.',
    '- workdesk shortcut <show|mine|search|epic> — Strictly read-only Shortcut CLI lookup.',
    '- workdesk browser verify <url> --spec <file> — $0 scripted browser verification.',
    '- Plain Claude Code TUI prompt (intent: "claude_prompt") — LAST RESORT ONLY when none of the Workdesk commands fit (e.g. an open-ended interactive pairing session). One-shot Workdesk commands run in minimal-tool isolation (0 MCPs, 1-3 tools, Haiku 5.5 where possible) and are almost ALWAYS far cheaper than an interactive Claude Code TUI session, so NEVER claim interactive Claude Code is cheaper than Workdesk. Prefer `inspect` for browser testing/UI bugs, `ask` for questions/investigations, `plan` for designing fixes/features, and `run` for executing a saved plan.',
    '',
    'CRITICAL SHELL RULE (MANDATORY):',
    '- ALWAYS emit shell-safe plan:<id>, handoff:<id>, doc:<id> (NEVER unquoted #plan:<id>) in recommendedCommand because shells strip # as comments!',
    '- Only reference exact document IDs present in the Local Context Snapshot or attached documents; never guess or invent IDs.',
    '- For intent "claude_prompt", set recommendedCommand to "" (empty string).',
    '',
    'BREVITY & SCOPE CONTRACT (MANDATORY):',
    '- `enhancedPrompt`: 1-sentence goal + 3-5 short bullets max (target <= 500 chars total).',
    '- NO nested sub-bullets, NO multi-phase essays, NO filler boilerplate, and NEVER expand scope beyond what the user asked for.',
    '- Ground ONLY the user\'s exact request in the 2-4 real files/controls/events found.',
    '- `recommendedCommand`: Keep the quoted CLI goal crisp and readable (1 sentence, <= 180 chars).',
    '',
    'Respond with ONLY a single fenced JSON block:',
    '```workdesk-result',
    '{',
    '  "intent": "inspect" | "ask" | "plan" | "run" | "start" | "claude_prompt",',
    '  "recommendedCommand": "workdesk inspect http://localhost:3000 \\"...\\" --trace",',
    '  "enhancedPrompt": "Sharp, concrete, constraint-rich prompt...",',
    '  "why": "1-sentence explanation of why this command/prompt is cheapest and most effective",',
    '  "notes": ["optional short gotcha(s)"]',
    '}',
    '```',
].join('\n');
const buildPromptEnhancerUserPrompt = (params) => {
    const parts = [params.localContext];
    if (params.docs.length > 0) {
        const docSections = params.docs.map(doc => {
            const trimmed = doc.content.length > MAX_DOC_PROMPT_CHARS
                ? `${doc.content.slice(0, MAX_DOC_PROMPT_CHARS)}\n\n[Truncated at ${MAX_DOC_PROMPT_CHARS} chars; full file at ${doc.path}]`
                : doc.content;
            return `### Referenced Workdesk Document: ${doc.ref} — ${doc.title}\nPath: ${doc.path}\n\n${trimmed}`;
        });
        parts.push(docSections.join('\n\n---\n\n'));
    }
    if (params.shortcutContext) {
        parts.push(`### Referenced Shortcut Context (read-only)\n\n${params.shortcutContext}`);
    }
    parts.push(`User request:\n${params.goal}`);
    if (params.previousResult && params.refinement) {
        parts.push(`Previous output:\n${JSON.stringify({
            intent: params.previousResult.intent,
            recommendedCommand: params.previousResult.recommendedCommand,
            enhancedPrompt: params.previousResult.enhancedPrompt,
            why: params.previousResult.why,
            notes: params.previousResult.notes,
        })}`);
        parts.push(`Refinement tweak (apply this to update the command and enhancedPrompt):\n${params.refinement}`);
    }
    return parts.join('\n\n---\n\n');
};
export const parsePromptEnhancerOutput = (text) => {
    const fenced = extractFencedWorkdeskResult(text);
    let candidate = fenced;
    if (candidate === null) {
        const jsonMatch = /\{[\s\S]*\}/.exec(text.trim());
        if (jsonMatch !== null) {
            try {
                const parsed = JSON.parse(jsonMatch[0]);
                if (isRecord(parsed)) {
                    candidate = parsed;
                }
            }
            catch {
                candidate = null;
            }
        }
    }
    if (candidate !== null && typeof candidate.enhancedPrompt === 'string' && candidate.enhancedPrompt.trim() !== '') {
        const rawIntent = typeof candidate.intent === 'string' ? candidate.intent.trim() : '';
        const intent = VALID_INTENTS.has(rawIntent)
            ? rawIntent
            : 'claude_prompt';
        const recommendedCommand = typeof candidate.recommendedCommand === 'string'
            ? stripUnsafeTerminalControls(candidate.recommendedCommand).trim()
            : '';
        const enhancedPrompt = stripUnsafeTerminalControls(candidate.enhancedPrompt).trim();
        const why = typeof candidate.why === 'string' ? sanitizeOneLine(candidate.why) : '';
        const notes = Array.isArray(candidate.notes)
            ? candidate.notes
                .filter((item) => typeof item === 'string' && item.trim() !== '')
                .map(item => sanitizeOneLine(item))
                .filter(item => item !== '')
            : [];
        return {
            intent,
            recommendedCommand,
            enhancedPrompt,
            why,
            notes,
            usedFallback: false,
        };
    }
    return {
        intent: 'claude_prompt',
        recommendedCommand: '',
        enhancedPrompt: stripUnsafeTerminalControls(text).trim(),
        why: '',
        notes: [],
        usedFallback: true,
    };
};
export const parseSafeWorkdeskCommand = (cmd) => {
    if (typeof cmd !== 'string')
        return null;
    const trimmed = cmd.trim();
    if (trimmed === '' || CONTROL_OR_ESCAPE_PATTERN.test(trimmed)) {
        return null;
    }
    const tokens = [];
    let current = '';
    let hasToken = false;
    let quote = null;
    for (let i = 0; i < trimmed.length; i += 1) {
        const ch = trimmed[i];
        if (quote === "'") {
            if (ch === "'") {
                quote = null;
            }
            else {
                current += ch;
            }
            continue;
        }
        if (quote === '"') {
            if (ch === '"') {
                quote = null;
            }
            else if (ch === '\\') {
                if (i + 1 >= trimmed.length)
                    return null;
                const next = trimmed[i + 1];
                if (next === '"' || next === '\\' || next === '$' || next === '`') {
                    current += next;
                    i += 1;
                }
                else {
                    current += ch;
                }
            }
            else {
                current += ch;
            }
            continue;
        }
        if (ch === ' ' || ch === '\t') {
            if (hasToken) {
                tokens.push(current);
                current = '';
                hasToken = false;
            }
            continue;
        }
        if (ch === "'" || ch === '"') {
            quote = ch;
            hasToken = true;
            continue;
        }
        if (ch === '\\') {
            if (i + 1 >= trimmed.length)
                return null;
            current += trimmed[i + 1];
            hasToken = true;
            i += 1;
            continue;
        }
        if (ch === ';' || ch === '|' || ch === '&' || ch === '`' || ch === '>' || ch === '<') {
            return null;
        }
        if (ch === '$' && trimmed[i + 1] === '(') {
            return null;
        }
        current += ch;
        hasToken = true;
    }
    if (quote !== null) {
        return null;
    }
    if (hasToken) {
        tokens.push(current);
    }
    if (tokens.length < 2 || tokens[0] !== 'workdesk') {
        return null;
    }
    let effectiveArgs;
    if (tokens[1] === 'ai' || tokens[1] === 'doc') {
        if (tokens.length < 3 || !ALLOWED_RUN_SUBCOMMANDS.has(tokens[2])) {
            return null;
        }
        effectiveArgs = tokens.slice(2);
    }
    else {
        if (!ALLOWED_RUN_SUBCOMMANDS.has(tokens[1])) {
            return null;
        }
        effectiveArgs = tokens.slice(1);
    }
    for (const tok of effectiveArgs.slice(1)) {
        if (tok === '--save-spec' || tok.startsWith('--save-spec=')) {
            return null;
        }
    }
    if (effectiveArgs[0] === 'browser') {
        const browserSub = (effectiveArgs[1] ?? '').toLowerCase();
        if (browserSub === '__broker') {
            return null;
        }
        if (browserSub === 'allow') {
            const positionals = [];
            for (const arg of effectiveArgs.slice(2)) {
                if (arg.startsWith('-')) {
                    if (!ALLOWED_BROWSER_ALLOW_READONLY_FLAGS.has(arg)) {
                        return null;
                    }
                    continue;
                }
                positionals.push(arg);
            }
            if (positionals.length > 1) {
                return null;
            }
            if (positionals.length === 1 &&
                !ALLOWED_BROWSER_ALLOW_READONLY_ACTIONS.has(positionals[0].toLowerCase())) {
                return null;
            }
        }
    }
    return tokens.slice(1);
};
export const formatPromptCostFooter = (options) => {
    const toolCount = options.toolCount ?? PROMPT_SCAN_TOOLS.length;
    const mcpCount = options.mcpCount ?? 0;
    return `${options.modelLabel} · ${toolCount} tools · ${mcpCount} MCP · turns=${options.turns} · $${options.totalUsd.toFixed(4)}`;
};
const formatEnhancementDisplay = (parsed, footer, useColor = false) => {
    const heading = (label) => (useColor ? ansi.bold(label) : label);
    const lines = [];
    lines.push(`${heading('Intent:')} ${useColor ? ansi.cyan(parsed.intent) : parsed.intent}`);
    if (parsed.recommendedCommand !== '') {
        lines.push(`${heading('Command:')} ${useColor ? ansi.cyan(parsed.recommendedCommand) : parsed.recommendedCommand}`);
    }
    if (parsed.why !== '') {
        lines.push(`${heading('Why:')} ${renderTerminalMarkdown(parsed.why, { color: useColor })}`);
    }
    lines.push('', heading('Prompt:'), renderTerminalMarkdown(parsed.enhancedPrompt, { color: useColor }));
    if (parsed.notes.length > 0) {
        lines.push('', heading('Notes:'));
        for (const note of parsed.notes) {
            lines.push(useColor
                ? `${ansi.dim('•')} ${renderTerminalMarkdown(note, { color: true })}`
                : `- ${note}`);
        }
    }
    lines.push('', useColor ? ansi.dim(footer) : footer);
    return `${lines.join('\n')}\n`;
};
const defaultCopyToClipboard = (text) => {
    const candidates = process.platform === 'darwin'
        ? [{ bin: 'pbcopy', args: [] }]
        : process.platform === 'win32'
            ? [{ bin: 'clip', args: [] }]
            : [
                { bin: 'wl-copy', args: [] },
                { bin: 'xclip', args: ['-selection', 'clipboard'] },
                { bin: 'xsel', args: ['--clipboard', '--input'] },
            ];
    for (const { bin, args } of candidates) {
        try {
            const res = spawnSync(bin, args, { input: text, encoding: 'utf8', timeout: 3000 });
            if (!res.error && res.status === 0) {
                return true;
            }
        }
        catch {
            // Try next clipboard binary.
        }
    }
    return false;
};
const defaultRunWorkdeskCommand = async (args, cwd) => await new Promise(resolveExit => {
    const child = spawn(process.execPath, [WORKDESK_SCRIPT, ...args], {
        cwd,
        stdio: 'inherit',
    });
    child.on('error', () => resolveExit(1));
    child.on('close', code => resolveExit(code ?? 0));
});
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
const buildActionBarPrompt = (params) => {
    const parts = [];
    if (params.runLabel !== null)
        parts.push(`[r] run ${params.runLabel}`);
    if (params.showPlan)
        parts.push('[p] plan');
    if (params.showAsk)
        parts.push('[a] ask');
    parts.push('[c] copy prompt');
    if (params.hasCommand)
        parts.push('[m] copy cmd');
    if (params.canRefine)
        parts.push('[e] refine');
    parts.push('[q/Enter] quit');
    return `${parts.join('  ')}: `;
};
const cancelledResult = (modelFamily, modelOverride, docs) => ({
    status: 'cancelled',
    exitCode: 0,
    intent: 'claude_prompt',
    recommendedCommand: '',
    enhancedPrompt: '',
    why: '',
    notes: [],
    usedFallback: false,
    safeArgs: null,
    footer: '',
    modelLabel: formatModelLabel(modelOverride, modelFamily),
    modelFamily,
    requestedModel: null,
    responseModel: null,
    docs,
    turns: 0,
    toolCount: 0,
    refinements: 0,
    usage: emptyUsage(),
    totalUsd: 0,
    durationMs: 0,
    copiedPrompt: false,
    copiedCommand: false,
    ranCommand: false,
});
export const runPromptEnhancer = async (options = {}) => {
    const cwd = options.cwd ?? process.cwd();
    const write = options.write ?? ((text) => process.stdout.write(text));
    const hasInteractiveStubs = typeof options.readLine === 'function' || typeof options.readKey === 'function';
    const isInteractive = options.isTTY ?? (hasInteractiveStubs ? true : Boolean(process.stdin.isTTY));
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
    const env = options.env ?? process.env;
    let explicitTicket = options.ticketRef?.trim() || undefined;
    if (options.pickTicket && !explicitTicket) {
        const pickedTicket = await pickShortcutStoryInteractively({
            title: 'Pick a Shortcut story to build a prompt for:',
            cwd,
            env,
            execShort: options.execShort,
            allowNone: true,
            isTTY: options.isTTY,
            readLine: options.readLine,
            write,
        });
        if (pickedTicket.status === 'cancelled') {
            return cancelledResult(modelFamily, options.modelOverride, []);
        }
        if (pickedTicket.status === 'non_tty') {
            throw new Error(pickedTicket.message);
        }
        if (pickedTicket.status === 'unavailable') {
            throw new Error(pickedTicket.error);
        }
        if (pickedTicket.status === 'picked') {
            explicitTicket = pickedTicket.story.url || pickedTicket.story.ref;
        }
    }
    let goal = (options.goal ?? '').trim();
    if (resolvedDocs.length === 0 && !explicitTicket && !options.noDoc && goal === '' && isInteractive) {
        const picked = await pickDocumentInteractively({
            title: 'Reference a Workdesk document? (optional):',
            kinds: ['plan', 'handoff', 'doc'],
            cwd,
            allowNone: true,
            noneLabel: 'None (general prompt without a document)',
            isTTY: options.isTTY,
            readLine: options.readLine,
            write,
        });
        if (picked.status === 'cancelled') {
            return cancelledResult(modelFamily, options.modelOverride, []);
        }
        if (picked.status === 'picked') {
            addLoadedDoc(resolveAskDocument(picked.candidate.ref, cwd));
        }
    }
    const docSummaries = resolvedDocs.map(({ ref, kind, id, title, path }) => ({
        ref,
        ...(kind === undefined ? {} : { kind }),
        ...(id === undefined ? {} : { id }),
        title,
        path,
    }));
    const readLineFn = options.readLine ?? ((prompt) => readLineFromStdin(prompt, write));
    if (goal === '') {
        if (explicitTicket) {
            goal = `Plan or execute Shortcut ticket ${explicitTicket}`;
        }
        else if (!isInteractive) {
            throw new Error('Missing goal or prompt text. Pass what you want to do on the command line or run in an interactive TTY.');
        }
        else {
            goal = (await readLineFn('What do you want to do? ')).trim();
            if (goal === '') {
                return cancelledResult(modelFamily, options.modelOverride, docSummaries);
            }
        }
    }
    const shortcutHydrated = hydrateShortcutContext(goal, {
        cwd,
        env,
        execShort: options.execShort,
        ...(explicitTicket ? { explicitTickets: [explicitTicket] } : {}),
    });
    const authConfig = options.authConfig ?? loadClaudeAuthConfig(cwd, env);
    const runner = options.claudeRunner ?? runClaudeHeadless;
    const writeTicker = options.writeTicker ?? ((text) => process.stderr.write(text));
    const effort = modelFamily === 'opus' ? 'medium' : 'low';
    const scanEnabled = options.noScan !== true;
    const activeTools = scanEnabled ? [...PROMPT_SCAN_TOOLS] : [];
    const maxTurns = scanEnabled ? 8 : 1;
    const systemPrompt = buildPromptEnhancerSystemPrompt(scanEnabled);
    const localContext = buildLocalContextSnapshot(cwd);
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const runId = options.runId ??
        `prompt-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}-${randomBytes(3).toString('hex')}`;
    const tracker = createLiveRunTracker({
        runId,
        graphName: 'prompt',
        title: goal,
        docId: resolvedDocs[0]?.id ?? null,
        planPath: resolvedDocs[0]?.path ?? null,
        maxRunUsd: null,
        env,
        enabled: options.trackRun !== false,
    });
    let totalUsage = emptyUsage();
    let totalUsd = 0;
    let totalTurns = 0;
    let totalDurationMs = 0;
    let refinements = 0;
    let requestedModel = null;
    let responseModel = null;
    let mcpCount = 0;
    const invokeModel = async (previousResult, refinement) => {
        const nodeLabel = refinements > 0 ? `PROMPT_ENHANCER:refine-${refinements}` : 'PROMPT_ENHANCER';
        const guard = installAgentInterruptGuard({
            enabled: options.claudeRunner === undefined,
            onInterrupt: sig => {
                tracker.finish('aborted', `Interrupted by user (${sig})`);
                if (!options.json)
                    writeTicker(`\nInterrupted (${sig}) — stopping agent...\n`);
            },
        });
        tracker.startNode(nodeLabel, authConfig.modelByFamily[modelFamily]);
        try {
            const res = await runner({
                prompt: buildPromptEnhancerUserPrompt({
                    goal,
                    localContext,
                    docs: resolvedDocs,
                    shortcutContext: shortcutHydrated.promptBlock,
                    previousResult,
                    refinement,
                }),
                cwd,
                authConfig,
                modelFamily,
                modelOverride: options.modelOverride,
                isolation: 'bare',
                tools: activeTools,
                allowedTools: activeTools,
                permissionMode: 'default',
                maxTurns,
                effort,
                systemPrompt,
                keepWarm: scanEnabled,
                persistSession: scanEnabled,
                pricer: spendPricer,
                signal: guard.signal,
                onEvent: (evt) => {
                    tracker.recordLiveEvent(nodeLabel, evt);
                    if (!options.json) {
                        const line = formatLiveTickerLine(nodeLabel, evt);
                        if (line !== null)
                            writeTicker(`${line}\n`);
                    }
                },
            });
            if (guard.isInterrupted() || res.aborted) {
                throw new Error(`Interrupted by user (${guard.interruptedSignal() ?? 'SIGINT'})`);
            }
            totalUsage = addUsage(totalUsage, res.usage);
            totalUsd += res.totalUsd;
            totalTurns += res.turns.length;
            totalDurationMs += res.durationMs;
            requestedModel = res.requestedModel;
            responseModel = res.responseModel;
            mcpCount = res.initMcpServers.length;
            let finalText = res.text;
            if (res.isTurnCapExhausted && finalText.trim() === '' && res.sessionId) {
                const finalizeRes = await runner({
                    prompt: 'Turn cap reached. Do not call any tools. Using everything you already read in this session, output ONLY the final fenced ```workdesk-result JSON block now.',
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
                    systemPrompt,
                    resumeSessionId: res.sessionId,
                    persistSession: false,
                    pricer: spendPricer,
                    priorRunUsd: totalUsd,
                    signal: guard.signal,
                    onEvent: (evt) => {
                        tracker.recordLiveEvent(nodeLabel, evt);
                    },
                });
                if (guard.isInterrupted() || finalizeRes.aborted) {
                    throw new Error(`Interrupted by user (${guard.interruptedSignal() ?? 'SIGINT'})`);
                }
                totalUsage = addUsage(totalUsage, finalizeRes.usage);
                totalUsd += finalizeRes.totalUsd;
                totalTurns += finalizeRes.turns.length;
                totalDurationMs += finalizeRes.durationMs;
                if (finalizeRes.responseModel)
                    responseModel = finalizeRes.responseModel;
                finalText = finalizeRes.text;
                if (finalizeRes.isError && finalText.trim() === '') {
                    const detail = sanitizeOneLine(finalizeRes.errorText || finalizeRes.subtype || `exit ${finalizeRes.exitCode ?? 'unknown'}`);
                    throw new Error(`Prompt enhancer failed: ${detail}`);
                }
            }
            else if (res.isError && finalText.trim() === '') {
                const detail = sanitizeOneLine(res.errorText || res.subtype || `exit ${res.exitCode ?? 'unknown'}`);
                throw new Error(`Prompt enhancer failed: ${detail}`);
            }
            return parsePromptEnhancerOutput(finalText);
        }
        finally {
            guard.dispose();
        }
    };
    let current;
    try {
        current = await invokeModel();
    }
    catch (error) {
        tracker.finish('failed', error instanceof Error ? error.message : String(error));
        throw error;
    }
    let safeArgs = parseSafeWorkdeskCommand(current.recommendedCommand);
    let modelLabel = formatModelLabel(responseModel ?? requestedModel, modelFamily);
    let footer = formatPromptCostFooter({
        modelLabel,
        toolCount: activeTools.length,
        mcpCount,
        turns: totalTurns,
        totalUsd,
    });
    const copyFn = options.copyToClipboard ?? defaultCopyToClipboard;
    let copiedPrompt = false;
    let copiedCommand = false;
    if (options.copy) {
        copiedPrompt = await copyFn(current.enhancedPrompt);
    }
    if (options.copyCmd && current.recommendedCommand !== '') {
        copiedCommand = await copyFn(current.recommendedCommand);
    }
    if (options.json) {
        tracker.finish('completed');
        write(`${JSON.stringify({
            status: 'completed',
            intent: current.intent,
            recommendedCommand: current.recommendedCommand,
            enhancedPrompt: current.enhancedPrompt,
            why: current.why,
            notes: current.notes,
            usedFallback: current.usedFallback,
            safeArgs,
            footer,
            model: modelLabel,
            modelFamily,
            requestedModel,
            responseModel,
            docs: docSummaries,
            ...(shortcutHydrated.hasTickets ? { shortcutRefs: shortcutHydrated.refs } : {}),
            turns: totalTurns,
            toolCount: activeTools.length,
            refinements,
            usage: totalUsage,
            totalUsd,
            durationMs: totalDurationMs,
            copiedPrompt,
            copiedCommand,
        }, null, 2)}\n`);
        return {
            status: 'completed',
            exitCode: 0,
            intent: current.intent,
            recommendedCommand: current.recommendedCommand,
            enhancedPrompt: current.enhancedPrompt,
            why: current.why,
            notes: current.notes,
            usedFallback: current.usedFallback,
            safeArgs,
            footer,
            modelLabel,
            modelFamily,
            requestedModel,
            responseModel,
            docs: docSummaries,
            ...(shortcutHydrated.hasTickets ? { shortcutRefs: shortcutHydrated.refs } : {}),
            turns: totalTurns,
            toolCount: activeTools.length,
            refinements,
            usage: totalUsage,
            totalUsd,
            durationMs: totalDurationMs,
            copiedPrompt,
            copiedCommand,
            ranCommand: false,
        };
    }
    const useColor = shouldUseTerminalColor({ isTTY: options.write ? false : undefined, env });
    write(formatEnhancementDisplay(current, footer, useColor));
    if (options.copy) {
        write(copiedPrompt ? 'Copied enhanced prompt to clipboard.\n' : 'Could not copy enhanced prompt to clipboard.\n');
    }
    if (options.copyCmd && current.recommendedCommand !== '') {
        write(copiedCommand ? 'Copied recommended command to clipboard.\n' : 'Could not copy recommended command to clipboard.\n');
    }
    let ranCommand = false;
    let exitCode = 0;
    if (isInteractive && !options.dryRun) {
        const readKeyFn = options.readKey ?? readOneKeyFromStdin;
        const runCmdFn = options.runWorkdeskCommand ?? defaultRunWorkdeskCommand;
        const attachedRefs = [
            ...docSummaries.map(doc => doc.ref),
            ...shortcutHydrated.refs,
        ];
        for (let step = 0; step < 50; step += 1) {
            const effectiveSub = safeArgs === null
                ? null
                : (safeArgs[0] === 'ai' || safeArgs[0] === 'doc') && safeArgs.length >= 2
                    ? safeArgs[1]
                    : safeArgs[0];
            write(buildActionBarPrompt({
                runLabel: effectiveSub,
                showPlan: effectiveSub !== 'plan',
                showAsk: safeArgs === null,
                hasCommand: current.recommendedCommand !== '',
                canRefine: refinements < MAX_REFINEMENTS,
            }));
            let rawKey;
            try {
                rawKey = await readKeyFn();
            }
            catch {
                break;
            }
            const key = rawKey.replace(/[\r\n]+$/, '').toLowerCase();
            if (key === '' || key === 'q' || key === '\u0003') {
                write('\n');
                break;
            }
            if (key === 'r') {
                if (safeArgs === null) {
                    write('\nRun action is unavailable for this output.\n');
                    continue;
                }
                write('\n');
                exitCode = await runCmdFn(safeArgs, cwd);
                ranCommand = true;
                break;
            }
            if (key === 'p') {
                write('\n');
                const planArgs = effectiveSub === 'plan' && safeArgs !== null
                    ? safeArgs
                    : ['plan', ...attachedRefs, current.enhancedPrompt];
                exitCode = await runCmdFn(planArgs, cwd);
                ranCommand = true;
                break;
            }
            if (key === 'a' && safeArgs === null) {
                write('\n');
                exitCode = await runCmdFn(['ask', ...attachedRefs, current.enhancedPrompt], cwd);
                ranCommand = true;
                break;
            }
            if (key === 'c') {
                const ok = await copyFn(current.enhancedPrompt);
                if (ok)
                    copiedPrompt = true;
                write(ok ? '\nCopied enhanced prompt to clipboard.\n' : '\nCould not copy enhanced prompt to clipboard.\n');
                continue;
            }
            if (key === 'm') {
                if (current.recommendedCommand === '') {
                    write('\nNo recommended command to copy.\n');
                    continue;
                }
                const ok = await copyFn(current.recommendedCommand);
                if (ok)
                    copiedCommand = true;
                write(ok ? '\nCopied recommended command to clipboard.\n' : '\nCould not copy recommended command to clipboard.\n');
                continue;
            }
            if (key === 'e') {
                if (refinements >= MAX_REFINEMENTS) {
                    write(`\nMaximum ${MAX_REFINEMENTS} refinements reached.\n`);
                    continue;
                }
                write('\n');
                const tweak = (await readLineFn('Refine: ')).trim();
                if (tweak === '') {
                    continue;
                }
                refinements += 1;
                try {
                    current = await invokeModel(current, tweak);
                }
                catch (error) {
                    tracker.finish('failed', error instanceof Error ? error.message : String(error));
                    throw error;
                }
                safeArgs = parseSafeWorkdeskCommand(current.recommendedCommand);
                modelLabel = formatModelLabel(responseModel ?? requestedModel, modelFamily);
                footer = formatPromptCostFooter({
                    modelLabel,
                    toolCount: activeTools.length,
                    mcpCount,
                    turns: totalTurns,
                    totalUsd,
                });
                write(formatEnhancementDisplay(current, footer, useColor));
                continue;
            }
            write('\n');
        }
    }
    tracker.finish('completed');
    return {
        status: 'completed',
        exitCode,
        intent: current.intent,
        recommendedCommand: current.recommendedCommand,
        enhancedPrompt: current.enhancedPrompt,
        why: current.why,
        notes: current.notes,
        usedFallback: current.usedFallback,
        safeArgs,
        footer,
        modelLabel,
        modelFamily,
        requestedModel,
        responseModel,
        docs: docSummaries,
        ...(shortcutHydrated.hasTickets ? { shortcutRefs: shortcutHydrated.refs } : {}),
        turns: totalTurns,
        toolCount: activeTools.length,
        refinements,
        usage: totalUsage,
        totalUsd,
        durationMs: totalDurationMs,
        copiedPrompt,
        copiedCommand,
        ranCommand,
    };
};
export const promptCommand = async (...args) => {
    let values;
    let positionals;
    try {
        ;
        ({ values, positionals } = parseArgs({
            args: normalizeTicketCliArgs(args),
            options: PROMPT_OPTIONS,
            allowPositionals: true,
        }));
    }
    catch (error) {
        process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n${PROMPT_USAGE}`);
        process.exitCode = 2;
        return;
    }
    if (values.help) {
        process.stdout.write(PROMPT_USAGE);
        return;
    }
    if (values.opus && values.sonnet) {
        process.stderr.write(`Cannot combine --opus and --sonnet.\n${PROMPT_USAGE}`);
        process.exitCode = 2;
        return;
    }
    const modelFamily = values.opus
        ? 'opus'
        : values.sonnet
            ? 'sonnet'
            : undefined;
    const cwd = process.cwd();
    const { docs, question: goal } = parseAskPositionals(positionals, cwd);
    if (goal === '' && !values.ticket && !values['pick-ticket'] && !process.stdin.isTTY) {
        process.stderr.write(`Missing goal or prompt text.\n${PROMPT_USAGE}`);
        process.exitCode = 2;
        return;
    }
    try {
        const result = await runPromptEnhancer({
            goal,
            docs,
            ticketRef: values.ticket,
            pickTicket: values['pick-ticket'] === true,
            noDoc: values['no-doc'] === true,
            noScan: values['no-scan'] === true,
            modelFamily,
            modelOverride: values.model,
            copy: values.copy === true,
            copyCmd: values['copy-cmd'] === true,
            dryRun: values['dry-run'] === true,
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
