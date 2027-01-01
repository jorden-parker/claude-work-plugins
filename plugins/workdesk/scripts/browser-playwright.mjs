// Real Microsoft Playwright (`playwright-core`) browser engine for `workdesk browser`.
// Connects to the user's already-installed Chrome/Chromium/Brave/Edge (zero 300MB browser download),
// preserves Workdesk's strict URL allowlist + DNS-rebinding guard + secret redaction,
// and lets Playwright natively handle CSS-scaled iframes, OOPIFs, Radix/Base UI pointerdown widgets,
// shadow DOM, auto-scrolling, and Set-of-Mark annotated screenshots.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { STYLE_PROP_PATTERN, parseMouseButton, parsePseudoElement, parseTheme, readBaselinePng, splitPiercedTarget, validateUploadFiles, writePrivateScreenshot, } from './browser-actions.mjs';
import { createOriginPolicy, createPublicHostDnsChecker, findBrowserBinary, loadConfiguredAllowedUrlRules, normalizeExtraOriginsInput, parseBrowserTargetUrl, parseLoopbackUrl, redactSecrets, sanitizePageText, sanitizeUrlForLog, } from './browser-cdp.mjs';
import { diffPngBuffers } from './browser-png.mjs';
const MAX_EVENT_LOG_ITEMS = 200;
const MAX_ACTION_JOURNAL = 200;
const MAX_SNAPSHOT_NODES = 160;
const ACTION_TIMEOUT_MS = 10_000;
const INSTALL_TIMEOUT_MS = 60_000;
export const playwrightInstallDir = (env = process.env) => {
    const override = (env.WORKDESK_PLAYWRIGHT_DIR ?? '').trim();
    if (override !== '')
        return resolve(override);
    const xdgData = (env.XDG_DATA_HOME ?? '').trim() || join(homedir(), '.local', 'share');
    return join(xdgData, 'workdesk', 'playwright');
};
export const findInstalledPlaywrightPackage = (cwd = process.cwd(), env = process.env) => {
    const candidateRoots = [playwrightInstallDir(env)];
    let cur = resolve(cwd);
    for (let depth = 0; depth < 8; depth += 1) {
        candidateRoots.push(cur);
        const parent = dirname(cur);
        if (parent === cur)
            break;
        cur = parent;
    }
    for (const root of candidateRoots) {
        for (const pkg of ['playwright-core', 'playwright']) {
            const pkgJson = join(root, 'node_modules', pkg, 'package.json');
            if (existsSync(pkgJson)) {
                return join(root, 'node_modules', pkg);
            }
        }
    }
    return null;
};
export const installPlaywrightCore = (env = process.env) => {
    const dir = playwrightInstallDir(env);
    try {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    catch (err) {
        return {
            ok: false,
            path: null,
            error: `Failed to create Playwright runtime directory ${dir}: ${err instanceof Error ? err.message : String(err)}`,
        };
    }
    const res = spawnSync('npm', ['install', '--no-save', '--no-audit', '--no-fund', '--prefix', dir, 'playwright-core'], {
        env: {
            ...env,
            PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1',
            PLAYWRIGHT_SKIP_BROWSER_GC: '1',
        },
        encoding: 'utf8',
        timeout: INSTALL_TIMEOUT_MS,
    });
    if (res.status !== 0) {
        const detail = (res.stderr || res.stdout || res.error?.message || `exit ${res.status ?? 'unknown'}`).trim();
        return { ok: false, path: null, error: detail.slice(0, 400) };
    }
    const pkgPath = join(dir, 'node_modules', 'playwright-core');
    if (!existsSync(join(pkgPath, 'package.json'))) {
        return { ok: false, path: null, error: 'npm install succeeded but playwright-core was not found.' };
    }
    return { ok: true, path: pkgPath };
};
export const loadPlaywrightModule = ({ cwd = process.cwd(), env = process.env, autoInstall = false, } = {}) => {
    if ((env.WORKDESK_BROWSER_ENGINE ?? '').trim().toLowerCase() === 'cdp') {
        return null;
    }
    let pkgPath = findInstalledPlaywrightPackage(cwd, env);
    if (pkgPath === null && autoInstall && env.WORKDESK_NO_AUTO_PLAYWRIGHT !== '1') {
        const installed = installPlaywrightCore(env);
        if (installed.ok && installed.path) {
            pkgPath = installed.path;
        }
    }
    if (pkgPath === null)
        return null;
    try {
        const req = createRequire(import.meta.url);
        const loaded = req(pkgPath);
        if (loaded && typeof loaded.chromium?.launch === 'function') {
            return { mod: loaded, packagePath: pkgPath };
        }
    }
    catch {
        return null;
    }
    return null;
};
const pushBounded = (arr, item) => {
    if (arr.length >= MAX_EVENT_LOG_ITEMS)
        arr.shift();
    arr.push(item);
};
const mapPlaywrightResourceTypeToCdp = (type) => {
    switch (type.toLowerCase()) {
        case 'font':
            return 'Font';
        case 'stylesheet':
            return 'Stylesheet';
        case 'image':
            return 'Image';
        case 'media':
            return 'Media';
        case 'texttrack':
            return 'TextTrack';
        case 'document':
            return 'Document';
        case 'script':
            return 'Script';
        case 'xhr':
            return 'XHR';
        case 'fetch':
            return 'Fetch';
        case 'websocket':
            return 'WebSocket';
        default:
            return 'Other';
    }
};
const originOfUrl = (rawUrl) => {
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
            return null;
        return `${parsed.protocol}//${parsed.host}`.toLowerCase();
    }
    catch {
        return null;
    }
};
const normalizePlaywrightModifiers = (modifiers) => {
    const modMap = {
        alt: 'Alt',
        ctrl: 'Control',
        control: 'Control',
        meta: 'Meta',
        cmd: 'Meta',
        command: 'Meta',
        shift: 'Shift',
    };
    const seen = new Set();
    const out = [];
    for (const raw of modifiers ?? []) {
        const mapped = modMap[String(raw).toLowerCase()];
        if (mapped && !seen.has(mapped)) {
            seen.add(mapped);
            out.push(mapped);
        }
    }
    return out;
};
const normalizePlaywrightKey = (keyName, modifiers) => {
    const mods = normalizePlaywrightModifiers(modifiers);
    const trimmed = keyName.trim();
    const keyAlias = {
        esc: 'Escape',
        return: 'Enter',
        space: 'Space',
        up: 'ArrowUp',
        down: 'ArrowDown',
        left: 'ArrowLeft',
        right: 'ArrowRight',
    };
    const normalizedKey = keyAlias[trimmed.toLowerCase()] ?? trimmed;
    return mods.length > 0 ? `${mods.join('+')}+${normalizedKey}` : normalizedKey;
};
const pwSnapshotInPage = ({ rootSelector, maxNodes, startRef = 0, }) => {
    const INTERACTIVE_ROLES = new Set([
        'button', 'link', 'textbox', 'searchbox', 'combobox', 'listbox', 'option',
        'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox',
        'menuitemradio', 'slider', 'spinbutton', 'treeitem',
    ]);
    const SEMANTIC_ROLES = new Set([
        'heading', 'status', 'alert', 'dialog', 'alertdialog', 'navigation', 'main', 'region',
        'tooltip', 'menu', 'menubar', 'tablist', 'tabpanel', 'progressbar',
    ]);
    const INTERACTIVE_TAGS = new Set(['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'SUMMARY']);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const clearRefs = (root) => {
        const all = root.querySelectorAll ? root.querySelectorAll('[data-wd-ref]') : [];
        for (const el of all)
            el.removeAttribute('data-wd-ref');
        const hosts = root.querySelectorAll ? root.querySelectorAll('*') : [];
        for (const el of hosts) {
            if (el.shadowRoot)
                clearRefs(el.shadowRoot);
        }
    };
    clearRefs(document);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const isVisible = (el) => {
        if (!el || el.nodeType !== 1)
            return false;
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')
            return false;
        if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true')
            return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 || r.height > 0;
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const inferRole = (el) => {
        const explicit = String(el.getAttribute('role') || '').trim().toLowerCase().split(/\s+/)[0];
        if (explicit)
            return explicit;
        const tag = String(el.tagName || '');
        if (tag === 'A' && el.hasAttribute('href'))
            return 'link';
        if (tag === 'BUTTON' || tag === 'SUMMARY')
            return 'button';
        if (tag === 'SELECT')
            return 'combobox';
        if (tag === 'TEXTAREA')
            return 'textbox';
        if (tag === 'INPUT') {
            const t = String(el.getAttribute('type') || 'text').toLowerCase();
            if (t === 'checkbox')
                return 'checkbox';
            if (t === 'radio')
                return 'radio';
            if (t === 'button' || t === 'submit' || t === 'reset')
                return 'button';
            if (t === 'range')
                return 'slider';
            if (t === 'search')
                return 'searchbox';
            if (t === 'hidden')
                return '';
            return 'textbox';
        }
        if (/^H[1-6]$/.test(tag))
            return 'heading';
        if (tag === 'DIALOG')
            return 'dialog';
        if (tag === 'NAV')
            return 'navigation';
        if (tag === 'MAIN')
            return 'main';
        if (el.isContentEditable)
            return 'textbox';
        return '';
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const accessibleName = (el) => {
        const aria = el.getAttribute('aria-label');
        if (aria && String(aria).trim())
            return String(aria).trim().slice(0, 120);
        const labelledBy = el.getAttribute('aria-labelledby');
        if (labelledBy) {
            const parts = String(labelledBy)
                .trim()
                .split(/\s+/)
                .map(id => {
                const ref = document.getElementById(id);
                return ref ? String(ref.innerText || ref.textContent || '').trim() : '';
            })
                .filter(Boolean);
            if (parts.length > 0)
                return parts.join(' ').replace(/\s+/g, ' ').slice(0, 120);
        }
        if (el.id) {
            try {
                const lbl = document.querySelector(`label[for=${JSON.stringify(el.id)}]`);
                if (lbl) {
                    const t = String(lbl.innerText || lbl.textContent || '').replace(/\s+/g, ' ').trim();
                    if (t)
                        return t.slice(0, 120);
                }
            }
            catch {
                // Ignore invalid selector id.
            }
        }
        const parentLabel = el.closest && el.closest('label');
        if (parentLabel && parentLabel !== el) {
            const t = String(parentLabel.innerText || parentLabel.textContent || '').replace(/\s+/g, ' ').trim();
            if (t)
                return t.slice(0, 120);
        }
        const title = el.getAttribute('title');
        if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
            const ph = el.getAttribute('placeholder');
            if (ph && String(ph).trim())
                return String(ph).trim().slice(0, 120);
            if (el.type === 'button' || el.type === 'submit' || el.type === 'reset') {
                const v = String(el.value || '').trim();
                if (v)
                    return v.slice(0, 120);
            }
            if (title && String(title).trim())
                return String(title).trim().slice(0, 120);
            return '';
        }
        const text = String(el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        if (text)
            return text.slice(0, 120);
        if (title && String(title).trim())
            return String(title).trim().slice(0, 120);
        const alt = el.getAttribute('alt');
        if (alt && String(alt).trim())
            return String(alt).trim().slice(0, 120);
        return '';
    };
    const root = rootSelector ? document.querySelector(rootSelector) : document.body || document.documentElement;
    const nodes = [];
    const stableLocators = {};
    let refNum = startRef;
    let totalCandidates = 0;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const computeStableLocator = (el, role, name) => {
        const tid = el.getAttribute('data-testid');
        if (tid && document.querySelectorAll(`[data-testid=${JSON.stringify(tid)}]`).length === 1) {
            return `testid=${tid}`;
        }
        if (el.id && document.querySelectorAll(`#${CSS.escape ? CSS.escape(el.id) : el.id}`).length === 1) {
            return `#${el.id}`;
        }
        if (role && name) {
            return `role=${role} name=${JSON.stringify(name)}`;
        }
        return undefined;
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const hasPointerClickableHint = (el) => {
        const tag = String(el.tagName || '');
        if (tag === 'BODY' || tag === 'HTML' || tag === 'MAIN' || tag === 'SECTION' || tag === 'ARTICLE' || tag === 'FORM' || tag === 'UL' || tag === 'OL' || tag === 'TABLE') {
            return false;
        }
        const cs = getComputedStyle(el);
        if (cs.cursor !== 'pointer')
            return false;
        // Skip if an ancestor already carries cursor:pointer or was already tagged as interactive.
        const parent = el.parentElement;
        if (parent) {
            if (parent.closest && parent.closest('[data-wd-ref]'))
                return false;
            if (getComputedStyle(parent).cursor === 'pointer')
                return false;
        }
        const r = el.getBoundingClientRect();
        if (r.width > 800 && r.height > 400)
            return false;
        const text = String(el.innerText || el.textContent || '').trim();
        return text.length > 0 || Boolean(el.getAttribute('aria-label') || el.getAttribute('title') || el.querySelector('svg, img'));
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const walk = (container) => {
        if (!container)
            return;
        const children = container.children || [];
        for (const el of children) {
            if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || el.tagName === 'NOSCRIPT' || el.tagName === 'IFRAME') {
                continue;
            }
            if (isVisible(el)) {
                const role = inferRole(el);
                const tabindexAttr = el.getAttribute('tabindex');
                const hasFocusableTabindex = tabindexAttr !== null && tabindexAttr !== '' && Number(tabindexAttr) >= 0;
                const hasAriaTrigger = el.hasAttribute('aria-haspopup') ||
                    el.hasAttribute('aria-controls') ||
                    el.hasAttribute('aria-expanded') ||
                    el.getAttribute('draggable') === 'true';
                const isInteractive = INTERACTIVE_ROLES.has(role) ||
                    INTERACTIVE_TAGS.has(el.tagName) ||
                    (el.tagName === 'A' && (el.hasAttribute('href') || hasPointerClickableHint(el))) ||
                    Boolean(el.isContentEditable) ||
                    hasFocusableTabindex ||
                    hasAriaTrigger ||
                    hasPointerClickableHint(el);
                const isSemantic = SEMANTIC_ROLES.has(role);
                if (isInteractive || isSemantic) {
                    totalCandidates += 1;
                    if (nodes.length < maxNodes) {
                        const name = accessibleName(el);
                        let ref;
                        if (isInteractive) {
                            refNum += 1;
                            ref = `e${refNum}`;
                            el.setAttribute('data-wd-ref', ref);
                            const stable = computeStableLocator(el, role, name);
                            if (stable)
                                stableLocators[ref] = stable;
                        }
                        let value;
                        if (el.tagName === 'INPUT' && el.type !== 'checkbox' && el.type !== 'radio' && el.type !== 'button' && el.type !== 'submit') {
                            value = el.type === 'password' ? (el.value ? '[REDACTED]' : '') : String(el.value || '').slice(0, 120);
                        }
                        else if (el.tagName === 'TEXTAREA') {
                            value = String(el.value || '').slice(0, 120);
                        }
                        else if (el.tagName === 'SELECT') {
                            const opt = el.selectedOptions && el.selectedOptions[0];
                            value = opt ? String(opt.textContent || opt.value || '').trim().slice(0, 120) : '';
                        }
                        const ariaExpanded = el.getAttribute('aria-expanded');
                        const expanded = ariaExpanded === 'true' ? true : ariaExpanded === 'false' ? false : undefined;
                        const ariaChecked = el.getAttribute('aria-checked');
                        let checked;
                        if (ariaChecked === 'true' || ariaChecked === 'false' || ariaChecked === 'mixed') {
                            checked = ariaChecked;
                        }
                        else if (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')) {
                            checked = Boolean(el.checked);
                        }
                        const ariaPressed = el.getAttribute('aria-pressed');
                        if (checked === undefined && (ariaPressed === 'true' || ariaPressed === 'false')) {
                            checked = ariaPressed;
                        }
                        const selected = el.getAttribute('aria-selected') === 'true';
                        const disabled = el.disabled === true || el.getAttribute('aria-disabled') === 'true';
                        const level = /^H([1-6])$/.test(el.tagName) ? Number(el.tagName[1]) : undefined;
                        if (ref || name) {
                            nodes.push({
                                ref,
                                role: role || 'generic',
                                name,
                                backendDOMNodeId: refNum,
                                isInteractive: Boolean(isInteractive),
                                value: value !== undefined && value !== '' ? value : undefined,
                                checked,
                                disabled,
                                selected,
                                expanded,
                                level,
                            });
                        }
                    }
                }
            }
            if (el.shadowRoot)
                walk(el.shadowRoot);
            walk(el);
        }
    };
    if (root)
        walk(root);
    const scrollingEl = document.scrollingElement || document.documentElement;
    let scroll = {
        x: Math.round(window.scrollX || (scrollingEl ? scrollingEl.scrollLeft : 0)),
        y: Math.round(window.scrollY || (scrollingEl ? scrollingEl.scrollTop : 0)),
        maxY: scrollingEl ? Math.max(0, Math.round(scrollingEl.scrollHeight - scrollingEl.clientHeight)) : 0,
    };
    if (scroll.maxY <= 4 && scroll.y === 0) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let best = null;
        let bestOverflow = 0;
        for (const el of document.querySelectorAll('*')) {
            if (el === document.documentElement || el === document.body)
                continue;
            const overflowY = el.scrollHeight - el.clientHeight;
            if (overflowY <= 4 || el.clientHeight < 100)
                continue;
            const st = getComputedStyle(el);
            if (st.overflowY === 'auto' || st.overflowY === 'scroll' || st.overflowY === 'overlay') {
                if (overflowY > bestOverflow) {
                    bestOverflow = overflowY;
                    best = el;
                }
            }
        }
        if (best) {
            scroll = { x: Math.round(best.scrollLeft), y: Math.round(best.scrollTop), maxY: Math.round(bestOverflow) };
        }
    }
    return {
        url: String(location.href || ''),
        title: String(document.title || ''),
        nodes,
        stableLocators,
        lastRefNum: refNum,
        totalCandidates,
        scroll,
    };
};
const pwScrollInPage = ({ dx, dy, targetSelector, }) => {
    if (targetSelector) {
        const el = document.querySelector(targetSelector);
        if (el) {
            el.scrollBy(dx, dy);
            return { x: Math.round(el.scrollLeft), y: Math.round(el.scrollTop) };
        }
    }
    const beforeX = Math.round(window.scrollX);
    const beforeY = Math.round(window.scrollY);
    window.scrollBy(dx, dy);
    const afterX = Math.round(window.scrollX);
    const afterY = Math.round(window.scrollY);
    if (afterX !== beforeX || afterY !== beforeY || (dx === 0 && dy === 0)) {
        return { x: afterX, y: afterY };
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let best = null;
    let bestOverflow = 0;
    for (const el of document.querySelectorAll('*')) {
        if (el === document.documentElement || el === document.body)
            continue;
        const overflowY = el.scrollHeight - el.clientHeight;
        if (overflowY <= 4 || el.clientHeight < 100)
            continue;
        const st = getComputedStyle(el);
        if (st.overflowY === 'auto' || st.overflowY === 'scroll' || st.overflowY === 'overlay') {
            if (overflowY > bestOverflow) {
                bestOverflow = overflowY;
                best = el;
            }
        }
    }
    if (best) {
        best.scrollBy(dx, dy);
        return { x: Math.round(best.scrollLeft), y: Math.round(best.scrollTop) };
    }
    return { x: afterX, y: afterY };
};
const pwHealthInPage = () => {
    const docEl = document.documentElement;
    const scrollWidth = docEl ? docEl.scrollWidth : 0;
    const innerWidth = window.innerWidth || 0;
    const overflowX = Math.max(0, Math.round(scrollWidth - innerWidth));
    const bodyText = String(document.body && document.body.innerText ? document.body.innerText : '').trim();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const brokenImages = Array.from(document.querySelectorAll('img')).filter((img) => Boolean(img.complete && img.naturalWidth === 0 && img.getAttribute('src'))).length;
    return {
        overflowX,
        scrollWidth: Math.round(scrollWidth),
        innerWidth: Math.round(innerWidth),
        textLength: bodyText.length,
        nonBlank: bodyText.length > 0,
        brokenImages,
        unlabeledControls: 0,
        duplicateIds: 0,
        contrastFailures: [],
    };
};
const pwInjectAnnotationsInPage = ({ prefix }) => {
    const existing = document.getElementById('__wd_som_overlay__');
    if (existing)
        existing.remove();
    const root = document.createElement('div');
    root.id = '__wd_som_overlay__';
    root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden;';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const collect = (container) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const els = [];
        for (const el of container.querySelectorAll('[data-wd-ref]'))
            els.push(el);
        for (const el of container.querySelectorAll('*')) {
            if (el.shadowRoot)
                els.push(...collect(el.shadowRoot));
        }
        return els;
    };
    for (const el of collect(document)) {
        const ref = el.getAttribute('data-wd-ref');
        if (!ref)
            continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 && r.height <= 0)
            continue;
        if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth)
            continue;
        const box = document.createElement('div');
        box.style.cssText =
            'position:fixed;border:1.5px solid #e11d48;box-sizing:border-box;pointer-events:none;' +
                `left:${Math.max(0, r.left)}px;top:${Math.max(0, r.top)}px;` +
                `width:${Math.max(2, r.width)}px;height:${Math.max(2, r.height)}px;`;
        const tag = document.createElement('span');
        tag.textContent = prefix ? `${prefix}:${ref}` : String(ref);
        tag.style.cssText =
            'position:absolute;top:-1px;left:-1px;background:#e11d48;color:#fff;' +
                'font:700 10px/1 monospace;padding:2px 3px;border-radius:2px;white-space:nowrap;';
        box.appendChild(tag);
        root.appendChild(box);
    }
    ;
    (document.documentElement || document.body).appendChild(root);
};
const pwRemoveAnnotationsInPage = () => {
    const el = document.getElementById('__wd_som_overlay__');
    if (el)
        el.remove();
};
export class PlaywrightBrowserController {
    engine = 'playwright';
    page;
    context;
    pages;
    browserHandle;
    currentViewport;
    currentTheme;
    activeFrameId = null;
    lastUrl = '';
    lastSnapshot = null;
    lastSnapshotByScope = new Map();
    frameIds = new WeakMap();
    nextFrameSeq = 1;
    lastEntries = [];
    lastRefFrame = new Map();
    stableLocatorByFrameRef = new Map();
    actionJournal = [];
    lastMousePos = { x: 0, y: 0 };
    constructor(page, context, pages, browserHandle, { viewport = { width: 1280, height: 800 }, theme = 'light' } = {}) {
        this.page = page;
        this.context = context;
        this.pages = pages;
        this.browserHandle = browserHandle;
        this.currentViewport = viewport;
        this.currentTheme = theme;
    }
    syncActivePage() {
        for (let i = this.pages.length - 1; i >= 0; i -= 1) {
            if (this.pages[i].isClosed())
                this.pages.splice(i, 1);
        }
        if (this.page.isClosed() && this.pages.length > 0) {
            this.page = this.pages[this.pages.length - 1];
            this.activeFrameId = null;
        }
        return this.page;
    }
    idOfFrame(pwFrame) {
        let id = this.frameIds.get(pwFrame);
        if (!id) {
            id = `pw-f-${this.nextFrameSeq++}`;
            this.frameIds.set(pwFrame, id);
        }
        return id;
    }
    recordAction(entry) {
        if (this.actionJournal.length >= MAX_ACTION_JOURNAL)
            return;
        this.actionJournal.push(entry);
    }
    async listFrameEntries() {
        const main = this.page.mainFrame();
        const mainOrigin = originOfUrl(main.url());
        const liveFrames = this.page.frames().filter(f => !f.isDetached());
        const entries = [];
        const aliasByFrame = new Map();
        let childSeq = 1;
        for (const pwFrame of liveFrames) {
            const isMain = pwFrame === main;
            const alias = isMain ? 'main' : `f${childSeq++}`;
            aliasByFrame.set(pwFrame, alias);
        }
        for (const pwFrame of liveFrames) {
            const isMain = pwFrame === main;
            const alias = aliasByFrame.get(pwFrame) ?? 'main';
            const parent = pwFrame.parentFrame();
            const parentAlias = parent ? aliasByFrame.get(parent) ?? 'main' : undefined;
            const url = pwFrame.url();
            const frameOrigin = originOfUrl(url);
            const isOutOfProcess = !isMain && mainOrigin !== null && frameOrigin !== null && frameOrigin !== mainOrigin;
            const isBlockedOrError = url.startsWith('chrome-error://');
            let ownerLocator;
            let title = '';
            let name = pwFrame.name() || '';
            if (!isMain) {
                try {
                    const handle = await pwFrame.frameElement();
                    try {
                        const meta = await handle.evaluate(el => ({
                            id: String(el.getAttribute('id') || ''),
                            name: String(el.getAttribute('name') || ''),
                            title: String(el.getAttribute('title') || ''),
                            testId: String(el.getAttribute('data-testid') || ''),
                        }));
                        name = name || meta.name;
                        title = meta.title;
                        if (meta.testId)
                            ownerLocator = `testid=${meta.testId}`;
                        else if (meta.id)
                            ownerLocator = `#${meta.id}`;
                        else if (meta.name)
                            ownerLocator = `name=${meta.name}`;
                        else if (meta.title)
                            ownerLocator = `title=${meta.title}`;
                    }
                    finally {
                        await handle.dispose();
                    }
                }
                catch {
                    // Cross-origin or detached frameElement — alias fallback is fine.
                }
            }
            const frameId = this.idOfFrame(pwFrame);
            entries.push({
                alias,
                frameId,
                pwFrame,
                info: {
                    alias,
                    frameId,
                    sessionId: 'playwright',
                    isSessionRoot: isMain || isOutOfProcess,
                    parentFrameId: parent ? this.idOfFrame(parent) : undefined,
                    parentAlias,
                    parentSessionId: parent ? 'playwright' : undefined,
                    ownerBackendNodeId: undefined,
                    ownerLocator: isMain ? undefined : ownerLocator ?? alias,
                    locatorChain: isMain ? [] : [ownerLocator ?? alias],
                    ancestors: [],
                    url,
                    name,
                    title,
                    isBlockedOrError,
                    isOutOfProcess,
                },
            });
        }
        this.lastEntries = entries;
        return entries;
    }
    async resolveFrameEntry(selector) {
        const entries = await this.listFrameEntries();
        if (!selector || selector.trim() === '') {
            if (this.activeFrameId !== null) {
                const active = entries.find(e => e.frameId === this.activeFrameId);
                if (active)
                    return active;
            }
            return entries[0];
        }
        const trimmed = selector.trim();
        const lower = trimmed.toLowerCase();
        if (lower === 'main' || lower === 'top')
            return entries[0];
        if (lower === 'parent') {
            const current = entries.find(e => e.frameId === this.activeFrameId);
            if (current?.info.parentFrameId) {
                const parent = entries.find(e => e.frameId === current.info.parentFrameId);
                if (parent)
                    return parent;
            }
            return entries[0];
        }
        const byAlias = entries.find(e => e.alias.toLowerCase() === lower);
        if (byAlias)
            return byAlias;
        const byName = entries.find(e => e.info.name.toLowerCase() === lower || `name=${e.info.name.toLowerCase()}` === lower);
        if (byName)
            return byName;
        const byLocator = entries.find(e => e.info.ownerLocator?.toLowerCase() === lower);
        if (byLocator)
            return byLocator;
        throw new Error(`No frame matched "${sanitizePageText(trimmed, 80)}". Run "workdesk browser frames" to inspect frames.`);
    }
    buildFrameLocator(pwFrame, target) {
        if (/^e[1-9]\d*$/.test(target)) {
            return pwFrame.locator(`[data-wd-ref="${target}"]`).first();
        }
        if (target.startsWith('testid=')) {
            return pwFrame.getByTestId(target.slice(7)).first();
        }
        if (target.startsWith('label=')) {
            return pwFrame.getByLabel(target.slice(6)).first();
        }
        if (target.startsWith('text=')) {
            return pwFrame.getByText(target.slice(5)).first();
        }
        if (target.startsWith('role=')) {
            const rest = target.slice(5).trim();
            const m = /^([a-zA-Z]+)\s+name=(.+)$/.exec(rest);
            if (m) {
                let name = m[2].trim();
                if ((name.startsWith('"') && name.endsWith('"')) || (name.startsWith("'") && name.endsWith("'"))) {
                    name = name.slice(1, -1);
                }
                return pwFrame.getByRole(m[1].toLowerCase(), { name }).first();
            }
            return pwFrame.getByRole(rest.toLowerCase()).first();
        }
        return pwFrame.locator(target).first();
    }
    async hasRefInFrame(pwFrame, ref) {
        const count = await pwFrame
            .evaluate(r => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const find = (root) => {
                if (root.querySelector(`[data-wd-ref="${r}"]`))
                    return true;
                for (const el of root.querySelectorAll('*')) {
                    if (el.shadowRoot && find(el.shadowRoot))
                        return true;
                }
                return false;
            };
            return find(document) ? 1 : 0;
        }, ref)
            .catch(() => 0);
        return count > 0;
    }
    async resolveLocator(rawTarget, explicitFrame) {
        const pierced = splitPiercedTarget(rawTarget);
        let frameSpec = explicitFrame;
        if (!frameSpec && pierced.frameParts.length > 0) {
            frameSpec = pierced.frameParts[pierced.frameParts.length - 1];
        }
        const target = pierced.target.trim();
        if (target === '')
            throw new Error('Target must be a non-empty ref or selector.');
        const entries = await this.listFrameEntries();
        let entry;
        if (frameSpec !== undefined && frameSpec.trim() !== '') {
            entry = await this.resolveFrameEntry(frameSpec);
        }
        else if (this.activeFrameId !== null) {
            entry = await this.resolveFrameEntry();
        }
        else if (/^e[1-9]\d*$/.test(target)) {
            const rememberedId = this.lastRefFrame.get(target);
            if (rememberedId) {
                const candidate = entries.find(e => e.frameId === rememberedId);
                if (candidate && (await this.hasRefInFrame(candidate.pwFrame, target))) {
                    entry = candidate;
                }
            }
            if (!entry) {
                for (const e of entries) {
                    if (!e.info.isBlockedOrError && (await this.hasRefInFrame(e.pwFrame, target))) {
                        entry = e;
                        break;
                    }
                }
            }
            if (!entry) {
                throw new Error(`Unknown ref "${target}" in frame main. Run "workdesk browser snapshot" to refresh refs.`);
            }
        }
        else {
            // Unscoped non-ref selector: check main first, then child frames; fail clearly if ambiguous across multiple frames.
            const mainCount = await this.buildFrameLocator(entries[0].pwFrame, target).count().catch(() => 0);
            if (mainCount > 0) {
                entry = entries[0];
            }
            else {
                const matched = [];
                for (const child of entries.slice(1)) {
                    if (child.info.isBlockedOrError)
                        continue;
                    const c = await this.buildFrameLocator(child.pwFrame, target).count().catch(() => 0);
                    if (c > 0)
                        matched.push(child);
                }
                if (matched.length > 1) {
                    const names = matched
                        .map(m => (m.info.ownerLocator ? `${m.alias} (${m.info.ownerLocator})` : m.alias))
                        .join(', ');
                    throw new Error(`Ambiguous target "${sanitizePageText(target, 80)}" matched in multiple frames (${names}). Pass --frame <alias> or "<frame> >> <target>".`);
                }
                entry = matched[0] ?? entries[0];
            }
        }
        if (/^e[1-9]\d*$/.test(target)) {
            if (!(await this.hasRefInFrame(entry.pwFrame, target))) {
                const refreshHint = entry.alias === 'main'
                    ? 'Run "workdesk browser snapshot" to refresh refs.'
                    : `Run "workdesk browser snapshot --frame ${entry.alias}" to refresh refs.`;
                throw new Error(`Unknown ref "${target}" in frame ${entry.alias}. ${refreshHint}`);
            }
        }
        const stableTarget = this.stableLocatorByFrameRef.get(`${entry.frameId}:${target}`) ?? target;
        return { entry, locator: this.buildFrameLocator(entry.pwFrame, target), cleanTarget: target, stableTarget };
    }
    // Workaround for Chromium/Playwright's scaled cross-origin OOPIF bug:
    // when an ancestor iframe has CSS transform:scale(...) (contentWidth !== layoutContentW),
    // map the target's exact bounding rect through each ancestor iframe's rendered scale into top viewport coords.
    async scaledIframeCenterInTopViewport(entry, locator) {
        if (entry.alias === 'main')
            return null;
        const chain = [];
        let cur = entry.pwFrame;
        while (cur && cur !== this.page.mainFrame()) {
            chain.push(cur);
            cur = cur.parentFrame();
        }
        if (chain.length === 0)
            return null;
        // Check if any ancestor iframe is CSS-scaled before overriding native Playwright click.
        const ancestorRects = [];
        let anyScaled = false;
        for (const f of chain) {
            const handle = await f.frameElement().catch(() => null);
            if (!handle)
                return null;
            try {
                const rect = await handle.evaluate(el => {
                    const r = el.getBoundingClientRect();
                    const win = el.ownerDocument && el.ownerDocument.defaultView ? el.ownerDocument.defaultView : window;
                    const cs = win.getComputedStyle(el);
                    const bl = parseFloat(cs.borderLeftWidth) || 0;
                    const bt = parseFloat(cs.borderTopWidth) || 0;
                    const br = parseFloat(cs.borderRightWidth) || 0;
                    const bb = parseFloat(cs.borderBottomWidth) || 0;
                    const pl = parseFloat(cs.paddingLeft) || 0;
                    const pt = parseFloat(cs.paddingTop) || 0;
                    const pr = parseFloat(cs.paddingRight) || 0;
                    const pb = parseFloat(cs.paddingBottom) || 0;
                    const cw = Math.max(0, el.clientWidth - pl - pr);
                    const ch = Math.max(0, el.clientHeight - pt - pb);
                    const totalLayoutW = el.offsetWidth || cw + bl + br + pl + pr;
                    const totalLayoutH = el.offsetHeight || ch + bt + bb + pt + pb;
                    const sx = totalLayoutW > 0 ? r.width / totalLayoutW : 1;
                    const sy = totalLayoutH > 0 ? r.height / totalLayoutH : 1;
                    return {
                        contentLeft: r.left + (bl + pl) * sx,
                        contentTop: r.top + (bt + pt) * sy,
                        contentWidth: cw * sx,
                        contentHeight: ch * sy,
                        layoutContentW: cw,
                        layoutContentH: ch,
                        parentVw: win.innerWidth || 0,
                        parentVh: win.innerHeight || 0,
                        isScaled: Math.abs(sx - 1) > 0.01 || Math.abs(sy - 1) > 0.01,
                    };
                });
                if (rect.isScaled)
                    anyScaled = true;
                ancestorRects.push(rect);
            }
            finally {
                await handle.dispose();
            }
        }
        if (!anyScaled)
            return null;
        await locator.scrollIntoViewIfNeeded({ timeout: ACTION_TIMEOUT_MS }).catch(() => { });
        const localRect = await locator
            .evaluate(el => {
            const r = el.getBoundingClientRect();
            const win = el.ownerDocument && el.ownerDocument.defaultView ? el.ownerDocument.defaultView : window;
            return {
                left: r.left,
                top: r.top,
                right: r.right,
                bottom: r.bottom,
                vw: win.innerWidth || 0,
                vh: win.innerHeight || 0,
            };
        })
            .catch(() => null);
        if (!localRect)
            return null;
        let { left, top, right, bottom, vw, vh } = localRect;
        for (const ownerRect of ancestorRects) {
            const refW = vw > 0 ? vw : ownerRect.layoutContentW;
            const refH = vh > 0 ? vh : ownerRect.layoutContentH;
            const scaleX = refW > 0 && ownerRect.contentWidth > 0 ? ownerRect.contentWidth / refW : 1;
            const scaleY = refH > 0 && ownerRect.contentHeight > 0 ? ownerRect.contentHeight / refH : 1;
            left = ownerRect.contentLeft + left * scaleX;
            right = ownerRect.contentLeft + right * scaleX;
            top = ownerRect.contentTop + top * scaleY;
            bottom = ownerRect.contentTop + bottom * scaleY;
            vw = ownerRect.parentVw;
            vh = ownerRect.parentVh;
        }
        return { x: (left + right) / 2, y: (top + bottom) / 2 };
    }
    async mapPointInFrameToTopViewport(entry, localX, localY) {
        if (entry.alias === 'main') {
            return { x: localX, y: localY, scaleX: 1, scaleY: 1 };
        }
        const chain = [];
        let cur = entry.pwFrame;
        while (cur !== null && cur.parentFrame() !== null) {
            chain.push(cur);
            cur = cur.parentFrame();
        }
        const frameViewport = await entry.pwFrame
            .evaluate(() => ({ vw: window.innerWidth || 0, vh: window.innerHeight || 0 }))
            .catch(() => ({ vw: 0, vh: 0 }));
        let x = localX;
        let y = localY;
        let vw = frameViewport.vw;
        let vh = frameViewport.vh;
        let totalScaleX = 1;
        let totalScaleY = 1;
        for (const f of chain) {
            const handle = await f.frameElement().catch(() => null);
            if (!handle)
                continue;
            try {
                const ownerRect = await handle.evaluate(el => {
                    const r = el.getBoundingClientRect();
                    const win = el.ownerDocument && el.ownerDocument.defaultView ? el.ownerDocument.defaultView : window;
                    const cs = win.getComputedStyle(el);
                    const bl = parseFloat(cs.borderLeftWidth) || 0;
                    const bt = parseFloat(cs.borderTopWidth) || 0;
                    const br = parseFloat(cs.borderRightWidth) || 0;
                    const bb = parseFloat(cs.borderBottomWidth) || 0;
                    const pl = parseFloat(cs.paddingLeft) || 0;
                    const pt = parseFloat(cs.paddingTop) || 0;
                    const pr = parseFloat(cs.paddingRight) || 0;
                    const pb = parseFloat(cs.paddingBottom) || 0;
                    const cw = Math.max(0, el.clientWidth - pl - pr);
                    const ch = Math.max(0, el.clientHeight - pt - pb);
                    const totalLayoutW = el.offsetWidth || cw + bl + br + pl + pr;
                    const totalLayoutH = el.offsetHeight || ch + bt + bb + pt + pb;
                    const sx = totalLayoutW > 0 ? r.width / totalLayoutW : 1;
                    const sy = totalLayoutH > 0 ? r.height / totalLayoutH : 1;
                    return {
                        contentLeft: r.left + (bl + pl) * sx,
                        contentTop: r.top + (bt + pt) * sy,
                        contentWidth: cw * sx,
                        contentHeight: ch * sy,
                        layoutContentW: cw,
                        layoutContentH: ch,
                        parentVw: win.innerWidth || 0,
                        parentVh: win.innerHeight || 0,
                    };
                });
                const refW = vw > 0 ? vw : ownerRect.layoutContentW;
                const refH = vh > 0 ? vh : ownerRect.layoutContentH;
                const scaleX = refW > 0 && ownerRect.contentWidth > 0 ? ownerRect.contentWidth / refW : 1;
                const scaleY = refH > 0 && ownerRect.contentHeight > 0 ? ownerRect.contentHeight / refH : 1;
                x = ownerRect.contentLeft + x * scaleX;
                y = ownerRect.contentTop + y * scaleY;
                totalScaleX *= scaleX;
                totalScaleY *= scaleY;
                vw = ownerRect.parentVw;
                vh = ownerRect.parentVh;
            }
            finally {
                await handle.dispose();
            }
        }
        return { x, y, scaleX: totalScaleX, scaleY: totalScaleY };
    }
    async elementCenterInTopViewport(entry, locator) {
        await locator.scrollIntoViewIfNeeded({ timeout: ACTION_TIMEOUT_MS }).catch(() => { });
        const localCenter = await locator.evaluate(el => {
            const r = el.getBoundingClientRect();
            return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
        });
        return await this.mapPointInFrameToTopViewport(entry, localCenter.x, localCenter.y);
    }
    async withModifiers(modifiers, fn) {
        for (const mod of modifiers) {
            await this.page.keyboard.down(mod);
        }
        try {
            return await fn();
        }
        finally {
            for (let i = modifiers.length - 1; i >= 0; i -= 1) {
                await this.page.keyboard.up(modifiers[i]).catch(() => { });
            }
        }
    }
    async getUrlAndTitle() {
        const title = await this.page.title().catch(() => '');
        return { url: this.page.url(), title };
    }
    async getActiveFrame() {
        const entry = await this.resolveFrameEntry();
        return entry.info;
    }
    async frames() {
        return (await this.listFrameEntries()).map(e => e.info);
    }
    async setFrame(target) {
        const entry = await this.resolveFrameEntry(target);
        this.activeFrameId = entry.alias === 'main' ? null : entry.frameId;
        return entry.info;
    }
    async open(rawUrl) {
        const allowedRules = loadConfiguredAllowedUrlRules().all;
        const parsed = parseBrowserTargetUrl(rawUrl, allowedRules);
        if (parsed.isLoopback) {
            this.browserHandle.originPolicy.addLoopbackOrigin(parsed.origin);
        }
        this.activeFrameId = null;
        this.lastUrl = parsed.url;
        await this.page.goto(parsed.url, { waitUntil: 'domcontentloaded', timeout: 20_000 });
        await this.page
            .mainFrame()
            .evaluate(async () => {
            if (document.fonts && document.fonts.ready) {
                await Promise.race([document.fonts.ready.catch(() => { }), new Promise(r => setTimeout(r, 3000))]);
            }
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        })
            .catch(() => { });
        await this.page.waitForTimeout(120);
        return await this.snapshot();
    }
    async snapshot({ rootSelector, frame } = {}) {
        const entries = await this.listFrameEntries();
        let targetEntries;
        let activeAlias = 'main';
        if (frame !== undefined && frame.trim() !== '') {
            const single = await this.resolveFrameEntry(frame);
            targetEntries = [single];
            activeAlias = single.alias;
        }
        else if (this.activeFrameId !== null) {
            const active = entries.find(e => e.frameId === this.activeFrameId) ?? entries[0];
            targetEntries = [active];
            activeAlias = active.alias;
        }
        else {
            targetEntries = entries;
            activeAlias = 'main';
        }
        const allNodes = [];
        const frameSummaries = [];
        let totalCandidates = 0;
        let pageUrl = this.page.url();
        let pageTitle = await this.page.title().catch(() => '');
        const isMultiFrame = targetEntries.length > 1;
        let nextStartRef = 0;
        if (isMultiFrame) {
            this.lastRefFrame.clear();
        }
        for (const entry of targetEntries) {
            if (entry.info.isBlockedOrError) {
                frameSummaries.push({
                    alias: entry.alias,
                    frameId: entry.frameId,
                    parentAlias: entry.info.parentAlias,
                    ownerLocator: entry.info.ownerLocator,
                    url: entry.info.url,
                    name: entry.info.name,
                    title: entry.info.title,
                    isBlockedOrError: true,
                    isOutOfProcess: entry.info.isOutOfProcess,
                    nodeCount: 0,
                    omittedCount: 0,
                });
                continue;
            }
            const remaining = Math.max(20, MAX_SNAPSHOT_NODES - allNodes.length);
            const data = await entry.pwFrame
                .evaluate(pwSnapshotInPage, {
                rootSelector: entry.alias === activeAlias ? rootSelector : undefined,
                maxNodes: remaining,
                startRef: isMultiFrame ? nextStartRef : 0,
            })
                .catch(() => null);
            if (!data) {
                frameSummaries.push({
                    alias: entry.alias,
                    frameId: entry.frameId,
                    parentAlias: entry.info.parentAlias,
                    ownerLocator: entry.info.ownerLocator,
                    url: entry.info.url,
                    name: entry.info.name,
                    title: entry.info.title,
                    isBlockedOrError: false,
                    isOutOfProcess: entry.info.isOutOfProcess,
                    nodeCount: 0,
                    omittedCount: 0,
                });
                continue;
            }
            if (isMultiFrame) {
                nextStartRef = data.lastRefNum;
            }
            if (entry.alias === activeAlias) {
                pageUrl = data.url || pageUrl;
                pageTitle = data.title || pageTitle;
            }
            totalCandidates += data.totalCandidates;
            for (const [ref, stable] of Object.entries(data.stableLocators)) {
                this.stableLocatorByFrameRef.set(`${entry.frameId}:${ref}`, stable);
            }
            for (const n of data.nodes) {
                if (n.ref && isMultiFrame) {
                    this.lastRefFrame.set(n.ref, entry.frameId);
                }
                allNodes.push({
                    ...n,
                    frameAlias: entry.alias,
                    frameId: entry.frameId,
                });
            }
            frameSummaries.push({
                alias: entry.alias,
                frameId: entry.frameId,
                parentAlias: entry.info.parentAlias,
                ownerLocator: entry.info.ownerLocator,
                url: data.url || entry.info.url,
                name: entry.info.name,
                title: entry.info.title,
                isBlockedOrError: false,
                isOutOfProcess: entry.info.isOutOfProcess,
                nodeCount: data.nodes.length,
                omittedCount: Math.max(0, data.totalCandidates - data.nodes.length),
                scroll: data.scroll,
            });
        }
        const snap = {
            url: pageUrl,
            title: pageTitle,
            viewport: { ...this.currentViewport },
            theme: this.currentTheme,
            nodes: allNodes,
            totalCandidates,
            truncated: totalCandidates > allNodes.length,
            activeFrameAlias: activeAlias,
            frames: frameSummaries,
        };
        this.lastSnapshot = snap;
        const scopeKey = frame !== undefined && frame.trim() !== '' ? activeAlias : this.activeFrameId === null ? 'main' : activeAlias;
        this.lastSnapshotByScope.set(scopeKey, snap);
        return snap;
    }
    lastSnapshotForFrame(frame) {
        if (frame !== undefined && frame.trim() !== '') {
            const lower = frame.trim().toLowerCase();
            const hit = this.lastEntries.find(e => e.alias.toLowerCase() === lower);
            const byAlias = this.lastSnapshotByScope.get(hit ? hit.alias : lower);
            if (byAlias)
                return byAlias;
        }
        if (this.activeFrameId === null) {
            return this.lastSnapshotByScope.get('main') ?? this.lastSnapshot;
        }
        const active = this.lastEntries.find(e => e.frameId === this.activeFrameId);
        return (active ? this.lastSnapshotByScope.get(active.alias) : undefined) ?? this.lastSnapshot;
    }
    async click(rawTarget, { double = false, button = 'left', modifiers = [], frame, record = true, } = {}) {
        const cleanButton = parseMouseButton(button);
        const pwModifiers = normalizePlaywrightModifiers(modifiers);
        const { entry, locator, stableTarget } = await this.resolveLocator(rawTarget, frame);
        const scaledPt = await this.scaledIframeCenterInTopViewport(entry, locator);
        if (scaledPt !== null) {
            this.lastMousePos = scaledPt;
            const count = double ? 2 : 1;
            await this.withModifiers(pwModifiers, async () => {
                await this.page.mouse.move(scaledPt.x, scaledPt.y);
                for (let clickCount = 1; clickCount <= count; clickCount += 1) {
                    await this.page.mouse.down({ button: cleanButton, clickCount });
                    await this.page.mouse.up({ button: cleanButton, clickCount });
                }
            });
        }
        else if (double) {
            await locator.dblclick({
                button: cleanButton,
                ...(pwModifiers.length > 0 ? { modifiers: pwModifiers } : {}),
                timeout: ACTION_TIMEOUT_MS,
            });
        }
        else {
            await locator.click({
                button: cleanButton,
                ...(pwModifiers.length > 0 ? { modifiers: pwModifiers } : {}),
                timeout: ACTION_TIMEOUT_MS,
            });
        }
        if (record) {
            this.recordAction({
                action: 'click',
                target: stableTarget,
                ...(entry.alias !== 'main' ? { frame: entry.info.ownerLocator ?? entry.alias } : {}),
                ...(double ? { double: true } : {}),
                ...(cleanButton !== 'left' ? { button: cleanButton } : {}),
                ...(modifiers.length > 0 ? { modifiers: [...modifiers] } : {}),
            });
        }
        await this.page.waitForTimeout(120);
    }
    async hover(rawTarget, { frame, record = true } = {}) {
        const { entry, locator, stableTarget } = await this.resolveLocator(rawTarget, frame);
        const scaledPt = await this.scaledIframeCenterInTopViewport(entry, locator);
        if (scaledPt !== null) {
            this.lastMousePos = scaledPt;
            await this.page.mouse.move(scaledPt.x, scaledPt.y);
        }
        else {
            await locator.hover({ timeout: ACTION_TIMEOUT_MS });
        }
        if (record) {
            this.recordAction({
                action: 'hover',
                target: stableTarget,
                ...(entry.alias !== 'main' ? { frame: entry.info.ownerLocator ?? entry.alias } : {}),
            });
        }
        await this.page.waitForTimeout(60);
    }
    async drag(rawSource, { target: rawTarget, targetFrame, dx, dy, steps = 10, frame, record = true, } = {}) {
        const hasTarget = rawTarget !== undefined && rawTarget.trim() !== '';
        const hasOffset = dx !== undefined || dy !== undefined;
        if (!hasTarget && !hasOffset) {
            throw new Error('drag requires either a <target> element or --dx/--dy pixel offset.');
        }
        const stepCount = Math.min(60, Math.max(1, Math.trunc(Number.isFinite(steps) ? steps : 10)));
        const src = await this.resolveLocator(rawSource, frame);
        const start = await this.elementCenterInTopViewport(src.entry, src.locator);
        let endX;
        let endY;
        let dstStable;
        let dstFrameLabel;
        if (hasTarget) {
            const dst = await this.resolveLocator(rawTarget, targetFrame ?? frame);
            const end = await this.elementCenterInTopViewport(dst.entry, dst.locator);
            endX = end.x;
            endY = end.y;
            dstStable = dst.stableTarget;
            dstFrameLabel = dst.entry.alias !== 'main' ? (dst.entry.info.ownerLocator ?? dst.entry.alias) : undefined;
        }
        else {
            endX = start.x + (dx ?? 0) * start.scaleX;
            endY = start.y + (dy ?? 0) * start.scaleY;
        }
        await this.page.mouse.move(start.x, start.y);
        await this.page.mouse.down({ button: 'left', clickCount: 1 });
        await this.page.mouse.move(endX, endY, { steps: stepCount });
        await this.page.mouse.up({ button: 'left', clickCount: 1 });
        this.lastMousePos = { x: endX, y: endY };
        if (record) {
            const srcFrameLabel = src.entry.alias !== 'main' ? (src.entry.info.ownerLocator ?? src.entry.alias) : undefined;
            this.recordAction({
                action: 'drag',
                source: src.stableTarget,
                ...(hasTarget ? { target: dstStable } : {}),
                ...(dstFrameLabel && dstFrameLabel !== srcFrameLabel ? { targetFrame: dstFrameLabel } : {}),
                ...(!hasTarget ? { dx: dx ?? 0, dy: dy ?? 0 } : {}),
                ...(stepCount !== 10 ? { steps: stepCount } : {}),
                ...(srcFrameLabel ? { frame: srcFrameLabel } : {}),
            });
        }
        await this.page.waitForTimeout(120);
    }
    async focus(rawTarget, { frame, record = true } = {}) {
        const { entry, locator, stableTarget } = await this.resolveLocator(rawTarget, frame);
        await locator.focus({ timeout: ACTION_TIMEOUT_MS });
        if (record) {
            this.recordAction({
                action: 'focus',
                target: stableTarget,
                ...(entry.alias !== 'main' ? { frame: entry.info.ownerLocator ?? entry.alias } : {}),
            });
        }
        await this.page.waitForTimeout(60);
    }
    async blur(rawTarget, { frame, record = true } = {}) {
        if (rawTarget !== undefined && rawTarget.trim() !== '') {
            const { entry, locator, stableTarget } = await this.resolveLocator(rawTarget, frame);
            await locator.evaluate(el => {
                if (el && typeof el.blur === 'function')
                    el.blur();
            });
            if (record) {
                this.recordAction({
                    action: 'blur',
                    target: stableTarget,
                    ...(entry.alias !== 'main' ? { frame: entry.info.ownerLocator ?? entry.alias } : {}),
                });
            }
        }
        else {
            const entry = await this.resolveFrameEntry(frame);
            await entry.pwFrame.evaluate(() => {
                const active = document.activeElement;
                if (active && typeof active.blur === 'function')
                    active.blur();
            });
            if (record) {
                this.recordAction({
                    action: 'blur',
                    ...(entry.alias !== 'main' ? { frame: entry.info.ownerLocator ?? entry.alias } : {}),
                });
            }
        }
        await this.page.waitForTimeout(60);
    }
    async mouse({ kind, x, y, dx, dy, button = 'left', double = false, modifiers = [], frame, record = true, }) {
        const cleanButton = parseMouseButton(button);
        const pwModifiers = normalizePlaywrightModifiers(modifiers);
        const hasExplicitFrame = frame !== undefined && frame.trim() !== '';
        const entry = hasExplicitFrame || this.activeFrameId !== null ? await this.resolveFrameEntry(frame) : null;
        const resolveCoords = async () => {
            if (x !== undefined && y !== undefined) {
                if (entry !== null && entry.alias !== 'main') {
                    const mapped = await this.mapPointInFrameToTopViewport(entry, x, y);
                    return { x: mapped.x, y: mapped.y };
                }
                return { x, y };
            }
            if (kind === 'wheel' && entry !== null && entry.alias !== 'main') {
                const size = await entry.pwFrame
                    .evaluate(() => ({ vw: window.innerWidth || 200, vh: window.innerHeight || 200 }))
                    .catch(() => ({ vw: 200, vh: 200 }));
                const mapped = await this.mapPointInFrameToTopViewport(entry, size.vw / 2, size.vh / 2);
                return { x: mapped.x, y: mapped.y };
            }
            return this.lastMousePos;
        };
        const pt = await resolveCoords();
        if (kind === 'move') {
            if (x === undefined || y === undefined)
                throw new Error('mouse move requires <x> <y>.');
            await this.withModifiers(pwModifiers, async () => {
                await this.page.mouse.move(pt.x, pt.y);
            });
            this.lastMousePos = pt;
        }
        else if (kind === 'click') {
            if (x === undefined || y === undefined)
                throw new Error('mouse click requires <x> <y>.');
            const count = double ? 2 : 1;
            await this.withModifiers(pwModifiers, async () => {
                await this.page.mouse.move(pt.x, pt.y);
                for (let clickCount = 1; clickCount <= count; clickCount += 1) {
                    await this.page.mouse.down({ button: cleanButton, clickCount });
                    await this.page.mouse.up({ button: cleanButton, clickCount });
                }
            });
            this.lastMousePos = pt;
        }
        else if (kind === 'down') {
            await this.withModifiers(pwModifiers, async () => {
                await this.page.mouse.move(pt.x, pt.y);
                await this.page.mouse.down({ button: cleanButton, clickCount: 1 });
            });
            this.lastMousePos = pt;
        }
        else if (kind === 'up') {
            await this.withModifiers(pwModifiers, async () => {
                await this.page.mouse.up({ button: cleanButton, clickCount: 1 });
            });
            this.lastMousePos = pt;
        }
        else if (kind === 'wheel') {
            await this.withModifiers(pwModifiers, async () => {
                await this.page.mouse.move(pt.x, pt.y);
                await this.page.mouse.wheel(dx ?? 0, dy ?? 0);
            });
            this.lastMousePos = pt;
        }
        else {
            throw new Error(`Unknown mouse action "${String(kind)}". Use move, click, down, up, or wheel.`);
        }
        if (record) {
            const frameLabel = entry && entry.alias !== 'main' ? (entry.info.ownerLocator ?? entry.alias) : undefined;
            this.recordAction({
                action: 'mouse',
                kind,
                ...(x !== undefined ? { x } : {}),
                ...(y !== undefined ? { y } : {}),
                ...(dx !== undefined ? { dx } : {}),
                ...(dy !== undefined ? { dy } : {}),
                ...(cleanButton !== 'left' ? { button: cleanButton } : {}),
                ...(double ? { double: true } : {}),
                ...(modifiers.length > 0 ? { modifiers: [...modifiers] } : {}),
                ...(frameLabel ? { frame: frameLabel } : {}),
            });
        }
        await this.page.waitForTimeout(80);
    }
    async upload(rawTarget, rawFiles, { frame, cwd, env } = {}) {
        const files = validateUploadFiles(rawFiles, { cwd, env });
        const { locator } = await this.resolveLocator(rawTarget, frame);
        const isFileInput = await locator.evaluate(el => Boolean(el && el.tagName === 'INPUT' && String(el.type || '').toLowerCase() === 'file'));
        if (!isFileInput) {
            throw new Error('upload target must be an <input type="file"> element.');
        }
        await locator.setInputFiles(files, { timeout: ACTION_TIMEOUT_MS });
        await this.page.waitForTimeout(80);
        return files;
    }
    async check(rawTarget, wantChecked, { frame, record = true } = {}) {
        const { entry, locator, stableTarget } = await this.resolveLocator(rawTarget, frame);
        const scaledPt = await this.scaledIframeCenterInTopViewport(entry, locator);
        const current = await locator.evaluate(el => {
            if (!el || el.nodeType !== 1)
                return null;
            if (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio'))
                return Boolean(el.checked);
            const ac = el.getAttribute('aria-checked');
            if (ac === 'true')
                return true;
            if (ac === 'false')
                return false;
            const ap = el.getAttribute('aria-pressed');
            if (ap === 'true')
                return true;
            if (ap === 'false')
                return false;
            return null;
        });
        if (current !== wantChecked) {
            if (scaledPt !== null) {
                await this.page.mouse.move(scaledPt.x, scaledPt.y);
                await this.page.mouse.down({ button: 'left', clickCount: 1 });
                await this.page.mouse.up({ button: 'left', clickCount: 1 });
            }
            else {
                try {
                    if (wantChecked)
                        await locator.check({ timeout: ACTION_TIMEOUT_MS });
                    else
                        await locator.uncheck({ timeout: ACTION_TIMEOUT_MS });
                }
                catch {
                    await locator.click({ timeout: ACTION_TIMEOUT_MS });
                }
            }
        }
        if (record) {
            this.recordAction({
                action: wantChecked ? 'check' : 'uncheck',
                target: stableTarget,
                ...(entry.alias !== 'main' ? { frame: entry.info.ownerLocator ?? entry.alias } : {}),
            });
        }
        await this.page.waitForTimeout(80);
    }
    async text(rawTarget, { frame } = {}) {
        this.syncActivePage();
        if (rawTarget !== undefined && rawTarget.trim() !== '') {
            const { locator } = await this.resolveLocator(rawTarget, frame);
            const raw = await locator.evaluate(el => String(el.innerText || el.textContent || '').trim());
            return sanitizePageText(raw, 4000);
        }
        const entry = await this.resolveFrameEntry(frame);
        const raw = await entry.pwFrame.evaluate(() => String((document.body && document.body.innerText) || (document.documentElement && document.documentElement.innerText) || '').trim());
        return sanitizePageText(raw, 4000);
    }
    async back({ record = true } = {}) {
        this.syncActivePage();
        const res = await this.page.goBack({ waitUntil: 'domcontentloaded', timeout: ACTION_TIMEOUT_MS });
        if (res === null) {
            throw new Error('No previous page in browser history.');
        }
        this.activeFrameId = null;
        await this.page.waitForTimeout(150);
        if (record)
            this.recordAction({ action: 'back' });
        return await this.snapshot();
    }
    async forward({ record = true } = {}) {
        this.syncActivePage();
        const res = await this.page.goForward({ waitUntil: 'domcontentloaded', timeout: ACTION_TIMEOUT_MS });
        if (res === null) {
            throw new Error('No forward page in browser history.');
        }
        this.activeFrameId = null;
        await this.page.waitForTimeout(150);
        if (record)
            this.recordAction({ action: 'forward' });
        return await this.snapshot();
    }
    async reload({ record = true } = {}) {
        this.syncActivePage();
        await this.page.reload({ waitUntil: 'domcontentloaded', timeout: ACTION_TIMEOUT_MS });
        this.activeFrameId = null;
        await this.page.waitForTimeout(150);
        if (record)
            this.recordAction({ action: 'reload' });
        return await this.snapshot();
    }
    setNextDialog(accept, promptText, { record = true } = {}) {
        this.browserHandle.events.nextDialog = { accept, ...(promptText !== undefined ? { promptText } : {}) };
        if (record) {
            this.recordAction({
                action: 'dialog',
                accept,
                ...(promptText !== undefined ? { promptText } : {}),
            });
        }
    }
    async tabs() {
        this.syncActivePage();
        const out = [];
        for (let i = 0; i < this.pages.length; i += 1) {
            const p = this.pages[i];
            if (p.isClosed())
                continue;
            const title = await p.title().catch(() => '');
            out.push({
                alias: `t${i + 1}`,
                index: i + 1,
                active: p === this.page,
                url: p.url(),
                title,
            });
        }
        return out;
    }
    async tab(action, rawUrl) {
        this.syncActivePage();
        const trimmed = action.trim().toLowerCase();
        if (trimmed === 'new') {
            const newPage = await this.context.newPage();
            if (!this.pages.includes(newPage))
                this.pages.push(newPage);
            this.page = newPage;
            this.activeFrameId = null;
            await newPage.bringToFront().catch(() => { });
            if (rawUrl !== undefined && rawUrl.trim() !== '') {
                const snap = await this.open(rawUrl);
                return { message: `Opened tab [t${this.pages.indexOf(newPage) + 1}]`, snapshot: snap };
            }
            const snap = await this.snapshot();
            return { message: `Opened tab [t${this.pages.indexOf(newPage) + 1}]`, snapshot: snap };
        }
        if (trimmed === 'close') {
            if (this.pages.length <= 1) {
                throw new Error('Cannot close the last remaining browser tab. Use "workdesk browser stop" to end the session.');
            }
            let targetIdx = this.pages.indexOf(this.page);
            if (rawUrl !== undefined && rawUrl.trim() !== '') {
                const m = /^t?(\d+)$/i.exec(rawUrl.trim());
                if (!m)
                    throw new Error(`Invalid tab target "${rawUrl}". Use t1, t2, etc.`);
                targetIdx = Number(m[1]) - 1;
            }
            if (targetIdx < 0 || targetIdx >= this.pages.length) {
                throw new Error(`Tab t${targetIdx + 1} does not exist.`);
            }
            const closing = this.pages[targetIdx];
            this.pages.splice(targetIdx, 1);
            await closing.close().catch(() => { });
            if (closing === this.page) {
                this.page = this.pages[Math.max(0, targetIdx - 1)];
                this.activeFrameId = null;
                await this.page.bringToFront().catch(() => { });
            }
            const snap = await this.snapshot();
            return { message: `Closed tab t${targetIdx + 1}; active tab is [t${this.pages.indexOf(this.page) + 1}]`, snapshot: snap };
        }
        const m = /^t?(\d+)$/i.exec(trimmed);
        if (!m) {
            throw new Error(`Invalid tab command "${action}". Use t1..tN, new [url], or close [tN].`);
        }
        const idx = Number(m[1]) - 1;
        if (idx < 0 || idx >= this.pages.length || this.pages[idx].isClosed()) {
            throw new Error(`Tab t${idx + 1} does not exist. Run "workdesk browser tabs" to list open tabs.`);
        }
        this.page = this.pages[idx];
        this.activeFrameId = null;
        await this.page.bringToFront().catch(() => { });
        const snap = await this.snapshot();
        return { message: `Switched to tab [t${idx + 1}]`, snapshot: snap };
    }
    async fill(rawTarget, value, { clear = true, frame, record = true } = {}) {
        const { entry, locator, stableTarget } = await this.resolveLocator(rawTarget, frame);
        if (clear) {
            await locator.fill(value, { timeout: ACTION_TIMEOUT_MS });
        }
        else {
            await locator.click({ timeout: ACTION_TIMEOUT_MS });
            await locator.pressSequentially(value, { timeout: ACTION_TIMEOUT_MS });
        }
        if (record) {
            this.recordAction({
                action: 'fill',
                target: stableTarget,
                value,
                ...(entry.alias !== 'main' ? { frame: entry.info.ownerLocator ?? entry.alias } : {}),
            });
        }
        await this.page.waitForTimeout(80);
    }
    async select(rawTarget, valueOrLabel, { frame, record = true } = {}) {
        const { entry, locator, stableTarget } = await this.resolveLocator(rawTarget, frame);
        try {
            await locator.selectOption({ value: valueOrLabel }, { timeout: 3000 });
        }
        catch {
            await locator.selectOption({ label: valueOrLabel }, { timeout: ACTION_TIMEOUT_MS });
        }
        if (record) {
            this.recordAction({
                action: 'select',
                target: stableTarget,
                value: valueOrLabel,
                ...(entry.alias !== 'main' ? { frame: entry.info.ownerLocator ?? entry.alias } : {}),
            });
        }
        await this.page.waitForTimeout(80);
    }
    async press(keyName, { modifiers = [], frame, record = true } = {}) {
        const entry = await this.resolveFrameEntry(frame);
        if (entry.alias !== 'main') {
            await entry.pwFrame.evaluate(() => { window.focus(); }).catch(() => { });
        }
        const combo = normalizePlaywrightKey(keyName, modifiers);
        await this.page.keyboard.press(combo);
        if (record) {
            this.recordAction({
                action: 'press',
                key: keyName,
                ...(modifiers.length > 0 ? { modifiers: [...modifiers] } : {}),
                ...(entry.alias !== 'main' ? { frame: entry.info.ownerLocator ?? entry.alias } : {}),
            });
        }
        await this.page.waitForTimeout(80);
    }
    async scroll({ direction = 'down', amount = 400, target: rawTarget, frame, record = true, } = {}) {
        const dir = String(direction).toLowerCase();
        if (dir === 'into-view') {
            if (!rawTarget)
                throw new Error('scroll into-view requires a target ref or selector.');
            const resolved = await this.resolveLocator(rawTarget, frame);
            await resolved.locator.scrollIntoViewIfNeeded({ timeout: ACTION_TIMEOUT_MS });
            if (record) {
                this.recordAction({
                    action: 'scroll',
                    direction: 'into-view',
                    amount: 1,
                    target: resolved.stableTarget,
                    ...(resolved.entry.alias !== 'main' ? { frame: resolved.entry.info.ownerLocator ?? resolved.entry.alias } : {}),
                });
            }
            await this.page.waitForTimeout(60);
            return { x: 0, y: 0 };
        }
        const px = Number.isFinite(amount) && amount > 0 ? Math.min(amount, 20000) : 400;
        const dx = dir === 'left' ? -px : dir === 'right' ? px : 0;
        const dy = dir === 'up' ? -px : dir === 'down' ? px : 0;
        let entry;
        let targetSelector;
        if (rawTarget) {
            const resolved = await this.resolveLocator(rawTarget, frame);
            entry = resolved.entry;
            targetSelector = /^e[1-9]\d*$/.test(resolved.cleanTarget)
                ? `[data-wd-ref="${resolved.cleanTarget}"]`
                : resolved.cleanTarget;
        }
        else {
            entry = await this.resolveFrameEntry(frame);
        }
        const pos = await entry.pwFrame.evaluate(pwScrollInPage, {
            dx,
            dy,
            targetSelector,
        });
        if (record) {
            this.recordAction({
                action: 'scroll',
                direction: dir,
                amount: px,
                ...(rawTarget ? { target: rawTarget } : {}),
                ...(entry.alias !== 'main' ? { frame: entry.info.ownerLocator ?? entry.alias } : {}),
            });
        }
        await this.page.waitForTimeout(80);
        return pos;
    }
    async setViewport(width, height) {
        this.currentViewport = { width, height };
        await this.page.setViewportSize({ width, height });
        await this.page.waitForTimeout(80);
    }
    async setTheme(rawTheme) {
        const theme = parseTheme(rawTheme);
        this.currentTheme = theme;
        await this.page.emulateMedia({ colorScheme: theme });
        await this.page.waitForTimeout(60);
    }
    async wait({ selector, text, hidden, networkIdle, ms, frame, timeoutMs = ACTION_TIMEOUT_MS, } = {}) {
        if (ms !== undefined) {
            await this.page.waitForTimeout(Math.min(Math.max(0, ms), 10_000));
            return;
        }
        const timeout = Math.min(Math.max(200, timeoutMs), 20_000);
        if (networkIdle) {
            await this.page.waitForLoadState('networkidle', { timeout });
            return;
        }
        const entry = await this.resolveFrameEntry(frame);
        if (text !== undefined) {
            await entry.pwFrame.getByText(text).first().waitFor({ state: 'visible', timeout });
            return;
        }
        if (selector !== undefined) {
            await entry.pwFrame.locator(selector).first().waitFor({ state: 'visible', timeout });
            return;
        }
        if (hidden !== undefined) {
            await entry.pwFrame.locator(hidden).first().waitFor({ state: 'hidden', timeout });
            return;
        }
        await this.page.waitForTimeout(100);
    }
    async style(rawTarget, props, { frame, pseudo } = {}) {
        const cleanProps = props.filter(p => STYLE_PROP_PATTERN.test(p));
        if (cleanProps.length === 0) {
            throw new Error('Give one or more valid CSS property names (e.g. color background-color).');
        }
        const cleanPseudo = parsePseudoElement(pseudo);
        const { locator } = await this.resolveLocator(rawTarget, frame);
        return await locator.evaluate((el, arg) => {
            const cs = getComputedStyle(el, arg.pseudo || null);
            const out = {};
            for (const p of arg.names)
                out[p] = String(cs.getPropertyValue(p));
            return out;
        }, { names: cleanProps, pseudo: cleanPseudo ?? null });
    }
    async health({ frame } = {}) {
        const emptyHealth = {
            overflowX: 0,
            scrollWidth: 0,
            innerWidth: this.currentViewport.width,
            textLength: 0,
            nonBlank: false,
            brokenImages: 0,
            unlabeledControls: 0,
            duplicateIds: 0,
            contrastFailures: [],
        };
        const entry = frame ? await this.resolveFrameEntry(frame) : (await this.listFrameEntries())[0];
        if (!entry || entry.info.isBlockedOrError)
            return emptyHealth;
        const res = await entry.pwFrame.evaluate(pwHealthInPage).catch(() => emptyHealth);
        return res ?? emptyHealth;
    }
    async screenshot({ fullPage = false, target: rawTarget, frame, annotated = false, name, shotsDir, before, expectChange = false, } = {}) {
        const entries = await this.listFrameEntries();
        if (annotated) {
            for (const entry of entries) {
                if (entry.info.isBlockedOrError)
                    continue;
                await entry.pwFrame
                    .evaluate(pwInjectAnnotationsInPage, { prefix: entry.alias === 'main' ? '' : entry.alias })
                    .catch(() => { });
            }
        }
        let pngBuffer;
        try {
            if (rawTarget) {
                const { locator } = await this.resolveLocator(rawTarget, frame);
                pngBuffer = await locator.screenshot({ type: 'png' });
            }
            else if (frame && frame.trim() !== '' && frame.trim().toLowerCase() !== 'main') {
                const entry = await this.resolveFrameEntry(frame);
                const handle = await entry.pwFrame.frameElement().catch(() => null);
                if (handle) {
                    await handle.dispose();
                    const loc = entry.info.ownerLocator;
                    if (loc && (loc.startsWith('#') || loc.startsWith('testid='))) {
                        const ownerLoc = loc.startsWith('testid=')
                            ? this.page.mainFrame().getByTestId(loc.slice(7)).first()
                            : this.page.mainFrame().locator(loc).first();
                        pngBuffer = await ownerLoc.screenshot({ type: 'png' });
                    }
                    else {
                        pngBuffer = await this.page.screenshot({ fullPage, type: 'png' });
                    }
                }
                else {
                    pngBuffer = await this.page.screenshot({ fullPage, type: 'png' });
                }
            }
            else {
                pngBuffer = await this.page.screenshot({ fullPage, type: 'png' });
            }
        }
        finally {
            if (annotated) {
                for (const entry of entries) {
                    if (entry.info.isBlockedOrError)
                        continue;
                    await entry.pwFrame.evaluate(pwRemoveAnnotationsInPage).catch(() => { });
                }
            }
        }
        const filePath = writePrivateScreenshot(pngBuffer, { shotsDir, name });
        let diff = null;
        if (before !== undefined && before !== '') {
            const beforeBuf = readBaselinePng(before);
            diff = diffPngBuffers(beforeBuf, pngBuffer);
        }
        const expectChangeFailed = Boolean(expectChange && diff !== null && diff.changedPixels === 0);
        return { path: filePath, bytes: pngBuffer.length, diff, expectChangeFailed };
    }
    exportCheck() {
        const url = this.lastUrl || this.page.url() || 'http://127.0.0.1:3000';
        let startOrigin;
        try {
            startOrigin = parseLoopbackUrl(url).origin;
        }
        catch {
            startOrigin = undefined;
        }
        const extraLoopbackOrigins = this.browserHandle.originPolicy
            .listOrigins()
            .filter(origin => {
            if (origin === startOrigin)
                return false;
            try {
                parseLoopbackUrl(origin, { originOnly: true });
                return true;
            }
            catch {
                return false;
            }
        });
        return {
            url,
            viewport: `${this.currentViewport.width}x${this.currentViewport.height}`,
            theme: this.currentTheme,
            ...(extraLoopbackOrigins.length > 0 ? { allowOrigins: extraLoopbackOrigins } : {}),
            steps: [...this.actionJournal],
        };
    }
}
export const launchPlaywrightBrowser = async ({ headed = false, allowOrigins = [], extraOrigins = [], viewport = { width: 1280, height: 800 }, theme = 'light', cwd = process.cwd(), env = process.env, autoInstall = true, } = {}) => {
    const loaded = loadPlaywrightModule({ cwd, env, autoInstall });
    if (!loaded)
        return null;
    const executablePath = findBrowserBinary();
    if (!executablePath) {
        throw new Error('No Chrome, Chromium, Brave, or Edge binary found on this machine.');
    }
    const originPolicy = createOriginPolicy(allowOrigins, normalizeExtraOriginsInput(extraOrigins));
    const isSafeResolvedPublicHost = createPublicHostDnsChecker();
    const embeddedFrameOrigins = new Set();
    const events = {
        consoleErrors: [],
        consoleWarnings: [],
        pageErrors: [],
        failedRequests: [],
        blockedRequests: [],
        dialogs: [],
        inflightCount: 0,
    };
    const markLogCursor = () => ({
        consoleErrors: events.consoleErrors.length,
        consoleWarnings: events.consoleWarnings.length,
        pageErrors: events.pageErrors.length,
        failedRequests: events.failedRequests.length,
        blockedRequests: events.blockedRequests.length,
        dialogs: events.dialogs.length,
    });
    const logsSince = (cursor) => ({
        consoleErrors: events.consoleErrors.slice(cursor.consoleErrors),
        consoleWarnings: events.consoleWarnings.slice(cursor.consoleWarnings),
        pageErrors: events.pageErrors.slice(cursor.pageErrors),
        failedRequests: events.failedRequests.slice(cursor.failedRequests),
        blockedRequests: events.blockedRequests.slice(cursor.blockedRequests),
        dialogs: events.dialogs.slice(cursor.dialogs),
    });
    const pwBrowser = await loaded.mod.chromium.launch({
        executablePath,
        headless: !headed,
        args: [
            '--disable-background-networking',
            '--disable-component-update',
            '--disable-default-apps',
            '--disable-extensions',
            '--disable-sync',
            '--no-first-run',
            '--allow-insecure-localhost',
            `--host-resolver-rules=${originPolicy.hostResolverRules()}`,
        ],
    });
    let context;
    try {
        context = await pwBrowser.newContext({ viewport, colorScheme: theme });
    }
    catch (err) {
        await pwBrowser.close().catch(() => { });
        throw err;
    }
    const pages = [];
    const attachPageListeners = (targetPage) => {
        if (!pages.includes(targetPage))
            pages.push(targetPage);
        targetPage.on('close', () => {
            const idx = pages.indexOf(targetPage);
            if (idx !== -1)
                pages.splice(idx, 1);
        });
        targetPage.on('console', msg => {
            const type = msg.type();
            const text = redactSecrets(sanitizePageText(msg.text(), 240));
            if (type === 'error')
                pushBounded(events.consoleErrors, text);
            else if (type === 'warning')
                pushBounded(events.consoleWarnings, text);
        });
        targetPage.on('pageerror', err => {
            pushBounded(events.pageErrors, redactSecrets(sanitizePageText(err.message || String(err), 240)));
        });
        targetPage.on('request', () => {
            events.inflightCount += 1;
        });
        targetPage.on('requestfinished', () => {
            events.inflightCount = Math.max(0, events.inflightCount - 1);
        });
        targetPage.on('requestfailed', req => {
            events.inflightCount = Math.max(0, events.inflightCount - 1);
            const errText = req.failure()?.errorText ?? 'failed';
            if (errText === 'net::ERR_BLOCKED_BY_CLIENT')
                return;
            pushBounded(events.failedRequests, {
                url: sanitizeUrlForLog(req.url()),
                method: req.method(),
                status: 0,
                error: redactSecrets(sanitizePageText(errText, 120)),
            });
        });
        targetPage.on('response', res => {
            if (res.status() >= 400) {
                pushBounded(events.failedRequests, {
                    url: sanitizeUrlForLog(res.url()),
                    method: res.request().method(),
                    status: res.status(),
                    error: `HTTP ${res.status()}`,
                });
            }
        });
        targetPage.on('dialog', dlg => {
            pushBounded(events.dialogs, {
                type: dlg.type(),
                message: redactSecrets(sanitizePageText(dlg.message(), 180)),
            });
            const policy = events.nextDialog ?? null;
            events.nextDialog = null;
            if (policy?.accept) {
                void dlg.accept(policy.promptText).catch(() => { });
            }
            else {
                void dlg.dismiss().catch(() => { });
            }
        });
    };
    context.on('page', newPage => {
        attachPageListeners(newPage);
    });
    const page = await context.newPage();
    attachPageListeners(page);
    await context.route('**/*', async (route) => {
        const req = route.request();
        const url = req.url();
        const method = req.method();
        const pwType = req.resourceType();
        const cdpType = mapPlaywrightResourceTypeToCdp(pwType);
        if (req.isNavigationRequest()) {
            let reqFrame = null;
            try {
                reqFrame = req.frame();
            }
            catch {
                // Playwright throws on req.frame() for initial popup/new-tab navigations before frame creation.
                reqFrame = null;
            }
            const isMain = reqFrame === null || reqFrame.parentFrame() === null;
            if (isMain) {
                if (originPolicy.isAllowedNavigation(url)) {
                    await route.continue();
                    return;
                }
            }
            else if (originPolicy.isAllowedEmbeddedFrame(url)) {
                const org = originOfUrl(url);
                if (org && embeddedFrameOrigins.size < 500)
                    embeddedFrameOrigins.add(org);
                await route.continue();
                return;
            }
            pushBounded(events.blockedRequests, { url: sanitizeUrlForLog(url), type: cdpType });
            await route.abort('blockedbyclient');
            return;
        }
        if (originPolicy.isAllowedRequest(url)) {
            await route.continue();
            return;
        }
        const reqOrigin = originOfUrl(url);
        if (reqOrigin && embeddedFrameOrigins.has(reqOrigin)) {
            await route.continue();
            return;
        }
        if (originPolicy.isAllowedPassiveAsset(url, cdpType, method)) {
            const safe = await isSafeResolvedPublicHost(url);
            if (safe) {
                await route.continue();
                return;
            }
        }
        pushBounded(events.blockedRequests, { url: sanitizeUrlForLog(url), type: cdpType });
        await route.abort('blockedbyclient');
    });
    let closed = false;
    const handle = {
        engine: 'playwright',
        chromePid: undefined,
        originPolicy,
        events,
        markLogCursor,
        logsSince,
        close: async () => {
            if (closed)
                return;
            closed = true;
            await context.close().catch(() => { });
            await pwBrowser.close().catch(() => { });
        },
    };
    const controller = new PlaywrightBrowserController(page, context, pages, handle, { viewport, theme });
    return { browser: handle, controller };
};
