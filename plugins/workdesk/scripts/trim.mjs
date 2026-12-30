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
    'LSP',
]);
export const WEB_TRIM_TOOLS = ['WebFetch', 'WebSearch'];
export const trimFileOf = () => process.env.WORKDESK_TRIM_FILE ||
    join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'workdesk', 'trimmed-tools.json');
export const catalogFileOf = (trimFile = trimFileOf()) => process.env.WORKDESK_TRIM_CATALOG_FILE || join(dirname(trimFile), 'tool-catalog.json');
const normalizeEntry = (raw) => {
    const trimmed = raw.trim();
    if (trimmed === '')
        return '';
    // Normalize mcp__server__* or mcp__server__ to mcp__server
    const mcpWildcard = /^(mcp__[A-Za-z0-9_.-]+?)(?:__\*|__)$/.exec(trimmed);
    return mcpWildcard?.[1] ?? trimmed;
};
export const isValidToolEntry = (entry) => /^[A-Za-z][A-Za-z0-9_.:-]{0,127}$/.test(entry);
const mcpServerOf = (toolName) => {
    if (!toolName.startsWith('mcp__'))
        return undefined;
    const secondSep = toolName.indexOf('__', 5);
    return secondSep > 5 ? toolName.slice(0, secondSep) : undefined;
};
const isMcpServerPrefix = (entry) => entry.startsWith('mcp__') && !entry.slice(5).includes('__');
export const isToolTrimmed = (toolName, config) => {
    if (CORE_PROTECTED_TOOLS.has(toolName)) {
        return false;
    }
    const disabled = config.disabled instanceof Set ? config.disabled : new Set(config.disabled);
    const allowed = config.allowed instanceof Set ? config.allowed : new Set(config.allowed);
    if (disabled.has(toolName)) {
        return true;
    }
    if (allowed.has(toolName)) {
        return false;
    }
    const server = mcpServerOf(toolName);
    if (server !== undefined) {
        if (disabled.has(server))
            return true;
        if (allowed.has(server))
            return false;
    }
    return config.mode === 'allowlist';
};
const sanitizeList = (items, excludeCore) => {
    if (!Array.isArray(items))
        return [];
    const unique = new Set();
    for (const item of items) {
        if (typeof item !== 'string')
            continue;
        const normalized = normalizeEntry(item);
        if (normalized === '' || !isValidToolEntry(normalized))
            continue;
        if (excludeCore && CORE_PROTECTED_TOOLS.has(normalized))
            continue;
        unique.add(normalized);
    }
    return [...unique].sort();
};
export const readTrimConfig = (file = trimFileOf()) => {
    const empty = { version: 2, mode: 'denylist', disabled: [], allowed: [] };
    if (!existsSync(file)) {
        return empty;
    }
    try {
        const parsed = JSON.parse(readFileSync(file, 'utf8'));
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            return empty;
        }
        const obj = parsed;
        const mode = obj.mode === 'allowlist' ? 'allowlist' : 'denylist';
        const disabled = sanitizeList(obj.disabled, true);
        const allowed = sanitizeList(obj.allowed, true);
        return { version: 2, mode, disabled, allowed };
    }
    catch {
        return empty;
    }
};
const atomicWriteJson = (file, payload) => {
    mkdirSync(dirname(file), { recursive: true });
    const target = existsSync(file) ? realpathSync(file) : file;
    const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o600;
    const temp = `${target}.workdesk-${process.pid}-${Date.now()}`;
    try {
        writeFileSync(temp, `${JSON.stringify(payload, null, 2)}\n`, { mode });
        renameSync(temp, target);
    }
    finally {
        rmSync(temp, { force: true });
    }
};
export const writeTrimConfig = (next, file = trimFileOf()) => {
    const clean = {
        version: 2,
        mode: next.mode === 'allowlist' ? 'allowlist' : 'denylist',
        disabled: sanitizeList(next.disabled, true),
        allowed: sanitizeList(next.allowed, true),
    };
    atomicWriteJson(file, clean);
    return clean;
};
const summarizeDescription = (raw) => {
    if (typeof raw !== 'string')
        return '';
    const firstLine = raw.replace(/\s+/g, ' ').trim();
    if (firstLine.length <= 140)
        return firstLine;
    return `${firstLine.slice(0, 137).trimEnd()}...`;
};
export const readToolCatalog = (file = catalogFileOf()) => {
    if (!existsSync(file))
        return undefined;
    try {
        const parsed = JSON.parse(readFileSync(file, 'utf8'));
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
            return undefined;
        const obj = parsed;
        if (!Array.isArray(obj.tools))
            return undefined;
        const byName = new Map();
        for (const item of obj.tools) {
            if (typeof item !== 'object' || item === null)
                continue;
            const entry = item;
            if (typeof entry.name !== 'string')
                continue;
            const name = entry.name.trim();
            if (!isValidToolEntry(name))
                continue;
            byName.set(name, {
                name,
                description: summarizeDescription(entry.description),
                mcp: entry.mcp === true || name.startsWith('mcp__'),
            });
        }
        const tools = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
        return {
            version: 1,
            updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
            tools,
        };
    }
    catch {
        return undefined;
    }
};
export const writeToolCatalog = (rawTools, file = catalogFileOf()) => {
    const byName = new Map();
    for (const item of rawTools) {
        if (typeof item?.name !== 'string')
            continue;
        const name = item.name.trim();
        if (!isValidToolEntry(name))
            continue;
        byName.set(name, {
            name,
            description: summarizeDescription(item.description),
            mcp: item.mcp === true || name.startsWith('mcp__'),
        });
    }
    const tools = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
    const existing = readToolCatalog(file);
    const isUnchanged = existing !== undefined &&
        existing.tools.length === tools.length &&
        existing.tools.every((prev, i) => prev.name === tools[i]?.name && prev.description === tools[i]?.description && prev.mcp === tools[i]?.mcp);
    if (isUnchanged) {
        return { catalog: existing, changed: false };
    }
    const catalog = {
        version: 1,
        updatedAt: new Date().toISOString(),
        tools,
    };
    atomicWriteJson(file, catalog);
    return { catalog, changed: true };
};
export const applyAllowlistTrim = ({ includeWeb = false } = {}, file = trimFileOf()) => {
    const current = readTrimConfig(file);
    const allowed = new Set(current.allowed);
    const disabled = new Set(current.disabled);
    const added = [];
    if (includeWeb) {
        for (const tool of WEB_TRIM_TOOLS) {
            disabled.delete(tool);
            if (!allowed.has(tool)) {
                allowed.add(tool);
                added.push(tool);
            }
        }
    }
    const config = writeTrimConfig({ mode: 'allowlist', disabled: [...disabled], allowed: [...allowed] }, file);
    return { config, added, removed: [], rejected: [] };
};
export const allowTools = (names, { addToAllowlist }, file = trimFileOf()) => {
    const current = readTrimConfig(file);
    const allowed = new Set(current.allowed);
    const disabled = new Set(current.disabled);
    const added = [];
    const removed = [];
    const rejected = [];
    for (const raw of names) {
        const entry = normalizeEntry(raw);
        if (entry === '' || !isValidToolEntry(entry)) {
            rejected.push(raw);
            continue;
        }
        if (CORE_PROTECTED_TOOLS.has(entry)) {
            continue;
        }
        if (disabled.delete(entry)) {
            removed.push(entry);
        }
        if (isMcpServerPrefix(entry)) {
            for (const existing of disabled) {
                if (existing.startsWith(`${entry}__`)) {
                    disabled.delete(existing);
                    removed.push(existing);
                }
            }
        }
        if (addToAllowlist || current.mode === 'allowlist') {
            if (!allowed.has(entry)) {
                allowed.add(entry);
                added.push(entry);
            }
        }
    }
    const config = writeTrimConfig({ mode: current.mode, disabled: [...disabled], allowed: [...allowed] }, file);
    return { config, added, removed, rejected };
};
export const disableTools = (names, file = trimFileOf()) => {
    const current = readTrimConfig(file);
    const allowed = new Set(current.allowed);
    const disabled = new Set(current.disabled);
    const added = [];
    const removed = [];
    const rejected = [];
    for (const raw of names) {
        const entry = normalizeEntry(raw);
        if (entry === '' || !isValidToolEntry(entry) || CORE_PROTECTED_TOOLS.has(entry)) {
            rejected.push(raw);
            continue;
        }
        if (allowed.delete(entry)) {
            removed.push(entry);
        }
        if (isMcpServerPrefix(entry)) {
            for (const existing of allowed) {
                if (existing.startsWith(`${entry}__`)) {
                    allowed.delete(existing);
                    removed.push(existing);
                }
            }
        }
        const parentServer = mcpServerOf(entry);
        const needsExplicitDisable = current.mode === 'denylist' || (parentServer !== undefined && allowed.has(parentServer));
        if (needsExplicitDisable && !disabled.has(entry)) {
            disabled.add(entry);
            added.push(entry);
        }
    }
    const config = writeTrimConfig({ mode: current.mode, disabled: [...disabled], allowed: [...allowed] }, file);
    return { config, added, removed, rejected };
};
export const resetTrimConfig = (file = trimFileOf()) => {
    const previous = readTrimConfig(file);
    const config = writeTrimConfig({ mode: 'denylist', disabled: [], allowed: [] }, file);
    const removed = [...new Set([...previous.disabled, ...previous.allowed])].sort();
    return { config, added: [], removed, rejected: [] };
};
const formatMcpSummary = (tools, config) => {
    const stats = new Map();
    for (const tool of tools) {
        const server = mcpServerOf(tool.name);
        if (server === undefined)
            continue;
        const entry = stats.get(server) ?? { total: 0, kept: 0 };
        entry.total += 1;
        if (!isToolTrimmed(tool.name, config)) {
            entry.kept += 1;
        }
        stats.set(server, entry);
    }
    return [...stats.entries()]
        .sort((a, b) => b[1].total - a[1].total || a[0].localeCompare(b[0]))
        .map(([server, { total, kept }]) => {
        const badge = kept === 0 ? '[trimmed]' : kept === total ? '[kept]' : `[${kept}/${total} kept]`;
        return `  - ${server} (${total} tool${total === 1 ? '' : 's'}) ${badge}`;
    });
};
const shortDesc = (desc) => {
    if (desc === '')
        return '';
    const sentence = desc.split(/(?<=[.!?])\s/)[0] ?? desc;
    const clipped = sentence.length <= 72 ? sentence : `${sentence.slice(0, 69).trimEnd()}...`;
    return ` — ${clipped}`;
};
export const formatTrimReport = ({ config, catalog, availableNames = [], }) => {
    const tools = catalog !== undefined && catalog.tools.length > 0
        ? catalog.tools
        : availableNames.map(name => ({ name, description: '', mcp: name.startsWith('mcp__') }));
    const lines = [];
    lines.push(config.mode === 'allowlist'
        ? 'Mode: allowlist (strict — only core coding tools + your allowed list; any new Claude Code tools are auto-trimmed)'
        : 'Mode: denylist (all tools enabled unless explicitly disabled; run `workdesk trim apply` for strict allowlist)');
    if (tools.length > 0) {
        const keptCount = tools.filter(t => !isToolTrimmed(t.name, config)).length;
        const trimmedCount = tools.length - keptCount;
        const stamp = catalog?.updatedAt ? ` (snapshot ${catalog.updatedAt.slice(0, 10)})` : '';
        lines.push(`Live tools: ${tools.length} total (${keptCount} kept, ${trimmedCount} trimmed)${stamp}`);
    }
    else {
        lines.push('Live tools: no snapshot yet — open Claude Code once and Workdesk will record your current tools automatically.');
    }
    lines.push(`Core (always kept): ${[...CORE_PROTECTED_TOOLS].join(', ')}`);
    if (config.allowed.length > 0) {
        lines.push(`Extra allowed (${config.allowed.length}): ${config.allowed.join(', ')}`);
    }
    if (config.disabled.length > 0) {
        lines.push(`Explicitly disabled (${config.disabled.length}): ${config.disabled.join(', ')}`);
    }
    const builtins = tools.filter(t => !t.mcp && !CORE_PROTECTED_TOOLS.has(t.name));
    if (builtins.length > 0) {
        if (config.mode === 'allowlist') {
            const trimmedBuiltins = builtins.filter(t => isToolTrimmed(t.name, config));
            if (trimmedBuiltins.length > 0) {
                lines.push(`Trimmed built-ins (${trimmedBuiltins.length}):`);
                for (const t of trimmedBuiltins) {
                    lines.push(`  - ${t.name}${shortDesc(t.description)}`);
                }
            }
        }
        else {
            const untrimmedBuiltins = builtins.filter(t => !isToolTrimmed(t.name, config));
            if (untrimmedBuiltins.length > 0) {
                lines.push(`Non-core built-ins currently loaded (${untrimmedBuiltins.length} — trimmed by \`workdesk trim apply\`):`);
                for (const t of untrimmedBuiltins) {
                    lines.push(`  - ${t.name}${shortDesc(t.description)}`);
                }
            }
        }
    }
    const mcpLines = formatMcpSummary(tools, config);
    if (mcpLines.length > 0) {
        lines.push('MCP servers in snapshot:');
        lines.push(...mcpLines);
    }
    lines.push('Commands (terminal or Claude Code): `workdesk trim apply [--web]` | `allow <tool|mcp__server>` | `off <name>` | `reset`');
    return lines.join('\n');
};
export const trimCommand = (...args) => {
    let isJson = false;
    let includeWeb = false;
    let availableNames;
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
            availableNames = (args[i + 1] ?? '')
                .split(',')
                .map(item => item.trim())
                .filter(Boolean);
            i += 1;
        }
        else if (arg === '-h' || arg === '--help') {
            process.stdout.write('trim takes [status|apply [--web]|allow <name...>|off <name...>|on <name...>|reset] with optional --json.\n');
            return;
        }
        else {
            positionals.push(arg);
        }
    }
    const sub = (positionals[0] ?? 'status').toLowerCase();
    const rest = positionals.slice(1);
    if (sub === 'snapshot') {
        const raw = readFileSync(0, 'utf8');
        let parsed;
        try {
            parsed = JSON.parse(raw);
        }
        catch {
            process.stderr.write('Invalid JSON on stdin for trim snapshot.\n');
            process.exitCode = 1;
            return;
        }
        if (!Array.isArray(parsed)) {
            process.stderr.write('Expected a JSON array of tools for trim snapshot.\n');
            process.exitCode = 1;
            return;
        }
        const { catalog, changed } = writeToolCatalog(parsed);
        if (isJson) {
            process.stdout.write(`${JSON.stringify({ count: catalog.tools.length, changed, updatedAt: catalog.updatedAt })}\n`);
        }
        else {
            process.stdout.write(`Recorded ${catalog.tools.length} live tool${catalog.tools.length === 1 ? '' : 's'}.\n`);
        }
        return;
    }
    if (sub === 'status' || sub === 'list') {
        const config = readTrimConfig();
        const catalog = readToolCatalog();
        if (isJson) {
            process.stdout.write(`${JSON.stringify({
                ...config,
                catalogCount: catalog?.tools.length ?? 0,
                catalogUpdatedAt: catalog?.updatedAt ?? null,
            })}\n`);
            return;
        }
        process.stdout.write(`${formatTrimReport({ config, catalog, availableNames: availableNames ?? [] })}\n`);
        return;
    }
    if (sub === 'apply' || sub === 'strict') {
        const res = applyAllowlistTrim({ includeWeb });
        const catalog = readToolCatalog();
        if (isJson) {
            process.stdout.write(`${JSON.stringify(res)}\n`);
            return;
        }
        const tools = catalog?.tools ?? [];
        const summary = tools.length > 0
            ? ` (${tools.filter(t => !isToolTrimmed(t.name, res.config)).length} kept, ${tools.filter(t => isToolTrimmed(t.name, res.config)).length} trimmed from your ${tools.length}-tool snapshot)`
            : '';
        const extraLine = res.config.allowed.length > 0 ? `\nExtra allowed: ${res.config.allowed.join(', ')}` : '';
        process.stdout.write(`Allowlist mode enabled${summary}. Core coding tools stay enabled; any new Claude Code or MCP tools added later are auto-trimmed until you run \`workdesk trim allow <name>\`.${extraLine}\nRun /clear or start a new Claude Code session to apply.\n`);
        return;
    }
    if (sub === 'allow' || sub === 'on' || sub === 'enable') {
        if (rest.length === 0) {
            process.stderr.write('Specify at least one tool name or mcp__<server> prefix to allow.\n');
            process.exitCode = 1;
            return;
        }
        const res = allowTools(rest, { addToAllowlist: sub === 'allow' });
        if (isJson) {
            process.stdout.write(`${JSON.stringify(res)}\n`);
            return;
        }
        const parts = [];
        if (res.added.length > 0)
            parts.push(`Allowed: ${res.added.join(', ')}`);
        if (res.removed.length > 0)
            parts.push(`Removed from disabled: ${res.removed.join(', ')}`);
        if (res.rejected.length > 0)
            parts.push(`Invalid (ignored): ${res.rejected.join(', ')}`);
        if (parts.length === 0)
            parts.push('Already enabled.');
        parts.push('Run /clear or start a new Claude Code session to reload tools.');
        process.stdout.write(`${parts.join('\n')}\n`);
        return;
    }
    if (sub === 'off' || sub === 'deny' || sub === 'disable') {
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
        if (res.removed.length > 0)
            parts.push(`Removed from allowlist: ${res.removed.join(', ')}`);
        if (res.added.length > 0)
            parts.push(`Disabled: ${res.added.join(', ')}`);
        if (res.rejected.length > 0)
            parts.push(`Core/invalid (kept enabled): ${res.rejected.join(', ')}`);
        if (parts.length === 0) {
            parts.push(res.config.mode === 'allowlist'
                ? 'Already trimmed by allowlist mode.'
                : 'Already disabled.');
        }
        parts.push('Run /clear or start a new Claude Code session to drop schemas from context.');
        process.stdout.write(`${parts.join('\n')}\n`);
        return;
    }
    if (sub === 'reset') {
        const res = resetTrimConfig();
        if (isJson) {
            process.stdout.write(`${JSON.stringify(res)}\n`);
            return;
        }
        process.stdout.write('Reset to default (all Claude Code tools enabled). Run /clear or start a new session to reload them.\n');
        return;
    }
    process.stderr.write(`Unknown trim subcommand "${sub}". Use status, apply [--web], allow <name...>, off <name...>, on <name...>, or reset.\n`);
    process.exitCode = 1;
};
