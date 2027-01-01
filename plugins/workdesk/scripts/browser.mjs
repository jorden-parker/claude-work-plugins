import { lstatSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { parseMouseButton, parsePseudoElement, parseTheme, parseViewport, runVerify, validateUploadFiles, } from './browser-actions.mjs';
import { addAllowedUrls, clearAllowedUrls, removeAllowedUrls, } from './browser-allow.mjs';
import { loadConfiguredAllowedUrlRules, parseAllowedExtraOrigin, parseBrowserTargetUrl, } from './browser-cdp.mjs';
import { findInstalledPlaywrightPackage, installPlaywrightCore, playwrightInstallDir, } from './browser-playwright.mjs';
import { callSession, runBroker, startSession, stopSessions } from './browser-session.mjs';
const MAX_SPEC_BYTES = 64 * 1024;
const BROWSER_USAGE = `Usage: workdesk browser <command> [options]

One-shot verification:
  verify <url> [options]    Run automated checks (console, network, overflow, images, contrast, assertions, screenshot)
    --spec <file|->         Load declarative JSON verify spec (use - for stdin)
    --viewport <WxH>        Default 1280x800
    --theme <light|dark>    Default light
    --frame <selector>      Scope CLI waits/assertions to an iframe (e.g. #left, f1, name=pane)
    --allow-origin <url>    Allow an extra loopback origin (repeatable)
    --wait-text <text>      Wait until visible text appears
    --wait-selector <css>   Wait until CSS selector matches (supports "<frame> >> <css>")
    --assert-visible <sel>  Assert target is visible (repeatable, supports "<frame> >> <target>")
    --assert-hidden <sel>   Assert target is hidden (repeatable, supports "<frame> >> <target>")
    --assert-text <text>    Assert text is present (repeatable)
    --check-contrast        Check WCAG contrast (4.5:1 normal, 3:1 large)
    --strict-a11y           Fail on unlabeled controls or duplicate IDs
    --allow-http-errors     Do not fail on HTTP 4xx/5xx responses
    --ignore-overflow       Do not fail on horizontal overflow
    --screenshot            Save a private 0600 PNG screenshot
    --full-page             Capture beyond the viewport
    --name <slug>           Optional screenshot filename stem
    --before <file.png>     Compare against a baseline PNG
    --expect-change         Fail if pixel diff is 0.0%
    --timeout <ms>          Per-command CDP timeout (1000..60000)

Manage allowed URLs (persistent user allowlist; loopback is always allowed):
  allow [list] [--json|--plain]   Show saved and env-configured allowed URLs
  allow add <url...> [--json]     Allow an origin, path prefix, or *.subdomain URL
  allow remove <url...> [--json]  Remove saved allowed URL(s) (aliases: rm, delete)
  allow clear [--json]            Remove all saved allowed URLs (alias: reset)

Interactive session (Playwright engine over installed Chrome, with automatic CDP fallback):
  setup-playwright                Install playwright-core once into ~/.local/share/workdesk/playwright (no browser download)
  start [--headed|--headless] [--engine <playwright|cdp>] [--allow-origin <url>] [--idle-seconds <n>] [--viewport <WxH>] [--theme <light|dark>]
  open <url>
  back
  forward
  reload
  tabs
  tab <tN|new|close> [url|tN]
  frames
  frame [main|top|parent|fN|<selector>]
  snapshot [--root <target>] [--frame <frame>]
  text [target] [--frame <frame>]
  click <target> [--double] [--button <left|right|middle>] [--modifier <alt|ctrl|meta|shift>] [--frame <frame>]
  fill <target> <text> [--no-clear] [--frame <frame>]
  select <target> <value> [--frame <frame>]
  check <target> [--frame <frame>]
  uncheck <target> [--frame <frame>]
  press <key> [--modifier <alt|ctrl|meta|shift>] [--frame <frame>]
  hover <target> [--frame <frame>]
  drag <source> <target> [--steps <n>] [--frame <frame>] [--target-frame <frame>]
  drag <source> --dx <px> --dy <px> [--steps <n>] [--frame <frame>]
  focus <target> [--frame <frame>]
  blur [target] [--frame <frame>]
  mouse move <x> <y> [--modifier <...>] [--frame <frame>]
  mouse click <x> <y> [--button <left|right|middle>] [--double] [--modifier <...>] [--frame <frame>]
  mouse down|up [--button <left|right|middle>] [--x <n> --y <n>] [--modifier <...>] [--frame <frame>]
  mouse wheel <dx> <dy> [--x <n> --y <n>] [--modifier <...>] [--frame <frame>]
  upload <target> <file...> [--frame <frame>]
  dialog <accept|dismiss> [prompt-text]
  scroll <up|down|left|right> [amount] [--target <target>] [--frame <frame>]
  scroll into-view <target> [--frame <frame>]
  viewport <WxH>
  theme <light|dark>
  wait [--text <s> | --selector <s> | --hidden <s> | --network-idle | --ms <n>] [--frame <frame>]
  style <target> <css-prop...> [--pseudo <::before|::after|...>] [--frame <frame>]
  logs [--all]
  screenshot [--full-page] [--annotated] [--ref <target>] [--frame <frame>] [--name <slug>] [--before <file.png>] [--expect-change]
  export-check
  status
  stop [--all]
`;
const errorMessage = (error) => error instanceof Error ? error.message : String(error);
const exitWith = (code, message) => {
    process.stderr.write(message.endsWith('\n') ? message : `${message}\n`);
    process.exit(code);
};
const parseOrExit = (args, options) => {
    try {
        return parseArgs({ args, options, allowPositionals: true });
    }
    catch (error) {
        return exitWith(2, `${errorMessage(error)}\n\n${BROWSER_USAGE}`);
    }
};
const toVerifyStep = (item) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
        throw new Error('Each verify step must be a JSON object.');
    }
    return item;
};
const loadVerifySpec = (urlPositional, values) => {
    let spec = {};
    if (values.spec !== undefined) {
        let raw;
        if (values.spec === '-') {
            raw = readFileSync(0, 'utf8');
            if (Buffer.byteLength(raw, 'utf8') > MAX_SPEC_BYTES) {
                throw new Error(`Verify spec from stdin exceeds ${MAX_SPEC_BYTES} bytes.`);
            }
        }
        else {
            const stats = lstatSync(values.spec, { throwIfNoEntry: false });
            if (stats === undefined || !stats.isFile() || stats.size > MAX_SPEC_BYTES) {
                throw new Error(`Verify spec must be a regular file up to ${MAX_SPEC_BYTES} bytes.`);
            }
            raw = readFileSync(values.spec, 'utf8');
        }
        let parsed;
        try {
            parsed = JSON.parse(raw);
        }
        catch {
            throw new Error('Verify spec must be valid JSON.');
        }
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('Verify spec must be a JSON object.');
        }
        spec = { ...parsed };
    }
    const urlCandidate = urlPositional ?? spec.url;
    if (!urlCandidate)
        throw new Error('verify needs a loopback or allowed URL (positional or in --spec).');
    if (typeof urlCandidate !== 'string')
        throw new Error('URL must be a non-empty string.');
    const url = urlCandidate;
    const allowedRules = loadConfiguredAllowedUrlRules().all;
    parseBrowserTargetUrl(url, allowedRules);
    const steps = Array.isArray(spec.steps) ? spec.steps.map(toVerifyStep) : [];
    if (values['wait-text'] !== undefined)
        steps.push({ action: 'wait', text: values['wait-text'] });
    if (values['wait-selector'] !== undefined)
        steps.push({ action: 'wait', selector: values['wait-selector'] });
    for (const target of values['assert-visible'] ?? [])
        steps.push({ action: 'assert', kind: 'visible', target });
    for (const target of values['assert-hidden'] ?? [])
        steps.push({ action: 'assert', kind: 'hidden', target });
    for (const value of values['assert-text'] ?? [])
        steps.push({ action: 'assert', kind: 'text', value });
    const specOrigins = Array.isArray(spec.allowOrigins) ? spec.allowOrigins.map(String) : [];
    const allowOrigins = [...specOrigins, ...(values['allow-origin'] ?? [])];
    for (const extra of allowOrigins) {
        parseAllowedExtraOrigin(extra, allowedRules);
    }
    const viewport = values.viewport ?? (typeof spec.viewport === 'string' ? spec.viewport : undefined);
    const theme = values.theme ?? (typeof spec.theme === 'string' ? spec.theme : undefined);
    if (viewport !== undefined)
        parseViewport(viewport);
    if (theme !== undefined)
        parseTheme(theme);
    const timeoutMs = values.timeout !== undefined
        ? Number(values.timeout)
        : typeof spec.timeoutMs === 'number'
            ? spec.timeoutMs
            : undefined;
    if (timeoutMs !== undefined && (!Number.isFinite(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000)) {
        throw new Error('--timeout must be between 1000 and 60000 milliseconds.');
    }
    return {
        url,
        viewport,
        theme,
        frame: values.frame ?? (typeof spec.frame === 'string' ? spec.frame : undefined),
        allowOrigins,
        steps,
        checkContrast: Boolean(values['check-contrast'] || spec.checkContrast),
        strictA11y: Boolean(values['strict-a11y'] || spec.strictA11y),
        allowHttpErrors: Boolean(values['allow-http-errors'] || spec.allowHttpErrors),
        ignoreOverflow: Boolean(values['ignore-overflow'] || spec.ignoreOverflow),
        screenshot: Boolean(values.screenshot || spec.screenshot),
        screenshotTarget: typeof spec.screenshotTarget === 'string' ? spec.screenshotTarget : undefined,
        fullPage: Boolean(values['full-page'] || spec.fullPage),
        name: values.name ?? (typeof spec.name === 'string' ? spec.name : undefined),
        before: values.before ?? (typeof spec.before === 'string' ? spec.before : undefined),
        expectChange: Boolean(values['expect-change'] || spec.expectChange),
        timeoutMs,
    };
};
const runInteractive = async (cmd, params, sessionId) => {
    try {
        const res = await callSession(cmd, params, { sessionId });
        process.stdout.write(`${res.output}\n`);
        if (!res.ok)
            process.exit(1);
    }
    catch (error) {
        exitWith(1, errorMessage(error));
    }
};
export const browserCommand = async (...args) => {
    const [sub, ...rest] = args;
    if (sub === undefined || sub === 'help' || sub === '--help' || sub === '-h') {
        process.stdout.write(BROWSER_USAGE);
        return;
    }
    if (sub === '__broker') {
        if (rest.length !== 1)
            process.exit(2);
        await runBroker(rest[0]);
        return;
    }
    if (sub === 'verify') {
        const { values, positionals } = parseOrExit(rest, {
            spec: { type: 'string' },
            viewport: { type: 'string' },
            theme: { type: 'string' },
            frame: { type: 'string' },
            'allow-origin': { type: 'string', multiple: true },
            'wait-text': { type: 'string' },
            'wait-selector': { type: 'string' },
            'assert-visible': { type: 'string', multiple: true },
            'assert-hidden': { type: 'string', multiple: true },
            'assert-text': { type: 'string', multiple: true },
            'check-contrast': { type: 'boolean' },
            'strict-a11y': { type: 'boolean' },
            'allow-http-errors': { type: 'boolean' },
            'ignore-overflow': { type: 'boolean' },
            screenshot: { type: 'boolean' },
            'full-page': { type: 'boolean' },
            name: { type: 'string' },
            before: { type: 'string' },
            'expect-change': { type: 'boolean' },
            timeout: { type: 'string' },
        });
        if (positionals.length > 1)
            exitWith(2, BROWSER_USAGE);
        let spec;
        try {
            spec = loadVerifySpec(positionals[0], values);
        }
        catch (error) {
            exitWith(2, errorMessage(error));
        }
        if (spec === undefined) {
            return exitWith(2, BROWSER_USAGE);
        }
        try {
            const result = await runVerify(spec);
            process.stdout.write(result.output);
            if (!result.ok)
                process.exit(result.exitCode);
        }
        catch (error) {
            exitWith(1, `Browser verification: FAIL\nError: ${errorMessage(error)}`);
        }
        return;
    }
    if (sub === 'allow') {
        const { values, positionals } = parseOrExit(rest, {
            json: { type: 'boolean' },
            plain: { type: 'boolean' },
            help: { type: 'boolean', short: 'h' },
        });
        if (values.help) {
            process.stdout.write(`Usage: workdesk browser allow [list|add <url...>|remove <url...>|clear] [--json] [--plain]\n\n` +
                `Allowed URLs accept bare origins (https://app.dev), path prefixes (https://host/app), and subdomain wildcards (https://*.preview.example.com).\n` +
                `Credentials, non-http(s) schemes, and link-local/cloud metadata addresses are always blocked.\n`);
            return;
        }
        const action = (positionals[0] ?? 'list').toLowerCase();
        const targets = positionals.slice(1);
        const asJson = Boolean(values.json);
        const asPlain = Boolean(values.plain);
        if (action === 'list' || action === 'status') {
            if (targets.length > 0)
                exitWith(2, 'browser allow list takes no extra arguments.');
            try {
                const loaded = loadConfiguredAllowedUrlRules();
                if (asPlain) {
                    if (loaded.saved.length > 0) {
                        process.stdout.write(`${loaded.saved.map(r => r.canonical).join('\n')}\n`);
                    }
                    return;
                }
                if (asJson) {
                    process.stdout.write(`${JSON.stringify({
                        file: loaded.file,
                        saved: loaded.saved.map(r => r.canonical),
                        envAllowedUrls: loaded.envAllowedUrls.map(r => r.canonical),
                        envExtraOrigins: loaded.envExtraOrigins.map(r => r.canonical),
                        effective: loaded.all.map(r => r.canonical),
                    })}\n`);
                    return;
                }
                const lines = ['Always allowed (loopback): 127.0.0.1, localhost, *.localhost, [::1]'];
                lines.push(`Saved allowed URLs (${loaded.saved.length}) in ${loaded.file}:`);
                if (loaded.saved.length === 0) {
                    lines.push('  (none)');
                }
                else {
                    for (const rule of loaded.saved)
                        lines.push(`  - ${rule.canonical}`);
                }
                if (loaded.envAllowedUrls.length > 0) {
                    lines.push(`From WORKDESK_BROWSER_ALLOWED_URLS (${loaded.envAllowedUrls.length}):`);
                    for (const rule of loaded.envAllowedUrls)
                        lines.push(`  - ${rule.canonical}`);
                }
                if (loaded.envExtraOrigins.length > 0) {
                    lines.push(`From WORKDESK_BROWSER_EXTRA_ORIGINS (${loaded.envExtraOrigins.length}):`);
                    for (const rule of loaded.envExtraOrigins)
                        lines.push(`  - ${rule.canonical}`);
                }
                lines.push('Manage: workdesk browser allow add <url...> | remove <url...> | clear');
                process.stdout.write(`${lines.join('\n')}\n`);
            }
            catch (error) {
                exitWith(1, errorMessage(error));
            }
            return;
        }
        if (process.env.WORKDESK_GRAPH_RUNNER === '1' &&
            (action === 'add' ||
                action === 'remove' ||
                action === 'rm' ||
                action === 'del' ||
                action === 'delete' ||
                action === 'clear' ||
                action === 'reset')) {
            exitWith(1, 'Refusing to modify browser allowed URLs from an automated graph runner. Run "workdesk browser allow ..." directly in your terminal.');
        }
        if (action === 'add') {
            if (targets.length === 0)
                exitWith(2, 'browser allow add requires one or more URLs (e.g. https://staging.example.com).');
            try {
                const res = addAllowedUrls(targets);
                if (asJson) {
                    process.stdout.write(`${JSON.stringify(res)}\n`);
                    return;
                }
                const lines = [];
                if (res.added.length > 0)
                    lines.push(`Added: ${res.added.join(', ')}`);
                if (res.alreadyPresent.length > 0)
                    lines.push(`Already allowed: ${res.alreadyPresent.join(', ')}`);
                lines.push(`Saved (${res.saved.length}) in ${res.file}`);
                process.stdout.write(`${lines.join('\n')}\n`);
            }
            catch (error) {
                exitWith(2, errorMessage(error));
            }
            return;
        }
        if (action === 'remove' || action === 'rm' || action === 'del' || action === 'delete') {
            if (targets.length === 0)
                exitWith(2, 'browser allow remove requires one or more URLs.');
            try {
                const res = removeAllowedUrls(targets);
                if (asJson) {
                    process.stdout.write(`${JSON.stringify(res)}\n`);
                    return;
                }
                const lines = [];
                if (res.removed.length > 0)
                    lines.push(`Removed: ${res.removed.join(', ')}`);
                if (res.notFound.length > 0)
                    lines.push(`Not found: ${res.notFound.join(', ')}`);
                lines.push(`Saved (${res.saved.length}) in ${res.file}`);
                process.stdout.write(`${lines.join('\n')}\n`);
            }
            catch (error) {
                exitWith(1, errorMessage(error));
            }
            return;
        }
        if (action === 'clear' || action === 'reset') {
            if (targets.length > 0)
                exitWith(2, 'browser allow clear takes no extra arguments.');
            try {
                const res = clearAllowedUrls();
                if (asJson) {
                    process.stdout.write(`${JSON.stringify(res)}\n`);
                    return;
                }
                const note = process.env.WORKDESK_BROWSER_ALLOWED_URLS || process.env.WORKDESK_BROWSER_EXTRA_ORIGINS
                    ? ' (environment variables WORKDESK_BROWSER_ALLOWED_URLS / WORKDESK_BROWSER_EXTRA_ORIGINS still apply)'
                    : '';
                process.stdout.write(res.removed.length === 0
                    ? `No saved allowed URLs to clear.${note}\n`
                    : `Cleared ${res.removed.length} saved allowed URL${res.removed.length === 1 ? '' : 's'} from ${res.file}.${note}\n`);
            }
            catch (error) {
                exitWith(1, errorMessage(error));
            }
            return;
        }
        exitWith(2, `Unknown browser allow subcommand "${action}". Use list, add <url...>, remove <url...>, or clear.`);
    }
    if (sub === 'setup-playwright') {
        if (process.env.WORKDESK_GRAPH_RUNNER === '1') {
            exitWith(1, 'Refusing to install playwright-core from an automated graph runner.');
        }
        const existing = findInstalledPlaywrightPackage(process.cwd(), process.env);
        if (existing !== null) {
            process.stdout.write(`Playwright ready: ${existing}\n`);
            return;
        }
        process.stdout.write(`Installing playwright-core into ${playwrightInstallDir(process.env)} (using existing Chrome, no browser download)...\n`);
        const res = installPlaywrightCore(process.env);
        if (!res.ok || !res.path) {
            exitWith(1, `Failed to install playwright-core: ${res.error ?? 'unknown error'}`);
        }
        process.stdout.write(`Playwright ready: ${res.path}\n`);
        return;
    }
    if (sub === 'start') {
        const { values, positionals } = parseOrExit(rest, {
            headed: { type: 'boolean' },
            headless: { type: 'boolean' },
            engine: { type: 'string' },
            'allow-origin': { type: 'string', multiple: true },
            'idle-seconds': { type: 'string' },
            viewport: { type: 'string' },
            theme: { type: 'string' },
        });
        if (positionals.length > 0)
            exitWith(2, BROWSER_USAGE);
        if (values.headed && values.headless) {
            exitWith(2, `Cannot combine --headed and --headless.\n\n${BROWSER_USAGE}`);
        }
        const rawEngine = values.engine?.trim().toLowerCase();
        if (rawEngine !== undefined && rawEngine !== '' && rawEngine !== 'playwright' && rawEngine !== 'cdp') {
            exitWith(2, '--engine must be "playwright" or "cdp".');
        }
        const engine = rawEngine === 'playwright' || rawEngine === 'cdp' ? rawEngine : undefined;
        const idleSeconds = values['idle-seconds'] !== undefined ? Number(values['idle-seconds']) : 180;
        if (!Number.isFinite(idleSeconds) || idleSeconds < 30 || idleSeconds > 600) {
            exitWith(2, '--idle-seconds must be between 30 and 600.');
        }
        const headed = values.headed
            ? true
            : values.headless
                ? false
                : Boolean(process.stdin.isTTY) && process.env.WORKDESK_BROWSER_HEADLESS !== '1' && !process.env.CI;
        try {
            const started = await startSession({
                headed,
                allowOrigins: values['allow-origin'] ?? [],
                idleSeconds,
                viewport: values.viewport ?? '1280x800',
                theme: values.theme ?? 'light',
                engine,
                cwd: process.cwd(),
            });
            process.stdout.write(`${started.output}\n`);
        }
        catch (error) {
            exitWith(1, errorMessage(error));
        }
        return;
    }
    if (sub === 'stop') {
        const { values, positionals } = parseOrExit(rest, {
            all: { type: 'boolean' },
            session: { type: 'string' },
        });
        if (positionals.length > 0)
            exitWith(2, BROWSER_USAGE);
        try {
            const msg = await stopSessions({ sessionId: values.session, all: Boolean(values.all) });
            process.stdout.write(`${msg}\n`);
        }
        catch (error) {
            exitWith(1, errorMessage(error));
        }
        return;
    }
    if (sub === 'status') {
        const { values, positionals } = parseOrExit(rest, { session: { type: 'string' } });
        if (positionals.length > 0)
            exitWith(2, BROWSER_USAGE);
        await runInteractive('status', {}, values.session);
        return;
    }
    if (sub === 'open') {
        const { values, positionals } = parseOrExit(rest, { session: { type: 'string' } });
        if (positionals.length !== 1)
            exitWith(2, 'open requires a loopback or allowed URL.');
        try {
            parseBrowserTargetUrl(positionals[0], loadConfiguredAllowedUrlRules().all);
        }
        catch (error) {
            exitWith(2, errorMessage(error));
        }
        await runInteractive('open', { url: positionals[0] }, values.session);
        return;
    }
    if (sub === 'back' || sub === 'forward' || sub === 'reload') {
        const { values, positionals } = parseOrExit(rest, { session: { type: 'string' } });
        if (positionals.length > 0)
            exitWith(2, BROWSER_USAGE);
        await runInteractive(sub, {}, values.session);
        return;
    }
    if (sub === 'tabs') {
        const { values, positionals } = parseOrExit(rest, { session: { type: 'string' } });
        if (positionals.length > 0)
            exitWith(2, BROWSER_USAGE);
        await runInteractive('tabs', {}, values.session);
        return;
    }
    if (sub === 'tab') {
        const { values, positionals } = parseOrExit(rest, { session: { type: 'string' } });
        if (positionals.length < 1 || positionals.length > 2) {
            exitWith(2, 'tab requires <tN|new|close> [url|tN].');
        }
        const action = positionals[0].toLowerCase();
        const arg = positionals[1];
        if (action === 'new' && arg !== undefined) {
            try {
                parseBrowserTargetUrl(arg, loadConfiguredAllowedUrlRules().all);
            }
            catch (error) {
                exitWith(2, errorMessage(error));
            }
        }
        await runInteractive('tab', { action, url: arg }, values.session);
        return;
    }
    if (sub === 'text') {
        const { values, positionals } = parseOrExit(rest, {
            session: { type: 'string' },
            frame: { type: 'string' },
        });
        if (positionals.length > 1)
            exitWith(2, 'text takes at most one target ref or selector.');
        await runInteractive('text', { target: positionals[0], frame: values.frame }, values.session);
        return;
    }
    if (sub === 'dialog') {
        const { values, positionals } = parseOrExit(rest, { session: { type: 'string' } });
        const mode = (positionals[0] ?? '').toLowerCase();
        if (mode !== 'accept' && mode !== 'dismiss') {
            exitWith(2, 'dialog requires accept or dismiss (and optional prompt text for accept).');
        }
        const promptText = positionals.length > 1 ? positionals.slice(1).join(' ') : undefined;
        await runInteractive('dialog', { accept: mode === 'accept', promptText }, values.session);
        return;
    }
    if (sub === 'check' || sub === 'uncheck') {
        const { values, positionals } = parseOrExit(rest, { session: { type: 'string' }, frame: { type: 'string' } });
        if (positionals.length !== 1)
            exitWith(2, `${sub} requires a target ref or selector.`);
        await runInteractive(sub, { target: positionals[0], frame: values.frame }, values.session);
        return;
    }
    if (sub === 'frames') {
        const { values, positionals } = parseOrExit(rest, { session: { type: 'string' } });
        if (positionals.length > 0)
            exitWith(2, BROWSER_USAGE);
        await runInteractive('frames', {}, values.session);
        return;
    }
    if (sub === 'frame') {
        const { values, positionals } = parseOrExit(rest, { session: { type: 'string' } });
        if (positionals.length > 1)
            exitWith(2, 'frame takes at most one target (main, top, parent, f1, or selector).');
        await runInteractive('frame', { target: positionals[0] }, values.session);
        return;
    }
    if (sub === 'snapshot') {
        const { values, positionals } = parseOrExit(rest, {
            session: { type: 'string' },
            root: { type: 'string' },
            frame: { type: 'string' },
        });
        if (positionals.length > 0)
            exitWith(2, BROWSER_USAGE);
        await runInteractive('snapshot', { root: values.root, frame: values.frame }, values.session);
        return;
    }
    if (sub === 'click') {
        const { values, positionals } = parseOrExit(rest, {
            session: { type: 'string' },
            double: { type: 'boolean' },
            button: { type: 'string' },
            modifier: { type: 'string', multiple: true },
            frame: { type: 'string' },
        });
        if (positionals.length !== 1)
            exitWith(2, 'click requires a target ref or selector.');
        let button = 'left';
        try {
            button = parseMouseButton(values.button);
        }
        catch (error) {
            return exitWith(2, errorMessage(error));
        }
        await runInteractive('click', {
            target: positionals[0],
            double: Boolean(values.double),
            button,
            modifiers: values.modifier ?? [],
            frame: values.frame,
        }, values.session);
        return;
    }
    if (sub === 'hover') {
        const { values, positionals } = parseOrExit(rest, { session: { type: 'string' }, frame: { type: 'string' } });
        if (positionals.length !== 1)
            exitWith(2, 'hover requires a target ref or selector.');
        await runInteractive('hover', { target: positionals[0], frame: values.frame }, values.session);
        return;
    }
    if (sub === 'drag') {
        const { values, positionals } = parseOrExit(rest, {
            session: { type: 'string' },
            frame: { type: 'string' },
            'target-frame': { type: 'string' },
            dx: { type: 'string' },
            dy: { type: 'string' },
            steps: { type: 'string' },
        });
        if (positionals.length < 1 || positionals.length > 2) {
            exitWith(2, 'drag requires <source> <target> or <source> --dx <px> --dy <px>.');
        }
        const dx = values.dx !== undefined ? Number(values.dx) : undefined;
        const dy = values.dy !== undefined ? Number(values.dy) : undefined;
        if (dx !== undefined && !Number.isFinite(dx))
            exitWith(2, '--dx must be a finite number.');
        if (dy !== undefined && !Number.isFinite(dy))
            exitWith(2, '--dy must be a finite number.');
        const steps = values.steps !== undefined ? Number(values.steps) : undefined;
        if (steps !== undefined && (!Number.isFinite(steps) || steps < 1 || steps > 60)) {
            exitWith(2, '--steps must be between 1 and 60.');
        }
        const target = positionals[1];
        if (target === undefined && dx === undefined && dy === undefined) {
            exitWith(2, 'drag requires either a <target> element or --dx/--dy pixel offset.');
        }
        await runInteractive('drag', {
            source: positionals[0],
            target,
            targetFrame: values['target-frame'],
            dx,
            dy,
            steps,
            frame: values.frame,
        }, values.session);
        return;
    }
    if (sub === 'focus') {
        const { values, positionals } = parseOrExit(rest, { session: { type: 'string' }, frame: { type: 'string' } });
        if (positionals.length !== 1)
            exitWith(2, 'focus requires a target ref or selector.');
        await runInteractive('focus', { target: positionals[0], frame: values.frame }, values.session);
        return;
    }
    if (sub === 'blur') {
        const { values, positionals } = parseOrExit(rest, { session: { type: 'string' }, frame: { type: 'string' } });
        if (positionals.length > 1)
            exitWith(2, 'blur takes at most one target ref or selector.');
        await runInteractive('blur', { target: positionals[0], frame: values.frame }, values.session);
        return;
    }
    if (sub === 'mouse') {
        const { values, positionals } = parseOrExit(rest, {
            session: { type: 'string' },
            button: { type: 'string' },
            double: { type: 'boolean' },
            modifier: { type: 'string', multiple: true },
            x: { type: 'string' },
            y: { type: 'string' },
            frame: { type: 'string' },
        });
        const kind = (positionals[0] ?? '').toLowerCase();
        if (!['move', 'click', 'down', 'up', 'wheel'].includes(kind)) {
            exitWith(2, 'mouse requires a sub-action: move, click, down, up, or wheel.');
        }
        let button = 'left';
        try {
            button = parseMouseButton(values.button);
        }
        catch (error) {
            return exitWith(2, errorMessage(error));
        }
        let x = values.x !== undefined ? Number(values.x) : undefined;
        let y = values.y !== undefined ? Number(values.y) : undefined;
        let dx;
        let dy;
        if (kind === 'move' || kind === 'click') {
            if (positionals.length !== 3)
                exitWith(2, `mouse ${kind} requires <x> <y>.`);
            x = Number(positionals[1]);
            y = Number(positionals[2]);
            if (!Number.isFinite(x) || !Number.isFinite(y))
                exitWith(2, `mouse ${kind} coordinates must be numbers.`);
        }
        else if (kind === 'wheel') {
            if (positionals.length !== 3)
                exitWith(2, 'mouse wheel requires <dx> <dy>.');
            dx = Number(positionals[1]);
            dy = Number(positionals[2]);
            if (!Number.isFinite(dx) || !Number.isFinite(dy))
                exitWith(2, 'mouse wheel deltas must be numbers.');
        }
        else if (positionals.length > 1) {
            exitWith(2, `mouse ${kind} takes no positional coordinates (use --x and --y if needed).`);
        }
        if ((x !== undefined && !Number.isFinite(x)) || (y !== undefined && !Number.isFinite(y))) {
            exitWith(2, '--x and --y must be finite numbers.');
        }
        await runInteractive('mouse', {
            kind,
            x,
            y,
            dx,
            dy,
            button,
            double: Boolean(values.double),
            modifiers: values.modifier ?? [],
            frame: values.frame,
        }, values.session);
        return;
    }
    if (sub === 'upload') {
        const { values, positionals } = parseOrExit(rest, { session: { type: 'string' }, frame: { type: 'string' } });
        if (positionals.length < 2)
            exitWith(2, 'upload requires <target> and at least one <file>.');
        let resolvedFiles = [];
        try {
            resolvedFiles = validateUploadFiles(positionals.slice(1));
        }
        catch (error) {
            return exitWith(2, errorMessage(error));
        }
        await runInteractive('upload', { target: positionals[0], files: resolvedFiles, frame: values.frame }, values.session);
        return;
    }
    if (sub === 'fill') {
        const { values, positionals } = parseOrExit(rest, {
            session: { type: 'string' },
            'no-clear': { type: 'boolean' },
            frame: { type: 'string' },
        });
        if (positionals.length !== 2)
            exitWith(2, 'fill requires <target> and <text>.');
        await runInteractive('fill', { target: positionals[0], value: positionals[1], clear: !values['no-clear'], frame: values.frame }, values.session);
        return;
    }
    if (sub === 'select') {
        const { values, positionals } = parseOrExit(rest, { session: { type: 'string' }, frame: { type: 'string' } });
        if (positionals.length !== 2)
            exitWith(2, 'select requires <target> and <value>.');
        await runInteractive('select', { target: positionals[0], value: positionals[1], frame: values.frame }, values.session);
        return;
    }
    if (sub === 'press') {
        const { values, positionals } = parseOrExit(rest, {
            session: { type: 'string' },
            modifier: { type: 'string', multiple: true },
            frame: { type: 'string' },
        });
        if (positionals.length !== 1)
            exitWith(2, 'press requires a key name (e.g. Enter, Escape, Tab).');
        await runInteractive('press', { key: positionals[0], modifiers: values.modifier ?? [], frame: values.frame }, values.session);
        return;
    }
    if (sub === 'scroll') {
        const { values, positionals } = parseOrExit(rest, {
            session: { type: 'string' },
            target: { type: 'string' },
            frame: { type: 'string' },
        });
        if (positionals.length < 1 || positionals.length > 2) {
            exitWith(2, 'scroll requires <up|down|left|right> [amount] or into-view <target>.');
        }
        const direction = positionals[0].toLowerCase();
        if (direction === 'into-view') {
            const target = positionals[1] ?? values.target;
            if (!target)
                exitWith(2, 'scroll into-view requires a target ref or selector.');
            await runInteractive('scroll', { direction, target, frame: values.frame }, values.session);
            return;
        }
        if (!['up', 'down', 'left', 'right'].includes(direction)) {
            exitWith(2, 'scroll direction must be up, down, left, right, or into-view.');
        }
        const amount = positionals[1] !== undefined ? Number(positionals[1]) : 400;
        if (!Number.isFinite(amount) || amount <= 0)
            exitWith(2, 'scroll amount must be a positive number.');
        await runInteractive('scroll', { direction, amount, target: values.target, frame: values.frame }, values.session);
        return;
    }
    if (sub === 'viewport') {
        const { values, positionals } = parseOrExit(rest, { session: { type: 'string' } });
        if (positionals.length !== 1)
            exitWith(2, 'viewport requires <WxH>.');
        try {
            parseViewport(positionals[0]);
        }
        catch (error) {
            exitWith(2, errorMessage(error));
        }
        await runInteractive('viewport', { value: positionals[0] }, values.session);
        return;
    }
    if (sub === 'theme') {
        const { values, positionals } = parseOrExit(rest, { session: { type: 'string' } });
        if (positionals.length !== 1)
            exitWith(2, 'theme requires light or dark.');
        try {
            parseTheme(positionals[0]);
        }
        catch (error) {
            exitWith(2, errorMessage(error));
        }
        await runInteractive('theme', { value: positionals[0] }, values.session);
        return;
    }
    if (sub === 'wait') {
        const { values, positionals } = parseOrExit(rest, {
            session: { type: 'string' },
            text: { type: 'string' },
            selector: { type: 'string' },
            hidden: { type: 'string' },
            'network-idle': { type: 'boolean' },
            ms: { type: 'string' },
            frame: { type: 'string' },
        });
        if (positionals.length > 0)
            exitWith(2, BROWSER_USAGE);
        const ms = values.ms !== undefined ? Number(values.ms) : undefined;
        if (ms !== undefined && (!Number.isFinite(ms) || ms < 0 || ms > 10000)) {
            exitWith(2, '--ms must be between 0 and 10000.');
        }
        await runInteractive('wait', {
            text: values.text,
            selector: values.selector,
            hidden: values.hidden,
            networkIdle: Boolean(values['network-idle']),
            ms,
            frame: values.frame,
        }, values.session);
        return;
    }
    if (sub === 'style') {
        const { values, positionals } = parseOrExit(rest, {
            session: { type: 'string' },
            pseudo: { type: 'string' },
            frame: { type: 'string' },
        });
        if (positionals.length < 2)
            exitWith(2, 'style requires <target> and at least one CSS property.');
        let pseudo;
        try {
            pseudo = parsePseudoElement(values.pseudo);
        }
        catch (error) {
            exitWith(2, errorMessage(error));
        }
        await runInteractive('style', { target: positionals[0], props: positionals.slice(1), pseudo, frame: values.frame }, values.session);
        return;
    }
    if (sub === 'logs') {
        const { values, positionals } = parseOrExit(rest, { session: { type: 'string' }, all: { type: 'boolean' } });
        if (positionals.length > 0)
            exitWith(2, BROWSER_USAGE);
        await runInteractive('logs', { all: Boolean(values.all) }, values.session);
        return;
    }
    if (sub === 'screenshot') {
        const { values, positionals } = parseOrExit(rest, {
            session: { type: 'string' },
            'full-page': { type: 'boolean' },
            annotated: { type: 'boolean' },
            ref: { type: 'string' },
            frame: { type: 'string' },
            name: { type: 'string' },
            before: { type: 'string' },
            'expect-change': { type: 'boolean' },
        });
        if (positionals.length > 0)
            exitWith(2, BROWSER_USAGE);
        await runInteractive('screenshot', {
            fullPage: Boolean(values['full-page']),
            annotated: Boolean(values.annotated),
            ref: values.ref,
            frame: values.frame,
            name: values.name,
            before: values.before,
            expectChange: Boolean(values['expect-change']),
        }, values.session);
        return;
    }
    if (sub === 'export-check') {
        const { values, positionals } = parseOrExit(rest, { session: { type: 'string' } });
        if (positionals.length > 0)
            exitWith(2, BROWSER_USAGE);
        await runInteractive('export-check', {}, values.session);
        return;
    }
    exitWith(2, `Unknown browser subcommand: ${sub}\n\n${BROWSER_USAGE}`);
};
