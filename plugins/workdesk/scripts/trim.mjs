import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
export const CORE_PROTECTED_TOOLS = new Set([
    'Read',
    'Edit',
    'Write',
    'Bash',
    'Glob',
    'Grep',
    'Agent',
    'Skill',
    'AskUserQuestion',
    'ToolSearch',
]);
export const TRIM_GROUPS = [
    {
        id: 'notebooks',
        label: 'Jupyter notebooks',
        tools: ['NotebookEdit'],
    },
    {
        id: 'planning',
        label: 'Built-in plan & task trackers (replaced by Workdesk)',
        tools: [
            'EnterPlanMode',
            'ExitPlanMode',
            'TodoWrite',
            'TaskCreate',
            'TaskUpdate',
            'TaskGet',
            'TaskList',
            'TaskStop',
        ],
    },
    {
        id: 'automation',
        label: 'Built-in worktrees, crons & remote triggers',
        tools: [
            'EnterWorktree',
            'ExitWorktree',
            'CronCreate',
            'CronDelete',
            'CronList',
            'ScheduleWakeup',
            'RemoteTrigger',
            'Monitor',
        ],
    },
    {
        id: 'discovery',
        label: 'MCP resource & plugin suggestion chrome',
        tools: [
            'ListMcpResourcesTool',
            'ReadMcpResourceTool',
            'ReadMcpResourceDirTool',
            'SearchMcpRegistry',
            'SuggestConnectors',
            'SuggestPluginInstall',
            'SuggestSkills',
            'OfferChromeSetup',
        ],
    },
];
export const WEB_TRIM_TOOLS = ['WebFetch', 'WebSearch'];
export const RECOMMENDED_TRIM_TOOLS = TRIM_GROUPS.flatMap(group => group.tools);
export const trimFileOf = () => process.env.WORKDESK_TRIM_FILE ||
    join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'workdesk', 'trimmed-tools.json');
const normalizeEntry = (raw) => {
    const trimmed = raw.trim();
    if (trimmed === '')
        return '';
    // Normalize mcp__server__* or mcp__server__ to mcp__server
    const mcpWildcard = /^(mcp__[A-Za-z0-9_.-]+?)(?:__\*|__)$/.exec(trimmed);
    return mcpWildcard?.[1] ?? trimmed;
};
export const isValidToolEntry = (entry) => /^[A-Za-z][A-Za-z0-9_.:-]{0,127}$/.test(entry);
export const isToolTrimmed = (toolName, disabled) => {
    if (CORE_PROTECTED_TOOLS.has(toolName)) {
        return false;
    }
    if (disabled.has(toolName)) {
        return true;
    }
    if (toolName.startsWith('mcp__')) {
        const secondSep = toolName.indexOf('__', 5);
        if (secondSep > 5) {
            const serverPrefix = toolName.slice(0, secondSep);
            if (disabled.has(serverPrefix)) {
                return true;
            }
        }
    }
    return false;
};
export const readTrimmedTools = (file = trimFileOf()) => {
    if (!existsSync(file)) {
        return [];
    }
    try {
        const parsed = JSON.parse(readFileSync(file, 'utf8'));
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            return [];
        }
        const list = parsed.disabled;
        if (!Array.isArray(list)) {
            return [];
        }
        const unique = new Set();
        for (const item of list) {
            if (typeof item !== 'string')
                continue;
            const normalized = normalizeEntry(item);
            if (normalized !== '' && isValidToolEntry(normalized) && !CORE_PROTECTED_TOOLS.has(normalized)) {
                unique.add(normalized);
            }
        }
        return [...unique].sort();
    }
    catch {
        return [];
    }
};
export const writeTrimmedTools = (disabled, file = trimFileOf()) => {
    const unique = [...new Set(disabled.map(normalizeEntry).filter(name => name !== '' && isValidToolEntry(name) && !CORE_PROTECTED_TOOLS.has(name)))].sort();
    mkdirSync(dirname(file), { recursive: true });
    const target = existsSync(file) ? realpathSync(file) : file;
    const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o600;
    const temp = `${target}.workdesk-${process.pid}`;
    try {
        writeFileSync(temp, `${JSON.stringify({ version: 1, disabled: unique }, null, 2)}\n`, { mode });
        renameSync(temp, target);
    }
    finally {
        rmSync(temp, { force: true });
    }
    return unique;
};
export const applyRecommendedTrim = ({ includeWeb = false, available } = {}, file = trimFileOf()) => {
    const current = new Set(readTrimmedTools(file));
    const candidates = includeWeb ? [...RECOMMENDED_TRIM_TOOLS, ...WEB_TRIM_TOOLS] : [...RECOMMENDED_TRIM_TOOLS];
    const availableSet = available !== undefined && available.length > 0 ? new Set(available) : undefined;
    const added = [];
    for (const tool of candidates) {
        if (availableSet !== undefined && !availableSet.has(tool))
            continue;
        if (!current.has(tool)) {
            current.add(tool);
            added.push(tool);
        }
    }
    const disabled = writeTrimmedTools([...current], file);
    return { disabled, added, removed: [], rejected: [] };
};
export const disableTools = (names, file = trimFileOf()) => {
    const current = new Set(readTrimmedTools(file));
    const added = [];
    const rejected = [];
    for (const raw of names) {
        const entry = normalizeEntry(raw);
        if (entry === '' || !isValidToolEntry(entry) || CORE_PROTECTED_TOOLS.has(entry)) {
            rejected.push(raw);
            continue;
        }
        if (!current.has(entry)) {
            current.add(entry);
            added.push(entry);
        }
    }
    const disabled = writeTrimmedTools([...current], file);
    return { disabled, added, removed: [], rejected };
};
export const enableTools = (names, file = trimFileOf()) => {
    const current = new Set(readTrimmedTools(file));
    const removed = [];
    for (const raw of names) {
        const entry = normalizeEntry(raw);
        if (entry === '')
            continue;
        if (current.delete(entry)) {
            removed.push(entry);
        }
        // Also remove any specific tools under an mcp__server prefix when re-enabling the server
        if (entry.startsWith('mcp__') && !entry.slice(5).includes('__')) {
            for (const existing of current) {
                if (existing.startsWith(`${entry}__`)) {
                    current.delete(existing);
                    removed.push(existing);
                }
            }
        }
    }
    const disabled = writeTrimmedTools([...current], file);
    return { disabled, added: [], removed, rejected: [] };
};
export const resetTrimmedTools = (file = trimFileOf()) => {
    const previous = readTrimmedTools(file);
    writeTrimmedTools([], file);
    return { disabled: [], added: [], removed: previous, rejected: [] };
};
const formatMcpSummary = (availableTools, disabled) => {
    const counts = new Map();
    for (const name of availableTools) {
        if (!name.startsWith('mcp__'))
            continue;
        const sep = name.indexOf('__', 5);
        if (sep <= 5)
            continue;
        const server = name.slice(0, sep);
        counts.set(server, (counts.get(server) ?? 0) + 1);
    }
    return [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([server, count]) => `  - ${server} (${count} tool${count === 1 ? '' : 's'})${disabled.has(server) ? ' [trimmed]' : ''}`);
};
export const formatTrimReport = ({ disabled, availableTools = [], }) => {
    const disabledSet = new Set(disabled);
    const lines = [];
    const availableSet = availableTools.length > 0 ? new Set(availableTools) : undefined;
    if (availableTools.length > 0) {
        const trimmedNow = availableTools.filter(name => isToolTrimmed(name, disabledSet)).length;
        lines.push(`Tools in session: ${availableTools.length} total (${trimmedNow} trimmed via Workdesk)`);
    }
    else {
        lines.push(`Trimmed tools: ${disabled.length}`);
    }
    if (disabled.length > 0) {
        lines.push(`Currently disabled (${disabled.length}): ${disabled.join(', ')}`);
    }
    else {
        lines.push('Currently disabled: none');
    }
    const recommendations = [];
    for (const group of TRIM_GROUPS) {
        const present = group.tools.filter(tool => !disabledSet.has(tool) && (availableSet === undefined || availableSet.has(tool)));
        if (present.length > 0) {
            recommendations.push(`  - ${group.label}: ${present.join(', ')}`);
        }
    }
    if (recommendations.length > 0) {
        lines.push('Recommended to trim (safe with Workdesk):');
        lines.push(...recommendations);
    }
    const mcpLines = formatMcpSummary(availableTools, disabledSet);
    if (mcpLines.length > 0) {
        lines.push('MCP servers loaded (trim whole server with `/workdesk:trim off mcp__<name>`):');
        lines.push(...mcpLines);
    }
    lines.push('Commands: `/workdesk:trim apply` [--web] | `/workdesk:trim off <tool|mcp__server>` | `/workdesk:trim on <name>` | `/workdesk:trim reset`');
    return lines.join('\n');
};
export const trimCommand = (...args) => {
    let isJson = false;
    let includeWeb = false;
    let available;
    const positionals = [];
    for (let i = 0; i < args.length; i += 1) {
        const arg = args[i] ?? '';
        if (arg === '--json') {
            isJson = true;
        }
        else if (arg === '--web') {
            includeWeb = true;
        }
        else if (arg === '--available' && i + 1 < args.length) {
            available = (args[i + 1] ?? '')
                .split(',')
                .map(item => item.trim())
                .filter(Boolean);
            i += 1;
        }
        else if (arg === '-h' || arg === '--help') {
            process.stdout.write('trim takes [status|apply|off <name...>|on <name...>|reset] with optional --web or --json.\n');
            return;
        }
        else {
            positionals.push(arg);
        }
    }
    const sub = (positionals[0] ?? 'status').toLowerCase();
    const rest = positionals.slice(1);
    if (sub === 'status' || sub === 'list') {
        const disabled = readTrimmedTools();
        if (isJson) {
            process.stdout.write(`${JSON.stringify({ disabled })}\n`);
            return;
        }
        process.stdout.write(`${formatTrimReport({ disabled, availableTools: available ?? [] })}\n`);
        return;
    }
    if (sub === 'apply') {
        const res = applyRecommendedTrim({ includeWeb, available });
        if (isJson) {
            process.stdout.write(`${JSON.stringify(res)}\n`);
            return;
        }
        const addedLine = res.added.length > 0
            ? `Trimmed ${res.added.length} tool${res.added.length === 1 ? '' : 's'}: ${res.added.join(', ')}`
            : 'All recommended tools are already trimmed.';
        process.stdout.write(`${addedLine}\nTotal disabled: ${res.disabled.length}. Run /clear or start a new session to drop their schemas from context.\n`);
        return;
    }
    if (sub === 'off' || sub === 'disable') {
        if (rest.length === 0) {
            process.stderr.write('Specify at least one tool name or mcp__<server> prefix to disable.\n');
            process.exitCode = 1;
            return;
        }
        const res = disableTools(rest);
        if (isJson) {
            process.stdout.write(`${JSON.stringify(res)}\n`);
            return;
        }
        const parts = [];
        if (res.added.length > 0)
            parts.push(`Disabled: ${res.added.join(', ')}`);
        if (res.rejected.length > 0) {
            parts.push(`Protected/invalid (kept enabled): ${res.rejected.join(', ')}`);
        }
        if (parts.length === 0)
            parts.push('Already disabled.');
        parts.push(`Total disabled: ${res.disabled.length}. Run /clear or start a new session to drop their schemas from context.`);
        process.stdout.write(`${parts.join('\n')}\n`);
        return;
    }
    if (sub === 'on' || sub === 'enable') {
        if (rest.length === 0) {
            process.stderr.write('Specify at least one tool name or mcp__<server> prefix to re-enable.\n');
            process.exitCode = 1;
            return;
        }
        const res = enableTools(rest);
        if (isJson) {
            process.stdout.write(`${JSON.stringify(res)}\n`);
            return;
        }
        const line = res.removed.length > 0 ? `Re-enabled: ${res.removed.join(', ')}` : 'None of those were trimmed.';
        process.stdout.write(`${line}\nTotal disabled: ${res.disabled.length}. Run /clear or start a new session to reload them.\n`);
        return;
    }
    if (sub === 'reset') {
        const res = resetTrimmedTools();
        if (isJson) {
            process.stdout.write(`${JSON.stringify(res)}\n`);
            return;
        }
        process.stdout.write(res.removed.length > 0
            ? `Re-enabled all ${res.removed.length} trimmed tool${res.removed.length === 1 ? '' : 's'}. Run /clear or start a new session to reload them.\n`
            : 'No tools were trimmed.\n');
        return;
    }
    process.stderr.write(`Unknown trim subcommand "${sub}". Use status, apply [--web], off <name...>, on <name...>, or reset.\n`);
    process.exitCode = 1;
};
