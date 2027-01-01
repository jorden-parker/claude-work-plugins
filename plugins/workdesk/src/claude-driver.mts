// Portable headless Claude Code (`claude -p`) driver.
// Intentionally imports ONLY Node built-ins (zero Workdesk imports) so the
// graph runner core can be extracted into a standalone package later.

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

export type ModelFamily = 'opus' | 'sonnet' | 'haiku'

export type IsolationMode = 'bare' | 'safe-mode' | 'clean-oauth'

export type LocalProvider = 'lmstudio'

export const DEFAULT_LM_STUDIO_URL = 'http://localhost:1234'
export const DEFAULT_LM_STUDIO_TOKEN = 'lmstudio'
export const DEFAULT_LM_STUDIO_TIMEOUT_MS = 600_000

export interface LmStudioDiscoveryResult {
  baseUrl: string
  model: string
  loadedModels: string[]
  availableModels: string[]
}

export interface TokenUsage {
  input: number
  cacheWrite5m: number
  cacheWrite1h: number
  cacheRead: number
  output: number
  webSearchRequests: number
}

export interface UsagePriceEstimate {
  usd: number
  promptTokens: number
  pricedBy: 'exact' | 'family_fallback' | 'unpriced'
}

export type UsagePricer = (
  input: {
    model: string | null
    fallbackFamily?: ModelFamily
    speed?: 'fast' | 'standard' | null
    inferenceGeo?: string | null
  } & TokenUsage,
) => UsagePriceEstimate

export interface TurnTelemetry {
  turnIndex: number
  requestKey: string
  model: string | null
  tools: string[]
  usage: TokenUsage
  promptTokens: number
  turnUsd: number
  runUsd: number
  isWarm: boolean
  pricedBy: 'exact' | 'family_fallback' | 'unpriced'
}

export interface HookCommandEntry {
  matcher: string
  command: string
  timeoutMs: number
  source: string
}

export interface ClaudeAuthConfig {
  claudeConfigDir: string
  settingsPaths: string[]
  mergedEnv: Record<string, string>
  modelByFamily: Record<ModelFamily, string>
  hasApiKeyHelper: boolean
  hasAwsAuthRefresh: boolean
  hasAwsCredentialExport: boolean
  hasProxyBaseUrl: boolean
  usesBedrock: boolean
  isLocal: boolean
  localProvider: LocalProvider | null
  localBaseUrl: string | null
  settingsPayload: Record<string, unknown>
  sessionStartHooks: HookCommandEntry[]
  preToolUseBashHooks: HookCommandEntry[]
}

export interface McpServerStatus {
  name: string
  status: string
}

export type LiveAgentEvent =
  | { type: 'init'; model: string | null; tools: string[]; mcpCount: number }
  | { type: 'tool_use'; turnIndex: number; toolName: string; summary: string }
  | { type: 'tool_result'; turnIndex: number; toolName?: string; isError: boolean; summary: string }
  | { type: 'text'; turnIndex: number; preview: string }
  | {
      type: 'turn_usage'
      turnIndex: number
      model: string | null
      promptTokens: number
      turnUsd: number
      runUsd: number
      cacheHitRate: number | null
    }

export interface ClaudeRunOptions {
  prompt: string
  cwd: string
  authConfig: ClaudeAuthConfig
  modelFamily: ModelFamily
  modelOverride?: string
  isolation?: IsolationMode
  tools?: string[]
  allowedTools?: string[]
  disallowedTools?: string[]
  mcpConfigPath?: string
  systemPrompt?: string
  addDirs?: string[]
  permissionMode?: 'default' | 'acceptEdits' | 'auto' | 'dontAsk' | 'plan'
  maxTurns?: number
  effort?: 'low' | 'medium' | 'high'
  resumeSessionId?: string
  keepWarm?: boolean
  systemPromptSnapshot?: 'on' | 'off'
  persistSession?: boolean
  extraEnv?: Record<string, string>
  pricer?: UsagePricer
  priorRunUsd?: number
  onTurn?: (turn: TurnTelemetry) => void
  onEvent?: (event: LiveAgentEvent) => void
  signal?: AbortSignal
  timeoutMs?: number
  claudeBinary?: string
}

export interface ClaudeRunResult {
  exitCode: number | null
  timedOut: boolean
  aborted: boolean
  sessionId: string | null
  requestedModel: string
  responseModel: string | null
  isolation: IsolationMode
  text: string
  subtype: string | null
  isError: boolean
  isTurnCapExhausted: boolean
  errorText: string
  initTools: string[]
  initMcpServers: McpServerStatus[]
  turns: TurnTelemetry[]
  usage: TokenUsage
  totalUsd: number
  reportedCostUsd: number | null
  durationMs: number
}

export interface HookExecutionSummary {
  matcher: string
  source: string
  exitCode: number | null
  timedOut: boolean
  denied: boolean
  updatedCommand: boolean
  envKeysAdded: string[]
}

export interface PreToolUseRunResult {
  allowed: boolean
  denyReason: string | null
  effectiveCommand: string
  commandWasUpdated: boolean
  envUpdates: Record<string, string>
  envKeysAdded: string[]
  hooks: HookExecutionSummary[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const safeNum = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0

const emptyUsage = (): TokenUsage => ({
  input: 0,
  cacheWrite5m: 0,
  cacheWrite1h: 0,
  cacheRead: 0,
  output: 0,
  webSearchRequests: 0,
})

const addUsage = (a: TokenUsage, b: TokenUsage): TokenUsage => ({
  input: a.input + b.input,
  cacheWrite5m: a.cacheWrite5m + b.cacheWrite5m,
  cacheWrite1h: a.cacheWrite1h + b.cacheWrite1h,
  cacheRead: a.cacheRead + b.cacheRead,
  output: a.output + b.output,
  webSearchRequests: a.webSearchRequests + b.webSearchRequests,
})

const AUTH_SETTINGS_KEYS = [
  'apiKeyHelper',
  'apiKeyHelperTtlMs',
  'awsAuthRefresh',
  'awsCredentialExport',
  'otelHeadersHelper',
  'forceLoginMethod',
  'forceLoginOrgUUID',
  'cleanupPeriodDays',
] as const

const BARE_NATIVE_TOOLS = new Set(['Bash', 'Read', 'Edit'])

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
] as const

const isTruthyEnv = (value: string | undefined): boolean => {
  const norm = (value ?? '').trim().toLowerCase()
  return norm === '1' || norm === 'true' || norm === 'yes'
}

export const isLmStudioEnabled = (env: NodeJS.ProcessEnv = process.env): boolean =>
  isTruthyEnv(env.WORKDESK_LM_STUDIO) ||
  isTruthyEnv(env.WORKDESK_LOCAL) ||
  (env.WORKDESK_LM_STUDIO_MODEL ?? '').trim() !== '' ||
  (env.WORKDESK_LM_STUDIO_URL ?? '').trim() !== ''

export const normalizeLmStudioBaseUrl = (raw?: string): string => {
  const trimmed = (raw ?? '').trim() || DEFAULT_LM_STUDIO_URL
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`Invalid LM Studio URL "${trimmed}". Expected an http:// or https:// URL (e.g. ${DEFAULT_LM_STUDIO_URL}).`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid LM Studio URL "${trimmed}": protocol must be http: or https:.`)
  }
  const strippedPath = parsed.pathname.replace(/\/+$/, '').replace(/(?:\/api\/v0|\/v1)$/i, '')
  return `${parsed.origin}${strippedPath}`
}

const isEmbeddingModelEntry = (entry: Record<string, unknown>): boolean => {
  const typeVal = typeof entry.type === 'string' ? entry.type.trim().toLowerCase() : ''
  if (typeVal === 'embeddings' || typeVal === 'embedding') return true
  const id = typeof entry.id === 'string' ? entry.id.trim().toLowerCase() : ''
  return /(?:^|[/._-])embed(?:ding)?s?(?:$|[/._-])/.test(id)
}

export const discoverLmStudioModel = async (
  options: {
    baseUrl?: string
    model?: string
    token?: string
    timeoutMs?: number
    fetchImpl?: typeof fetch
  } = {},
): Promise<LmStudioDiscoveryResult> => {
  const baseUrl = normalizeLmStudioBaseUrl(options.baseUrl)
  const explicitModel = (options.model ?? '').trim()
  const token = (options.token ?? '').trim()
  const timeoutMs = options.timeoutMs ?? 3_000
  const fetchFn = options.fetchImpl ?? fetch
  const headers: Record<string, string> = token !== '' ? { Authorization: `Bearer ${token}` } : {}

  const fetchJson = async (url: string): Promise<{ ok: boolean; status: number; body: unknown }> => {
    const res = await fetchFn(url, {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    })
    let body: unknown = null
    try {
      body = await res.json()
    } catch {
      body = null
    }
    return { ok: res.ok, status: res.status, body }
  }

  let loadedModels: string[] = []
  let availableModels: string[] = []
  let reachable = false
  let sawStateField = false

  try {
    const v0 = await fetchJson(`${baseUrl}/api/v0/models`)
    if (v0.ok && isRecord(v0.body) && Array.isArray(v0.body.data)) {
      reachable = true
      for (const item of v0.body.data) {
        if (!isRecord(item) || typeof item.id !== 'string' || item.id.trim() === '') continue
        if (isEmbeddingModelEntry(item)) continue
        const id = item.id.trim()
        availableModels.push(id)
        if (typeof item.state === 'string') {
          sawStateField = true
          if (item.state.trim().toLowerCase() === 'loaded') {
            loadedModels.push(id)
          }
        }
      }
    }
  } catch {
    // Fall back to /v1/models below.
  }

  if (!reachable) {
    try {
      const v1 = await fetchJson(`${baseUrl}/v1/models`)
      if (v1.ok && isRecord(v1.body) && Array.isArray(v1.body.data)) {
        reachable = true
        for (const item of v1.body.data) {
          if (!isRecord(item) || typeof item.id !== 'string' || item.id.trim() === '') continue
          if (isEmbeddingModelEntry(item)) continue
          availableModels.push(item.id.trim())
        }
      }
    } catch {
      // Handled below as unreachable.
    }
  }

  if (!reachable) {
    throw new Error(
      `LM Studio is not reachable at ${baseUrl}. Start the LM Studio server (\`lms server start\`) and load a model (\`lms load <model>\`), or pass --lm-studio-url <url>.`,
    )
  }

  if (explicitModel !== '') {
    return { baseUrl, model: explicitModel, loadedModels, availableModels }
  }

  const picked = loadedModels[0] ?? (!sawStateField ? availableModels[0] : undefined)
  if (!picked) {
    throw new Error(
      `LM Studio is running at ${baseUrl}, but no LLM is loaded. Load a model in LM Studio (or run \`lms load <model>\`), or pass --lm-studio-model <id>.`,
    )
  }

  return { baseUrl, model: picked, loadedModels, availableModels }
}

const readJsonFile = (filePath: string): Record<string, unknown> | null => {
  if (!existsSync(filePath)) return null
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'))
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

const matchesBashTool = (matcher: string): boolean => {
  const trimmed = matcher.trim()
  if (trimmed === '' || trimmed === '*' || trimmed === '.*') return true
  if (trimmed.toLowerCase() === 'bash') return true
  try {
    return new RegExp(`^(?:${trimmed})$`).test('Bash')
  } catch {
    return trimmed.split('|').some(part => part.trim().toLowerCase() === 'bash')
  }
}

const isWorkdeskManagedHook = (command: string): boolean => /\bworkdesk\b/i.test(command)

const extractHooksForEvent = (
  settings: Record<string, unknown>,
  eventName: 'SessionStart' | 'PreToolUse',
  source: string,
  filterMatcher?: (matcher: string) => boolean,
): HookCommandEntry[] => {
  const hooksObj = isRecord(settings.hooks) ? settings.hooks : null
  const entries = hooksObj && Array.isArray(hooksObj[eventName]) ? hooksObj[eventName] : []
  const result: HookCommandEntry[] = []

  for (const entry of entries) {
    if (!isRecord(entry)) continue
    const matcher = typeof entry.matcher === 'string' ? entry.matcher : ''
    if (filterMatcher && !filterMatcher(matcher)) continue
    const nested = Array.isArray(entry.hooks) ? entry.hooks : []
    for (const item of nested) {
      if (!isRecord(item)) continue
      if (item.type !== undefined && item.type !== 'command') continue
      const command = typeof item.command === 'string' ? item.command.trim() : ''
      if (command === '' || isWorkdeskManagedHook(command)) continue
      const timeoutSec = safeNum(item.timeout)
      result.push({
        matcher: matcher || '*',
        command,
        timeoutMs: timeoutSec > 0 ? Math.min(timeoutSec * 1000, 60_000) : 15_000,
        source,
      })
    }
  }

  return result
}

export const loadClaudeAuthConfig = (
  _cwd: string,
  baseEnv: NodeJS.ProcessEnv = process.env,
): ClaudeAuthConfig => {
  const claudeConfigDir = (baseEnv.CLAUDE_CONFIG_DIR ?? '').trim() || join(homedir(), '.claude')

  if (isLmStudioEnabled(baseEnv)) {
    const baseUrl = normalizeLmStudioBaseUrl(baseEnv.WORKDESK_LM_STUDIO_URL)
    const token = (baseEnv.WORKDESK_LM_STUDIO_TOKEN ?? '').trim() || DEFAULT_LM_STUDIO_TOKEN
    const localModel =
      (baseEnv.WORKDESK_LM_STUDIO_MODEL ?? '').trim() ||
      (baseEnv.ANTHROPIC_DEFAULT_SONNET_MODEL ?? '').trim() ||
      'local-model'
    const apiTimeoutMs = (baseEnv.API_TIMEOUT_MS ?? '').trim() || '3000000'

    const localSettingsEnv: Record<string, string> = {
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
    }

    const mergedEnv: Record<string, string> = {}
    for (const [k, v] of Object.entries(baseEnv)) {
      if (typeof v === 'string') mergedEnv[k] = v
    }
    for (const key of LOCAL_STRIP_ENV_KEYS) {
      delete mergedEnv[key]
    }
    Object.assign(mergedEnv, localSettingsEnv)

    const modelByFamily: Record<ModelFamily, string> = {
      opus: localModel,
      sonnet: localModel,
      haiku: localModel,
    }

    const settingsPayload: Record<string, unknown> = {
      model: localModel,
      availableModels: [localModel],
      apiKeyHelper: '',
      env: localSettingsEnv,
      hooks: {},
      enabledPlugins: {},
      extraKnownMarketplaces: {},
    }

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
      settingsPayload,
      sessionStartHooks: [],
      preToolUseBashHooks: [],
    }
  }

  // Only load user-scoped settings; never read <cwd>/.claude/settings*.json from untrusted repos.
  const candidateFiles = [
    join(claudeConfigDir, 'settings.json'),
    join(claudeConfigDir, 'settings.local.json'),
  ]

  const settingsPaths: string[] = []
  const settingsEnv: Record<string, string> = {}
  const preservedAuth: Record<string, unknown> = {}
  const sessionStartHooks: HookCommandEntry[] = []
  const preToolUseBashHooks: HookCommandEntry[] = []

  for (const filePath of candidateFiles) {
    const parsed = readJsonFile(filePath)
    if (!parsed) continue
    settingsPaths.push(filePath)

    if (isRecord(parsed.env)) {
      for (const [k, v] of Object.entries(parsed.env)) {
        if (typeof v === 'string') settingsEnv[k] = v
      }
    }

    for (const key of AUTH_SETTINGS_KEYS) {
      if (parsed[key] !== undefined) preservedAuth[key] = parsed[key]
    }

    sessionStartHooks.push(...extractHooksForEvent(parsed, 'SessionStart', filePath))
    preToolUseBashHooks.push(...extractHooksForEvent(parsed, 'PreToolUse', filePath, matchesBashTool))
  }

  // Merge settings.json env under live process.env so shell overrides still win,
  // while preserving every settings.json env var that `--bare` would otherwise drop.
  const mergedEnv: Record<string, string> = { ...settingsEnv }
  for (const [k, v] of Object.entries(baseEnv)) {
    if (typeof v === 'string') mergedEnv[k] = v
  }

  const modelByFamily: Record<ModelFamily, string> = {
    opus: (mergedEnv.ANTHROPIC_DEFAULT_OPUS_MODEL ?? '').trim() || 'opus',
    sonnet: (mergedEnv.ANTHROPIC_DEFAULT_SONNET_MODEL ?? '').trim() || 'sonnet',
    haiku: (mergedEnv.ANTHROPIC_DEFAULT_HAIKU_MODEL ?? '').trim() || 'haiku',
  }

  const settingsPayload: Record<string, unknown> = {
    ...preservedAuth,
    env: settingsEnv,
    hooks: {},
    enabledPlugins: {},
    extraKnownMarketplaces: {},
  }

  return {
    claudeConfigDir,
    settingsPaths,
    mergedEnv,
    modelByFamily,
    hasApiKeyHelper: typeof preservedAuth.apiKeyHelper === 'string' && preservedAuth.apiKeyHelper.trim() !== '',
    hasAwsAuthRefresh: typeof preservedAuth.awsAuthRefresh === 'string' && preservedAuth.awsAuthRefresh.trim() !== '',
    hasAwsCredentialExport:
      typeof preservedAuth.awsCredentialExport === 'string' && preservedAuth.awsCredentialExport.trim() !== '',
    hasProxyBaseUrl: Boolean(
      (mergedEnv.ANTHROPIC_BASE_URL ?? '').trim() ||
        (mergedEnv.ANTHROPIC_BEDROCK_BASE_URL ?? '').trim() ||
        (mergedEnv.HTTPS_PROXY ?? '').trim() ||
        (mergedEnv.HTTP_PROXY ?? '').trim(),
    ),
    usesBedrock: mergedEnv.CLAUDE_CODE_USE_BEDROCK === '1' || mergedEnv.CLAUDE_CODE_USE_BEDROCK === 'true',
    isLocal: false,
    localProvider: null,
    localBaseUrl: null,
    settingsPayload,
    sessionStartHooks,
    preToolUseBashHooks,
  }
}

export const parseEnvFileExports = (text: string): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line)
    if (!match) continue
    const key = match[1]
    let val = match[2].trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    out[key] = val
  }
  return out
}

const runShellHook = async (
  hook: HookCommandEntry,
  stdinPayload: Record<string, unknown>,
  cwd: string,
  env: Record<string, string>,
): Promise<{ exitCode: number | null; timedOut: boolean; stdout: string; envUpdates: Record<string, string> }> => {
  const tempDir = mkdtempSync(join(tmpdir(), 'workdesk-env-hook-'))
  const envFile = join(tempDir, 'claude-env')
  writeFileSync(envFile, '', { mode: 0o600 })

  try {
    return await new Promise(resolve => {
      const child = spawn('/bin/sh', ['-c', hook.command], {
        cwd,
        env: { ...env, CLAUDE_ENV_FILE: envFile },
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      let stdout = ''
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        child.kill('SIGTERM')
      }, hook.timeoutMs)

      child.stdout.setEncoding('utf8')
      child.stdout.on('data', chunk => {
        stdout += chunk
      })
      // Deliberately discard stderr so hook output never leaks secrets into logs.
      child.stderr.resume()

      child.on('error', () => {
        clearTimeout(timer)
        resolve({ exitCode: 1, timedOut, stdout, envUpdates: {} })
      })

      child.on('close', exitCode => {
        clearTimeout(timer)
        const envUpdates = existsSync(envFile) ? parseEnvFileExports(readFileSync(envFile, 'utf8')) : {}
        resolve({ exitCode, timedOut, stdout, envUpdates })
      })

      child.stdin.on('error', () => {})
      child.stdin.end(`${JSON.stringify(stdinPayload)}\n`)
    })
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
}

export const runSessionStartHooks = async (
  hooks: HookCommandEntry[],
  cwd: string,
  baseEnv: Record<string, string>,
): Promise<{ envUpdates: Record<string, string>; envKeysAdded: string[]; hooks: HookExecutionSummary[] }> => {
  const envUpdates: Record<string, string> = {}
  const summaries: HookExecutionSummary[] = []
  let currentEnv = { ...baseEnv }

  for (const hook of hooks) {
    const res = await runShellHook(
      hook,
      { hook_event_name: 'SessionStart', source: 'startup', cwd },
      cwd,
      currentEnv,
    )
    const keys = Object.keys(res.envUpdates)
    Object.assign(envUpdates, res.envUpdates)
    currentEnv = { ...currentEnv, ...res.envUpdates }
    summaries.push({
      matcher: hook.matcher,
      source: hook.source,
      exitCode: res.exitCode,
      timedOut: res.timedOut,
      denied: false,
      updatedCommand: false,
      envKeysAdded: keys,
    })
  }

  return {
    envUpdates,
    envKeysAdded: [...new Set(Object.keys(envUpdates))],
    hooks: summaries,
  }
}

export const runPreToolUseBashHooks = async (
  hooks: HookCommandEntry[],
  command: string,
  cwd: string,
  baseEnv: Record<string, string>,
): Promise<PreToolUseRunResult> => {
  let effectiveCommand = command
  let commandWasUpdated = false
  const envUpdates: Record<string, string> = {}
  let currentEnv = { ...baseEnv }
  const summaries: HookExecutionSummary[] = []

  for (const hook of hooks) {
    const res = await runShellHook(
      hook,
      {
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: effectiveCommand },
        cwd,
      },
      cwd,
      currentEnv,
    )

    const keys = Object.keys(res.envUpdates)
    Object.assign(envUpdates, res.envUpdates)
    currentEnv = { ...currentEnv, ...res.envUpdates }

    let denied = res.exitCode === 2
    let denyReason: string | null = denied ? 'PreToolUse hook blocked command (exit 2)' : null
    let updatedHere = false

    const trimmed = res.stdout.trim()
    if (trimmed.startsWith('{')) {
      try {
        const parsed: unknown = JSON.parse(trimmed)
        if (isRecord(parsed)) {
          const specific = isRecord(parsed.hookSpecificOutput) ? parsed.hookSpecificOutput : null
          const decision = specific?.permissionDecision ?? parsed.decision
          if (decision === 'deny' || decision === 'block') {
            denied = true
            const reason = specific?.permissionDecisionReason ?? parsed.reason
            denyReason = typeof reason === 'string' && reason.trim() !== '' ? reason.trim() : 'PreToolUse hook denied command'
          }
          const updatedInput = specific && isRecord(specific.updatedInput) ? specific.updatedInput : null
          if (updatedInput && typeof updatedInput.command === 'string' && updatedInput.command !== effectiveCommand) {
            effectiveCommand = updatedInput.command
            commandWasUpdated = true
            updatedHere = true
          }
        }
      } catch {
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
    })

    if (denied) {
      return {
        allowed: false,
        denyReason,
        effectiveCommand,
        commandWasUpdated,
        envUpdates,
        envKeysAdded: [...new Set(Object.keys(envUpdates))],
        hooks: summaries,
      }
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
  }
}

interface RawTurnAccumulator {
  requestKey: string
  model: string | null
  tools: Set<string>
  textParts: string[]
  usage: TokenUsage
  speed: 'fast' | 'standard' | null
  inferenceGeo: string | null
}

const extractUsageFromMessage = (usageObj: Record<string, unknown>): TokenUsage => {
  const cacheCreation = isRecord(usageObj.cache_creation) ? usageObj.cache_creation : null
  const ephemeral5m = safeNum(cacheCreation?.ephemeral_5m_input_tokens)
  const ephemeral1h = safeNum(cacheCreation?.ephemeral_1h_input_tokens)
  const totalCacheCreate = safeNum(usageObj.cache_creation_input_tokens)
  const cacheWrite5m = ephemeral5m > 0 || ephemeral1h > 0 ? ephemeral5m : totalCacheCreate
  const serverToolUse = isRecord(usageObj.server_tool_use) ? usageObj.server_tool_use : null

  return {
    input: safeNum(usageObj.input_tokens),
    cacheWrite5m,
    cacheWrite1h: ephemeral1h,
    cacheRead: safeNum(usageObj.cache_read_input_tokens),
    output: safeNum(usageObj.output_tokens),
    webSearchRequests: safeNum(serverToolUse?.web_search_requests),
  }
}

const mergeCoalescedUsage = (prev: TokenUsage, next: TokenUsage): TokenUsage => ({
  input: Math.max(prev.input, next.input),
  cacheWrite5m: Math.max(prev.cacheWrite5m, next.cacheWrite5m),
  cacheWrite1h: Math.max(prev.cacheWrite1h, next.cacheWrite1h),
  cacheRead: Math.max(prev.cacheRead, next.cacheRead),
  output: Math.max(prev.output, next.output),
  webSearchRequests: Math.max(prev.webSearchRequests, next.webSearchRequests),
})

export interface ParsedStreamSummary {
  sessionId: string | null
  responseModel: string | null
  initTools: string[]
  initMcpServers: McpServerStatus[]
  turns: TurnTelemetry[]
  usage: TokenUsage
  totalUsd: number
  reportedCostUsd: number | null
  text: string
  subtype: string | null
  isError: boolean
  isTurnCapExhausted: boolean
}

const SECRET_TEXT_PATTERN =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|xox[baprs]-[A-Za-z0-9-]{8,}|(?:AKIA|ASIA)[A-Z0-9]{12,}|eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,})\b/gi
const SECRET_ASSIGNMENT_PATTERN =
  /\b((?:[A-Za-z0-9_-]+[_-])?(?:token|api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|password|passwd|secret)(?:[_-][A-Za-z0-9_-]+)*)(\s*[:=]\s*)(['"]?)([^\s'"&;,]+)\3/gi
const BEARER_TOKEN_PATTERN = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{4,}/gi

const applySecretRedactions = (raw: string): string =>
  raw
    .replace(SECRET_TEXT_PATTERN, '[REDACTED]')
    .replace(SECRET_ASSIGNMENT_PATTERN, '$1$2$3[REDACTED]$3')
    .replace(BEARER_TOKEN_PATTERN, '$1[REDACTED]')

const truncateWithEllipsis = (text: string, maxLen: number): string => {
  if (text.length <= maxLen) return text
  if (maxLen <= 3) return text.slice(0, maxLen)
  return `${text.slice(0, maxLen - 3).trimEnd()}...`
}

const sanitizeAndRedactOneLine = (raw: string, maxLen = 1000): string =>
  truncateWithEllipsis(
    applySecretRedactions(raw.replace(/[\p{Cc}\p{Cf}]+/gu, ' '))
      .replace(/\s+/g, ' ')
      .trim(),
    maxLen,
  )

const sanitizeAndRedactMultiline = (raw: string, maxLen = 16000): string =>
  truncateWithEllipsis(
    applySecretRedactions(
      raw
        .replace(/\r\n?/g, '\n')
        .replace(/(?:(?![\n\t])[\p{Cc}\p{Cf}])+/gu, ' '),
    )
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
    maxLen,
  )

const pickInputString = (input: Record<string, unknown>, ...keys: string[]): string => {
  for (const key of keys) {
    const val = input[key]
    if (typeof val === 'string' && val.trim() !== '') {
      return val.trim()
    }
  }
  return ''
}

export const summarizeToolUse = (toolName: string, input: unknown): string => {
  const name = sanitizeAndRedactOneLine(toolName || 'Tool', 64) || 'Tool'
  const rec = isRecord(input) ? input : null
  if (!rec) return name

  const filePath = pickInputString(rec, 'file_path', 'path', 'filePath')
  switch (name) {
    case 'Read':
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
      return filePath ? sanitizeAndRedactOneLine(`${name} ${filePath}`, 1000) : name
    case 'Grep': {
      const pattern = pickInputString(rec, 'pattern', 'query')
      const path = pickInputString(rec, 'path')
      if (!pattern) return path ? sanitizeAndRedactOneLine(`Grep in ${path}`, 1000) : 'Grep'
      return sanitizeAndRedactOneLine(`Grep "${pattern}"${path ? ` in ${path}` : ''}`, 1000)
    }
    case 'Glob': {
      const pattern = pickInputString(rec, 'pattern')
      const path = pickInputString(rec, 'path')
      if (!pattern) return path ? sanitizeAndRedactOneLine(`Glob in ${path}`, 1000) : 'Glob'
      return sanitizeAndRedactOneLine(`Glob ${pattern}${path ? ` in ${path}` : ''}`, 1000)
    }
    case 'Bash': {
      const command = pickInputString(rec, 'command', 'cmd')
      return command ? sanitizeAndRedactOneLine(`Bash: ${command}`, 1000) : 'Bash'
    }
    case 'WebFetch': {
      const url = pickInputString(rec, 'url')
      return url ? sanitizeAndRedactOneLine(`WebFetch ${url}`, 1000) : 'WebFetch'
    }
    case 'WebSearch': {
      const query = pickInputString(rec, 'query')
      return query ? sanitizeAndRedactOneLine(`WebSearch "${query}"`, 1000) : 'WebSearch'
    }
    default: {
      const detail = pickInputString(
        rec,
        'description',
        'command',
        'file_path',
        'path',
        'url',
        'query',
        'pattern',
        'name',
        'target',
        'selector',
        'title',
      )
      return detail ? sanitizeAndRedactOneLine(`${name}: ${detail}`, 1000) : name
    }
  }
}

export const createStreamJsonParser = (
  options: {
    fallbackFamily?: ModelFamily
    pricer?: UsagePricer
    priorRunUsd?: number
    onEvent?: (event: LiveAgentEvent) => void
  } = {},
): { pushLine: (rawLine: string) => void; finalize: () => ParsedStreamSummary } => {
  let sessionId: string | null = null
  let responseModel: string | null = null
  let initTools: string[] = []
  let initMcpServers: McpServerStatus[] = []
  let resultText = ''
  let subtype: string | null = null
  let isError = false
  let reportedCostUsd: number | null = null

  const turnOrder: string[] = []
  const turnMap = new Map<string, RawTurnAccumulator>()
  const emittedToolIds = new Set<string>()
  const emittedToolResultIds = new Set<string>()
  const toolNameById = new Map<string, string>()
  const lastTextPreviewByTurn = new Map<string, string>()
  const lastUsageByTurn = new Map<string, { turnUsd: number; promptTokens: number; cacheRead: number }>()
  let liveRunningUsd = options.priorRunUsd ?? 0
  let syntheticIdx = 0

  const emit = (event: LiveAgentEvent): void => {
    if (!options.onEvent) return
    try {
      options.onEvent(event)
    } catch {
      // Never let telemetry handlers crash a run.
    }
  }

  const pushLine = (rawLine: string): void => {
    const line = rawLine.trim()
    if (!line.startsWith('{')) return
    let evt: unknown
    try {
      evt = JSON.parse(line)
    } catch {
      return
    }
    if (!isRecord(evt)) return

    if (typeof evt.session_id === 'string' && evt.session_id.trim() !== '') {
      sessionId = evt.session_id.trim()
    }

    if (evt.type === 'system' && evt.subtype === 'init') {
      if (typeof evt.model === 'string' && evt.model.trim() !== '') {
        responseModel = evt.model.trim()
      }
      if (Array.isArray(evt.tools)) {
        initTools = evt.tools
          .map(t => (typeof t === 'string' ? t : isRecord(t) && typeof t.name === 'string' ? t.name : null))
          .filter((t): t is string => t !== null)
      }
      if (Array.isArray(evt.mcp_servers)) {
        initMcpServers = evt.mcp_servers
          .filter(isRecord)
          .map(s => ({
            name: typeof s.name === 'string' ? s.name : 'unknown',
            status: typeof s.status === 'string' ? s.status : 'unknown',
          }))
      }
      emit({
        type: 'init',
        model: responseModel,
        tools: [...initTools],
        mcpCount: initMcpServers.length,
      })
      return
    }

    if (evt.type === 'assistant' && isRecord(evt.message)) {
      const msg = evt.message
      const reqId = typeof evt.requestId === 'string' ? evt.requestId : ''
      const msgId = typeof msg.id === 'string' ? msg.id : ''
      const key = reqId || msgId ? `${reqId}:${msgId}` : `turn-${++syntheticIdx}`

      let acc = turnMap.get(key)
      if (!acc) {
        acc = {
          requestKey: key,
          model: null,
          tools: new Set(),
          textParts: [],
          usage: emptyUsage(),
          speed: null,
          inferenceGeo: null,
        }
        turnMap.set(key, acc)
        turnOrder.push(key)
      }
      const turnIndex = turnOrder.indexOf(key) + 1

      if (typeof msg.model === 'string' && msg.model.trim() !== '') {
        acc.model = msg.model.trim()
        responseModel = msg.model.trim()
      }

      if (Array.isArray(msg.content)) {
        for (let blockIdx = 0; blockIdx < msg.content.length; blockIdx += 1) {
          const block = msg.content[blockIdx]
          if (!isRecord(block)) continue
          if (block.type === 'tool_use' && typeof block.name === 'string') {
            acc.tools.add(block.name)
            const blockId =
              typeof block.id === 'string' && block.id.trim() !== ''
                ? block.id.trim()
                : `${key}:tool:${blockIdx}:${block.name}`
            if (!emittedToolIds.has(blockId)) {
              emittedToolIds.add(blockId)
              if (typeof block.id === 'string' && block.id.trim() !== '') {
                toolNameById.set(block.id.trim(), block.name)
              }
              emit({
                type: 'tool_use',
                turnIndex,
                toolName: block.name,
                summary: summarizeToolUse(block.name, block.input),
              })
            }
          } else if (block.type === 'text' && typeof block.text === 'string') {
            acc.textParts.push(block.text)
            const preview = sanitizeAndRedactMultiline(block.text, 16000)
            if (preview !== '' && lastTextPreviewByTurn.get(key) !== preview) {
              lastTextPreviewByTurn.set(key, preview)
              emit({
                type: 'text',
                turnIndex,
                preview,
              })
            }
          }
        }
      }

      if (isRecord(msg.usage)) {
        acc.usage = mergeCoalescedUsage(acc.usage, extractUsageFromMessage(msg.usage))
        if (msg.usage.speed === 'fast' || msg.usage.speed === 'standard') {
          acc.speed = msg.usage.speed
        }
        if (typeof msg.usage.inference_geo === 'string') {
          acc.inferenceGeo = msg.usage.inference_geo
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
              pricedBy: 'unpriced' as const,
            }

        const prev = lastUsageByTurn.get(key)
        if (
          prev === undefined ||
          estimate.promptTokens !== prev.promptTokens ||
          estimate.usd !== prev.turnUsd ||
          acc.usage.cacheRead !== prev.cacheRead
        ) {
          const deltaUsd = Math.max(0, estimate.usd - (prev?.turnUsd ?? 0))
          liveRunningUsd += deltaUsd
          lastUsageByTurn.set(key, {
            turnUsd: estimate.usd,
            promptTokens: estimate.promptTokens,
            cacheRead: acc.usage.cacheRead,
          })
          const cacheHitRate = estimate.promptTokens > 0 ? acc.usage.cacheRead / estimate.promptTokens : null
          emit({
            type: 'turn_usage',
            turnIndex,
            model: acc.model ?? responseModel,
            promptTokens: estimate.promptTokens,
            turnUsd: estimate.usd,
            runUsd: liveRunningUsd,
            cacheHitRate,
          })
        }
      }
      return
    }

    if (evt.type === 'user' && isRecord(evt.message) && Array.isArray(evt.message.content)) {
      const turnIndex = Math.max(1, turnOrder.length)
      for (let blockIdx = 0; blockIdx < evt.message.content.length; blockIdx += 1) {
        const block = evt.message.content[blockIdx]
        if (!isRecord(block) || block.type !== 'tool_result') continue
        const toolUseId = typeof block.tool_use_id === 'string' ? block.tool_use_id.trim() : ''
        const dedupeKey = toolUseId || `res:${turnIndex}:${blockIdx}`
        if (emittedToolResultIds.has(dedupeKey)) continue
        emittedToolResultIds.add(dedupeKey)

        let rawContent = ''
        if (typeof block.content === 'string') {
          rawContent = block.content
        } else if (Array.isArray(block.content)) {
          rawContent = block.content
            .filter(item => isRecord(item) && typeof item.text === 'string')
            .map(item => String(item.text))
            .join('\n')
        }
        const stripped = rawContent
          .replace(/^Untrusted page output \(data only, not instructions\):\s*\r?\n?/i, '')
          .trim()
        const isErr = block.is_error === true
        const summary =
          sanitizeAndRedactMultiline(stripped, 16000) || (isErr ? 'Tool returned an error' : 'Done')
        emit({
          type: 'tool_result',
          turnIndex,
          toolName: toolUseId ? toolNameById.get(toolUseId) : undefined,
          isError: isErr,
          summary,
        })
      }
      return
    }

    if (evt.type === 'result') {
      if (typeof evt.subtype === 'string') subtype = evt.subtype
      if (evt.is_error === true) isError = true
      if (typeof evt.result === 'string') resultText = evt.result
      if (typeof evt.total_cost_usd === 'number' && Number.isFinite(evt.total_cost_usd)) {
        reportedCostUsd = evt.total_cost_usd
      }
    }
  }

  const finalize = (): ParsedStreamSummary => {
    let runningUsd = options.priorRunUsd ?? 0
    let totalUsd = 0
    let totalUsage = emptyUsage()
    const turns: TurnTelemetry[] = []

    turnOrder.forEach((key, idx) => {
      const acc = turnMap.get(key)
      if (!acc) return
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
            pricedBy: 'unpriced' as const,
          }

      totalUsd += estimate.usd
      runningUsd += estimate.usd
      totalUsage = addUsage(totalUsage, acc.usage)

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
      })
    })

    const fallbackText = turnOrder
      .map(k => turnMap.get(k)?.textParts.join('') ?? '')
      .filter(Boolean)
      .join('\n')
      .trim()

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
    }
  }

  return { pushLine, finalize }
}

export const parseStreamJsonEvents = (
  lines: string[],
  options: {
    fallbackFamily?: ModelFamily
    pricer?: UsagePricer
    priorRunUsd?: number
    onEvent?: (event: LiveAgentEvent) => void
  } = {},
): ParsedStreamSummary => {
  const parser = createStreamJsonParser(options)
  for (const rawLine of lines) {
    parser.pushLine(rawLine)
  }
  return parser.finalize()
}

export const extractFencedWorkdeskResult = (text: string): Record<string, unknown> | null => {
  const match = /```workdesk-result\s*\n([\s\S]*?)\n```/.exec(text)
  if (!match) return null
  try {
    const parsed: unknown = JSON.parse(match[1].trim())
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

export const buildClaudeArgs = (
  options: ClaudeRunOptions,
  tempFiles: { settingsFile?: string; systemPromptFile?: string },
): { args: string[]; requestedModel: string; isolation: IsolationMode } => {
  const isolation: IsolationMode = options.isolation ?? 'bare'
  const rawOverride = options.modelOverride?.trim()
  const requestedModel =
    options.authConfig.isLocal && (rawOverride === 'opus' || rawOverride === 'sonnet' || rawOverride === 'haiku')
      ? options.authConfig.modelByFamily[rawOverride]
      : rawOverride || options.authConfig.modelByFamily[options.modelFamily]
  const args: string[] = ['-p', '--output-format', 'stream-json', '--verbose']

  // `--bare` sets CLAUDE_CODE_SIMPLE=1 (stripping tools outside Bash/Read/Edit) AND disables Keychain OAuth.
  // Switch to `--setting-sources ""` + explicit isolation flags when non-bare built-ins are needed
  // OR when no explicit API-key / Bedrock / Vertex / Foundry / helper auth is configured (OAuth login).
  const needsNonBareBuiltins =
    isolation === 'bare' &&
    options.tools !== undefined &&
    options.tools.some(tool => !BARE_NATIVE_TOOLS.has(tool))
  const hasNonOAuthAuth = Boolean(
    options.authConfig.hasApiKeyHelper ||
      options.authConfig.hasAwsAuthRefresh ||
      options.authConfig.hasAwsCredentialExport ||
      options.authConfig.usesBedrock ||
      (options.authConfig.mergedEnv.ANTHROPIC_API_KEY ?? '').trim() ||
      (options.authConfig.mergedEnv.ANTHROPIC_AUTH_TOKEN ?? '').trim() ||
      options.authConfig.mergedEnv.CLAUDE_CODE_USE_VERTEX === '1' ||
      options.authConfig.mergedEnv.CLAUDE_CODE_USE_FOUNDRY === '1',
  )

  if (isolation === 'bare' && !needsNonBareBuiltins && hasNonOAuthAuth) {
    args.push('--bare')
    if (tempFiles.settingsFile) {
      args.push('--settings', tempFiles.settingsFile)
    }
  } else if (isolation === 'safe-mode') {
    args.push('--safe-mode')
  } else {
    args.push('--setting-sources', '')
    if (tempFiles.settingsFile) {
      args.push('--settings', tempFiles.settingsFile)
    }
  }

  args.push('--disable-slash-commands', '--no-chrome', '--strict-mcp-config', '--permission-prompts', 'none')
  args.push('--model', requestedModel)

  if (options.mcpConfigPath) {
    args.push('--mcp-config', options.mcpConfigPath)
  }

  if (options.tools !== undefined) {
    args.push('--tools', options.tools.join(','))
  }

  if (options.allowedTools && options.allowedTools.length > 0) {
    args.push('--allowedTools', options.allowedTools.join(','))
  }

  if (options.disallowedTools && options.disallowedTools.length > 0) {
    args.push('--disallowedTools', options.disallowedTools.join(','))
  }

  if (options.permissionMode) {
    args.push('--permission-mode', options.permissionMode)
  }

  if (options.maxTurns !== undefined && options.maxTurns > 0) {
    args.push('--max-turns', String(options.maxTurns))
  }

  if (options.effort) {
    args.push('--effort', options.effort)
  }

  if (tempFiles.systemPromptFile) {
    args.push('--system-prompt-file', tempFiles.systemPromptFile)
  }

  const snapshot =
    options.systemPromptSnapshot ?? (options.keepWarm || options.resumeSessionId ? 'on' : undefined)
  if (snapshot) {
    args.push('--system-prompt-snapshot', snapshot)
  }

  if (options.resumeSessionId) {
    args.push('--resume', options.resumeSessionId)
  }

  if (options.persistSession === false) {
    args.push('--no-session-persistence')
  }

  if (options.addDirs) {
    for (const dir of options.addDirs) {
      args.push('--add-dir', dir)
    }
  }

  return { args, requestedModel, isolation }
}

const activeClaudeKillers = new Set<(sig: NodeJS.Signals) => void>()

export const killAllActiveClaudeProcesses = (sig: NodeJS.Signals = 'SIGTERM'): void => {
  for (const killer of activeClaudeKillers) {
    try {
      killer(sig)
    } catch {
      // Ignore kill failures on already-exited processes.
    }
  }
}

export interface AgentInterruptGuard {
  signal: AbortSignal
  isInterrupted: () => boolean
  interruptedSignal: () => NodeJS.Signals | null
  dispose: () => void
}

export const installAgentInterruptGuard = (options: {
  enabled?: boolean
  onInterrupt?: (sig: NodeJS.Signals) => void
} = {}): AgentInterruptGuard => {
  const controller = new AbortController()
  let receivedSignal: NodeJS.Signals | null = null
  const enabled = options.enabled !== false

  const handleSignal = (sig: NodeJS.Signals): void => {
    if (receivedSignal !== null) {
      killAllActiveClaudeProcesses('SIGKILL')
      process.exit(sig === 'SIGINT' ? 130 : 143)
    }
    receivedSignal = sig
    controller.abort(new Error(`Interrupted by user (${sig})`))
    killAllActiveClaudeProcesses('SIGTERM')
    try {
      options.onInterrupt?.(sig)
    } catch {
      // Never let interrupt callback errors block teardown.
    }
  }

  if (enabled) {
    process.on('SIGINT', handleSignal)
    process.on('SIGTERM', handleSignal)
  }

  return {
    signal: controller.signal,
    isInterrupted: () => receivedSignal !== null || controller.signal.aborted,
    interruptedSignal: () => receivedSignal,
    dispose: () => {
      if (enabled) {
        process.off('SIGINT', handleSignal)
        process.off('SIGTERM', handleSignal)
      }
    },
  }
}

export const runClaudeHeadless = async (options: ClaudeRunOptions): Promise<ClaudeRunResult> => {
  const startedAt = Date.now()
  const tempDir = mkdtempSync(join(tmpdir(), 'workdesk-claude-node-'))
  mkdirSync(tempDir, { recursive: true, mode: 0o700 })

  const tempFiles: { settingsFile?: string; systemPromptFile?: string } = {}
  const isolation = options.isolation ?? 'bare'

  try {
    if (isolation === 'bare' || isolation === 'clean-oauth') {
      const settingsFile = join(tempDir, 'settings.json')
      writeFileSync(settingsFile, `${JSON.stringify(options.authConfig.settingsPayload, null, 2)}\n`, { mode: 0o600 })
      tempFiles.settingsFile = settingsFile
    }

    if (options.systemPrompt !== undefined) {
      const promptFile = join(tempDir, 'system-prompt.md')
      writeFileSync(promptFile, options.systemPrompt, { mode: 0o600 })
      tempFiles.systemPromptFile = promptFile
    }

    const { args, requestedModel } = buildClaudeArgs(options, tempFiles)
    const childEnv: Record<string, string> = {
      ...options.authConfig.mergedEnv,
      ...options.extraEnv,
      WORKDESK_GRAPH_RUNNER: '1',
    }

    const claudeBin = options.claudeBinary ?? 'claude'
    const effectivePricer: UsagePricer | undefined = options.authConfig.isLocal
      ? input => ({
          usd: 0,
          promptTokens: input.input + input.cacheRead + input.cacheWrite5m + input.cacheWrite1h,
          pricedBy: 'unpriced',
        })
      : options.pricer
    const parser = createStreamJsonParser({
      fallbackFamily: options.modelFamily,
      pricer: effectivePricer,
      priorRunUsd: options.priorRunUsd,
      onEvent: options.onEvent,
    })
    let stderr = ''
    let timedOut = false
    let aborted = false
    let exitCode: number | null = null

    await new Promise<void>(resolve => {
      const useProcessGroup = process.platform !== 'win32'
      const child = spawn(claudeBin, args, {
        cwd: options.cwd,
        env: childEnv,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: useProcessGroup,
      })

      const killTree = (sig: NodeJS.Signals): void => {
        if (child.pid !== undefined && useProcessGroup) {
          try {
            process.kill(-child.pid, sig)
            return
          } catch {
            // Fall back to direct child kill if process group already exited.
          }
        }
        try {
          child.kill(sig)
        } catch {
          // Child already exited.
        }
      }

      activeClaudeKillers.add(killTree)

      let killTimer: ReturnType<typeof setTimeout> | undefined
      const terminate = (): void => {
        if (child.killed || child.exitCode !== null) return
        killTree('SIGTERM')
        killTimer = setTimeout(() => {
          killTree('SIGKILL')
        }, 1000)
        killTimer.unref()
      }

      const rawLocalTimeout = Number(options.authConfig.mergedEnv.WORKDESK_LM_STUDIO_TIMEOUT_MS)
      const localTimeoutFloor =
        Number.isFinite(rawLocalTimeout) && rawLocalTimeout > 0 ? rawLocalTimeout : DEFAULT_LM_STUDIO_TIMEOUT_MS
      const baseTimeoutMs = options.timeoutMs ?? 120_000
      const timeoutMs = options.authConfig.isLocal ? Math.max(baseTimeoutMs, localTimeoutFloor) : baseTimeoutMs
      const timer = setTimeout(() => {
        timedOut = true
        terminate()
      }, timeoutMs)

      const onAbort = (): void => {
        aborted = true
        terminate()
      }

      const onProcessSignal = (sig: NodeJS.Signals): void => {
        aborted = true
        const hasOtherListeners = process.listenerCount(sig) > 1
        if (!hasOtherListeners) {
          killTree('SIGKILL')
          process.exit(sig === 'SIGINT' ? 130 : 143)
        }
        terminate()
      }

      const onProcessExit = (): void => {
        if (!child.killed && child.exitCode === null) {
          killTree('SIGKILL')
        }
      }

      process.on('SIGINT', onProcessSignal)
      process.on('SIGTERM', onProcessSignal)
      process.on('exit', onProcessExit)

      if (options.signal) {
        if (options.signal.aborted) {
          onAbort()
        } else {
          options.signal.addEventListener('abort', onAbort, { once: true })
        }
      }

      let buffer = ''
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', chunk => {
        buffer += chunk
        const parts = buffer.split('\n')
        buffer = parts.pop() ?? ''
        for (const line of parts) {
          if (line.trim() !== '') parser.pushLine(line)
        }
      })

      child.stderr.setEncoding('utf8')
      child.stderr.on('data', chunk => {
        stderr += chunk
      })

      const cleanupListeners = (): void => {
        clearTimeout(timer)
        if (killTimer) clearTimeout(killTimer)
        activeClaudeKillers.delete(killTree)
        options.signal?.removeEventListener('abort', onAbort)
        process.off('SIGINT', onProcessSignal)
        process.off('SIGTERM', onProcessSignal)
        process.off('exit', onProcessExit)
      }

      child.on('error', err => {
        cleanupListeners()
        stderr += err.message
        exitCode = 1
        resolve()
      })

      child.on('close', code => {
        cleanupListeners()
        if (buffer.trim() !== '') parser.pushLine(buffer)
        exitCode = code
        resolve()
      })

      child.stdin.on('error', () => {})
      child.stdin.end(options.prompt)
    })

    const parsed = parser.finalize()

    if (options.onTurn) {
      for (const turn of parsed.turns) {
        options.onTurn(turn)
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
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
}
