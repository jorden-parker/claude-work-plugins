// Rep 0 live environment probe (`workdesk graph-probe`).
// Read-only diagnostic that verifies bare Bedrock/proxy/apiKeyHelper auth,
// warm 5m --resume cache hits, Figma MCP OAuth isolation, and PreToolUse(Bash)
// env-refresh hook bridging on the target machine before Phase 1A builds run.
// NEVER prints secret values, tokens, auth headers, or hook stdout.

import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import {
  type ClaudeAuthConfig,
  type ClaudeRunResult,
  type IsolationMode,
  type UsagePricer,
  installAgentInterruptGuard,
  loadClaudeAuthConfig,
  runClaudeHeadless,
  runPreToolUseBashHooks,
  runSessionStartHooks,
} from './claude-driver.mjs'
import {
  type DiscoveredFigmaMcp,
  discoverFigmaMcp,
  filterFigmaReadOnlyTools,
  withFigmaMcpConfigFile,
} from './figma-mcp.mjs'
import { type ShortcutProbeResult, probeShortcutCli } from './shortcut.mjs'
import { priceUsage } from './spend.mjs'

const GRAPH_PROBE_OPTIONS = {
  'skip-figma': { type: 'boolean' },
  json: { type: 'boolean' },
  model: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const

const GRAPH_PROBE_USAGE = `Usage: workdesk graph-probe [--skip-figma] [--model <haiku-model-id>] [--json]

Read-only Rep 0 probe that verifies four Agent Graph prerequisites (<$0.01):
  1. Bare Haiku auth via apiKeyHelper / Bedrock / proxy (0 tools, 0 MCPs)
  2. Warm --resume + --system-prompt-snapshot on 5m prompt cache hit
  3. Isolated Figma MCP OAuth connection (zero other MCPs leaked)
  4. PreToolUse(Bash) & SessionStart env-refresh hook bridge (secret-free)
`

const PROBE_SYSTEM_PROMPT =
  'You are running a minimal connectivity probe. Reply concisely with the exact requested token and nothing else.'

const spendPricer: UsagePricer = input => {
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
  })
  return {
    usd: res.usd,
    promptTokens: res.promptTokens,
    pricedBy: res.pricedBy,
  }
}

const fmtUsd = (value: number): string => `$${value.toFixed(4)}`

const fmtTok = (value: number): string =>
  value >= 1000 ? `${(value / 1000).toFixed(1)}k` : `${value}`

const totalPromptTokensOf = (res: ClaudeRunResult): number =>
  res.turns.length > 0
    ? res.turns[res.turns.length - 1].promptTokens
    : res.usage.input + res.usage.cacheWrite5m + res.usage.cacheWrite1h + res.usage.cacheRead

const probeSummaryError = (res: ClaudeRunResult): string => {
  if (res.timedOut) return 'timed out'
  if (res.aborted) return 'aborted'
  const raw = (res.errorText || res.text || res.subtype || `exit ${res.exitCode ?? 'unknown'}`).trim()
  // Cap and strip potential bearer/token strings from error snippets.
  const scrubbed = raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/(?:sk-ant|figd|ghp|gho|aws)[A-Za-z0-9_-]{8,}/gi, '[REDACTED]')
    .replace(/\s+/g, ' ')
  return scrubbed.length > 180 ? `${scrubbed.slice(0, 177)}...` : scrubbed
}

const detectFigmaViaCliList = (cwd: string): string | null => {
  try {
    const out = execFileSync('claude', ['mcp', 'list'], {
      cwd,
      encoding: 'utf8',
      timeout: 10_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    for (const line of out.split(/\r?\n/)) {
      if (/figma/i.test(line)) {
        return line.trim().slice(0, 120)
      }
    }
    return null
  } catch {
    return null
  }
}

interface FigmaAttemptReport {
  isolation: IsolationMode
  ok: boolean
  connected: boolean
  mcpServers: { name: string; status: string }[]
  nonFigmaMcpLeaked: string[]
  figmaReadOnlyTools: string[]
  figmaOtherTools: string[]
  promptTokens: number
  usd: number
  error: string | null
}

const runFigmaAttempt = async (
  cwd: string,
  authConfig: ClaudeAuthConfig,
  figma: DiscoveredFigmaMcp,
  mcpConfigPath: string,
  isolation: IsolationMode,
  modelOverride: string | undefined,
  extraDisallowedTools?: string[],
): Promise<FigmaAttemptReport> => {
  const res = await runClaudeHeadless({
    prompt: 'Reply with exactly: OK',
    cwd,
    authConfig,
    modelFamily: 'haiku',
    modelOverride,
    isolation,
    mcpConfigPath,
    tools: ['Read'],
    allowedTools: ['Read', `mcp__${figma.serverName}__*`],
    disallowedTools: extraDisallowedTools,
    permissionMode: 'default',
    maxTurns: 1,
    effort: 'low',
    systemPrompt: PROBE_SYSTEM_PROMPT,
    persistSession: false,
    pricer: spendPricer,
    timeoutMs: 45_000,
  })

  const nonFigmaMcpLeaked = res.initMcpServers
    .map(s => s.name)
    .filter(name => name.toLowerCase() !== figma.serverName.toLowerCase())
  const { readOnly, otherFigma } = filterFigmaReadOnlyTools(figma.serverName, res.initTools)
  const serverEntry = res.initMcpServers.find(s => s.name.toLowerCase() === figma.serverName.toLowerCase())
  const connected =
    serverEntry?.status === 'connected' || readOnly.length > 0 || otherFigma.length > 0

  return {
    isolation,
    ok: !res.isError && res.exitCode === 0,
    connected,
    mcpServers: res.initMcpServers,
    nonFigmaMcpLeaked,
    figmaReadOnlyTools: readOnly,
    figmaOtherTools: otherFigma,
    promptTokens: totalPromptTokensOf(res),
    usd: res.totalUsd,
    error: !res.isError && res.exitCode === 0 ? null : probeSummaryError(res),
  }
}

export interface GraphProbeReport {
  config: {
    settingsFilesCount: number
    usesBedrock: boolean
    isLocal: boolean
    localProvider: string | null
    localBaseUrl: string | null
    localHarness: string | null
    hasProxyBaseUrl: boolean
    hasApiKeyHelper: boolean
    hasAwsAuthRefresh: boolean
    hasAwsCredentialExport: boolean
    models: Record<'haiku' | 'sonnet' | 'opus', string>
    sessionStartHookCount: number
    preToolUseBashHookCount: number
    figmaDiscovery:
      | {
          found: true
          serverName: string
          scope: string
          transport: string
          url: string | null
          isRemoteOAuth: boolean
        }
      | { found: false; cliListHint: string | null }
    shortcutCli: ShortcutProbeResult
  }
  probe1BareHaiku: {
    ok: boolean
    requestedModel: string
    responseModel: string | null
    promptTokens: number
    initToolCount: number
    initMcpCount: number
    usd: number
    pricedBy: string
    durationMs: number
    error: string | null
  }
  probe2WarmResume: {
    skipped: boolean
    ok: boolean
    cacheRead: number
    cacheWrite5m: number
    cacheHitPct: number
    usd: number
    durationMs: number
    error: string | null
  }
  probe3FigmaIsolation: {
    skipped: boolean
    skipReason: string | null
    winningMode: IsolationMode | null
    attempts: FigmaAttemptReport[]
    disallowedToolsTokenDelta: number | null
    prefixDeltaVsBare: number | null
  }
  probe4HookBridge: {
    sessionStartHooks: { matcher: string; exitCode: number | null; timedOut: boolean; envKeyCount: number }[]
    preToolUseBashHooks: {
      matcher: string
      exitCode: number | null
      timedOut: boolean
      denied: boolean
      updatedCommand: boolean
      envKeyCount: number
    }[]
  }
  totalUsd: number
}

export const runGraphProbe = async (options: {
  cwd: string
  skipFigma?: boolean
  modelOverride?: string
  log?: (line: string) => void
}): Promise<GraphProbeReport> => {
  const log = options.log ?? ((): void => {})
  const authConfig = loadClaudeAuthConfig(options.cwd)
  const figma = discoverFigmaMcp(options.cwd, { claudeConfigDir: authConfig.claudeConfigDir })
  const cliListHint = figma === null && !options.skipFigma ? detectFigmaViaCliList(options.cwd) : null
  const shortcutCli = probeShortcutCli({ cwd: options.cwd, env: { ...process.env, ...authConfig.mergedEnv } })

  let totalUsd = 0

  log('Workdesk Agent Graph — Rep 0 Live Probe (read-only, secret-free)')
  log('─'.repeat(66))
  log(
    authConfig.isLocal
      ? `Config: local=${authConfig.localProvider ?? 'lmstudio'} (${authConfig.localBaseUrl ?? 'http://localhost:1234'}) · harness=${authConfig.localHarness ?? 'direct'} · cost=$0`
      : `Config: bedrock=${authConfig.usesBedrock ? 'yes' : 'no'} · proxy=${authConfig.hasProxyBaseUrl ? 'yes' : 'no'} · apiKeyHelper=${authConfig.hasApiKeyHelper ? 'yes' : 'no'} · awsAuthRefresh=${authConfig.hasAwsAuthRefresh ? 'yes' : 'no'}`,
  )
  log(
    `Models: haiku=${authConfig.modelByFamily.haiku} · sonnet=${authConfig.modelByFamily.sonnet} · opus=${authConfig.modelByFamily.opus}`,
  )
  log(
    `Hooks:  SessionStart=${authConfig.sessionStartHooks.length} · PreToolUse(Bash)=${authConfig.preToolUseBashHooks.length} (non-Workdesk)`,
  )
  log(
    figma
      ? `Figma:  ${figma.serverName} (${figma.scope}, ${figma.transport}, ${figma.url ?? 'stdio'}, oauth=${figma.isRemoteOAuth ? 'yes' : 'no'})`
      : `Figma:  not found in local MCP configs${cliListHint ? ` (cli list hint: ${cliListHint})` : ''}`,
  )
  log(
    shortcutCli.installed
      ? `Short:  ${shortcutCli.version ?? shortcutCli.binary} · auth=${shortcutCli.configured ? 'detected' : 'not detected'}`
      : 'Short:  not installed (optional; needed only for Shortcut ticket workflows)',
  )
  log('')

  const guard = installAgentInterruptGuard()
  try {
    // Probe 1: Bare Haiku + apiKeyHelper / Bedrock / proxy
    log('▸ [1/4] Bare Haiku (--bare --strict-mcp-config --tools "" --system-prompt-snapshot on)...')
    const p1 = await runClaudeHeadless({
      prompt: 'Reply with exactly: OK',
      cwd: options.cwd,
      authConfig,
      modelFamily: 'haiku',
      modelOverride: options.modelOverride,
      isolation: 'bare',
      tools: [],
      permissionMode: 'default',
      maxTurns: 1,
      effort: 'low',
      systemPrompt: PROBE_SYSTEM_PROMPT,
      keepWarm: true,
      systemPromptSnapshot: 'on',
      persistSession: true,
      pricer: spendPricer,
      signal: guard.signal,
      timeoutMs: 45_000,
    })
    if (guard.isInterrupted() || p1.aborted) {
      throw new Error(`Interrupted by user (${guard.interruptedSignal() ?? 'SIGINT'})`)
    }
    totalUsd += p1.totalUsd
    const p1Ok = !p1.isError && p1.exitCode === 0
    const p1PromptTokens = totalPromptTokensOf(p1)
    const p1PricedBy = p1.turns[0]?.pricedBy ?? 'unpriced'
    const p1Error = p1Ok ? null : probeSummaryError(p1)
    log(
      p1Ok
        ? `  ✓ PASS · model=${p1.responseModel ?? p1.requestedModel} · prefix=${fmtTok(p1PromptTokens)} tok · tools=${p1.initTools.length} · mcps=${p1.initMcpServers.length} · ${fmtUsd(p1.totalUsd)} (${p1PricedBy})`
        : `  ✗ FAIL · ${p1Error}`,
    )

    // Probe 2: Warm --resume + --system-prompt-snapshot on
    let p2Report: GraphProbeReport['probe2WarmResume']
    if (p1Ok && p1.sessionId) {
      log('▸ [2/4] Warm --resume + --system-prompt-snapshot on...')
      const p2 = await runClaudeHeadless({
        prompt: 'Reply with exactly: OK2',
        cwd: options.cwd,
        authConfig,
        modelFamily: 'haiku',
        modelOverride: options.modelOverride,
        isolation: 'bare',
        tools: [],
        permissionMode: 'default',
        maxTurns: 1,
        effort: 'low',
        systemPrompt: PROBE_SYSTEM_PROMPT,
        resumeSessionId: p1.sessionId,
        systemPromptSnapshot: 'on',
        persistSession: true,
        pricer: spendPricer,
        priorRunUsd: totalUsd,
        signal: guard.signal,
        timeoutMs: 45_000,
      })
      if (guard.isInterrupted() || p2.aborted) {
        throw new Error(`Interrupted by user (${guard.interruptedSignal() ?? 'SIGINT'})`)
      }
    totalUsd += p2.totalUsd
    const p2Ok = !p2.isError && p2.exitCode === 0
    const p2Prompt = totalPromptTokensOf(p2)
    const cacheHitPct = p2Prompt > 0 ? Math.round((p2.usage.cacheRead / p2Prompt) * 100) : 0
    const p2Error = p2Ok ? null : probeSummaryError(p2)
    p2Report = {
      skipped: false,
      ok: p2Ok,
      cacheRead: p2.usage.cacheRead,
      cacheWrite5m: p2.usage.cacheWrite5m,
      cacheHitPct,
      usd: p2.totalUsd,
      durationMs: p2.durationMs,
      error: p2Error,
    }
    log(
      p2Ok
        ? `  ✓ PASS · cacheRead=${fmtTok(p2.usage.cacheRead)} · cacheWrite5m=${fmtTok(p2.usage.cacheWrite5m)} · hit=${cacheHitPct}% · ${fmtUsd(p2.totalUsd)}`
        : `  ✗ FAIL · ${p2Error}`,
    )
  } else {
    p2Report = {
      skipped: true,
      ok: false,
      cacheRead: 0,
      cacheWrite5m: 0,
      cacheHitPct: 0,
      usd: 0,
      durationMs: 0,
      error: 'Probe 1 failed or returned no session_id',
    }
    log('▸ [2/4] Warm --resume skipped (Probe 1 did not return a session ID).')
  }

  // Probe 3: Figma MCP OAuth Isolation
  let p3Report: GraphProbeReport['probe3FigmaIsolation']
  if (options.skipFigma) {
    p3Report = {
      skipped: true,
      skipReason: '--skip-figma passed',
      winningMode: null,
      attempts: [],
      disallowedToolsTokenDelta: null,
      prefixDeltaVsBare: null,
    }
    log('▸ [3/4] Figma MCP isolation skipped (--skip-figma).')
  } else if (!figma) {
    p3Report = {
      skipped: true,
      skipReason: cliListHint
        ? `Figma found in claude mcp list (${cliListHint}) but not in local JSON files (likely claude.ai connector)`
        : 'No Figma MCP server found in local Claude MCP configs',
      winningMode: null,
      attempts: [],
      disallowedToolsTokenDelta: null,
      prefixDeltaVsBare: null,
    }
    log(`▸ [3/4] Figma MCP isolation skipped: ${p3Report.skipReason}`)
  } else {
    log(`▸ [3/4] Figma MCP isolation (${figma.serverName} · ${figma.url ?? figma.transport})...`)
    const attempts: FigmaAttemptReport[] = []
    let winning: FigmaAttemptReport | null = null
    let disallowedDelta: number | null = null

    await withFigmaMcpConfigFile(figma, async mcpConfigPath => {
      const primaryMode: IsolationMode = figma.isRemoteOAuth ? 'safe-mode' : 'bare'
      const first = await runFigmaAttempt(
        options.cwd,
        authConfig,
        figma,
        mcpConfigPath,
        primaryMode,
        options.modelOverride,
      )
      attempts.push(first)
      totalUsd += first.usd

      if (first.ok && first.connected) {
        winning = first
      } else {
        log(`  · ${primaryMode} did not connect Figma (${first.error ?? 'not connected'}) — trying clean-oauth fallback...`)
        const second = await runFigmaAttempt(
          options.cwd,
          authConfig,
          figma,
          mcpConfigPath,
          'clean-oauth',
          options.modelOverride,
        )
        attempts.push(second)
        totalUsd += second.usd
        if (second.ok && second.connected) {
          winning = second
        }
      }

      // If connected and write/non-read-only Figma tools exist, test whether --disallowedTools trims prefix tokens.
      if (winning && winning.figmaOtherTools.length > 0) {
        const filtered = await runFigmaAttempt(
          options.cwd,
          authConfig,
          figma,
          mcpConfigPath,
          winning.isolation,
          options.modelOverride,
          winning.figmaOtherTools,
        )
        totalUsd += filtered.usd
        if (filtered.ok && winning.promptTokens > 0 && filtered.promptTokens > 0) {
          disallowedDelta = filtered.promptTokens - winning.promptTokens
        }
      }
    })

    const resolvedWinner = winning as FigmaAttemptReport | null
    const prefixDelta =
      resolvedWinner && p1Ok && p1PromptTokens > 0 ? resolvedWinner.promptTokens - p1PromptTokens : null

    p3Report = {
      skipped: false,
      skipReason: null,
      winningMode: resolvedWinner?.isolation ?? null,
      attempts,
      disallowedToolsTokenDelta: disallowedDelta,
      prefixDeltaVsBare: prefixDelta,
    }

    if (resolvedWinner) {
      log(
        `  ✓ PASS · mode=${resolvedWinner.isolation} · leakedMcps=${resolvedWinner.nonFigmaMcpLeaked.length} · readOnlyTools=${resolvedWinner.figmaReadOnlyTools.length} · otherFigmaTools=${resolvedWinner.figmaOtherTools.length} · prefix=${fmtTok(resolvedWinner.promptTokens)} (${prefixDelta !== null ? `${prefixDelta >= 0 ? '+' : ''}${fmtTok(prefixDelta)} vs bare` : 'n/a'})`,
      )
      if (resolvedWinner.figmaReadOnlyTools.length > 0) {
        log(`    read-only: ${resolvedWinner.figmaReadOnlyTools.join(', ')}`)
      }
      if (resolvedWinner.figmaOtherTools.length > 0) {
        log(
          `    other:     ${resolvedWinner.figmaOtherTools.join(', ')}${disallowedDelta !== null ? ` (--disallowedTools delta: ${disallowedDelta >= 0 ? '+' : ''}${disallowedDelta} tok)` : ''}`,
        )
      }
    } else {
      const last = attempts[attempts.length - 1]
      log(`  ✗ FAIL · could not connect Figma in isolated mode (${last?.error ?? 'status not connected'})`)
    }
  }

  // Probe 4: PreToolUse(Bash) & SessionStart Hook Bridge (read-only dry-run, secret-free)
  log('▸ [4/4] Hook bridge dry-run (SessionStart + PreToolUse(Bash), secret-free)...')
  const sessionHookRun = await runSessionStartHooks(
    authConfig.sessionStartHooks,
    options.cwd,
    authConfig.mergedEnv,
  )
  const preToolRun = await runPreToolUseBashHooks(
    authConfig.preToolUseBashHooks,
    'echo workdesk-probe',
    options.cwd,
    { ...authConfig.mergedEnv, ...sessionHookRun.envUpdates },
  )

  const p4Report: GraphProbeReport['probe4HookBridge'] = {
    sessionStartHooks: sessionHookRun.hooks.map(h => ({
      matcher: h.matcher,
      exitCode: h.exitCode,
      timedOut: h.timedOut,
      envKeyCount: h.envKeysAdded.length,
    })),
    preToolUseBashHooks: preToolRun.hooks.map(h => ({
      matcher: h.matcher,
      exitCode: h.exitCode,
      timedOut: h.timedOut,
      denied: h.denied,
      updatedCommand: h.updatedCommand,
      envKeyCount: h.envKeysAdded.length,
    })),
  }

  if (p4Report.sessionStartHooks.length === 0 && p4Report.preToolUseBashHooks.length === 0) {
    log('  · No non-Workdesk SessionStart or PreToolUse(Bash) hooks configured in settings.json.')
  } else {
    for (const h of p4Report.sessionStartHooks) {
      log(`  ✓ SessionStart (${h.matcher}) · exit=${h.exitCode ?? 'err'} · envKeysAdded=${h.envKeyCount}`)
    }
    for (const h of p4Report.preToolUseBashHooks) {
      log(
        `  ${h.exitCode === 0 && !h.denied ? '✓' : '✗'} PreToolUse(${h.matcher}) · exit=${h.exitCode ?? 'err'} · denied=${h.denied ? 'yes' : 'no'} · updatedCommand=${h.updatedCommand ? 'yes' : 'no'} · envKeysAdded=${h.envKeyCount}`,
      )
    }
  }

  log('─'.repeat(66))
  log(`Total Rep 0 probe cost: ${fmtUsd(totalUsd)} (safe to paste this output back — zero secrets printed)`)

  return {
    config: {
      settingsFilesCount: authConfig.settingsPaths.length,
      usesBedrock: authConfig.usesBedrock,
      isLocal: authConfig.isLocal,
      localProvider: authConfig.localProvider,
      localBaseUrl: authConfig.localBaseUrl,
      localHarness: authConfig.localHarness,
      hasProxyBaseUrl: authConfig.hasProxyBaseUrl,
      hasApiKeyHelper: authConfig.hasApiKeyHelper,
      hasAwsAuthRefresh: authConfig.hasAwsAuthRefresh,
      hasAwsCredentialExport: authConfig.hasAwsCredentialExport,
      models: authConfig.modelByFamily,
      sessionStartHookCount: authConfig.sessionStartHooks.length,
      preToolUseBashHookCount: authConfig.preToolUseBashHooks.length,
      figmaDiscovery: figma
        ? {
            found: true,
            serverName: figma.serverName,
            scope: figma.scope,
            transport: figma.transport,
            url: figma.url,
            isRemoteOAuth: figma.isRemoteOAuth,
          }
        : { found: false, cliListHint },
      shortcutCli,
    },
    probe1BareHaiku: {
      ok: p1Ok,
      requestedModel: p1.requestedModel,
      responseModel: p1.responseModel,
      promptTokens: p1PromptTokens,
      initToolCount: p1.initTools.length,
      initMcpCount: p1.initMcpServers.length,
      usd: p1.totalUsd,
      pricedBy: p1PricedBy,
      durationMs: p1.durationMs,
      error: p1Error,
    },
    probe2WarmResume: p2Report,
    probe3FigmaIsolation: p3Report,
    probe4HookBridge: p4Report,
    totalUsd,
  }
  } finally {
    guard.dispose()
  }
}

export const graphProbeCommand = async (...args: string[]): Promise<void> => {
  let values: {
    'skip-figma'?: boolean
    json?: boolean
    model?: string
    help?: boolean
  }
  try {
    ;({ values } = parseArgs({
      args,
      options: GRAPH_PROBE_OPTIONS,
      allowPositionals: false,
    }))
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n${GRAPH_PROBE_USAGE}`)
    process.exit(2)
  }

  if (values.help) {
    process.stdout.write(GRAPH_PROBE_USAGE)
    return
  }

  const report = await runGraphProbe({
    cwd: process.cwd(),
    skipFigma: values['skip-figma'] === true,
    modelOverride: values.model,
    log: values.json ? undefined : line => process.stdout.write(`${line}\n`),
  })

  if (values.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  }

  if (!report.probe1BareHaiku.ok) {
    process.exitCode = 1
  }
}
