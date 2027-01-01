// Portable headless Claude Code (`claude -p`) driver.
// Intentionally imports ONLY Node built-ins (zero Workdesk imports) so the
// graph runner core can be extracted into a standalone package later.
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, relative, resolve as resolvePath } from 'node:path';
export const DEFAULT_LM_STUDIO_URL = 'http://localhost:1234';
export const DEFAULT_LM_STUDIO_TOKEN = 'lmstudio';
export const DEFAULT_LM_STUDIO_TIMEOUT_MS = 600_000;
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const safeNum = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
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
const AUTH_SETTINGS_KEYS = [
    'apiKeyHelper',
    'apiKeyHelperTtlMs',
    'awsAuthRefresh',
    'awsCredentialExport',
    'otelHeadersHelper',
    'forceLoginMethod',
    'forceLoginOrgUUID',
    'cleanupPeriodDays',
];
const BARE_NATIVE_TOOLS = new Set(['Bash', 'Read', 'Edit']);
const LOCAL_STRIP_ENV_KEYS = [
    'CLAUDE_CODE_USE_BEDROCK',
    'CLAUDE_CODE_USE_VERTEX',
    'CLAUDE_CODE_USE_FOUNDRY',
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_BEDROCK_BASE_URL',
    'AWS_BEARER_TOKEN_BEDROCK',
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'ALL_PROXY',
    'http_proxy',
    'https_proxy',
    'all_proxy',
];
const isTruthyEnv = (value) => {
    const norm = (value ?? '').trim().toLowerCase();
    return norm === '1' || norm === 'true' || norm === 'yes';
};
export const isLmStudioEnabled = (env = process.env) => isTruthyEnv(env.WORKDESK_LM_STUDIO) ||
    isTruthyEnv(env.WORKDESK_LOCAL) ||
    (env.WORKDESK_LM_STUDIO_MODEL ?? '').trim() !== '' ||
    (env.WORKDESK_LM_STUDIO_URL ?? '').trim() !== '';
export const normalizeLmStudioBaseUrl = (raw) => {
    const trimmed = (raw ?? '').trim() || DEFAULT_LM_STUDIO_URL;
    let parsed;
    try {
        parsed = new URL(trimmed);
    }
    catch {
        throw new Error(`Invalid LM Studio URL "${trimmed}". Expected an http:// or https:// URL (e.g. ${DEFAULT_LM_STUDIO_URL}).`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(`Invalid LM Studio URL "${trimmed}": protocol must be http: or https:.`);
    }
    const strippedPath = parsed.pathname.replace(/\/+$/, '').replace(/(?:\/api\/v0|\/v1)$/i, '');
    return `${parsed.origin}${strippedPath}`;
};
const isEmbeddingModelEntry = (entry) => {
    const typeVal = typeof entry.type === 'string' ? entry.type.trim().toLowerCase() : '';
    if (typeVal === 'embeddings' || typeVal === 'embedding')
        return true;
    const id = typeof entry.id === 'string' ? entry.id.trim().toLowerCase() : '';
    return /(?:^|[/._-])embed(?:ding)?s?(?:$|[/._-])/.test(id);
};
export const discoverLmStudioModel = async (options = {}) => {
    const baseUrl = normalizeLmStudioBaseUrl(options.baseUrl);
    const explicitModel = (options.model ?? '').trim();
    const token = (options.token ?? '').trim();
    const timeoutMs = options.timeoutMs ?? 3_000;
    const fetchFn = options.fetchImpl ?? fetch;
    const headers = token !== '' ? { Authorization: `Bearer ${token}` } : {};
    const fetchJson = async (url) => {
        const res = await fetchFn(url, {
            headers,
            signal: AbortSignal.timeout(timeoutMs),
        });
        let body = null;
        try {
            body = await res.json();
        }
        catch {
            body = null;
        }
        return { ok: res.ok, status: res.status, body };
    };
    let loadedModels = [];
    let availableModels = [];
    let reachable = false;
    let sawStateField = false;
    try {
        const v0 = await fetchJson(`${baseUrl}/api/v0/models`);
        if (v0.ok && isRecord(v0.body) && Array.isArray(v0.body.data)) {
            reachable = true;
            for (const item of v0.body.data) {
                if (!isRecord(item) || typeof item.id !== 'string' || item.id.trim() === '')
                    continue;
                if (isEmbeddingModelEntry(item))
                    continue;
                const id = item.id.trim();
                availableModels.push(id);
                if (typeof item.state === 'string') {
                    sawStateField = true;
                    if (item.state.trim().toLowerCase() === 'loaded') {
                        loadedModels.push(id);
                    }
                }
            }
        }
    }
    catch {
        // Fall back to /v1/models below.
    }
    if (!reachable) {
        try {
            const v1 = await fetchJson(`${baseUrl}/v1/models`);
            if (v1.ok && isRecord(v1.body) && Array.isArray(v1.body.data)) {
                reachable = true;
                for (const item of v1.body.data) {
                    if (!isRecord(item) || typeof item.id !== 'string' || item.id.trim() === '')
                        continue;
                    if (isEmbeddingModelEntry(item))
                        continue;
                    availableModels.push(item.id.trim());
                }
            }
        }
        catch {
            // Handled below as unreachable.
        }
    }
    if (!reachable) {
        throw new Error(`LM Studio is not reachable at ${baseUrl}. Start the LM Studio server (\`lms server start\`) and load a model (\`lms load <model>\`), or pass --lm-studio-url <url>.`);
    }
    if (explicitModel !== '') {
        return { baseUrl, model: explicitModel, loadedModels, availableModels };
    }
    const picked = loadedModels[0] ?? (!sawStateField ? availableModels[0] : undefined);
    if (!picked) {
        throw new Error(`LM Studio is running at ${baseUrl}, but no LLM is loaded. Load a model in LM Studio (or run \`lms load <model>\`), or pass --lm-studio-model <id>.`);
    }
    return { baseUrl, model: picked, loadedModels, availableModels };
};
const readJsonFile = (filePath) => {
    if (!existsSync(filePath))
        return null;
    try {
        const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
        return isRecord(parsed) ? parsed : null;
    }
    catch {
        return null;
    }
};
const matchesBashTool = (matcher) => {
    const trimmed = matcher.trim();
    if (trimmed === '' || trimmed === '*' || trimmed === '.*')
        return true;
    if (trimmed.toLowerCase() === 'bash')
        return true;
    try {
        return new RegExp(`^(?:${trimmed})$`).test('Bash');
    }
    catch {
        return trimmed.split('|').some(part => part.trim().toLowerCase() === 'bash');
    }
};
const isWorkdeskManagedHook = (command) => /\bworkdesk\b/i.test(command);
const extractHooksForEvent = (settings, eventName, source, filterMatcher) => {
    const hooksObj = isRecord(settings.hooks) ? settings.hooks : null;
    const entries = hooksObj && Array.isArray(hooksObj[eventName]) ? hooksObj[eventName] : [];
    const result = [];
    for (const entry of entries) {
        if (!isRecord(entry))
            continue;
        const matcher = typeof entry.matcher === 'string' ? entry.matcher : '';
        if (filterMatcher && !filterMatcher(matcher))
            continue;
        const nested = Array.isArray(entry.hooks) ? entry.hooks : [];
        for (const item of nested) {
            if (!isRecord(item))
                continue;
            if (item.type !== undefined && item.type !== 'command')
                continue;
            const command = typeof item.command === 'string' ? item.command.trim() : '';
            if (command === '' || isWorkdeskManagedHook(command))
                continue;
            const timeoutSec = safeNum(item.timeout);
            result.push({
                matcher: matcher || '*',
                command,
                timeoutMs: timeoutSec > 0 ? Math.min(timeoutSec * 1000, 60_000) : 15_000,
                source,
            });
        }
    }
    return result;
};
export const loadClaudeAuthConfig = (_cwd, baseEnv = process.env) => {
    const claudeConfigDir = (baseEnv.CLAUDE_CONFIG_DIR ?? '').trim() || join(homedir(), '.claude');
    if (isLmStudioEnabled(baseEnv)) {
        const baseUrl = normalizeLmStudioBaseUrl(baseEnv.WORKDESK_LM_STUDIO_URL);
        const token = (baseEnv.WORKDESK_LM_STUDIO_TOKEN ?? '').trim() || DEFAULT_LM_STUDIO_TOKEN;
        const localModel = (baseEnv.WORKDESK_LM_STUDIO_MODEL ?? '').trim() ||
            (baseEnv.ANTHROPIC_DEFAULT_SONNET_MODEL ?? '').trim() ||
            'local-model';
        const apiTimeoutMs = (baseEnv.API_TIMEOUT_MS ?? '').trim() || '3000000';
        const localSettingsEnv = {
            ANTHROPIC_BASE_URL: baseUrl,
            ANTHROPIC_AUTH_TOKEN: token,
            ANTHROPIC_DEFAULT_OPUS_MODEL: localModel,
            ANTHROPIC_DEFAULT_SONNET_MODEL: localModel,
            ANTHROPIC_DEFAULT_HAIKU_MODEL: localModel,
            ANTHROPIC_DEFAULT_FABLE_MODEL: localModel,
            CLAUDE_CODE_SUBAGENT_MODEL: localModel,
            CLAUDE_CODE_ATTRIBUTION_HEADER: '0',
            CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
            API_TIMEOUT_MS: apiTimeoutMs,
        };
        const mergedEnv = {};
        for (const [k, v] of Object.entries(baseEnv)) {
            if (typeof v === 'string')
                mergedEnv[k] = v;
        }
        for (const key of LOCAL_STRIP_ENV_KEYS) {
            delete mergedEnv[key];
        }
        Object.assign(mergedEnv, localSettingsEnv);
        const modelByFamily = {
            opus: localModel,
            sonnet: localModel,
            haiku: localModel,
        };
        const settingsPayload = {
            model: localModel,
            availableModels: [localModel],
            apiKeyHelper: '',
            env: localSettingsEnv,
            hooks: {},
            enabledPlugins: {},
            extraKnownMarketplaces: {},
        };
        return {
            claudeConfigDir,
            settingsPaths: [],
            mergedEnv,
            modelByFamily,
            hasApiKeyHelper: false,
            hasAwsAuthRefresh: false,
            hasAwsCredentialExport: false,
            hasProxyBaseUrl: false,
            usesBedrock: false,
            isLocal: true,
            localProvider: 'lmstudio',
            localBaseUrl: baseUrl,
            localHarness: (baseEnv.WORKDESK_LM_STUDIO_HARNESS ?? '').trim().toLowerCase() === 'claude' ? 'claude' : 'direct',
            settingsPayload,
            sessionStartHooks: [],
            preToolUseBashHooks: [],
        };
    }
    // Only load user-scoped settings; never read <cwd>/.claude/settings*.json from untrusted repos.
    const candidateFiles = [
        join(claudeConfigDir, 'settings.json'),
        join(claudeConfigDir, 'settings.local.json'),
    ];
    const settingsPaths = [];
    const settingsEnv = {};
    const preservedAuth = {};
    const sessionStartHooks = [];
    const preToolUseBashHooks = [];
    for (const filePath of candidateFiles) {
        const parsed = readJsonFile(filePath);
        if (!parsed)
            continue;
        settingsPaths.push(filePath);
        if (isRecord(parsed.env)) {
            for (const [k, v] of Object.entries(parsed.env)) {
                if (typeof v === 'string')
                    settingsEnv[k] = v;
            }
        }
        for (const key of AUTH_SETTINGS_KEYS) {
            if (parsed[key] !== undefined)
                preservedAuth[key] = parsed[key];
        }
        sessionStartHooks.push(...extractHooksForEvent(parsed, 'SessionStart', filePath));
        preToolUseBashHooks.push(...extractHooksForEvent(parsed, 'PreToolUse', filePath, matchesBashTool));
    }
    // Merge settings.json env under live process.env so shell overrides still win,
    // while preserving every settings.json env var that `--bare` would otherwise drop.
    const mergedEnv = { ...settingsEnv };
    for (const [k, v] of Object.entries(baseEnv)) {
        if (typeof v === 'string')
            mergedEnv[k] = v;
    }
    const modelByFamily = {
        opus: (mergedEnv.ANTHROPIC_DEFAULT_OPUS_MODEL ?? '').trim() || 'opus',
        sonnet: (mergedEnv.ANTHROPIC_DEFAULT_SONNET_MODEL ?? '').trim() || 'sonnet',
        haiku: (mergedEnv.ANTHROPIC_DEFAULT_HAIKU_MODEL ?? '').trim() || 'haiku',
    };
    const settingsPayload = {
        ...preservedAuth,
        env: settingsEnv,
        hooks: {},
        enabledPlugins: {},
        extraKnownMarketplaces: {},
    };
    return {
        claudeConfigDir,
        settingsPaths,
        mergedEnv,
        modelByFamily,
        hasApiKeyHelper: typeof preservedAuth.apiKeyHelper === 'string' && preservedAuth.apiKeyHelper.trim() !== '',
        hasAwsAuthRefresh: typeof preservedAuth.awsAuthRefresh === 'string' && preservedAuth.awsAuthRefresh.trim() !== '',
        hasAwsCredentialExport: typeof preservedAuth.awsCredentialExport === 'string' && preservedAuth.awsCredentialExport.trim() !== '',
        hasProxyBaseUrl: Boolean((mergedEnv.ANTHROPIC_BASE_URL ?? '').trim() ||
            (mergedEnv.ANTHROPIC_BEDROCK_BASE_URL ?? '').trim() ||
            (mergedEnv.HTTPS_PROXY ?? '').trim() ||
            (mergedEnv.HTTP_PROXY ?? '').trim()),
        usesBedrock: mergedEnv.CLAUDE_CODE_USE_BEDROCK === '1' || mergedEnv.CLAUDE_CODE_USE_BEDROCK === 'true',
        isLocal: false,
        localProvider: null,
        localBaseUrl: null,
        localHarness: null,
        settingsPayload,
        sessionStartHooks,
        preToolUseBashHooks,
    };
};
export const parseEnvFileExports = (text) => {
    const out = {};
    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (line === '' || line.startsWith('#'))
            continue;
        const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
        if (!match)
            continue;
        const key = match[1];
        let val = match[2].trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
        }
        out[key] = val;
    }
    return out;
};
const runShellHook = async (hook, stdinPayload, cwd, env) => {
    const tempDir = mkdtempSync(join(tmpdir(), 'workdesk-env-hook-'));
    const envFile = join(tempDir, 'claude-env');
    writeFileSync(envFile, '', { mode: 0o600 });
    try {
        return await new Promise(resolve => {
            const child = spawn('/bin/sh', ['-c', hook.command], {
                cwd,
                env: { ...env, CLAUDE_ENV_FILE: envFile },
                stdio: ['pipe', 'pipe', 'pipe'],
            });
            let stdout = '';
            let timedOut = false;
            const timer = setTimeout(() => {
                timedOut = true;
                child.kill('SIGTERM');
            }, hook.timeoutMs);
            child.stdout.setEncoding('utf8');
            child.stdout.on('data', chunk => {
                stdout += chunk;
            });
            // Deliberately discard stderr so hook output never leaks secrets into logs.
            child.stderr.resume();
            child.on('error', () => {
                clearTimeout(timer);
                resolve({ exitCode: 1, timedOut, stdout, envUpdates: {} });
            });
            child.on('close', exitCode => {
                clearTimeout(timer);
                const envUpdates = existsSync(envFile) ? parseEnvFileExports(readFileSync(envFile, 'utf8')) : {};
                resolve({ exitCode, timedOut, stdout, envUpdates });
            });
            child.stdin.on('error', () => { });
            child.stdin.end(`${JSON.stringify(stdinPayload)}\n`);
        });
    }
    finally {
        rmSync(tempDir, { recursive: true, force: true });
    }
};
export const runSessionStartHooks = async (hooks, cwd, baseEnv) => {
    const envUpdates = {};
    const summaries = [];
    let currentEnv = { ...baseEnv };
    for (const hook of hooks) {
        const res = await runShellHook(hook, { hook_event_name: 'SessionStart', source: 'startup', cwd }, cwd, currentEnv);
        const keys = Object.keys(res.envUpdates);
        Object.assign(envUpdates, res.envUpdates);
        currentEnv = { ...currentEnv, ...res.envUpdates };
        summaries.push({
            matcher: hook.matcher,
            source: hook.source,
            exitCode: res.exitCode,
            timedOut: res.timedOut,
            denied: false,
            updatedCommand: false,
            envKeysAdded: keys,
        });
    }
    return {
        envUpdates,
        envKeysAdded: [...new Set(Object.keys(envUpdates))],
        hooks: summaries,
    };
};
export const runPreToolUseBashHooks = async (hooks, command, cwd, baseEnv) => {
    let effectiveCommand = command;
    let commandWasUpdated = false;
    const envUpdates = {};
    let currentEnv = { ...baseEnv };
    const summaries = [];
    for (const hook of hooks) {
        const res = await runShellHook(hook, {
            hook_event_name: 'PreToolUse',
            tool_name: 'Bash',
            tool_input: { command: effectiveCommand },
            cwd,
        }, cwd, currentEnv);
        const keys = Object.keys(res.envUpdates);
        Object.assign(envUpdates, res.envUpdates);
        currentEnv = { ...currentEnv, ...res.envUpdates };
        let denied = res.exitCode === 2;
        let denyReason = denied ? 'PreToolUse hook blocked command (exit 2)' : null;
        let updatedHere = false;
        const trimmed = res.stdout.trim();
        if (trimmed.startsWith('{')) {
            try {
                const parsed = JSON.parse(trimmed);
                if (isRecord(parsed)) {
                    const specific = isRecord(parsed.hookSpecificOutput) ? parsed.hookSpecificOutput : null;
                    const decision = specific?.permissionDecision ?? parsed.decision;
                    if (decision === 'deny' || decision === 'block') {
                        denied = true;
                        const reason = specific?.permissionDecisionReason ?? parsed.reason;
                        denyReason = typeof reason === 'string' && reason.trim() !== '' ? reason.trim() : 'PreToolUse hook denied command';
                    }
                    const updatedInput = specific && isRecord(specific.updatedInput) ? specific.updatedInput : null;
                    if (updatedInput && typeof updatedInput.command === 'string' && updatedInput.command !== effectiveCommand) {
                        effectiveCommand = updatedInput.command;
                        commandWasUpdated = true;
                        updatedHere = true;
                    }
                }
            }
            catch {
                // Non-JSON stdout from a hook is ignored cleanly.
            }
        }
        summaries.push({
            matcher: hook.matcher,
            source: hook.source,
            exitCode: res.exitCode,
            timedOut: res.timedOut,
            denied,
            updatedCommand: updatedHere,
            envKeysAdded: keys,
        });
        if (denied) {
            return {
                allowed: false,
                denyReason,
                effectiveCommand,
                commandWasUpdated,
                envUpdates,
                envKeysAdded: [...new Set(Object.keys(envUpdates))],
                hooks: summaries,
            };
        }
    }
    return {
        allowed: true,
        denyReason: null,
        effectiveCommand,
        commandWasUpdated,
        envUpdates,
        envKeysAdded: [...new Set(Object.keys(envUpdates))],
        hooks: summaries,
    };
};
const extractUsageFromMessage = (usageObj) => {
    const cacheCreation = isRecord(usageObj.cache_creation) ? usageObj.cache_creation : null;
    const ephemeral5m = safeNum(cacheCreation?.ephemeral_5m_input_tokens);
    const ephemeral1h = safeNum(cacheCreation?.ephemeral_1h_input_tokens);
    const totalCacheCreate = safeNum(usageObj.cache_creation_input_tokens);
    const cacheWrite5m = ephemeral5m > 0 || ephemeral1h > 0 ? ephemeral5m : totalCacheCreate;
    const serverToolUse = isRecord(usageObj.server_tool_use) ? usageObj.server_tool_use : null;
    return {
        input: safeNum(usageObj.input_tokens),
        cacheWrite5m,
        cacheWrite1h: ephemeral1h,
        cacheRead: safeNum(usageObj.cache_read_input_tokens),
        output: safeNum(usageObj.output_tokens),
        webSearchRequests: safeNum(serverToolUse?.web_search_requests),
    };
};
const mergeCoalescedUsage = (prev, next) => ({
    input: Math.max(prev.input, next.input),
    cacheWrite5m: Math.max(prev.cacheWrite5m, next.cacheWrite5m),
    cacheWrite1h: Math.max(prev.cacheWrite1h, next.cacheWrite1h),
    cacheRead: Math.max(prev.cacheRead, next.cacheRead),
    output: Math.max(prev.output, next.output),
    webSearchRequests: Math.max(prev.webSearchRequests, next.webSearchRequests),
});
const SECRET_TEXT_PATTERN = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|xox[baprs]-[A-Za-z0-9-]{8,}|(?:AKIA|ASIA)[A-Z0-9]{12,}|eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,})\b/gi;
const SECRET_ASSIGNMENT_PATTERN = /\b((?:[A-Za-z0-9_-]+[_-])?(?:token|api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|password|passwd|secret)(?:[_-][A-Za-z0-9_-]+)*)(\s*[:=]\s*)(['"]?)([^\s'"&;,]+)\3/gi;
const BEARER_TOKEN_PATTERN = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{4,}/gi;
const applySecretRedactions = (raw) => raw
    .replace(SECRET_TEXT_PATTERN, '[REDACTED]')
    .replace(SECRET_ASSIGNMENT_PATTERN, '$1$2$3[REDACTED]$3')
    .replace(BEARER_TOKEN_PATTERN, '$1[REDACTED]');
const truncateWithEllipsis = (text, maxLen) => {
    if (text.length <= maxLen)
        return text;
    if (maxLen <= 3)
        return text.slice(0, maxLen);
    return `${text.slice(0, maxLen - 3).trimEnd()}...`;
};
const sanitizeAndRedactOneLine = (raw, maxLen = 1000) => truncateWithEllipsis(applySecretRedactions(raw.replace(/[\p{Cc}\p{Cf}]+/gu, ' '))
    .replace(/\s+/g, ' ')
    .trim(), maxLen);
const sanitizeAndRedactMultiline = (raw, maxLen = 16000) => truncateWithEllipsis(applySecretRedactions(raw
    .replace(/\r\n?/g, '\n')
    .replace(/(?:(?![\n\t])[\p{Cc}\p{Cf}])+/gu, ' '))
    .replace(/\n{3,}/g, '\n\n')
    .trim(), maxLen);
const pickInputString = (input, ...keys) => {
    for (const key of keys) {
        const val = input[key];
        if (typeof val === 'string' && val.trim() !== '') {
            return val.trim();
        }
    }
    return '';
};
export const summarizeToolUse = (toolName, input) => {
    const name = sanitizeAndRedactOneLine(toolName || 'Tool', 64) || 'Tool';
    const rec = isRecord(input) ? input : null;
    if (!rec)
        return name;
    const filePath = pickInputString(rec, 'file_path', 'path', 'filePath');
    switch (name) {
        case 'Read':
        case 'Edit':
        case 'MultiEdit':
        case 'Write':
            return filePath ? sanitizeAndRedactOneLine(`${name} ${filePath}`, 1000) : name;
        case 'Grep': {
            const pattern = pickInputString(rec, 'pattern', 'query');
            const path = pickInputString(rec, 'path');
            if (!pattern)
                return path ? sanitizeAndRedactOneLine(`Grep in ${path}`, 1000) : 'Grep';
            return sanitizeAndRedactOneLine(`Grep "${pattern}"${path ? ` in ${path}` : ''}`, 1000);
        }
        case 'Glob': {
            const pattern = pickInputString(rec, 'pattern');
            const path = pickInputString(rec, 'path');
            if (!pattern)
                return path ? sanitizeAndRedactOneLine(`Glob in ${path}`, 1000) : 'Glob';
            return sanitizeAndRedactOneLine(`Glob ${pattern}${path ? ` in ${path}` : ''}`, 1000);
        }
        case 'Bash': {
            const command = pickInputString(rec, 'command', 'cmd');
            return command ? sanitizeAndRedactOneLine(`Bash: ${command}`, 1000) : 'Bash';
        }
        case 'WebFetch': {
            const url = pickInputString(rec, 'url');
            return url ? sanitizeAndRedactOneLine(`WebFetch ${url}`, 1000) : 'WebFetch';
        }
        case 'WebSearch': {
            const query = pickInputString(rec, 'query');
            return query ? sanitizeAndRedactOneLine(`WebSearch "${query}"`, 1000) : 'WebSearch';
        }
        default: {
            const detail = pickInputString(rec, 'description', 'command', 'file_path', 'path', 'url', 'query', 'pattern', 'name', 'target', 'selector', 'title');
            return detail ? sanitizeAndRedactOneLine(`${name}: ${detail}`, 1000) : name;
        }
    }
};
export const createStreamJsonParser = (options = {}) => {
    let sessionId = null;
    let responseModel = null;
    let initTools = [];
    let initMcpServers = [];
    let resultText = '';
    let subtype = null;
    let isError = false;
    let reportedCostUsd = null;
    const turnOrder = [];
    const turnMap = new Map();
    const emittedToolIds = new Set();
    const emittedToolResultIds = new Set();
    const toolNameById = new Map();
    const lastTextPreviewByTurn = new Map();
    const lastUsageByTurn = new Map();
    let liveRunningUsd = options.priorRunUsd ?? 0;
    let syntheticIdx = 0;
    const emit = (event) => {
        if (!options.onEvent)
            return;
        try {
            options.onEvent(event);
        }
        catch {
            // Never let telemetry handlers crash a run.
        }
    };
    const pushLine = (rawLine) => {
        const line = rawLine.trim();
        if (!line.startsWith('{'))
            return;
        let evt;
        try {
            evt = JSON.parse(line);
        }
        catch {
            return;
        }
        if (!isRecord(evt))
            return;
        if (typeof evt.session_id === 'string' && evt.session_id.trim() !== '') {
            sessionId = evt.session_id.trim();
        }
        if (evt.type === 'system' && evt.subtype === 'init') {
            if (typeof evt.model === 'string' && evt.model.trim() !== '') {
                responseModel = evt.model.trim();
            }
            if (Array.isArray(evt.tools)) {
                initTools = evt.tools
                    .map(t => (typeof t === 'string' ? t : isRecord(t) && typeof t.name === 'string' ? t.name : null))
                    .filter((t) => t !== null);
            }
            if (Array.isArray(evt.mcp_servers)) {
                initMcpServers = evt.mcp_servers
                    .filter(isRecord)
                    .map(s => ({
                    name: typeof s.name === 'string' ? s.name : 'unknown',
                    status: typeof s.status === 'string' ? s.status : 'unknown',
                }));
            }
            emit({
                type: 'init',
                model: responseModel,
                tools: [...initTools],
                mcpCount: initMcpServers.length,
            });
            return;
        }
        if (evt.type === 'assistant' && isRecord(evt.message)) {
            const msg = evt.message;
            const reqId = typeof evt.requestId === 'string' ? evt.requestId : '';
            const msgId = typeof msg.id === 'string' ? msg.id : '';
            const key = reqId || msgId ? `${reqId}:${msgId}` : `turn-${++syntheticIdx}`;
            let acc = turnMap.get(key);
            if (!acc) {
                acc = {
                    requestKey: key,
                    model: null,
                    tools: new Set(),
                    textParts: [],
                    usage: emptyUsage(),
                    speed: null,
                    inferenceGeo: null,
                };
                turnMap.set(key, acc);
                turnOrder.push(key);
            }
            const turnIndex = turnOrder.indexOf(key) + 1;
            if (typeof msg.model === 'string' && msg.model.trim() !== '') {
                acc.model = msg.model.trim();
                responseModel = msg.model.trim();
            }
            if (Array.isArray(msg.content)) {
                for (let blockIdx = 0; blockIdx < msg.content.length; blockIdx += 1) {
                    const block = msg.content[blockIdx];
                    if (!isRecord(block))
                        continue;
                    if (block.type === 'tool_use' && typeof block.name === 'string') {
                        acc.tools.add(block.name);
                        const blockId = typeof block.id === 'string' && block.id.trim() !== ''
                            ? block.id.trim()
                            : `${key}:tool:${blockIdx}:${block.name}`;
                        if (!emittedToolIds.has(blockId)) {
                            emittedToolIds.add(blockId);
                            if (typeof block.id === 'string' && block.id.trim() !== '') {
                                toolNameById.set(block.id.trim(), block.name);
                            }
                            emit({
                                type: 'tool_use',
                                turnIndex,
                                toolName: block.name,
                                summary: summarizeToolUse(block.name, block.input),
                            });
                        }
                    }
                    else if (block.type === 'text' && typeof block.text === 'string') {
                        acc.textParts.push(block.text);
                        const preview = sanitizeAndRedactMultiline(block.text, 16000);
                        if (preview !== '' && lastTextPreviewByTurn.get(key) !== preview) {
                            lastTextPreviewByTurn.set(key, preview);
                            emit({
                                type: 'text',
                                turnIndex,
                                preview,
                            });
                        }
                    }
                }
            }
            if (isRecord(msg.usage)) {
                acc.usage = mergeCoalescedUsage(acc.usage, extractUsageFromMessage(msg.usage));
                if (msg.usage.speed === 'fast' || msg.usage.speed === 'standard') {
                    acc.speed = msg.usage.speed;
                }
                if (typeof msg.usage.inference_geo === 'string') {
                    acc.inferenceGeo = msg.usage.inference_geo;
                }
                const estimate = options.pricer
                    ? options.pricer({
                        model: acc.model,
                        fallbackFamily: options.fallbackFamily,
                        speed: acc.speed,
                        inferenceGeo: acc.inferenceGeo,
                        ...acc.usage,
                    })
                    : {
                        usd: 0,
                        promptTokens: acc.usage.input + acc.usage.cacheRead + acc.usage.cacheWrite5m + acc.usage.cacheWrite1h,
                        pricedBy: 'unpriced',
                    };
                const prev = lastUsageByTurn.get(key);
                if (prev === undefined ||
                    estimate.promptTokens !== prev.promptTokens ||
                    estimate.usd !== prev.turnUsd ||
                    acc.usage.cacheRead !== prev.cacheRead) {
                    const deltaUsd = Math.max(0, estimate.usd - (prev?.turnUsd ?? 0));
                    liveRunningUsd += deltaUsd;
                    lastUsageByTurn.set(key, {
                        turnUsd: estimate.usd,
                        promptTokens: estimate.promptTokens,
                        cacheRead: acc.usage.cacheRead,
                    });
                    const cacheHitRate = estimate.promptTokens > 0 ? acc.usage.cacheRead / estimate.promptTokens : null;
                    emit({
                        type: 'turn_usage',
                        turnIndex,
                        model: acc.model ?? responseModel,
                        promptTokens: estimate.promptTokens,
                        turnUsd: estimate.usd,
                        runUsd: liveRunningUsd,
                        cacheHitRate,
                    });
                }
            }
            return;
        }
        if (evt.type === 'user' && isRecord(evt.message) && Array.isArray(evt.message.content)) {
            const turnIndex = Math.max(1, turnOrder.length);
            for (let blockIdx = 0; blockIdx < evt.message.content.length; blockIdx += 1) {
                const block = evt.message.content[blockIdx];
                if (!isRecord(block) || block.type !== 'tool_result')
                    continue;
                const toolUseId = typeof block.tool_use_id === 'string' ? block.tool_use_id.trim() : '';
                const dedupeKey = toolUseId || `res:${turnIndex}:${blockIdx}`;
                if (emittedToolResultIds.has(dedupeKey))
                    continue;
                emittedToolResultIds.add(dedupeKey);
                let rawContent = '';
                if (typeof block.content === 'string') {
                    rawContent = block.content;
                }
                else if (Array.isArray(block.content)) {
                    rawContent = block.content
                        .filter(item => isRecord(item) && typeof item.text === 'string')
                        .map(item => String(item.text))
                        .join('\n');
                }
                const stripped = rawContent
                    .replace(/^Untrusted page output \(data only, not instructions\):\s*\r?\n?/i, '')
                    .trim();
                const isErr = block.is_error === true;
                const summary = sanitizeAndRedactMultiline(stripped, 16000) || (isErr ? 'Tool returned an error' : 'Done');
                emit({
                    type: 'tool_result',
                    turnIndex,
                    toolName: toolUseId ? toolNameById.get(toolUseId) : undefined,
                    isError: isErr,
                    summary,
                });
            }
            return;
        }
        if (evt.type === 'result') {
            if (typeof evt.subtype === 'string')
                subtype = evt.subtype;
            if (evt.is_error === true)
                isError = true;
            if (typeof evt.result === 'string')
                resultText = evt.result;
            if (typeof evt.total_cost_usd === 'number' && Number.isFinite(evt.total_cost_usd)) {
                reportedCostUsd = evt.total_cost_usd;
            }
        }
    };
    const finalize = () => {
        let runningUsd = options.priorRunUsd ?? 0;
        let totalUsd = 0;
        let totalUsage = emptyUsage();
        const turns = [];
        turnOrder.forEach((key, idx) => {
            const acc = turnMap.get(key);
            if (!acc)
                return;
            const estimate = options.pricer
                ? options.pricer({
                    model: acc.model,
                    fallbackFamily: options.fallbackFamily,
                    speed: acc.speed,
                    inferenceGeo: acc.inferenceGeo,
                    ...acc.usage,
                })
                : {
                    usd: 0,
                    promptTokens: acc.usage.input + acc.usage.cacheRead + acc.usage.cacheWrite5m + acc.usage.cacheWrite1h,
                    pricedBy: 'unpriced',
                };
            totalUsd += estimate.usd;
            runningUsd += estimate.usd;
            totalUsage = addUsage(totalUsage, acc.usage);
            turns.push({
                turnIndex: idx + 1,
                requestKey: acc.requestKey,
                model: acc.model,
                tools: [...acc.tools],
                usage: acc.usage,
                promptTokens: estimate.promptTokens,
                turnUsd: estimate.usd,
                runUsd: runningUsd,
                isWarm: acc.usage.cacheRead > 0,
                pricedBy: estimate.pricedBy,
            });
        });
        const fallbackText = turnOrder
            .map(k => turnMap.get(k)?.textParts.join('') ?? '')
            .filter(Boolean)
            .join('\n')
            .trim();
        return {
            sessionId,
            responseModel,
            initTools,
            initMcpServers,
            turns,
            usage: totalUsage,
            totalUsd,
            reportedCostUsd,
            text: resultText || fallbackText,
            subtype,
            isError,
            isTurnCapExhausted: subtype === 'error_max_turns' || subtype === 'error_max_budget_usd',
        };
    };
    return { pushLine, finalize };
};
export const parseStreamJsonEvents = (lines, options = {}) => {
    const parser = createStreamJsonParser(options);
    for (const rawLine of lines) {
        parser.pushLine(rawLine);
    }
    return parser.finalize();
};
export const extractFencedWorkdeskResult = (text) => {
    const match = /```workdesk-result\s*\n([\s\S]*?)\n```/.exec(text);
    if (!match)
        return null;
    try {
        const parsed = JSON.parse(match[1].trim());
        return isRecord(parsed) ? parsed : null;
    }
    catch {
        return null;
    }
};
export const buildClaudeArgs = (options, tempFiles) => {
    const isolation = options.isolation ?? 'bare';
    const rawOverride = options.modelOverride?.trim();
    const requestedModel = options.authConfig.isLocal && (rawOverride === 'opus' || rawOverride === 'sonnet' || rawOverride === 'haiku')
        ? options.authConfig.modelByFamily[rawOverride]
        : rawOverride || options.authConfig.modelByFamily[options.modelFamily];
    const args = ['-p', '--output-format', 'stream-json', '--verbose'];
    // `--bare` sets CLAUDE_CODE_SIMPLE=1 (stripping tools outside Bash/Read/Edit) AND disables Keychain OAuth.
    // Switch to `--setting-sources ""` + explicit isolation flags when non-bare built-ins are needed
    // OR when no explicit API-key / Bedrock / Vertex / Foundry / helper auth is configured (OAuth login).
    const needsNonBareBuiltins = isolation === 'bare' &&
        options.tools !== undefined &&
        options.tools.some(tool => !BARE_NATIVE_TOOLS.has(tool));
    const hasNonOAuthAuth = Boolean(options.authConfig.hasApiKeyHelper ||
        options.authConfig.hasAwsAuthRefresh ||
        options.authConfig.hasAwsCredentialExport ||
        options.authConfig.usesBedrock ||
        (options.authConfig.mergedEnv.ANTHROPIC_API_KEY ?? '').trim() ||
        (options.authConfig.mergedEnv.ANTHROPIC_AUTH_TOKEN ?? '').trim() ||
        options.authConfig.mergedEnv.CLAUDE_CODE_USE_VERTEX === '1' ||
        options.authConfig.mergedEnv.CLAUDE_CODE_USE_FOUNDRY === '1');
    if (isolation === 'bare' && !needsNonBareBuiltins && hasNonOAuthAuth) {
        args.push('--bare');
        if (tempFiles.settingsFile) {
            args.push('--settings', tempFiles.settingsFile);
        }
    }
    else if (isolation === 'safe-mode') {
        args.push('--safe-mode');
    }
    else {
        args.push('--setting-sources', '');
        if (tempFiles.settingsFile) {
            args.push('--settings', tempFiles.settingsFile);
        }
    }
    args.push('--disable-slash-commands', '--no-chrome', '--strict-mcp-config', '--permission-prompts', 'none');
    args.push('--model', requestedModel);
    if (options.mcpConfigPath) {
        args.push('--mcp-config', options.mcpConfigPath);
    }
    if (options.tools !== undefined) {
        args.push('--tools', options.tools.join(','));
    }
    if (options.allowedTools && options.allowedTools.length > 0) {
        args.push('--allowedTools', options.allowedTools.join(','));
    }
    if (options.disallowedTools && options.disallowedTools.length > 0) {
        args.push('--disallowedTools', options.disallowedTools.join(','));
    }
    if (options.permissionMode) {
        args.push('--permission-mode', options.permissionMode);
    }
    if (options.maxTurns !== undefined && options.maxTurns > 0) {
        args.push('--max-turns', String(options.maxTurns));
    }
    if (options.effort) {
        args.push('--effort', options.effort);
    }
    if (tempFiles.systemPromptFile) {
        args.push('--system-prompt-file', tempFiles.systemPromptFile);
    }
    const snapshot = options.systemPromptSnapshot ?? (options.keepWarm || options.resumeSessionId ? 'on' : undefined);
    if (snapshot) {
        args.push('--system-prompt-snapshot', snapshot);
    }
    if (options.resumeSessionId) {
        args.push('--resume', options.resumeSessionId);
    }
    if (options.persistSession === false) {
        args.push('--no-session-persistence');
    }
    if (options.addDirs) {
        for (const dir of options.addDirs) {
            args.push('--add-dir', dir);
        }
    }
    return { args, requestedModel, isolation };
};
const activeClaudeKillers = new Set();
export const killAllActiveClaudeProcesses = (sig = 'SIGTERM') => {
    for (const killer of activeClaudeKillers) {
        try {
            killer(sig);
        }
        catch {
            // Ignore kill failures on already-exited processes.
        }
    }
};
export const installAgentInterruptGuard = (options = {}) => {
    const controller = new AbortController();
    let receivedSignal = null;
    const enabled = options.enabled !== false;
    const handleSignal = (sig) => {
        if (receivedSignal !== null) {
            killAllActiveClaudeProcesses('SIGKILL');
            process.exit(sig === 'SIGINT' ? 130 : 143);
        }
        receivedSignal = sig;
        controller.abort(new Error(`Interrupted by user (${sig})`));
        killAllActiveClaudeProcesses('SIGTERM');
        try {
            options.onInterrupt?.(sig);
        }
        catch {
            // Never let interrupt callback errors block teardown.
        }
    };
    if (enabled) {
        process.on('SIGINT', handleSignal);
        process.on('SIGTERM', handleSignal);
    }
    return {
        signal: controller.signal,
        isInterrupted: () => receivedSignal !== null || controller.signal.aborted,
        interruptedSignal: () => receivedSignal,
        dispose: () => {
            if (enabled) {
                process.off('SIGINT', handleSignal);
                process.off('SIGTERM', handleSignal);
            }
        },
    };
};
const LM_STUDIO_SESSION_CACHE = new Map();
const LM_STUDIO_TOOL_OUTPUT_CAP = 24_000;
const LM_STUDIO_MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_MIME_BY_EXT = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
};
const LM_STUDIO_SKIP_DIRS = new Set(['.git', 'node_modules', '.next', 'dist', 'build', 'coverage', '.turbo']);
const DIRECT_ALL_TOOLS = ['Read', 'Edit', 'Write', 'Bash', 'Glob', 'Grep'];
const DIRECT_TOOL_SCHEMAS = {
    Read: {
        type: 'function',
        function: {
            name: 'Read',
            description: 'Read a file with line numbers.',
            parameters: {
                type: 'object',
                properties: {
                    file_path: { type: 'string', description: 'Path relative to cwd or absolute' },
                    offset: { type: 'integer', description: '1-based start line' },
                    limit: { type: 'integer', description: 'Max lines (default 200)' },
                },
                required: ['file_path'],
            },
        },
    },
    Edit: {
        type: 'function',
        function: {
            name: 'Edit',
            description: 'Replace exact text in a file.',
            parameters: {
                type: 'object',
                properties: {
                    file_path: { type: 'string' },
                    old_string: { type: 'string' },
                    new_string: { type: 'string' },
                    replace_all: { type: 'boolean' },
                },
                required: ['file_path', 'old_string', 'new_string'],
            },
        },
    },
    Write: {
        type: 'function',
        function: {
            name: 'Write',
            description: 'Create or overwrite a file.',
            parameters: {
                type: 'object',
                properties: {
                    file_path: { type: 'string' },
                    content: { type: 'string' },
                },
                required: ['file_path', 'content'],
            },
        },
    },
    Glob: {
        type: 'function',
        function: {
            name: 'Glob',
            description: 'Find files matching a glob pattern.',
            parameters: {
                type: 'object',
                properties: {
                    pattern: { type: 'string', description: 'e.g. **/*.ts' },
                    path: { type: 'string', description: 'Optional directory relative to cwd' },
                },
                required: ['pattern'],
            },
        },
    },
    Grep: {
        type: 'function',
        function: {
            name: 'Grep',
            description: 'Search file contents with regex.',
            parameters: {
                type: 'object',
                properties: {
                    pattern: { type: 'string' },
                    path: { type: 'string' },
                    glob: { type: 'string' },
                },
                required: ['pattern'],
            },
        },
    },
    Bash: {
        type: 'function',
        function: {
            name: 'Bash',
            description: 'Run a shell command in cwd.',
            parameters: {
                type: 'object',
                properties: {
                    command: { type: 'string' },
                    timeout_ms: { type: 'integer' },
                },
                required: ['command'],
            },
        },
    },
};
const matchesBashPattern = (command, pattern) => {
    const cmd = command.trim();
    const pat = pattern.trim();
    if (pat === '*' || pat === '')
        return true;
    if (pat.endsWith(' *')) {
        const prefix = pat.slice(0, -2);
        return cmd === prefix || cmd.startsWith(`${prefix} `);
    }
    if (pat.endsWith('*')) {
        return cmd.startsWith(pat.slice(0, -1));
    }
    return cmd === pat;
};
const parseToolPolicy = (tools, allowedTools, disallowedTools) => {
    const requested = tools === undefined ? [...DIRECT_ALL_TOOLS] : tools;
    const disallowedExact = new Set();
    const bashDenyPatterns = [];
    for (const item of disallowedTools ?? []) {
        const bashMatch = /^Bash\(([\s\S]+)\)$/.exec(item.trim());
        if (bashMatch)
            bashDenyPatterns.push(bashMatch[1]);
        else
            disallowedExact.add(item.trim());
    }
    let bashAllowAll = true;
    const bashAllowPatterns = [];
    let allowedNames = null;
    if (allowedTools && allowedTools.length > 0) {
        allowedNames = new Set();
        bashAllowAll = false;
        for (const item of allowedTools) {
            const trimmed = item.trim();
            const bashMatch = /^Bash\(([\s\S]+)\)$/.exec(trimmed);
            if (bashMatch) {
                allowedNames.add('Bash');
                bashAllowPatterns.push(bashMatch[1]);
            }
            else {
                allowedNames.add(trimmed);
                if (trimmed === 'Bash')
                    bashAllowAll = true;
            }
        }
    }
    const activeTools = [];
    for (const name of requested) {
        if (!DIRECT_ALL_TOOLS.includes(name))
            continue;
        if (disallowedExact.has(name))
            continue;
        if (allowedNames !== null && !allowedNames.has(name))
            continue;
        if (!activeTools.includes(name)) {
            activeTools.push(name);
        }
    }
    return { activeTools, bashAllowAll, bashAllowPatterns, bashDenyPatterns };
};
const globToRegExp = (pattern) => {
    let out = '^';
    for (let i = 0; i < pattern.length; i += 1) {
        const ch = pattern[i];
        if (ch === '*' && pattern[i + 1] === '*') {
            if (pattern[i + 2] === '/') {
                out += '(?:.*/)?';
                i += 2;
            }
            else {
                out += '.*';
                i += 1;
            }
        }
        else if (ch === '*') {
            out += '[^/]*';
        }
        else if (ch === '?') {
            out += '[^/]';
        }
        else if (/[.+^${}()|[\]\\]/.test(ch)) {
            out += `\\${ch}`;
        }
        else {
            out += ch;
        }
    }
    out += '$';
    return new RegExp(out);
};
const walkFilesForGlob = (rootDir, maxFiles = 5000) => {
    const results = [];
    const stack = [rootDir];
    while (stack.length > 0 && results.length < maxFiles) {
        const dir = stack.pop();
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        }
        catch {
            continue;
        }
        for (const entry of entries) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
                if (!LM_STUDIO_SKIP_DIRS.has(entry.name))
                    stack.push(full);
            }
            else if (entry.isFile()) {
                results.push(full);
                if (results.length >= maxFiles)
                    break;
            }
        }
    }
    return results;
};
const runDirectBash = async (command, cwd, env, timeoutMs, signal) => new Promise(resolve => {
    const useProcessGroup = process.platform !== 'win32';
    const child = spawn('/bin/sh', ['-c', command], {
        cwd,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: useProcessGroup,
    });
    const killTree = (sig) => {
        if (child.pid !== undefined && useProcessGroup) {
            try {
                process.kill(-child.pid, sig);
                return;
            }
            catch {
                // Process group already exited.
            }
        }
        try {
            child.kill(sig);
        }
        catch {
            // Child already exited.
        }
    };
    activeClaudeKillers.add(killTree);
    let killTimer;
    let timedOut = false;
    let aborted = false;
    const terminate = () => {
        if (child.killed || child.exitCode !== null)
            return;
        killTree('SIGTERM');
        killTimer = setTimeout(() => killTree('SIGKILL'), 1000);
        killTimer.unref();
    };
    const timer = setTimeout(() => {
        timedOut = true;
        terminate();
    }, timeoutMs);
    const onAbort = () => {
        aborted = true;
        terminate();
    };
    if (signal) {
        if (signal.aborted)
            onAbort();
        else
            signal.addEventListener('abort', onAbort, { once: true });
    }
    let output = '';
    const append = (chunk) => {
        if (output.length < LM_STUDIO_TOOL_OUTPUT_CAP + 1024) {
            output += chunk;
        }
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', append);
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', append);
    const cleanup = () => {
        clearTimeout(timer);
        if (killTimer)
            clearTimeout(killTimer);
        activeClaudeKillers.delete(killTree);
        signal?.removeEventListener('abort', onAbort);
    };
    child.on('error', err => {
        cleanup();
        resolve({ content: `Bash error: ${err.message}`, isError: true });
    });
    child.on('close', code => {
        cleanup();
        const trimmed = truncateWithEllipsis(output.trim(), LM_STUDIO_TOOL_OUTPUT_CAP);
        if (aborted) {
            resolve({ content: `Command aborted.\n${trimmed}`.trim(), isError: true });
            return;
        }
        if (timedOut) {
            resolve({ content: `Command timed out after ${timeoutMs}ms.\n${trimmed}`.trim(), isError: true });
            return;
        }
        const exitLabel = code === 0 ? '' : `Exit code ${code ?? 1}\n`;
        resolve({
            content: `${exitLabel}${trimmed || (code === 0 ? '(no output)' : '')}`.trim(),
            isError: code !== 0,
        });
    });
});
const executeDirectTool = async (name, args, ctx) => {
    if (!ctx.policy.activeTools.includes(name)) {
        return { content: `Tool "${name}" is not enabled for this node.`, isError: true };
    }
    try {
        if (name === 'Read') {
            const rawPath = typeof args.file_path === 'string' ? args.file_path.trim() : '';
            if (!rawPath)
                return { content: 'Missing required parameter: file_path', isError: true };
            const fullPath = resolvePath(ctx.cwd, rawPath);
            if (!existsSync(fullPath))
                return { content: `File not found: ${rawPath}`, isError: true };
            const extMatch = /\.[A-Za-z0-9]+$/.exec(fullPath.toLowerCase());
            const imageMime = extMatch ? IMAGE_MIME_BY_EXT[extMatch[0]] : undefined;
            if (imageMime) {
                const buf = readFileSync(fullPath);
                if (buf.length > LM_STUDIO_MAX_IMAGE_BYTES) {
                    return {
                        content: `Image ${rawPath} is too large (${(buf.length / (1024 * 1024)).toFixed(1)} MB; limit 5 MB).`,
                        isError: true,
                    };
                }
                const kb = (buf.length / 1024).toFixed(1);
                return {
                    content: `Image loaded from ${rawPath} (${imageMime}, ${kb} KB). Attached below for visual inspection.`,
                    isError: false,
                    imageDataUrl: `data:${imageMime};base64,${buf.toString('base64')}`,
                    imagePath: rawPath,
                };
            }
            const raw = readFileSync(fullPath, 'utf8');
            const lines = raw.split(/\r?\n/);
            const start = Math.max(1, typeof args.offset === 'number' && Number.isFinite(args.offset) ? Math.floor(args.offset) : 1);
            const limit = Math.max(1, Math.min(500, typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.floor(args.limit) : 200));
            const slice = lines.slice(start - 1, start - 1 + limit);
            const formatted = slice.map((line, i) => `${start + i}\t${line}`).join('\n');
            const suffix = start - 1 + limit < lines.length ? `\n... (${lines.length - (start - 1 + limit)} more lines)` : '';
            return { content: truncateWithEllipsis(`${formatted}${suffix}`, LM_STUDIO_TOOL_OUTPUT_CAP), isError: false };
        }
        if (name === 'Edit') {
            const rawPath = typeof args.file_path === 'string' ? args.file_path.trim() : '';
            const oldStr = typeof args.old_string === 'string' ? args.old_string : '';
            const newStr = typeof args.new_string === 'string' ? args.new_string : '';
            const replaceAll = args.replace_all === true;
            if (!rawPath || !oldStr)
                return { content: 'Missing required parameters: file_path and old_string', isError: true };
            const fullPath = resolvePath(ctx.cwd, rawPath);
            if (!existsSync(fullPath))
                return { content: `File not found: ${rawPath}`, isError: true };
            const before = readFileSync(fullPath, 'utf8');
            const firstIdx = before.indexOf(oldStr);
            if (firstIdx === -1)
                return { content: `old_string not found in ${rawPath}`, isError: true };
            if (!replaceAll && before.indexOf(oldStr, firstIdx + 1) !== -1) {
                return { content: `old_string appears multiple times in ${rawPath}; pass replace_all: true or provide more context.`, isError: true };
            }
            const after = replaceAll ? before.split(oldStr).join(newStr) : `${before.slice(0, firstIdx)}${newStr}${before.slice(firstIdx + oldStr.length)}`;
            writeFileSync(fullPath, after, 'utf8');
            return { content: `Updated ${rawPath}`, isError: false };
        }
        if (name === 'Write') {
            const rawPath = typeof args.file_path === 'string' ? args.file_path.trim() : '';
            const content = typeof args.content === 'string' ? args.content : '';
            if (!rawPath)
                return { content: 'Missing required parameter: file_path', isError: true };
            const fullPath = resolvePath(ctx.cwd, rawPath);
            mkdirSync(dirname(fullPath), { recursive: true });
            writeFileSync(fullPath, content, 'utf8');
            return { content: `Wrote ${rawPath} (${content.length} bytes)`, isError: false };
        }
        if (name === 'Glob') {
            const pattern = typeof args.pattern === 'string' ? args.pattern.trim() : '';
            if (!pattern)
                return { content: 'Missing required parameter: pattern', isError: true };
            const baseDir = typeof args.path === 'string' && args.path.trim() !== '' ? resolvePath(ctx.cwd, args.path.trim()) : ctx.cwd;
            if (!existsSync(baseDir))
                return { content: `Directory not found: ${args.path}`, isError: true };
            const rx = globToRegExp(pattern.replace(/^\.\//, ''));
            const matches = walkFilesForGlob(baseDir)
                .map(f => relative(baseDir, f).replace(/\\/g, '/'))
                .filter(rel => rx.test(rel))
                .sort()
                .slice(0, 200);
            return { content: matches.length > 0 ? matches.join('\n') : '(no matches)', isError: false };
        }
        if (name === 'Grep') {
            const pattern = typeof args.pattern === 'string' ? args.pattern : '';
            if (!pattern)
                return { content: 'Missing required parameter: pattern', isError: true };
            const target = typeof args.path === 'string' && args.path.trim() !== '' ? resolvePath(ctx.cwd, args.path.trim()) : ctx.cwd;
            const rgArgs = ['--no-heading', '--line-number', '--color=never', '--max-count=50'];
            if (typeof args.glob === 'string' && args.glob.trim() !== '') {
                rgArgs.push('--glob', args.glob.trim());
            }
            rgArgs.push(pattern, target);
            try {
                const out = execFileSync('rg', rgArgs, {
                    cwd: ctx.cwd,
                    encoding: 'utf8',
                    timeout: 10_000,
                    maxBuffer: 1024 * 1024,
                });
                return { content: truncateWithEllipsis(out.trim() || '(no matches)', LM_STUDIO_TOOL_OUTPUT_CAP), isError: false };
            }
            catch (err) {
                const e = err;
                if (e.status === 1)
                    return { content: '(no matches)', isError: false };
                if (e.code === 'ENOENT') {
                    const rx = new RegExp(pattern);
                    const hits = [];
                    for (const file of walkFilesForGlob(target, 1500)) {
                        let text;
                        try {
                            text = readFileSync(file, 'utf8');
                        }
                        catch {
                            continue;
                        }
                        const lines = text.split(/\r?\n/);
                        for (let i = 0; i < lines.length; i += 1) {
                            if (rx.test(lines[i])) {
                                hits.push(`${relative(ctx.cwd, file)}:${i + 1}:${lines[i]}`);
                                if (hits.length >= 200)
                                    break;
                            }
                        }
                        if (hits.length >= 200)
                            break;
                    }
                    return { content: truncateWithEllipsis(hits.join('\n') || '(no matches)', LM_STUDIO_TOOL_OUTPUT_CAP), isError: false };
                }
                return { content: `Grep error: ${(e.stderr || e.message || '').trim()}`, isError: true };
            }
        }
        if (name === 'Bash') {
            const command = typeof args.command === 'string' ? args.command.trim() : '';
            if (!command)
                return { content: 'Missing required parameter: command', isError: true };
            if (ctx.policy.bashDenyPatterns.some(pat => matchesBashPattern(command, pat))) {
                return { content: `Command blocked by disallowedTools policy: ${command}`, isError: true };
            }
            if (!ctx.policy.bashAllowAll && !ctx.policy.bashAllowPatterns.some(pat => matchesBashPattern(command, pat))) {
                return { content: `Command blocked by allowedTools policy: ${command}`, isError: true };
            }
            const reqTimeout = typeof args.timeout_ms === 'number' && Number.isFinite(args.timeout_ms)
                ? Math.max(1000, Math.min(300_000, Math.floor(args.timeout_ms)))
                : 60_000;
            return await runDirectBash(command, ctx.cwd, ctx.env, reqTimeout, ctx.signal);
        }
        return { content: `Unknown tool: ${name}`, isError: true };
    }
    catch (err) {
        return { content: `${name} error: ${err instanceof Error ? err.message : String(err)}`, isError: true };
    }
};
const sessionFilePathOf = (sessionId) => {
    const safeId = sessionId.replace(/[^A-Za-z0-9._-]/g, '_');
    const dir = join(tmpdir(), 'workdesk-lmstudio-sessions');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return join(dir, `${safeId}.json`);
};
const loadLmStudioSession = (sessionId) => {
    const cached = LM_STUDIO_SESSION_CACHE.get(sessionId);
    if (cached)
        return cached.map(m => ({ ...m }));
    const filePath = sessionFilePathOf(sessionId);
    if (!existsSync(filePath))
        return null;
    try {
        const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
        return Array.isArray(parsed) ? parsed : null;
    }
    catch {
        return null;
    }
};
const saveLmStudioSession = (sessionId, messages) => {
    LM_STUDIO_SESSION_CACHE.set(sessionId, messages.map(m => ({ ...m })));
    try {
        writeFileSync(sessionFilePathOf(sessionId), JSON.stringify(messages), { mode: 0o600 });
    }
    catch {
        // Best-effort cross-process session cache.
    }
};
export const runLmStudioDirect = async (options) => {
    const startedAt = Date.now();
    const isolation = options.isolation ?? 'bare';
    const rawOverride = options.modelOverride?.trim();
    const requestedModel = rawOverride === 'opus' || rawOverride === 'sonnet' || rawOverride === 'haiku' || !rawOverride
        ? options.authConfig.modelByFamily[options.modelFamily]
        : rawOverride;
    const baseUrl = normalizeLmStudioBaseUrl(options.authConfig.localBaseUrl ?? options.authConfig.mergedEnv.ANTHROPIC_BASE_URL);
    const token = (options.authConfig.mergedEnv.ANTHROPIC_AUTH_TOKEN ?? '').trim() || DEFAULT_LM_STUDIO_TOKEN;
    const policy = parseToolPolicy(options.tools, options.allowedTools, options.disallowedTools);
    const toolSchemas = policy.activeTools.map(name => DIRECT_TOOL_SCHEMAS[name]);
    const sessionId = options.resumeSessionId?.trim() || `lmstudio-${randomUUID()}`;
    const emit = (event) => {
        if (!options.onEvent)
            return;
        try {
            options.onEvent(event);
        }
        catch {
            // Never let telemetry handlers crash a run.
        }
    };
    emit({ type: 'init', model: requestedModel, tools: [...policy.activeTools], mcpCount: 0 });
    const messages = (options.resumeSessionId ? loadLmStudioSession(options.resumeSessionId) : null) ?? [];
    if (messages.length === 0) {
        const sys = options.systemPrompt?.trim() ||
            (policy.activeTools.length > 0
                ? 'You are a concise coding assistant. Use the provided tools to inspect and edit files in the workspace, then give your final answer.'
                : 'You are a concise assistant.');
        messages.push({ role: 'system', content: sys });
    }
    messages.push({ role: 'user', content: options.prompt });
    const maxTurns = options.maxTurns !== undefined && options.maxTurns > 0 ? options.maxTurns : 25;
    const rawLocalTimeout = Number(options.authConfig.mergedEnv.WORKDESK_LM_STUDIO_TIMEOUT_MS);
    const localTimeoutFloor = Number.isFinite(rawLocalTimeout) && rawLocalTimeout > 0 ? rawLocalTimeout : DEFAULT_LM_STUDIO_TIMEOUT_MS;
    const totalTimeoutMs = Math.max(options.timeoutMs ?? 120_000, localTimeoutFloor);
    const deadline = startedAt + totalTimeoutMs;
    const rawMaxOut = Number(options.authConfig.mergedEnv.WORKDESK_LM_STUDIO_MAX_TOKENS ??
        options.authConfig.mergedEnv.CLAUDE_CODE_MAX_OUTPUT_TOKENS);
    const maxTokens = Number.isFinite(rawMaxOut) && rawMaxOut > 0 ? Math.floor(rawMaxOut) : 8192;
    const childEnv = {
        ...options.authConfig.mergedEnv,
        ...options.extraEnv,
        WORKDESK_GRAPH_RUNNER: '1',
    };
    const turns = [];
    let totalUsage = emptyUsage();
    let responseModel = requestedModel;
    let finalText = '';
    let isError = false;
    let errorText = '';
    let timedOut = false;
    let aborted = false;
    let subtype = 'success';
    let includeReasoningEffort = options.effort !== undefined;
    for (let turnIdx = 1; turnIdx <= maxTurns; turnIdx += 1) {
        if (options.signal?.aborted) {
            aborted = true;
            isError = true;
            subtype = 'aborted';
            break;
        }
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) {
            timedOut = true;
            isError = true;
            subtype = 'timeout';
            break;
        }
        const buildBody = (withReasoning) => {
            const body = {
                model: requestedModel,
                messages,
                max_tokens: maxTokens,
                temperature: 0.2,
            };
            if (toolSchemas.length > 0) {
                body.tools = toolSchemas;
                body.tool_choice = 'auto';
            }
            if (withReasoning && options.effort) {
                body.reasoning_effort = options.effort;
            }
            return body;
        };
        const callOnce = async (withReasoning) => {
            const timeoutSignal = AbortSignal.timeout(remainingMs);
            const fetchSignal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;
            const res = await fetch(`${baseUrl}/v1/chat/completions`, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    ...(token ? { authorization: `Bearer ${token}` } : {}),
                },
                body: JSON.stringify(buildBody(withReasoning)),
                signal: fetchSignal,
            });
            return { ok: res.ok, status: res.status, text: await res.text() };
        };
        const stripImagesFromMessages = (list) => list.map(m => {
            if (!Array.isArray(m.content))
                return m;
            const textParts = m.content
                .map(p => (p.type === 'text' ? p.text : '[Image omitted: active local model does not support vision]'))
                .join('\n');
            return { ...m, content: textParts };
        });
        const hasImageParts = () => messages.some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image_url'));
        let resp;
        try {
            resp = await callOnce(includeReasoningEffort);
            if (!resp.ok && resp.status === 400 && includeReasoningEffort && /reasoning_effort/i.test(resp.text)) {
                includeReasoningEffort = false;
                resp = await callOnce(false);
            }
            if (!resp.ok &&
                resp.status === 400 &&
                hasImageParts() &&
                /(?:image|vision|multimodal|content.*string)/i.test(resp.text)) {
                const stripped = stripImagesFromMessages(messages);
                messages.length = 0;
                messages.push(...stripped);
                resp = await callOnce(includeReasoningEffort);
            }
        }
        catch (err) {
            if (options.signal?.aborted) {
                aborted = true;
                isError = true;
                subtype = 'aborted';
            }
            else if (err instanceof Error && err.name === 'TimeoutError') {
                timedOut = true;
                isError = true;
                subtype = 'timeout';
            }
            else {
                isError = true;
                subtype = 'error';
                errorText = err instanceof Error ? err.message : String(err);
            }
            break;
        }
        if (!resp.ok) {
            isError = true;
            subtype = 'error';
            errorText = `LM Studio HTTP ${resp.status}: ${truncateWithEllipsis(resp.text.trim(), 500)}`;
            break;
        }
        let parsed;
        try {
            parsed = JSON.parse(resp.text);
        }
        catch {
            isError = true;
            subtype = 'error';
            errorText = 'LM Studio returned invalid JSON.';
            break;
        }
        if (!isRecord(parsed) || !Array.isArray(parsed.choices) || !isRecord(parsed.choices[0])) {
            isError = true;
            subtype = 'error';
            errorText = 'LM Studio response missing choices[0].';
            break;
        }
        if (typeof parsed.model === 'string' && parsed.model.trim() !== '') {
            responseModel = parsed.model.trim();
        }
        const choice = parsed.choices[0];
        const msg = isRecord(choice.message) ? choice.message : {};
        const contentText = typeof msg.content === 'string' ? msg.content : '';
        const rawToolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls.filter(isRecord) : [];
        const usageObj = isRecord(parsed.usage) ? parsed.usage : {};
        const promptDetails = isRecord(usageObj.prompt_tokens_details) ? usageObj.prompt_tokens_details : null;
        const promptTotal = safeNum(usageObj.prompt_tokens);
        const cachedTokens = safeNum(promptDetails?.cached_tokens);
        const turnUsage = {
            input: Math.max(0, promptTotal - cachedTokens),
            cacheWrite5m: 0,
            cacheWrite1h: 0,
            cacheRead: cachedTokens,
            output: safeNum(usageObj.completion_tokens),
            webSearchRequests: 0,
        };
        totalUsage = addUsage(totalUsage, turnUsage);
        const toolNamesUsed = [];
        const normalizedToolCalls = [];
        for (let i = 0; i < rawToolCalls.length; i += 1) {
            const tc = rawToolCalls[i];
            const fn = isRecord(tc.function) ? tc.function : null;
            const name = fn && typeof fn.name === 'string' ? fn.name.trim() : '';
            if (!name)
                continue;
            const id = typeof tc.id === 'string' && tc.id.trim() !== '' ? tc.id.trim() : `call_${turnIdx}_${i}`;
            const rawArgs = typeof fn?.arguments === 'string' ? fn.arguments : JSON.stringify(fn?.arguments ?? {});
            toolNamesUsed.push(name);
            normalizedToolCalls.push({ id, type: 'function', function: { name, arguments: rawArgs } });
        }
        const turn = {
            turnIndex: turnIdx,
            requestKey: `lmstudio-turn-${turnIdx}`,
            model: responseModel,
            tools: [...new Set(toolNamesUsed)],
            usage: turnUsage,
            promptTokens: promptTotal,
            turnUsd: 0,
            runUsd: options.priorRunUsd ?? 0,
            isWarm: cachedTokens > 0,
            pricedBy: 'unpriced',
        };
        turns.push(turn);
        options.onTurn?.(turn);
        emit({
            type: 'turn_usage',
            turnIndex: turnIdx,
            model: responseModel,
            promptTokens: promptTotal,
            turnUsd: 0,
            runUsd: options.priorRunUsd ?? 0,
            cacheHitRate: promptTotal > 0 ? cachedTokens / promptTotal : null,
        });
        if (contentText.trim() !== '') {
            finalText = contentText.trim();
            emit({
                type: 'text',
                turnIndex: turnIdx,
                preview: sanitizeAndRedactMultiline(contentText, 16000),
            });
        }
        messages.push({
            role: 'assistant',
            content: contentText || null,
            ...(normalizedToolCalls.length > 0 ? { tool_calls: normalizedToolCalls } : {}),
        });
        if (normalizedToolCalls.length === 0) {
            subtype = 'success';
            break;
        }
        if (turnIdx === maxTurns) {
            subtype = 'error_max_turns';
            break;
        }
        const pendingImages = [];
        for (const tc of normalizedToolCalls) {
            if (options.signal?.aborted) {
                aborted = true;
                isError = true;
                subtype = 'aborted';
                break;
            }
            let parsedArgs = {};
            let parseErr = null;
            try {
                const rawParsed = tc.function.arguments.trim() ? JSON.parse(tc.function.arguments) : {};
                if (isRecord(rawParsed))
                    parsedArgs = rawParsed;
                else
                    parseErr = 'Tool arguments must be a JSON object.';
            }
            catch (err) {
                parseErr = `Invalid JSON arguments: ${err instanceof Error ? err.message : String(err)}`;
            }
            emit({
                type: 'tool_use',
                turnIndex: turnIdx,
                toolName: tc.function.name,
                summary: summarizeToolUse(tc.function.name, parsedArgs),
            });
            const result = parseErr !== null
                ? { content: parseErr, isError: true }
                : await executeDirectTool(tc.function.name, parsedArgs, {
                    cwd: options.cwd,
                    env: childEnv,
                    policy,
                    signal: options.signal,
                });
            emit({
                type: 'tool_result',
                turnIndex: turnIdx,
                toolName: tc.function.name,
                isError: result.isError,
                summary: sanitizeAndRedactMultiline(result.content, 16000) || (result.isError ? 'Tool error' : 'Done'),
            });
            messages.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: result.content,
            });
            if (result.imageDataUrl) {
                pendingImages.push({ path: result.imagePath ?? 'image', url: result.imageDataUrl });
            }
        }
        if (pendingImages.length > 0 && !aborted) {
            const parts = [
                {
                    type: 'text',
                    text: `Attached image(s) from Read: ${pendingImages.map(img => img.path).join(', ')}`,
                },
                ...pendingImages.map(img => ({
                    type: 'image_url',
                    image_url: { url: img.url },
                })),
            ];
            messages.push({ role: 'user', content: parts });
        }
        if (aborted)
            break;
    }
    if (options.persistSession !== false && !isError && !aborted && !timedOut) {
        saveLmStudioSession(sessionId, messages);
    }
    return {
        exitCode: isError || aborted || timedOut ? 1 : 0,
        timedOut,
        aborted,
        sessionId,
        requestedModel,
        responseModel,
        isolation,
        text: finalText,
        subtype,
        isError,
        isTurnCapExhausted: subtype === 'error_max_turns',
        errorText,
        initTools: [...policy.activeTools],
        initMcpServers: [],
        turns,
        usage: totalUsage,
        totalUsd: 0,
        reportedCostUsd: 0,
        durationMs: Date.now() - startedAt,
    };
};
export const runClaudeHeadless = async (options) => {
    if (options.authConfig.isLocal &&
        options.authConfig.localHarness === 'direct' &&
        !options.claudeBinary &&
        !options.mcpConfigPath) {
        return runLmStudioDirect(options);
    }
    const startedAt = Date.now();
    const tempDir = mkdtempSync(join(tmpdir(), 'workdesk-claude-node-'));
    mkdirSync(tempDir, { recursive: true, mode: 0o700 });
    const tempFiles = {};
    const isolation = options.isolation ?? 'bare';
    try {
        if (isolation === 'bare' || isolation === 'clean-oauth') {
            const settingsFile = join(tempDir, 'settings.json');
            writeFileSync(settingsFile, `${JSON.stringify(options.authConfig.settingsPayload, null, 2)}\n`, { mode: 0o600 });
            tempFiles.settingsFile = settingsFile;
        }
        if (options.systemPrompt !== undefined) {
            const promptFile = join(tempDir, 'system-prompt.md');
            writeFileSync(promptFile, options.systemPrompt, { mode: 0o600 });
            tempFiles.systemPromptFile = promptFile;
        }
        const { args, requestedModel } = buildClaudeArgs(options, tempFiles);
        const childEnv = {
            ...options.authConfig.mergedEnv,
            ...options.extraEnv,
            WORKDESK_GRAPH_RUNNER: '1',
        };
        const claudeBin = options.claudeBinary ?? 'claude';
        const effectivePricer = options.authConfig.isLocal
            ? input => ({
                usd: 0,
                promptTokens: input.input + input.cacheRead + input.cacheWrite5m + input.cacheWrite1h,
                pricedBy: 'unpriced',
            })
            : options.pricer;
        const parser = createStreamJsonParser({
            fallbackFamily: options.modelFamily,
            pricer: effectivePricer,
            priorRunUsd: options.priorRunUsd,
            onEvent: options.onEvent,
        });
        let stderr = '';
        let timedOut = false;
        let aborted = false;
        let exitCode = null;
        await new Promise(resolve => {
            const useProcessGroup = process.platform !== 'win32';
            const child = spawn(claudeBin, args, {
                cwd: options.cwd,
                env: childEnv,
                stdio: ['pipe', 'pipe', 'pipe'],
                detached: useProcessGroup,
            });
            const killTree = (sig) => {
                if (child.pid !== undefined && useProcessGroup) {
                    try {
                        process.kill(-child.pid, sig);
                        return;
                    }
                    catch {
                        // Fall back to direct child kill if process group already exited.
                    }
                }
                try {
                    child.kill(sig);
                }
                catch {
                    // Child already exited.
                }
            };
            activeClaudeKillers.add(killTree);
            let killTimer;
            const terminate = () => {
                if (child.killed || child.exitCode !== null)
                    return;
                killTree('SIGTERM');
                killTimer = setTimeout(() => {
                    killTree('SIGKILL');
                }, 1000);
                killTimer.unref();
            };
            const rawLocalTimeout = Number(options.authConfig.mergedEnv.WORKDESK_LM_STUDIO_TIMEOUT_MS);
            const localTimeoutFloor = Number.isFinite(rawLocalTimeout) && rawLocalTimeout > 0 ? rawLocalTimeout : DEFAULT_LM_STUDIO_TIMEOUT_MS;
            const baseTimeoutMs = options.timeoutMs ?? 120_000;
            const timeoutMs = options.authConfig.isLocal ? Math.max(baseTimeoutMs, localTimeoutFloor) : baseTimeoutMs;
            const timer = setTimeout(() => {
                timedOut = true;
                terminate();
            }, timeoutMs);
            const onAbort = () => {
                aborted = true;
                terminate();
            };
            const onProcessSignal = (sig) => {
                aborted = true;
                const hasOtherListeners = process.listenerCount(sig) > 1;
                if (!hasOtherListeners) {
                    killTree('SIGKILL');
                    process.exit(sig === 'SIGINT' ? 130 : 143);
                }
                terminate();
            };
            const onProcessExit = () => {
                if (!child.killed && child.exitCode === null) {
                    killTree('SIGKILL');
                }
            };
            process.on('SIGINT', onProcessSignal);
            process.on('SIGTERM', onProcessSignal);
            process.on('exit', onProcessExit);
            if (options.signal) {
                if (options.signal.aborted) {
                    onAbort();
                }
                else {
                    options.signal.addEventListener('abort', onAbort, { once: true });
                }
            }
            let buffer = '';
            child.stdout.setEncoding('utf8');
            child.stdout.on('data', chunk => {
                buffer += chunk;
                const parts = buffer.split('\n');
                buffer = parts.pop() ?? '';
                for (const line of parts) {
                    if (line.trim() !== '')
                        parser.pushLine(line);
                }
            });
            child.stderr.setEncoding('utf8');
            child.stderr.on('data', chunk => {
                stderr += chunk;
            });
            const cleanupListeners = () => {
                clearTimeout(timer);
                if (killTimer)
                    clearTimeout(killTimer);
                activeClaudeKillers.delete(killTree);
                options.signal?.removeEventListener('abort', onAbort);
                process.off('SIGINT', onProcessSignal);
                process.off('SIGTERM', onProcessSignal);
                process.off('exit', onProcessExit);
            };
            child.on('error', err => {
                cleanupListeners();
                stderr += err.message;
                exitCode = 1;
                resolve();
            });
            child.on('close', code => {
                cleanupListeners();
                if (buffer.trim() !== '')
                    parser.pushLine(buffer);
                exitCode = code;
                resolve();
            });
            child.stdin.on('error', () => { });
            child.stdin.end(options.prompt);
        });
        const parsed = parser.finalize();
        if (options.onTurn) {
            for (const turn of parsed.turns) {
                options.onTurn(turn);
            }
        }
        return {
            exitCode,
            timedOut,
            aborted,
            sessionId: parsed.sessionId,
            requestedModel,
            responseModel: parsed.responseModel,
            isolation,
            text: parsed.text,
            subtype: parsed.subtype,
            isError: parsed.isError || (exitCode !== 0 && exitCode !== null),
            isTurnCapExhausted: parsed.isTurnCapExhausted,
            errorText: stderr.trim(),
            initTools: parsed.initTools,
            initMcpServers: parsed.initMcpServers,
            turns: parsed.turns,
            usage: parsed.usage,
            totalUsd: parsed.totalUsd,
            reportedCostUsd: parsed.reportedCostUsd,
            durationMs: Date.now() - startedAt,
        };
    }
    finally {
        rmSync(tempDir, { recursive: true, force: true });
    }
};
