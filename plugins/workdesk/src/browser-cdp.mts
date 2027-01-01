import { spawn, type ChildProcess } from 'node:child_process'
import { lookup as dnsLookup } from 'node:dns/promises'
import { accessSync, constants, lstatSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'

import {
  type AllowedUrlRule,
  EXTRA_HOST_PATTERN,
  type LoadedAllowedUrlRules,
  assertCleanUrlString,
  blockedHostReason,
  browserAllowedUrlsFileOf,
  extractEmbeddedIpv4,
  formatAllowedUrlBlockError,
  isLoopbackHostname,
  matchesAllowedUrlRule,
  normalizeHttpOrigin,
  parseAllowedUrlRule,
  parseAllowedUrlsEnv,
  parseIpv4Octets,
  parseIpv6Hextets,
  readAllowedUrlsConfig,
} from './browser-allow.mjs'

export {
  type AllowedUrlRule,
  type LoadedAllowedUrlRules,
  assertCleanUrlString,
  blockedHostReason,
  browserAllowedUrlsFileOf,
  formatAllowedUrlBlockError,
  isLoopbackHostname,
  matchesAllowedUrlRule,
  parseAllowedUrlRule,
  parseAllowedUrlsEnv,
}

// oxlint-disable-next-line no-control-regex
const CONTROL_AND_BIDI_PATTERN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu
const SECRET_TEXT = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{12,}|github_pat_[A-Za-z0-9_]{12,}|xox[baprs]-[A-Za-z0-9-]{12,}|(?:AKIA|ASIA)[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/gi
const SECRET_ASSIGNMENT =
  /\b([A-Za-z0-9_-]*(?:password|passwd|secret|api[_-]?key|api[_-]?token|access[_-]?(?:key|token)|client[_-]?secret|auth[_-]?token|token)(?=[_-]|$|\s|[:=])(?:[_-][A-Za-z0-9_-]*)?)(\s*[:=]\s*)(?:(['"])([^'"\r\n]{8,})\3|([^\s'"`,;)}\]&]{8,}))/gi
const BEARER_PATTERN = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi
const SENSITIVE_QUERY_KEYS = new Set([
  'token', 'access_token', 'id_token', 'refresh_token', 'key', 'api_key', 'apikey',
  'secret', 'client_secret', 'password', 'passwd', 'auth', 'code', 'session',
  'sessionid', 'jwt', 'sig', 'signature',
])
const MAX_CDP_BUFFER_BYTES = 32 * 1024 * 1024
const MAX_EVENT_LOG_ITEMS = 200
const ALLOWED_DATA_URL_PATTERN =
  /^data:(?:image\/(?:png|jpeg|jpg|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon|svg\+xml)|font\/[a-z0-9.+-]+|application\/(?:font-[a-z0-9.+-]+|x-font-[a-z0-9.+-]+|vnd\.ms-fontobject))[;,]/i
const PASSIVE_VISUAL_ASSET_TYPES = new Set(['Font', 'Stylesheet', 'Image', 'Media', 'TextTrack'])
const PASSIVE_ASSET_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
const PASSIVE_VISUAL_EXT_PATTERN = /\.(?:woff2?|ttf|otf|eot|css|png|jpe?g|webp|avif|gif|svg|ico)$/i
const METADATA_DNS_SINKHOLE_HOSTS = [
  'metadata.google.internal',
  '*.metadata.google.internal',
  'metadata.goog',
  '*.metadata.goog',
  'metadata.azure.internal',
  '*.metadata.azure.internal',
  'instance-data',
  'instance-data.ec2.internal',
]
const MAX_FRAME_ORIGINS = 500

const MACOS_BROWSER_PATHS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
]
const PATH_BROWSER_NAMES = [
  'google-chrome',
  'google-chrome-stable',
  'chromium',
  'chromium-browser',
  'brave-browser',
  'microsoft-edge',
]

export interface ParseLoopbackUrlOptions {
  allowWs?: boolean
  originOnly?: boolean
}

export interface ParsedLoopbackUrl {
  url: string
  origin: string
  protocol: string
  hostname: string
  port: string
}

export interface ParsedBrowserTargetUrl extends ParsedLoopbackUrl {
  isLoopback: boolean
}

export interface ExtraOriginEntry {
  origin: string
  hostname: string
}

export type ExtraOriginInput = string | ExtraOriginEntry | AllowedUrlRule

export interface OriginPolicy {
  allowedOrigins: Set<string>
  hasLoopbackOrigins: () => boolean
  addLoopbackOrigin: (rawUrl: string) => ParsedLoopbackUrl
  isAllowedNavigation: (rawUrl: string) => boolean
  isAllowedRequest: (rawUrl: string) => boolean
  isAllowedPassiveAsset: (rawUrl: string, resourceType: string, method?: string) => boolean
  isAllowedEmbeddedFrame: (rawUrl: string) => boolean
  hostResolverRules: () => string
  listOrigins: () => string[]
}

export type CdpEventHandler = (params: Record<string, unknown>, sessionId?: string) => void | Promise<void>

export interface CdpConnection {
  send: <T extends Record<string, unknown> = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    sessionId?: string,
    timeoutMs?: number,
  ) => Promise<T>
  on: (event: string, handler: CdpEventHandler) => void
  off: (event: string, handler: CdpEventHandler) => void
  destroy: (err?: Error) => void
}

export interface FailedRequestEvent {
  status: number
  error?: string
  url: string
  method: string
}

export interface BlockedRequestEvent {
  url: string
  type: string
}

export interface DialogEvent {
  type: string
  message: string
}

export interface DialogResponsePolicy {
  accept: boolean
  promptText?: string
}

export interface BrowserEventLogs {
  consoleErrors: string[]
  consoleWarnings: string[]
  pageErrors: string[]
  failedRequests: FailedRequestEvent[]
  blockedRequests: BlockedRequestEvent[]
  dialogs: DialogEvent[]
}

export interface BrowserEvents extends BrowserEventLogs {
  inflightCount: number
  nextDialog?: DialogResponsePolicy | null
}

export interface LogCursor {
  consoleErrors: number
  consoleWarnings: number
  pageErrors: number
  failedRequests: number
  blockedRequests: number
  dialogs: number
}

export interface IframeSessionInfo {
  sessionId: string
  parentSessionId: string
  targetId: string
  url: string
}

export interface AttachSecurityAndLoggingOptions {
  cdp: CdpConnection
  originPolicy: OriginPolicy
  events: BrowserEvents
  allowedTargetIds: Set<string>
  mainSessionId: string
  mainFrameId?: string
  iframeSessions?: Map<string, IframeSessionInfo>
  pendingSessionInits?: Set<Promise<void>>
  frameOrigins?: Map<string, string>
  embeddedFrameOrigins?: Set<string>
  resolveHost?: (hostname: string) => Promise<string[]>
}

export interface BuildChromeArgsOptions {
  profileDir: string
  headed?: boolean
  originPolicy: OriginPolicy
}

export interface LaunchCdpBrowserOptions {
  headed?: boolean
  allowOrigins?: string[]
  extraOrigins?: ExtraOriginInput[]
  timeoutMs?: number
  chromeBin?: string
}

export interface CdpBrowser {
  cdp: CdpConnection
  targetId: string
  sessionId: string
  chromePid: number | undefined
  originPolicy: OriginPolicy
  events: BrowserEvents
  iframeSessions: Map<string, IframeSessionInfo>
  waitForSessionsReady: () => Promise<void>
  resetEvents: () => void
  markLogCursor: () => LogCursor
  logsSince: (cursor: LogCursor) => BrowserEventLogs
  close: () => Promise<void>
}

interface PendingCdpRequest {
  method: string
  resolve: (value: Record<string, unknown>) => void
  reject: (reason?: unknown) => void
  timer: ReturnType<typeof setTimeout>
}

interface CdpTargetInfo {
  type?: string
  targetId?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined

const asNumber = (value: unknown): number | undefined =>
  typeof value === 'number' ? value : undefined

const isExecutableFile = (candidate: string): string | undefined => {
  try {
    const resolved = realpathSync(candidate)
    if (!lstatSync(resolved).isFile()) return undefined
    accessSync(resolved, constants.X_OK)
    return resolved
  } catch {
    return undefined
  }
}

export const findBrowserBinary = (): string | undefined => {
  const override = process.env.WORKDESK_CHROME_BIN
  if (override !== undefined && override.trim() !== '') {
    const resolved = isExecutableFile(override.trim())
    if (resolved === undefined) {
      throw new Error(`WORKDESK_CHROME_BIN is not an executable file: ${override.trim()}`)
    }
    return resolved
  }

  for (const appPath of MACOS_BROWSER_PATHS) {
    const resolved = isExecutableFile(appPath)
    if (resolved !== undefined) return resolved
  }

  const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean)
  for (const dir of dirs) {
    for (const name of PATH_BROWSER_NAMES) {
      const resolved = isExecutableFile(join(dir, name))
      if (resolved !== undefined) return resolved
    }
  }

  return undefined
}

export const parseLoopbackUrl = (
  rawUrl: string,
  { allowWs = false, originOnly = false }: ParseLoopbackUrlOptions = {},
): ParsedLoopbackUrl => {
  const trimmed = assertCleanUrlString(rawUrl)
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`)
  }
  const allowedProtocols = allowWs ? ['http:', 'https:', 'ws:', 'wss:'] : ['http:', 'https:']
  if (!allowedProtocols.includes(parsed.protocol)) {
    throw new Error(`Blocked URL scheme "${parsed.protocol}". Only http:// and https:// loopback URLs are allowed.`)
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('URLs with embedded credentials are not allowed.')
  }
  const hostname = parsed.hostname.toLowerCase()
  if (!isLoopbackHostname(hostname)) {
    throw new Error(`Blocked non-loopback host "${hostname}". Only 127.0.0.1, localhost, *.localhost, and [::1] are allowed.`)
  }
  if (originOnly && ((parsed.pathname !== '/' && parsed.pathname !== '') || parsed.search !== '' || parsed.hash !== '')) {
    throw new Error(`Origin must not include a path, query, or fragment: ${rawUrl}`)
  }
  return {
    url: parsed.href,
    origin: normalizeHttpOrigin(parsed),
    protocol: parsed.protocol,
    hostname,
    port: parsed.port,
  }
}

export const parseExtraOriginsEnv = (
  rawEnv: string | undefined = process.env.WORKDESK_BROWSER_EXTRA_ORIGINS,
): ExtraOriginEntry[] => {
  if (typeof rawEnv !== 'string' || rawEnv.trim() === '') return []
  const origins: ExtraOriginEntry[] = []
  for (const entry of rawEnv.split(',')) {
    const trimmed = entry.trim()
    if (trimmed === '') continue
    if (trimmed.includes('*')) {
      throw new Error('WORKDESK_BROWSER_EXTRA_ORIGINS must not contain wildcards.')
    }
    const clean = assertCleanUrlString(trimmed)
    let parsed: URL
    try {
      parsed = new URL(clean)
    } catch {
      throw new Error(`Invalid origin in WORKDESK_BROWSER_EXTRA_ORIGINS: ${trimmed}`)
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Only http/https origins are allowed in WORKDESK_BROWSER_EXTRA_ORIGINS: ${trimmed}`)
    }
    if (parsed.username !== '' || parsed.password !== '') {
      throw new Error('WORKDESK_BROWSER_EXTRA_ORIGINS must not contain credentials.')
    }
    if ((parsed.pathname !== '/' && parsed.pathname !== '') || parsed.search !== '' || parsed.hash !== '') {
      throw new Error(`WORKDESK_BROWSER_EXTRA_ORIGINS entries must be bare origins: ${trimmed}`)
    }
    const hostname = parsed.hostname.toLowerCase()
    const blockedReason = blockedHostReason(hostname)
    if (blockedReason !== undefined || !EXTRA_HOST_PATTERN.test(hostname)) {
      throw new Error(`Invalid host in WORKDESK_BROWSER_EXTRA_ORIGINS: ${hostname}`)
    }
    origins.push({ origin: parsed.origin, hostname })
  }
  return origins
}

const isAllowedUrlRule = (value: unknown): value is AllowedUrlRule =>
  isRecord(value) && typeof value.canonical === 'string' && typeof value.resolverHost === 'string'

export const normalizeExtraOriginsInput = (items: readonly ExtraOriginInput[] = []): AllowedUrlRule[] => {
  const byCanonical = new Map<string, AllowedUrlRule>()
  for (const item of items) {
    if (typeof item === 'string') {
      for (const entry of parseExtraOriginsEnv(item)) {
        const rule = parseAllowedUrlRule(entry.origin, 'WORKDESK_BROWSER_EXTRA_ORIGINS')
        byCanonical.set(rule.canonical, rule)
      }
    } else if (isAllowedUrlRule(item)) {
      byCanonical.set(item.canonical, item)
    } else if (item && typeof item.origin === 'string') {
      const rule = parseAllowedUrlRule(item.origin)
      byCanonical.set(rule.canonical, rule)
    }
  }
  return [...byCanonical.values()]
}

export const loadConfiguredAllowedUrlRules = ({
  file = browserAllowedUrlsFileOf(),
  allowedUrlsEnv = process.env.WORKDESK_BROWSER_ALLOWED_URLS,
  extraOriginsEnv = process.env.WORKDESK_BROWSER_EXTRA_ORIGINS,
}: {
  file?: string
  allowedUrlsEnv?: string | undefined
  extraOriginsEnv?: string | undefined
} = {}): LoadedAllowedUrlRules => {
  const saved = readAllowedUrlsConfig(file).allowedUrls.map(entry => parseAllowedUrlRule(entry))
  const envAllowedUrls = parseAllowedUrlsEnv(allowedUrlsEnv)
  const envExtraOrigins = parseExtraOriginsEnv(extraOriginsEnv).map(entry =>
    parseAllowedUrlRule(entry.origin, 'WORKDESK_BROWSER_EXTRA_ORIGINS'),
  )
  const merged = new Map<string, AllowedUrlRule>()
  for (const rule of [...saved, ...envAllowedUrls, ...envExtraOrigins]) {
    merged.set(rule.canonical, rule)
  }
  return {
    file,
    saved,
    envAllowedUrls,
    envExtraOrigins,
    all: [...merged.values()],
  }
}

export const parseBrowserTargetUrl = (
  rawUrl: string,
  allowedRules: readonly AllowedUrlRule[] = [],
): ParsedBrowserTargetUrl => {
  const trimmed = assertCleanUrlString(rawUrl)
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Blocked URL scheme "${parsed.protocol}". Only http:// and https:// URLs are allowed.`)
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('URLs with embedded credentials are not allowed.')
  }
  const hostname = parsed.hostname.toLowerCase()
  const blocked = blockedHostReason(hostname)
  if (blocked !== undefined) {
    throw new Error(`Blocked host "${hostname}" (${blocked}).`)
  }
  if (isLoopbackHostname(hostname)) {
    return {
      url: parsed.href,
      origin: normalizeHttpOrigin(parsed),
      protocol: parsed.protocol,
      hostname,
      port: parsed.port,
      isLoopback: true,
    }
  }
  if (allowedRules.some(rule => matchesAllowedUrlRule(rule, parsed, { allowWs: false, enforcePath: true }))) {
    return {
      url: parsed.href,
      origin: normalizeHttpOrigin(parsed),
      protocol: parsed.protocol,
      hostname,
      port: parsed.port,
      isLoopback: false,
    }
  }
  throw new Error(formatAllowedUrlBlockError(parsed, allowedRules))
}

export const parseAllowedExtraOrigin = (
  rawOrigin: string,
  allowedRules: readonly AllowedUrlRule[] = [],
): { origin: string; isLoopback: boolean } => {
  const trimmed = assertCleanUrlString(rawOrigin)
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`Invalid URL: ${rawOrigin}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Blocked URL scheme "${parsed.protocol}". Only http:// and https:// origins are allowed.`)
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('URLs with embedded credentials are not allowed.')
  }
  if ((parsed.pathname !== '/' && parsed.pathname !== '') || parsed.search !== '' || parsed.hash !== '') {
    throw new Error(`Origin must not include a path, query, or fragment: ${rawOrigin}`)
  }
  const hostname = parsed.hostname.toLowerCase()
  const blocked = blockedHostReason(hostname)
  if (blocked !== undefined) {
    throw new Error(`Blocked host "${hostname}" (${blocked}).`)
  }
  if (isLoopbackHostname(hostname)) {
    return { origin: normalizeHttpOrigin(parsed), isLoopback: true }
  }
  if (allowedRules.some(rule => matchesAllowedUrlRule(rule, parsed, { allowWs: false, enforcePath: false }))) {
    return { origin: normalizeHttpOrigin(parsed), isLoopback: false }
  }
  throw new Error(formatAllowedUrlBlockError(parsed, allowedRules))
}

const isPrivateOrLinkLocalIpv4 = ([a, b]: [number, number, number, number]): boolean => {
  if (a === 10) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 169 && b === 254) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

/** Return true for RFC1918, IPv4 link-local, CGNAT, and IPv6 ULA/link-local addresses. */
export const isPrivateOrLinkLocalHost = (hostname: string): boolean => {
  const lower = hostname.toLowerCase().replace(/\.+$/, '')
  const ipv4 = parseIpv4Octets(lower)
  if (ipv4 !== undefined) {
    return isPrivateOrLinkLocalIpv4(ipv4)
  }
  const bracketed = lower.startsWith('[') && lower.endsWith(']') ? lower : `[${lower}]`
  if (bracketed.includes(':')) {
    const hextets = parseIpv6Hextets(bracketed)
    if (hextets === undefined) return false
    if ((hextets[0] & 0xfe00) === 0xfc00) return true
    if ((hextets[0] & 0xffc0) === 0xfe80) return true
    const embedded = extractEmbeddedIpv4(hextets)
    if (embedded !== undefined) {
      return isPrivateOrLinkLocalIpv4(embedded)
    }
  }
  return false
}

const isSafeExternalHttpUrl = (rawUrl: string, { allowWs = false }: { allowWs?: boolean } = {}): URL | undefined => {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return undefined
  }
  const protocols = allowWs ? ['http:', 'https:', 'ws:', 'wss:'] : ['http:', 'https:']
  if (!protocols.includes(parsed.protocol)) return undefined
  if (parsed.username !== '' || parsed.password !== '') return undefined
  if (blockedHostReason(parsed.hostname.toLowerCase()) !== undefined) return undefined
  return parsed
}

export const createOriginPolicy = (
  initialOrigins: string[] = [],
  extraOrigins: ExtraOriginInput[] = [],
): OriginPolicy => {
  const loopbackOrigins = new Set<string>()
  const allowedOrigins = new Set<string>()
  const allowedRules: AllowedUrlRule[] = []

  const addLoopbackOrigin = (rawUrl: string): ParsedLoopbackUrl => {
    const parsed = parseLoopbackUrl(rawUrl, { originOnly: false })
    loopbackOrigins.add(parsed.origin)
    allowedOrigins.add(parsed.origin)
    return parsed
  }

  for (const item of initialOrigins) {
    addLoopbackOrigin(item)
  }

  for (const rule of normalizeExtraOriginsInput(extraOrigins)) {
    allowedRules.push(rule)
    if (!rule.isWildcard && rule.pathPrefix === null) {
      allowedOrigins.add(rule.canonical)
    }
  }

  const isAllowedHttpOrWs = (rawUrl: string, allowWs: boolean, enforcePath: boolean): boolean => {
    const parsed = isSafeExternalHttpUrl(rawUrl, { allowWs })
    if (parsed === undefined) return false
    if (loopbackOrigins.has(normalizeHttpOrigin(parsed))) return true
    return allowedRules.some(rule => matchesAllowedUrlRule(rule, parsed, { allowWs, enforcePath }))
  }

  const isAllowedNavigation = (rawUrl: string): boolean => {
    if (rawUrl === 'about:blank' || rawUrl === 'about:srcdoc') return true
    return isAllowedHttpOrWs(rawUrl, false, true)
  }

  const isAllowedRequest = (rawUrl: string): boolean => {
    if (rawUrl === 'about:blank' || rawUrl === 'about:srcdoc') return true
    if (ALLOWED_DATA_URL_PATTERN.test(rawUrl)) return true
    if (rawUrl.startsWith('blob:')) {
      return isAllowedHttpOrWs(rawUrl.slice(5), false, false)
    }
    return isAllowedHttpOrWs(rawUrl, true, false)
  }

  const isAllowedPassiveAsset = (rawUrl: string, resourceType: string, method = 'GET'): boolean => {
    const upperMethod = method.toUpperCase()
    if (!PASSIVE_ASSET_METHODS.has(upperMethod)) return false
    const isPassiveType = PASSIVE_VISUAL_ASSET_TYPES.has(resourceType)
    const isPreflight = resourceType === 'Preflight' && upperMethod === 'OPTIONS'
    const isOther = resourceType === 'Other'
    if (!isPassiveType && !isPreflight && !isOther) return false
    if (ALLOWED_DATA_URL_PATTERN.test(rawUrl)) return isPassiveType
    const candidate = rawUrl.startsWith('blob:') ? rawUrl.slice(5) : rawUrl
    const parsed = isSafeExternalHttpUrl(candidate, { allowWs: false })
    if (parsed === undefined) return false
    if (!isPassiveType && !PASSIVE_VISUAL_EXT_PATTERN.test(parsed.pathname)) return false
    if (isAllowedHttpOrWs(candidate, false, false)) return true
    const hostname = parsed.hostname.toLowerCase()
    if (isPrivateOrLinkLocalHost(hostname)) return false
    if (isLoopbackHostname(hostname)) return loopbackOrigins.size > 0
    return true
  }

  const isAllowedEmbeddedFrame = (rawUrl: string): boolean => {
    if (rawUrl === 'about:blank' || rawUrl === 'about:srcdoc') return true
    const candidate = rawUrl.startsWith('blob:') ? rawUrl.slice(5) : rawUrl
    const parsed = isSafeExternalHttpUrl(candidate, { allowWs: false })
    if (parsed === undefined) return false
    if (isAllowedHttpOrWs(candidate, false, false)) return true
    const hostname = parsed.hostname.toLowerCase()
    if (isPrivateOrLinkLocalHost(hostname)) return false
    return loopbackOrigins.size > 0 && isLoopbackHostname(hostname)
  }

  const hostResolverRules = (): string =>
    METADATA_DNS_SINKHOLE_HOSTS.map(host => `MAP ${host} ~NOTFOUND`).join(' , ')

  return {
    allowedOrigins,
    hasLoopbackOrigins: () => loopbackOrigins.size > 0,
    addLoopbackOrigin,
    isAllowedNavigation,
    isAllowedRequest,
    isAllowedPassiveAsset,
    isAllowedEmbeddedFrame,
    hostResolverRules,
    listOrigins: () => Array.from(new Set([...loopbackOrigins, ...allowedRules.map(rule => rule.canonical)])),
  }
}

export const redactSecrets = (text: string): string => {
  if (typeof text !== 'string') return ''
  return text
    .replace(SECRET_TEXT, '[REDACTED]')
    .replace(
      SECRET_ASSIGNMENT,
      (match, key: string, sep: string, quote: string | undefined, _qVal: string | undefined, uVal: string | undefined) => {
        if (uVal === 'REDACTED' || uVal === '[REDACTED]') return match
        return quote ? `${key}${sep}${quote}[REDACTED]${quote}` : `${key}${sep}[REDACTED]`
      },
    )
    .replace(BEARER_PATTERN, '$1[REDACTED]')
}

export const sanitizePageText = (text: string, maxLen = 200): string => {
  if (typeof text !== 'string') return ''
  const cleaned = redactSecrets(text)
    .replace(CONTROL_AND_BIDI_PATTERN, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()
  if (cleaned.length <= maxLen) return cleaned
  return `${cleaned.slice(0, Math.max(0, maxLen - 3))}...`
}

export const sanitizeUrlForLog = (rawUrl: string, maxLen = 220): string => {
  if (typeof rawUrl !== 'string') return ''
  let out = rawUrl
  try {
    const parsed = new URL(rawUrl)
    if (parsed.username || parsed.password) {
      parsed.username = parsed.username ? 'REDACTED' : ''
      parsed.password = parsed.password ? 'REDACTED' : ''
    }
    let mutated = false
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, 'REDACTED')
        mutated = true
      }
    }
    if (mutated || parsed.username || parsed.password) {
      out = parsed.href
    }
  } catch {
    // Fall through to text sanitization for non-URL strings (e.g. data: or truncated values).
  }
  return sanitizePageText(out, maxLen)
}

export const createCdpConnection = (
  readStream: NodeJS.ReadableStream,
  writeStream: NodeJS.WritableStream,
  { defaultTimeoutMs = 15000 }: { defaultTimeoutMs?: number } = {},
): CdpConnection => {
  let buffer = Buffer.alloc(0)
  let nextId = 1
  let closed = false
  const pending = new Map<number, PendingCdpRequest>()
  const listeners = new Map<string, Set<CdpEventHandler>>()

  const rejectAllPending = (err: Error): void => {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(err)
    }
    pending.clear()
  }

  const dispatchMessage = (raw: string): void => {
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      return
    }
    if (!isRecord(parsed)) return
    const msgId = parsed.id
    if (typeof msgId === 'number' && pending.has(msgId)) {
      const entry = pending.get(msgId)
      if (entry === undefined) return
      pending.delete(msgId)
      clearTimeout(entry.timer)
      if (parsed.error !== undefined) {
        const errObj = isRecord(parsed.error) ? parsed.error : undefined
        const errMessage = asString(errObj?.message) ?? JSON.stringify(parsed.error)
        entry.reject(new Error(`CDP ${entry.method} failed: ${errMessage}`))
      } else {
        entry.resolve(isRecord(parsed.result) ? parsed.result : {})
      }
      return
    }
    if (typeof parsed.method === 'string') {
      const handlers = listeners.get(parsed.method)
      if (handlers) {
        const params = isRecord(parsed.params) ? parsed.params : {}
        const sessionId = asString(parsed.sessionId)
        for (const handler of Array.from(handlers)) {
          try {
            void handler(params, sessionId)
          } catch {
            // Event handler errors must not break CDP message dispatch.
          }
        }
      }
    }
  }

  const onData = (chunk: Buffer | string): void => {
    if (closed) return
    const chunkBuf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk)
    buffer = buffer.length === 0 ? chunkBuf : Buffer.concat([buffer, chunkBuf])
    if (buffer.length > MAX_CDP_BUFFER_BYTES) {
      destroy(new Error('CDP pipe buffer exceeded 32 MB limit.'))
      return
    }
    let nulIndex = buffer.indexOf(0)
    while (nulIndex !== -1) {
      const raw = buffer.subarray(0, nulIndex).toString('utf8')
      buffer = buffer.subarray(nulIndex + 1)
      if (raw.length > 0) dispatchMessage(raw)
      nulIndex = buffer.indexOf(0)
    }
  }

  const onClose = (): void => {
    if (closed) return
    closed = true
    rejectAllPending(new Error('CDP connection closed.'))
  }

  const destroy = (err?: Error): void => {
    if (closed) return
    closed = true
    buffer = Buffer.alloc(0)
    rejectAllPending(err ?? new Error('CDP connection destroyed.'))
    readStream.removeListener('data', onData)
  }

  readStream.on('data', onData)
  readStream.on('end', onClose)
  readStream.on('close', onClose)
  readStream.on('error', (err: Error) => destroy(err))
  writeStream.on('error', (err: Error) => destroy(err))

  const send: CdpConnection['send'] = <T extends Record<string, unknown> = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId: string | undefined = undefined,
    timeoutMs: number = defaultTimeoutMs,
  ): Promise<T> => {
    if (closed) return Promise.reject(new Error(`CDP connection is closed (cannot call ${method}).`))
    const id = nextId
    nextId += 1
    const payload = sessionId === undefined ? { id, method, params } : { id, method, params, sessionId }
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`CDP ${method} timed out after ${timeoutMs}ms.`))
      }, timeoutMs)
      if (typeof timer.unref === 'function') timer.unref()
      pending.set(id, {
        method,
        resolve: value => resolve(value as T),
        reject,
        timer,
      })
      try {
        writeStream.write(`${JSON.stringify(payload)}\0`)
      } catch (err) {
        clearTimeout(timer)
        pending.delete(id)
        reject(err)
      }
    })
  }

  const on = (event: string, handler: CdpEventHandler): void => {
    let set = listeners.get(event)
    if (set === undefined) {
      set = new Set()
      listeners.set(event, set)
    }
    set.add(handler)
  }

  const off = (event: string, handler: CdpEventHandler): void => {
    const set = listeners.get(event)
    if (set !== undefined) set.delete(handler)
  }

  return { send, on, off, destroy }
}

const pushBounded = <T,>(list: T[], item: T): void => {
  if (list.length >= MAX_EVENT_LOG_ITEMS) list.shift()
  list.push(item)
}

const formatConsoleArgs = (args: unknown): string => {
  if (!Array.isArray(args)) return ''
  return sanitizePageText(
    args
      .map(arg => {
        if (arg === null || typeof arg !== 'object') return String(arg)
        const record = arg as Record<string, unknown>
        if (typeof record.value === 'string') return record.value
        if (record.value !== undefined) return JSON.stringify(record.value)
        if (typeof record.description === 'string') return record.description
        return String(record.type ?? '')
      })
      .join(' '),
    240,
  )
}

export const buildChromeArgs = ({ profileDir, headed = false, originPolicy }: BuildChromeArgsOptions): string[] => [
  ...(headed ? [] : ['--headless=new']),
  ...(process.platform === 'linux' ? ['--disable-dev-shm-usage'] : []),
  '--remote-debugging-pipe',
  '--allow-insecure-localhost',
  `--host-resolver-rules=${originPolicy.hostResolverRules()}`,
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-component-extensions-with-background-pages',
  '--disable-sync',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-default-apps',
  '--disable-domain-reliability',
  '--disable-client-side-phishing-detection',
  '--use-mock-keychain',
  '--password-store=basic',
  '--metrics-recording-only',
  '--no-pings',
  '--mute-audio',
  '--disable-features=MediaRouter,AutofillServerCommunication,Translate,OptimizationHints,NetworkPrediction',
  `--user-data-dir=${profileDir}`,
  'about:blank',
]

const PASSIVE_DNS_CACHE_TTL_MS = 15_000
const PASSIVE_DNS_CACHE_MAX = 256
const PASSIVE_DNS_TIMEOUT_MS = 2_000

const defaultResolveHost = async (hostname: string): Promise<string[]> => {
  let timer: NodeJS.Timeout | undefined
  try {
    const records = await Promise.race([
      dnsLookup(hostname, { all: true, verbatim: true }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('DNS lookup timed out')), PASSIVE_DNS_TIMEOUT_MS)
        timer.unref()
      }),
    ])
    return records.map(record => record.address)
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export const createPublicHostDnsChecker = (
  resolveHost: (hostname: string) => Promise<string[]> = defaultResolveHost,
): ((rawUrl: string) => Promise<boolean>) => {
  const passiveDnsCache = new Map<string, { safe: boolean; expiresAt: number }>()

  return async (rawUrl: string): Promise<boolean> => {
    if (ALLOWED_DATA_URL_PATTERN.test(rawUrl)) return true
    const candidate = rawUrl.startsWith('blob:') ? rawUrl.slice(5) : rawUrl
    const parsed = isSafeExternalHttpUrl(candidate, { allowWs: false })
    if (parsed === undefined) return false
    const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '')
    if (isLoopbackHostname(hostname)) return true
    if (isPrivateOrLinkLocalHost(hostname) || blockedHostReason(hostname) !== undefined) return false
    // Literal IPs already passed private/loopback/blocked checks above.
    if (parseIpv4Octets(hostname) !== undefined || hostname.includes(':')) return true

    const now = Date.now()
    const cached = passiveDnsCache.get(hostname)
    if (cached !== undefined && cached.expiresAt > now) {
      return cached.safe
    }

    let safe = false
    try {
      const addresses = await resolveHost(hostname)
      if (addresses.length > 0) {
        safe = addresses.every(addr => {
          const normalized = addr.trim().toLowerCase()
          if (normalized === '') return false
          const ipv4 = parseIpv4Octets(normalized)
          if (ipv4 !== undefined && ipv4[0] === 127) return false
          const hostForm =
            normalized.includes(':') && !normalized.startsWith('[') ? `[${normalized}]` : normalized
          if (hostForm.startsWith('[')) {
            const hextets = parseIpv6Hextets(hostForm)
            if (hextets !== undefined) {
              const embedded = extractEmbeddedIpv4(hextets)
              if (embedded !== undefined && embedded[0] === 127) return false
            }
          }
          return (
            !isPrivateOrLinkLocalHost(hostForm) &&
            !isLoopbackHostname(hostForm) &&
            blockedHostReason(hostForm) === undefined
          )
        })
      }
    } catch {
      safe = false
    }

    if (passiveDnsCache.size >= PASSIVE_DNS_CACHE_MAX && !passiveDnsCache.has(hostname)) {
      const oldest = passiveDnsCache.keys().next().value
      if (oldest !== undefined) passiveDnsCache.delete(oldest)
    }
    passiveDnsCache.set(hostname, { safe, expiresAt: now + PASSIVE_DNS_CACHE_TTL_MS })
    return safe
  }
}

export const attachSecurityAndLogging = ({
  cdp,
  originPolicy,
  events,
  allowedTargetIds,
  mainSessionId,
  mainFrameId,
  iframeSessions = new Map<string, IframeSessionInfo>(),
  pendingSessionInits = new Set<Promise<void>>(),
  frameOrigins = new Map<string, string>(),
  embeddedFrameOrigins = new Set<string>(),
  resolveHost = defaultResolveHost,
}: AttachSecurityAndLoggingOptions): void => {
  const blockedRequestIds = new Set<string>()
  const inflightRequestIds = new Set<string>()
  const requestMeta = new Map<string, { url: string; method: string }>()
  const knownSessions = new Set<string>([mainSessionId])
  const pageSessions = new Set<string>([mainSessionId])
  const trackedFrameSessions = new Set<string>([mainSessionId])
  const iframeWorkerOrigins = new Map<string, string>()
  const isSafeResolvedPublicHost = createPublicHostDnsChecker(resolveHost)

  const reqKey = (sid: string | undefined, requestId: string): string => `${sid ?? mainSessionId}:${requestId}`
  const isTrackedSession = (sid: string | undefined): boolean => sid === undefined || trackedFrameSessions.has(sid)

  const recordFrameOrigin = (frameId: string | undefined, rawUrl: string): void => {
    if (!frameId) return
    if (rawUrl === 'about:blank') {
      frameOrigins.delete(frameId)
      return
    }
    const parsed = isSafeExternalHttpUrl(rawUrl, { allowWs: false })
    if (parsed === undefined) return
    const origin = normalizeHttpOrigin(parsed)
    if (frameOrigins.size >= MAX_FRAME_ORIGINS && !frameOrigins.has(frameId)) {
      const oldest = frameOrigins.keys().next().value
      if (oldest !== undefined) frameOrigins.delete(oldest)
    }
    frameOrigins.set(frameId, origin)
    if (embeddedFrameOrigins.size >= MAX_FRAME_ORIGINS && !embeddedFrameOrigins.has(origin)) {
      const oldestOrigin = embeddedFrameOrigins.values().next().value
      if (oldestOrigin !== undefined) embeddedFrameOrigins.delete(oldestOrigin)
    }
    embeddedFrameOrigins.add(origin)
  }

  const resolveSubframeOrigin = (sid: string | undefined, frameId: string | undefined): string | undefined => {
    if (frameId !== undefined) {
      const mapped = frameOrigins.get(frameId)
      if (mapped !== undefined) return mapped
    }
    if (sid !== undefined) {
      const workerOrigin = iframeWorkerOrigins.get(sid)
      if (workerOrigin !== undefined && workerOrigin !== '') return workerOrigin
      const info = iframeSessions.get(sid)
      if (info !== undefined) {
        const byTarget = frameOrigins.get(info.targetId)
        if (byTarget !== undefined) return byTarget
        const parsed = isSafeExternalHttpUrl(info.url, { allowWs: false })
        if (parsed !== undefined) return normalizeHttpOrigin(parsed)
      }
    }
    return undefined
  }

  const isAllowedSubframeResource = (
    rawUrl: string,
    sid: string | undefined,
    frameId: string | undefined,
  ): boolean => {
    const isBlob = rawUrl.startsWith('blob:')
    const candidate = isBlob ? rawUrl.slice(5) : rawUrl
    const parsed = isSafeExternalHttpUrl(candidate, { allowWs: !isBlob })
    if (parsed === undefined) return false
    const reqOrigin = normalizeHttpOrigin(parsed)
    const expectedOrigin = resolveSubframeOrigin(sid, frameId)
    if (expectedOrigin !== undefined) return reqOrigin === expectedOrigin
    return embeddedFrameOrigins.has(reqOrigin)
  }

  const handleFetchPaused: CdpEventHandler = async (params, sid) => {
    const requestId = asString(params.requestId)
    if (requestId === undefined) return
    const reqObj = isRecord(params.request) ? params.request : undefined
    const rawUrl = asString(reqObj?.url) ?? ''
    const method = asString(reqObj?.method) ?? 'GET'
    const resourceType = asString(params.resourceType) ?? ''
    const frameId = asString(params.frameId)
    const isIframeSession = sid !== undefined && (iframeSessions.has(sid) || iframeWorkerOrigins.has(sid))
    const isPageSession = sid === undefined || pageSessions.has(sid)
    const isSubframe =
      isIframeSession ||
      (isPageSession && frameId !== undefined && mainFrameId !== undefined && frameId !== mainFrameId)

    let allowed = false
    if (resourceType === 'Document') {
      if (isSubframe) {
        allowed = originPolicy.isAllowedEmbeddedFrame(rawUrl)
        if (allowed) {
          const iframeInfo = sid !== undefined ? iframeSessions.get(sid) : undefined
          const targetFrameId = frameId ?? iframeInfo?.targetId
          recordFrameOrigin(targetFrameId, rawUrl)
          if (iframeInfo !== undefined && (frameId === undefined || frameId === iframeInfo.targetId)) {
            iframeInfo.url = rawUrl
          }
        }
      } else {
        allowed = originPolicy.isAllowedNavigation(rawUrl)
      }
    } else {
      const explicitAllow = originPolicy.isAllowedRequest(rawUrl)
      const subframeAllow = isSubframe && isAllowedSubframeResource(rawUrl, sid, frameId)
      if (explicitAllow || subframeAllow) {
        allowed = true
      } else if (originPolicy.isAllowedPassiveAsset(rawUrl, resourceType, method)) {
        allowed = await isSafeResolvedPublicHost(rawUrl)
      }
    }
    if (allowed) {
      await cdp.send('Fetch.continueRequest', { requestId }, sid).catch(() => {})
      return
    }
    const networkId = asString(params.networkId)
    if (networkId) blockedRequestIds.add(reqKey(sid, networkId))
    pushBounded(events.blockedRequests, {
      url: sanitizeUrlForLog(rawUrl),
      type: sanitizePageText(resourceType, 30),
    })
    await cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, sid).catch(() => {})
  }

  cdp.on('Fetch.requestPaused', handleFetchPaused)

  cdp.on('Target.attachedToTarget', (params, parentSid) => {
    const sid = asString(params.sessionId)
    const info = isRecord(params.targetInfo) ? params.targetInfo : {}
    if (sid === undefined || knownSessions.has(sid)) return
    knownSessions.add(sid)

    const targetType = asString(info.type)
    const targetId = asString(info.targetId)
    const targetUrl = asString(info.url) ?? ''
    if (targetType === 'page' && targetId && allowedTargetIds.has(targetId)) {
      pageSessions.add(sid)
    }
    const isIframe = targetType === 'iframe' && targetId !== undefined
    if (isIframe) {
      trackedFrameSessions.add(sid)
      iframeSessions.set(sid, {
        sessionId: sid,
        parentSessionId: parentSid ?? mainSessionId,
        targetId,
        url: targetUrl,
      })
      if (!frameOrigins.has(targetId) && targetUrl !== '') {
        recordFrameOrigin(targetId, targetUrl)
      }
    } else if (parentSid !== undefined && (iframeSessions.has(parentSid) || iframeWorkerOrigins.has(parentSid))) {
      const parentOrigin = resolveSubframeOrigin(parentSid, undefined) ?? ''
      iframeWorkerOrigins.set(sid, parentOrigin)
    }

    const setup = (async () => {
      try {
        if (targetType === 'page' && targetId && !allowedTargetIds.has(targetId)) {
          await cdp.send('Target.closeTarget', { targetId }).catch(() => {})
          return
        }
        if (isIframe) {
          await Promise.all([
            cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sid).catch(() => {}),
            cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sid).catch(() => {}),
            cdp.send('Network.enable', {}, sid).catch(() => {}),
            cdp.send('Page.enable', {}, sid).catch(() => {}),
            cdp.send('Page.setInterceptFileChooserDialog', { enabled: true }, sid).catch(() => {}),
            cdp.send('DOM.enable', {}, sid).catch(() => {}),
            cdp.send('Accessibility.enable', {}, sid).catch(() => {}),
            cdp.send('Runtime.enable', {}, sid).catch(() => {}),
            cdp.send('Log.enable', {}, sid).catch(() => {}),
          ])
        } else {
          await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sid).catch(() => {})
          await cdp.send('Network.enable', {}, sid).catch(() => {})
        }
      } finally {
        if (params.waitingForDebugger) {
          await cdp.send('Runtime.runIfWaitingForDebugger', {}, sid).catch(() => {})
        }
      }
    })()

    pendingSessionInits.add(setup)
    void setup.finally(() => {
      pendingSessionInits.delete(setup)
    })
  })

  cdp.on('Target.detachedFromTarget', params => {
    const sid = asString(params.sessionId)
    if (sid === undefined || sid === mainSessionId) return
    const detachedIframe = iframeSessions.get(sid)
    if (detachedIframe !== undefined) {
      frameOrigins.delete(detachedIframe.targetId)
    }
    knownSessions.delete(sid)
    pageSessions.delete(sid)
    trackedFrameSessions.delete(sid)
    iframeSessions.delete(sid)
    iframeWorkerOrigins.delete(sid)
    const prefix = `${sid}:`
    for (const key of Array.from(inflightRequestIds)) {
      if (key.startsWith(prefix)) inflightRequestIds.delete(key)
    }
    for (const key of Array.from(requestMeta.keys())) {
      if (key.startsWith(prefix)) requestMeta.delete(key)
    }
    for (const key of Array.from(blockedRequestIds)) {
      if (key.startsWith(prefix)) blockedRequestIds.delete(key)
    }
    events.inflightCount = inflightRequestIds.size
  })

  cdp.on('Target.targetCreated', params => {
    const info = isRecord(params.targetInfo) ? params.targetInfo : {}
    const targetId = asString(info.targetId)
    if (info.type === 'page' && targetId && !allowedTargetIds.has(targetId)) {
      cdp.send('Target.closeTarget', { targetId }).catch(() => {})
    }
  })

  cdp.on('Page.javascriptDialogOpening', (params, sid) => {
    pushBounded(events.dialogs, {
      type: sanitizePageText(asString(params.type) ?? 'alert', 20),
      message: sanitizePageText(asString(params.message) ?? '', 160),
    })
    const policy = events.nextDialog ?? null
    events.nextDialog = null
    const accept = policy?.accept === true
    const promptText = accept && policy?.promptText !== undefined ? policy.promptText : undefined
    cdp
      .send(
        'Page.handleJavaScriptDialog',
        { accept, ...(promptText !== undefined ? { promptText } : {}) },
        sid,
      )
      .catch(() => {})
  })

  cdp.on('Page.fileChooserOpened', () => {
    pushBounded(events.dialogs, { type: 'fileChooser', message: 'File chooser blocked.' })
  })

  cdp.on('Runtime.consoleAPICalled', (params, sid) => {
    if (!isTrackedSession(sid)) return
    if (params.type === 'error' || params.type === 'assert') {
      pushBounded(events.consoleErrors, formatConsoleArgs(params.args))
    } else if (params.type === 'warning') {
      pushBounded(events.consoleWarnings, formatConsoleArgs(params.args))
    }
  })

  cdp.on('Runtime.exceptionThrown', (params, sid) => {
    if (!isTrackedSession(sid)) return
    const details = isRecord(params.exceptionDetails) ? params.exceptionDetails : {}
    const exception = isRecord(details.exception) ? details.exception : undefined
    const msg = exception?.description ?? details.text ?? 'Uncaught exception'
    pushBounded(events.pageErrors, sanitizePageText(String(msg), 240))
  })

  cdp.on('Log.entryAdded', (params, sid) => {
    if (!isTrackedSession(sid)) return
    const entry = isRecord(params.entry) ? params.entry : {}
    if (entry.level === 'error') {
      const text = sanitizePageText(asString(entry.text) ?? '', 240)
      const entryUrl = asString(entry.url)
      if (entryUrl && !originPolicy.isAllowedRequest(entryUrl)) return
      if (/ERR_BLOCKED_BY_CLIENT/i.test(text)) return
      pushBounded(events.consoleErrors, entryUrl ? `${text} (${sanitizeUrlForLog(entryUrl)})` : text)
    }
  })

  cdp.on('Network.requestWillBeSent', (params, sid) => {
    if (!isTrackedSession(sid)) return
    const requestId = asString(params.requestId)
    if (!requestId) return
    const reqObj = isRecord(params.request) ? params.request : undefined
    const url = asString(reqObj?.url) ?? ''
    if (url === 'about:blank' || url === 'about:srcdoc' || ALLOWED_DATA_URL_PATTERN.test(url)) return
    const key = reqKey(sid, requestId)
    inflightRequestIds.add(key)
    events.inflightCount = inflightRequestIds.size
    requestMeta.set(key, { url, method: asString(reqObj?.method) ?? 'GET' })
  })

  cdp.on('Network.responseReceived', (params, sid) => {
    if (!isTrackedSession(sid)) return
    const respObj = isRecord(params.response) ? params.response : undefined
    const status = asNumber(respObj?.status) ?? 0
    const url = asString(respObj?.url) ?? ''
    const requestId = asString(params.requestId)
    if (status >= 400 && originPolicy.isAllowedRequest(url)) {
      pushBounded(events.failedRequests, {
        status,
        url: sanitizeUrlForLog(url),
        method: (requestId !== undefined ? requestMeta.get(reqKey(sid, requestId))?.method : undefined) ?? 'GET',
      })
    }
  })

  cdp.on('Network.loadingFinished', (params, sid) => {
    if (!isTrackedSession(sid)) return
    const requestId = asString(params.requestId)
    if (requestId === undefined) return
    const key = reqKey(sid, requestId)
    inflightRequestIds.delete(key)
    events.inflightCount = inflightRequestIds.size
    requestMeta.delete(key)
    blockedRequestIds.delete(key)
  })

  cdp.on('Network.loadingFailed', (params, sid) => {
    if (!isTrackedSession(sid)) return
    const requestId = asString(params.requestId)
    if (requestId === undefined) return
    const key = reqKey(sid, requestId)
    inflightRequestIds.delete(key)
    events.inflightCount = inflightRequestIds.size
    const meta = requestMeta.get(key)
    requestMeta.delete(key)
    if (blockedRequestIds.delete(key)) return
    if (params.errorText === 'net::ERR_BLOCKED_BY_CLIENT') return
    if (params.canceled) return
    const url = meta?.url ?? ''
    if (url && !originPolicy.isAllowedRequest(url)) return
    pushBounded(events.failedRequests, {
      status: 0,
      error: sanitizePageText(asString(params.errorText) ?? 'loading failed', 80),
      url: sanitizeUrlForLog(url),
      method: meta?.method ?? 'GET',
    })
  })
}

export const shortTmpRoot = (): string => {
  const defaultTmp = realpathSync(tmpdir())
  if (process.platform !== 'win32' && join(defaultTmp, 'wd-b-XXXXXX', 's').length > 96) {
    try {
      return realpathSync('/tmp')
    } catch {
      return defaultTmp
    }
  }
  return defaultTmp
}

export const removeDirWithRetry = async (
  dir: string,
  {
    attempts = 6,
    delayMs = 60,
    rm = rmSync,
  }: {
    attempts?: number
    delayMs?: number
    rm?: (path: string, options: { recursive: boolean; force: boolean }) => void
  } = {},
): Promise<void> => {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      rm(dir, { recursive: true, force: true })
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code
      if (code !== 'ENOTEMPTY' && code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') {
        return
      }
      if (attempt + 1 < attempts) {
        await new Promise<void>(resolve => {
          setTimeout(resolve, delayMs * (attempt + 1))
        })
      }
    }
  }
}

export const launchCdpBrowser = async ({
  headed = false,
  allowOrigins = [],
  extraOrigins = loadConfiguredAllowedUrlRules().all,
  timeoutMs = 15000,
  chromeBin,
}: LaunchCdpBrowserOptions = {}): Promise<CdpBrowser> => {
  const executable = chromeBin ?? findBrowserBinary()
  if (executable === undefined) {
    throw new Error('No Chromium-family browser found (Chrome, Chromium, Brave, or Edge). Set WORKDESK_CHROME_BIN to a browser executable.')
  }

  const originPolicy = createOriginPolicy(allowOrigins, extraOrigins)
  const profileDir = mkdtempSync(join(shortTmpRoot(), 'wd-c-'))
  let child: ChildProcess | undefined
  let cdp: CdpConnection | undefined
  let closed = false

  const close = async (): Promise<void> => {
    if (closed) return
    closed = true
    if (cdp !== undefined) {
      await cdp.send('Browser.close', {}, undefined, 500).catch(() => {})
      cdp.destroy(new Error('Browser closed.'))
    }
    const activeChild = child
    if (activeChild !== undefined && activeChild.exitCode === null && activeChild.signalCode === null) {
      try {
        activeChild.kill('SIGTERM')
      } catch {
        // Process may already have exited.
      }
      await new Promise<void>(resolve => {
        let done = false
        let killTimer: ReturnType<typeof setTimeout> | undefined
        const finish = (): void => {
          if (done) return
          done = true
          clearTimeout(termTimer)
          if (killTimer !== undefined) clearTimeout(killTimer)
          resolve()
        }
        const termTimer = setTimeout(() => {
          try {
            activeChild.kill('SIGKILL')
          } catch {
            // Ignore exit race.
          }
          killTimer = setTimeout(finish, 300)
          if (typeof killTimer.unref === 'function') killTimer.unref()
        }, 800)
        if (typeof termTimer.unref === 'function') termTimer.unref()
        activeChild.once('exit', finish)
      })
    }
    await removeDirWithRetry(profileDir)
  }

  try {
    child = spawn(executable, buildChromeArgs({ profileDir, headed, originPolicy }), {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'],
    })
    const stderrChunks: string[] = []
    child.stderr?.on('data', (chunk: Buffer | string) => {
      if (stderrChunks.length < 20) stderrChunks.push(chunk.toString('utf8'))
    })
    child.once('error', err => {
      cdp?.destroy(err)
    })
    child.once('exit', () => {
      cdp?.destroy(new Error(`Browser exited early.${stderrChunks.length ? ` ${sanitizePageText(stderrChunks.join(''), 200)}` : ''}`))
    })

    const readPipe = child.stdio[4]
    const writePipe = child.stdio[3]
    if (!readPipe || !('read' in readPipe) || !writePipe || !('write' in writePipe)) {
      throw new Error('Failed to open browser CDP pipes.')
    }
    cdp = createCdpConnection(readPipe, writePipe, { defaultTimeoutMs: timeoutMs })

    const events: BrowserEvents = {
      consoleErrors: [],
      consoleWarnings: [],
      pageErrors: [],
      failedRequests: [],
      blockedRequests: [],
      dialogs: [],
      inflightCount: 0,
    }

    const startupTimeoutMs = Math.max(timeoutMs, 30000)
    const { targetInfos } = await cdp.send<{ targetInfos?: CdpTargetInfo[] }>('Target.getTargets', {}, undefined, startupTimeoutMs)
    const initialPage = (targetInfos ?? []).find(info => info.type === 'page')
    const targetId =
      initialPage?.targetId ??
      (await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' }, undefined, startupTimeoutMs)).targetId
    const allowedTargetIds = new Set<string>([targetId])
    for (const info of targetInfos ?? []) {
      if (info.type === 'page' && info.targetId && info.targetId !== targetId) {
        await cdp.send('Target.closeTarget', { targetId: info.targetId }).catch(() => {})
      }
    }

    const { sessionId } = await cdp.send<{ sessionId: string }>(
      'Target.attachToTarget',
      { targetId, flatten: true },
      undefined,
      startupTimeoutMs,
    )
    await cdp.send('Page.enable', {}, sessionId)
    const mainFrameTree = await cdp
      .send<{ frameTree?: { frame?: { id?: string } } }>('Page.getFrameTree', {}, sessionId, startupTimeoutMs)
      .catch(() => null)
    const mainFrameId = mainFrameTree?.frameTree?.frame?.id ?? targetId

    const iframeSessions = new Map<string, IframeSessionInfo>()
    const pendingSessionInits = new Set<Promise<void>>()
    const frameOrigins = new Map<string, string>()
    const embeddedFrameOrigins = new Set<string>()
    attachSecurityAndLogging({
      cdp,
      originPolicy,
      events,
      allowedTargetIds,
      mainSessionId: sessionId,
      mainFrameId,
      iframeSessions,
      pendingSessionInits,
      frameOrigins,
      embeddedFrameOrigins,
    })

    await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {})
    await cdp.send('Browser.resetPermissions', {}).catch(() => {})
    await cdp.send('Target.setDiscoverTargets', { discover: true }).catch(() => {})
    await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }).catch(() => {})
    await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId).catch(() => {})
    await cdp.send('Page.setInterceptFileChooserDialog', { enabled: true }, sessionId).catch(() => {})
    await cdp.send('DOM.enable', {}, sessionId)
    await cdp.send('Accessibility.enable', {}, sessionId)
    await cdp.send('Network.enable', {}, sessionId)
    await cdp.send('Runtime.enable', {}, sessionId)
    await cdp.send('Log.enable', {}, sessionId)
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sessionId)

    const waitForSessionsReady = async (): Promise<void> => {
      for (let i = 0; i < 5 && pendingSessionInits.size > 0; i += 1) {
        await Promise.allSettled(Array.from(pendingSessionInits))
      }
    }

    const markLogCursor = (): LogCursor => ({
      consoleErrors: events.consoleErrors.length,
      consoleWarnings: events.consoleWarnings.length,
      pageErrors: events.pageErrors.length,
      failedRequests: events.failedRequests.length,
      blockedRequests: events.blockedRequests.length,
      dialogs: events.dialogs.length,
    })

    const logsSince = (cursor: LogCursor): BrowserEventLogs => ({
      consoleErrors: events.consoleErrors.slice(cursor.consoleErrors),
      consoleWarnings: events.consoleWarnings.slice(cursor.consoleWarnings),
      pageErrors: events.pageErrors.slice(cursor.pageErrors),
      failedRequests: events.failedRequests.slice(cursor.failedRequests),
      blockedRequests: events.blockedRequests.slice(cursor.blockedRequests),
      dialogs: events.dialogs.slice(cursor.dialogs),
    })

    const resetEvents = (): void => {
      events.consoleErrors.length = 0
      events.consoleWarnings.length = 0
      events.pageErrors.length = 0
      events.failedRequests.length = 0
      events.blockedRequests.length = 0
      events.dialogs.length = 0
      frameOrigins.clear()
      embeddedFrameOrigins.clear()
    }

    return {
      cdp,
      targetId,
      sessionId,
      chromePid: child.pid,
      originPolicy,
      events,
      iframeSessions,
      waitForSessionsReady,
      resetEvents,
      markLogCursor,
      logsSince,
      close,
    }
  } catch (err) {
    await close()
    throw err
  }
}
