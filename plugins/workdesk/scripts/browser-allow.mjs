import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
export const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
export const LOOPBACK_SUBDOMAIN_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+localhost$/i;
export const isLoopbackHostname = (hostname) => LOOPBACK_HOSTS.has(hostname) || LOOPBACK_SUBDOMAIN_PATTERN.test(hostname);
export const EXTRA_HOST_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*|(?:\d{1,3}\.){3}\d{1,3}|\[[0-9a-f:]+\])$/i;
const DNS_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;
const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const PRIVATE_WILDCARD_SINGLE_LABEL_TLDS = new Set([
    'localhost',
    'local',
    'test',
    'internal',
    'lan',
    'home',
    'localdomain',
    'arpa',
]);
const BLOCKED_METADATA_HOSTS = new Set([
    'metadata.google.internal',
    'metadata.goog',
    'metadata.azure.internal',
    'instance-data',
    'instance-data.ec2.internal',
]);
const BLOCKED_METADATA_SUFFIXES = [
    '.metadata.google.internal',
    '.metadata.goog',
    '.metadata.azure.internal',
];
const ENCODED_TRAVERSAL_PATTERN = /%(?:2f|5c)|(?:^|\/)(?:%2e|\.)(?:%2e|\.)(?:\/|$)/i;
const RAW_DOT_SEGMENT_PATTERN = /(?:^|\/)\.\.?(?:\/|$)/;
export const stripIpv6Brackets = (host) => host.replace(/^\[|\]$/g, '');
export const normalizeHttpOrigin = (url) => {
    if (url.protocol === 'ws:')
        return `http://${url.host}`;
    if (url.protocol === 'wss:')
        return `https://${url.host}`;
    return url.origin;
};
export const assertCleanUrlString = (rawUrl) => {
    if (typeof rawUrl !== 'string' || rawUrl.trim() === '') {
        throw new Error('URL must be a non-empty string.');
    }
    // oxlint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f\\]/.test(rawUrl) || /\s/.test(rawUrl.trim())) {
        throw new Error('URL contains invalid characters.');
    }
    return rawUrl.trim();
};
export const parseIpv4Octets = (hostname) => {
    const match = IPV4_PATTERN.exec(hostname);
    if (match === null)
        return undefined;
    const octets = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
    if (octets.some(n => !Number.isInteger(n) || n < 0 || n > 255))
        return undefined;
    return [octets[0], octets[1], octets[2], octets[3]];
};
const isBlockedIpv4Octets = ([a, b, c, d]) => {
    if (a === 0)
        return 'unspecified 0.0.0.0/8 address';
    if (a === 169 && b === 254)
        return 'link-local / cloud metadata address (169.254.0.0/16)';
    if (a === 100 && b === 100 && c === 100 && d === 200)
        return 'cloud metadata address (100.100.100.200)';
    return undefined;
};
export const parseIpv6Hextets = (bracketedHost) => {
    if (!bracketedHost.startsWith('[') || !bracketedHost.endsWith(']'))
        return undefined;
    const raw = bracketedHost.slice(1, -1).toLowerCase();
    if (raw === '')
        return undefined;
    const doubleColonParts = raw.split('::');
    if (doubleColonParts.length > 2)
        return undefined;
    const parsePart = (part) => {
        if (part === '')
            return [];
        const items = part.split(':');
        const out = [];
        for (let i = 0; i < items.length; i += 1) {
            const item = items[i];
            if (item.includes('.')) {
                if (i !== items.length - 1)
                    return undefined;
                const ipv4 = parseIpv4Octets(item);
                if (ipv4 === undefined)
                    return undefined;
                out.push((ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3]);
            }
            else {
                if (!/^[0-9a-f]{1,4}$/.test(item))
                    return undefined;
                out.push(Number.parseInt(item, 16));
            }
        }
        return out;
    };
    const left = parsePart(doubleColonParts[0] ?? '');
    if (left === undefined)
        return undefined;
    if (doubleColonParts.length === 1) {
        return left.length === 8 ? left : undefined;
    }
    const right = parsePart(doubleColonParts[1] ?? '');
    if (right === undefined)
        return undefined;
    const missing = 8 - (left.length + right.length);
    if (missing < 1)
        return undefined;
    return [...left, ...Array(missing).fill(0), ...right];
};
export const extractEmbeddedIpv4 = (hextets) => {
    const isIpv4Mapped = hextets[0] === 0 &&
        hextets[1] === 0 &&
        hextets[2] === 0 &&
        hextets[3] === 0 &&
        hextets[4] === 0 &&
        hextets[5] === 0xffff;
    const isIpv4Translated = hextets[0] === 0 &&
        hextets[1] === 0 &&
        hextets[2] === 0 &&
        hextets[3] === 0 &&
        hextets[4] === 0xffff &&
        hextets[5] === 0;
    const isIpv4Compatible = hextets[0] === 0 &&
        hextets[1] === 0 &&
        hextets[2] === 0 &&
        hextets[3] === 0 &&
        hextets[4] === 0 &&
        hextets[5] === 0 &&
        (hextets[6] !== 0 || hextets[7] > 1);
    const isNat64 = hextets[0] === 0x0064 &&
        hextets[1] === 0xff9b &&
        (hextets[2] === 0 || hextets[2] === 1) &&
        hextets[3] === 0 &&
        hextets[4] === 0 &&
        hextets[5] === 0;
    if (!isIpv4Mapped && !isIpv4Translated && !isIpv4Compatible && !isNat64)
        return undefined;
    return [
        (hextets[6] >> 8) & 0xff,
        hextets[6] & 0xff,
        (hextets[7] >> 8) & 0xff,
        hextets[7] & 0xff,
    ];
};
export const blockedHostReason = (hostname) => {
    const lower = hostname.toLowerCase().replace(/\.+$/, '');
    if (BLOCKED_METADATA_HOSTS.has(lower) || BLOCKED_METADATA_SUFFIXES.some(suffix => lower.endsWith(suffix))) {
        return 'cloud metadata hostname';
    }
    const ipv4 = parseIpv4Octets(lower);
    if (ipv4 !== undefined) {
        return isBlockedIpv4Octets(ipv4);
    }
    if (lower.startsWith('[') && lower.endsWith(']')) {
        const hextets = parseIpv6Hextets(lower);
        if (hextets === undefined)
            return 'invalid IPv6 address';
        if (hextets.every(h => h === 0))
            return 'unspecified IPv6 address [::]';
        if ((hextets[0] & 0xffc0) === 0xfe80)
            return 'link-local IPv6 address (fe80::/10)';
        if (hextets[0] === 0xfd00 &&
            hextets[1] === 0x0ec2 &&
            hextets[2] === 0 &&
            hextets[3] === 0 &&
            hextets[4] === 0 &&
            hextets[5] === 0 &&
            hextets[6] === 0 &&
            hextets[7] === 0x0254) {
            return 'AWS IPv6 metadata address (fd00:ec2::254)';
        }
        const embedded = extractEmbeddedIpv4(hextets);
        if (embedded !== undefined) {
            return isBlockedIpv4Octets(embedded);
        }
    }
    return undefined;
};
const WILDCARD_PROBE_PREFIX = 'workdesk-wc-probe.';
export const parseAllowedUrlRule = (raw, label = 'Allowed URL') => {
    const trimmed = assertCleanUrlString(raw);
    const schemeMatch = /^(https?):\/\/(.*)$/i.exec(trimmed);
    if (schemeMatch === null) {
        throw new Error(`${label} must start with http:// or https://: ${raw}`);
    }
    const scheme = schemeMatch[1].toLowerCase();
    const afterScheme = schemeMatch[2];
    const pathStartIdx = afterScheme.search(/[/?#]/);
    const rawAuthority = pathStartIdx === -1 ? afterScheme : afterScheme.slice(0, pathStartIdx);
    const rawRest = pathStartIdx === -1 ? '' : afterScheme.slice(pathStartIdx);
    if (rawAuthority === '') {
        throw new Error(`Invalid ${label.toLowerCase()}: ${raw}`);
    }
    if (rawAuthority.includes('@')) {
        throw new Error(`${label} must not contain embedded credentials: ${raw}`);
    }
    let isWildcard = false;
    let parseCandidate = trimmed;
    if (rawAuthority.includes('*')) {
        if (!rawAuthority.startsWith('*.') || rawAuthority.slice(2).includes('*')) {
            throw new Error(`${label} wildcards are only allowed as a single leading subdomain (e.g. https://*.preview.example.com): ${raw}`);
        }
        isWildcard = true;
        parseCandidate = `${scheme}://${WILDCARD_PROBE_PREFIX}${rawAuthority.slice(2)}${rawRest}`;
    }
    let parsed;
    try {
        parsed = new URL(parseCandidate);
    }
    catch {
        throw new Error(`Invalid ${label.toLowerCase()}: ${raw}`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(`Only http:// and https:// URLs are allowed in ${label}: ${raw}`);
    }
    if (parsed.username !== '' || parsed.password !== '') {
        throw new Error(`${label} must not contain embedded credentials: ${raw}`);
    }
    if (parsed.search !== '' || parsed.hash !== '' || rawRest.includes('?') || rawRest.includes('#')) {
        throw new Error(`${label} must not include a query string or fragment (use an origin or path prefix): ${raw}`);
    }
    let hostname;
    let wildcardSuffix;
    let resolverHost;
    if (isWildcard) {
        const parsedHost = parsed.hostname.toLowerCase();
        if (!parsedHost.startsWith(WILDCARD_PROBE_PREFIX)) {
            throw new Error(`Invalid wildcard host in ${label}: ${raw}`);
        }
        const baseDomain = parsedHost.slice(WILDCARD_PROBE_PREFIX.length);
        if (baseDomain === '' ||
            !DNS_NAME_PATTERN.test(baseDomain) ||
            IPV4_PATTERN.test(baseDomain) ||
            /\.\d+$/.test(baseDomain) ||
            /^\d+$/.test(baseDomain)) {
            throw new Error(`Invalid wildcard domain "*.${baseDomain}" in ${label}: ${raw}`);
        }
        const reason = blockedHostReason(baseDomain);
        if (reason !== undefined) {
            throw new Error(`Blocked host "*.${baseDomain}" (${reason}) in ${label}.`);
        }
        if (!baseDomain.includes('.') && !PRIVATE_WILDCARD_SINGLE_LABEL_TLDS.has(baseDomain)) {
            throw new Error(`Wildcard host "*.${baseDomain}" is too broad. Use a specific domain (e.g. "https://*.preview.example.com") or a local TLD like "*.local" or "*.test".`);
        }
        wildcardSuffix = baseDomain;
        hostname = `*.${baseDomain}`;
        resolverHost = hostname;
    }
    else {
        hostname = parsed.hostname.toLowerCase();
        if (!EXTRA_HOST_PATTERN.test(hostname)) {
            throw new Error(`Invalid host "${hostname}" in ${label}: ${raw}`);
        }
        const reason = blockedHostReason(hostname);
        if (reason !== undefined) {
            throw new Error(`Blocked host "${hostname}" (${reason}) in ${label}.`);
        }
        resolverHost = stripIpv6Brackets(hostname);
    }
    // Check raw path before URL dot-segment collapsing to reject traversal syntax or mid-path wildcards.
    const rawPath = rawRest;
    if (rawPath !== '') {
        if (RAW_DOT_SEGMENT_PATTERN.test(rawPath) || ENCODED_TRAVERSAL_PATTERN.test(rawPath)) {
            throw new Error(`${label} path must not contain dot segments or encoded path separators: ${raw}`);
        }
    }
    let normalizedPath = parsed.pathname;
    if (normalizedPath.includes('*')) {
        if (normalizedPath.endsWith('/*') && !normalizedPath.slice(0, -2).includes('*')) {
            normalizedPath = normalizedPath.slice(0, -2) || '/';
        }
        else {
            throw new Error(`${label} path wildcards are only allowed as a trailing "/*": ${raw}`);
        }
    }
    while (normalizedPath.length > 1 && normalizedPath.endsWith('/')) {
        normalizedPath = normalizedPath.slice(0, -1);
    }
    const pathPrefix = normalizedPath === '' || normalizedPath === '/' ? null : normalizedPath;
    const port = parsed.port;
    const authority = `${hostname}${port ? `:${port}` : ''}`;
    const canonical = `${parsed.protocol}//${authority}${pathPrefix ?? ''}`;
    return {
        canonical,
        protocol: parsed.protocol,
        hostname,
        isWildcard,
        wildcardSuffix,
        port,
        pathPrefix,
        resolverHost,
    };
};
export const matchesAllowedUrlRule = (rule, parsed, { allowWs = false, enforcePath = true } = {}) => {
    if (parsed.username !== '' || parsed.password !== '')
        return false;
    const mappedProto = parsed.protocol === 'ws:' && allowWs
        ? 'http:'
        : parsed.protocol === 'wss:' && allowWs
            ? 'https:'
            : parsed.protocol;
    if (mappedProto !== rule.protocol)
        return false;
    if (parsed.port !== rule.port)
        return false;
    const candidateHost = parsed.hostname.toLowerCase();
    if (blockedHostReason(candidateHost) !== undefined)
        return false;
    if (rule.isWildcard) {
        const suffix = `.${rule.wildcardSuffix ?? ''}`;
        if (!candidateHost.endsWith(suffix))
            return false;
        const sub = candidateHost.slice(0, -suffix.length);
        if (sub === '' || !DNS_NAME_PATTERN.test(sub))
            return false;
    }
    else if (candidateHost !== rule.hostname) {
        return false;
    }
    if (enforcePath && rule.pathPrefix !== null) {
        if (ENCODED_TRAVERSAL_PATTERN.test(parsed.pathname))
            return false;
        const pathname = parsed.pathname || '/';
        if (pathname !== rule.pathPrefix && !pathname.startsWith(`${rule.pathPrefix}/`)) {
            return false;
        }
    }
    return true;
};
export const parseAllowedUrlsEnv = (rawEnv = process.env.WORKDESK_BROWSER_ALLOWED_URLS) => {
    if (typeof rawEnv !== 'string' || rawEnv.trim() === '')
        return [];
    const byCanonical = new Map();
    for (const entry of rawEnv.split(/[,\r\n]+/)) {
        const trimmed = entry.trim();
        if (trimmed === '')
            continue;
        const rule = parseAllowedUrlRule(trimmed, 'WORKDESK_BROWSER_ALLOWED_URLS');
        byCanonical.set(rule.canonical, rule);
    }
    return [...byCanonical.values()];
};
export const browserAllowedUrlsFileOf = () => process.env.WORKDESK_BROWSER_ALLOWED_URLS_FILE ||
    join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'workdesk', 'browser-allowed-urls.json');
const assertSafeAllowlistFile = (filePath) => {
    const resolved = realpathSync(filePath);
    const stats = statSync(resolved);
    if (!stats.isFile() ||
        (stats.mode & 0o022) !== 0 ||
        (process.getuid !== undefined && stats.uid !== process.getuid())) {
        throw new Error(`Refusing to use browser allowlist with unsafe permissions or ownership: ${filePath} (expected a regular file owned by you and not group/world-writable).`);
    }
    return resolved;
};
export const readAllowedUrlsConfig = (file = browserAllowedUrlsFileOf()) => {
    if (!existsSync(file)) {
        return { version: 1, allowedUrls: [] };
    }
    const resolved = assertSafeAllowlistFile(file);
    let parsed;
    try {
        parsed = JSON.parse(readFileSync(resolved, 'utf8'));
    }
    catch {
        throw new Error(`Browser allowlist file is not valid JSON: ${file}`);
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error(`Browser allowlist file must hold a JSON object: ${file}`);
    }
    const rawList = parsed.allowedUrls;
    if (rawList !== undefined && !Array.isArray(rawList)) {
        throw new Error(`Browser allowlist "allowedUrls" must be an array: ${file}`);
    }
    const unique = new Set();
    for (const item of rawList ?? []) {
        if (typeof item !== 'string') {
            throw new Error(`Invalid non-string entry in browser allowlist: ${file}`);
        }
        const rule = parseAllowedUrlRule(item, `browser allowlist (${file})`);
        unique.add(rule.canonical);
    }
    return { version: 1, allowedUrls: [...unique].sort() };
};
const atomicWritePrivateJson = (file, payload) => {
    mkdirSync(dirname(file), { recursive: true });
    const target = existsSync(file) ? assertSafeAllowlistFile(file) : file;
    const temp = `${target}.workdesk-${process.pid}-${Date.now()}`;
    try {
        writeFileSync(temp, `${JSON.stringify(payload, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
        renameSync(temp, target);
    }
    finally {
        rmSync(temp, { force: true });
    }
};
export const writeAllowedUrlsConfig = (urls, file = browserAllowedUrlsFileOf()) => {
    const unique = new Set();
    for (const item of urls) {
        const rule = parseAllowedUrlRule(item);
        unique.add(rule.canonical);
    }
    const config = {
        version: 1,
        allowedUrls: [...unique].sort(),
    };
    atomicWritePrivateJson(file, config);
    return config;
};
export const addAllowedUrls = (urls, file = browserAllowedUrlsFileOf()) => {
    const parsedRules = urls.map(item => parseAllowedUrlRule(item));
    const current = readAllowedUrlsConfig(file);
    const existing = new Set(current.allowedUrls);
    const added = [];
    const alreadyPresent = [];
    for (const rule of parsedRules) {
        if (existing.has(rule.canonical)) {
            if (!alreadyPresent.includes(rule.canonical))
                alreadyPresent.push(rule.canonical);
        }
        else {
            existing.add(rule.canonical);
            added.push(rule.canonical);
        }
    }
    const saved = added.length > 0 ? writeAllowedUrlsConfig([...existing], file).allowedUrls : current.allowedUrls;
    return { file, added, alreadyPresent, removed: [], notFound: [], saved };
};
export const removeAllowedUrls = (urls, file = browserAllowedUrlsFileOf()) => {
    const current = readAllowedUrlsConfig(file);
    const existing = new Set(current.allowedUrls);
    const removed = [];
    const notFound = [];
    for (const raw of urls) {
        const trimmed = raw.trim();
        let key = trimmed;
        try {
            key = parseAllowedUrlRule(trimmed).canonical;
        }
        catch {
            // Allow removing by literal string match if not parseable.
        }
        if (existing.delete(key)) {
            removed.push(key);
        }
        else if (trimmed !== key && existing.delete(trimmed)) {
            removed.push(trimmed);
        }
        else {
            notFound.push(trimmed);
        }
    }
    const saved = removed.length > 0 ? writeAllowedUrlsConfig([...existing], file).allowedUrls : current.allowedUrls;
    return { file, added: [], alreadyPresent: [], removed, notFound, saved };
};
export const clearAllowedUrls = (file = browserAllowedUrlsFileOf()) => {
    const current = readAllowedUrlsConfig(file);
    if (current.allowedUrls.length > 0 || existsSync(file)) {
        writeAllowedUrlsConfig([], file);
    }
    return {
        file,
        added: [],
        alreadyPresent: [],
        removed: current.allowedUrls,
        notFound: [],
        saved: [],
    };
};
export const formatAllowedUrlBlockError = (parsed, rules) => {
    const sameOriginRules = rules.filter(rule => matchesAllowedUrlRule(rule, parsed, { allowWs: false, enforcePath: false }));
    if (sameOriginRules.length > 0) {
        const listed = sameOriginRules.map(r => r.canonical).join(', ');
        const suggested = `${parsed.origin}${parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.replace(/\/+$/, '') : ''}`;
        return `Blocked URL "${parsed.origin}${parsed.pathname}": path "${parsed.pathname}" is outside allowed path prefix (${listed}). Run "workdesk browser allow add ${suggested}" (or allow "${parsed.origin}") to permit it.`;
    }
    const hostname = parsed.hostname.toLowerCase();
    return `Blocked non-loopback host "${hostname}". Only 127.0.0.1, localhost, *.localhost, [::1], and explicitly allowed URLs are permitted. Run "workdesk browser allow add ${parsed.origin}" (or set WORKDESK_BROWSER_ALLOWED_URLS) to allow it.`;
};
