import { atom, read, update } from 'claude-code'
import type {
  EngineInterface,
  Register,
  RenderElement,
  SessionContextUsage,
  SessionCost,
  SessionPromptCache,
} from 'claude-code'

import type { BatonPassPrompt, OpenChecklist, PitStopPrompt, SessionActivity } from '../types'
import {
  INITIAL_SESSION_ACTIVITY,
  nowMs,
  parseListedDocuments,
  parsePositiveNumber,
  parseSpendHealth,
  readLiveUsage,
  type ListedDocument,
  type LiveUsage,
  type SpendHealth,
} from './atoms'
import {
  AUTOCOMPLETE_CACHE_TTL_MS,
  AUTO_HANDOFF_ALREADY_SAVED_DENY,
  AUTO_HANDOFF_GRACE_WORK_CALLS,
  AUTO_HANDOFF_HARD_HEADROOM_PCT,
  AUTO_HANDOFF_HIGH_CONTEXT_PCT,
  AUTO_HANDOFF_MIN_WORK_CALLS,
  BATON_PANE,
  BATON_PLAN_DEFAULT_MIN_OPEN_ITEMS,
  BEDROCK_ARN_PATTERN,
  BROWSER_ALLOW_MUTATION_DENY,
  BUILD_AGENTS,
  BUILD_AGENT_ISOLATION_DENY,
  BUILD_COMMAND,
  BUILD_COMMAND_TEXT_PATTERN,
  BUILD_PRESERVING_COMMANDS,
  BUILD_RESET_GRACE_WORK_CALLS,
  BUILD_RESET_HARD_HEADROOM_PCT,
  BUILD_THRASH_EDITS_WITHOUT_PROGRESS,
  BUILD_THRASH_FAILED_BASH,
  BUILD_THRASH_IDENTICAL_FAILS,
  BUILD_THRASH_SAME_FILE_EDITS,
  BUILD_THRASH_SIGNATURE_FAILS,
  BUILD_VERIFIER_AGENT,
  CACHE_COOLING_IDLE_1H_MS,
  CACHE_COOLING_IDLE_MS,
  CACHE_COOLING_MIN_RECACHE_TOKENS,
  CACHE_COOLING_WORK_CALLS,
  CACHE_EXPIRY_ALERT_MS,
  CACHE_EXPIRY_MIN_TOKENS,
  CHECKPOINT_NUDGE_WORK_CALLS,
  CLEAR_RESUME_TTL_MS,
  COMMANDS_THAT_PICK,
  CONTINUED_BY_PLAN_LINE_PATTERN,
  DEFAULT_AUTO_HANDOFF_PCT,
  DEFAULT_OUTPUT_BUDGET_HAIKU_BYTES,
  DEFAULT_OUTPUT_BUDGET_OPUS_BYTES,
  DEFAULT_PITSTOP_1M_TOKENS,
  DEFAULT_PITSTOP_OPUS_TURNS,
  DEFAULT_PITSTOP_TOKENS,
  DEFAULT_PITSTOP_USD,
  DIRTY_SESSION_WORK_CALLS,
  DOCUMENT_FILE_ID_PATTERN,
  DO_THE_HARD_STEP_HERE,
  DO_THE_PLAN_UPDATE_HERE,
  DO_THE_RECOVERY_HERE,
  EXPLORE_AGENT,
  FILE_CHANGING_TOOLS,
  FOCUSED_VERIFIER_AGENT,
  FOCUS_STYLE_PERIODIC_TOKENS,
  FOCUS_STYLE_PERIODIC_TURNS,
  HAIKU_4_5_WINDOW_GUARD_PCT,
  HAIKU_4_5_WINDOW_GUARD_TOKENS,
  HANDOFF_COMMAND,
  HANDOFF_SKILL_PATTERN,
  HARD_STEP_AGENT,
  HARD_STEP_SONNET_DENY,
  HOTKEYS,
  KIND_PICKED_WITH_NO_ARGUMENTS,
  LARGE_WINDOW_THRESHOLD,
  LOCAL_MODEL_PATTERN,
  LOW_EFFORT_COMMANDS,
  MARK_VERIFIED_COMMAND_PATTERN,
  MARK_VERIFIED_GATE_DENY,
  NEW_HANDOFF_ARG_PATTERN,
  NOTHING_PICKED_TEXT,
  NO_PAID_BUILD_AGENT,
  NO_PLAN_SCOUT,
  OPENED_LINE_PATTERN,
  OPUS_TOAST_MIN_WORK_CALLS,
  PARK_COMMAND,
  PARK_LIST_FLAGS_PATTERN,
  PICKER_HINT,
  PICKER_PANE,
  PICKUP_COMMAND,
  PICKUP_HAIKU_COMMAND,
  PICKUP_HAIKU_MAX_CONTEXT_TOKENS,
  PICKUP_SKILL_PATTERN,
  PITSTOP_COLD_CACHE_TOKENS,
  PITSTOP_EXEMPT_COMMAND_PATTERN,
  PITSTOP_MIN_WORK_CALLS,
  PITSTOP_PANE,
  PITSTOP_SNOOZE_TOKENS,
  PITSTOP_SNOOZE_TURNS,
  PITSTOP_SNOOZE_USD,
  PLAN_CONTRACT_TAMPER_DENY,
  PLAN_DRAFT_PATH_PATTERN,
  PLAN_MAX_PLAIN_TURNS,
  PLAN_READER_AGENT,
  PLAN_READER_MUTATING_BASH_DENY,
  PLAN_READER_WRAPUP_DENY,
  PLAN_READER_WRAPUP_TURN,
  PLAN_SCOUT_AGENT,
  PLAN_SCOUT_WRAPUP_DENY,
  PLAN_SCOUT_WRAPUP_TURN,
  PLAN_UPDATER_AGENT,
  PLAN_UPDATER_EDIT_BEFORE_LESSON_NOTE,
  PLAN_UPDATER_MISSING_LESSON_STOP_BLOCK,
  PLAN_UPDATER_NON_PLAN_DOC_DENY,
  PLAN_UPDATER_REPO_EDIT_DENY,
  PLAN_UPDATER_WRAPUP_DENY,
  PLAN_UPDATER_WRAPUP_TURN,
  PRE_MODEL_SWITCH_MIN_TOKENS,
  READ_HEAVY_MIN_CALLS,
  REFERENCE_PATTERN,
  REFERENCE_TYPED_SO_FAR_PATTERN,
  SAVED_PLAN_LINE_PATTERN,
  SHOWN_FILE_LINE_PATTERN,
  SHOWN_INACTIVE_OR_FOREIGN_PATTERN,
  SILENCED_AUTO_HANDOFF_CEILING_PCT,
  SONNET_CODE_EDIT_DENY,
  SPEND_USAGE_FALLBACK_CACHE_MS,
  STEP_RECOVERY_AGENT,
  STEP_WORKER_AGENT,
  STEP_WORKER_CACHE_HARD_DENY,
  STEP_WORKER_CLI_DENY,
  STEP_WORKER_CONCURRENT_DENY,
  STEP_WORKER_DISABLED_DENY,
  STEP_WORKER_DOC_DENY,
  STEP_WORKER_GIT_DENY,
  STEP_WORKER_HAIKU_5_5_DENY,
  STEP_WORKER_ISOLATION_DENY,
  STEP_WORKER_REQUIRES_OPUS,
  STEP_WORKER_URGENT_ELAPSED_MS,
  STEP_WORKER_URGENT_REMAINING_MS,
  STEP_WORKER_WRAPUP_NOTE,
  STEP_WORKER_WRAPUP_TURN,
  STUCK_PLAN_UPDATE_LESSON_NOTE,
  TRIM_COMMAND,
  UI_CRITIC_AGENT,
  WORKTREE_TOOL_DENY,
} from './constants'
import {
  autoHandoffDenyMessage,
  autoHandoffGraceEndedNote,
  autoHandoffStopBlockMessage,
  autoHandoffWindingDownNote,
  buildResetDenyMessage,
  buildResetGraceEndedNote,
  buildResetNote,
  buildResetTickThresholdFor,
  buildResetTickedNote,
  buildThrashAdvisoryNote,
  buildWorkdeskStatusBridgePayload,
  buildWorkdeskStatusView,
  compactHandoffSkillPrompt,
  compactPlanSkillPrompt,
  compactToolOutput,
  continueAfterBatonClear,
  continueAfterReplanClear,
  detectFocusStyleDrift,
  evaluateHaiku55Gate,
  evaluateVerifierOutcome,
  extractArchivedDocument,
  extractBuildPlanUpdate,
  extractDirectBrowserScreenshots,
  extractErrorSignatureFromOutput,
  extractHardStepPlanFix,
  extractHandoffReadyCounts,
  extractHandoffTrackingUpdate,
  extractLinkedPlanId,
  extractPickupHandoffUpdate,
  extractPlanTrackingUpdate,
  extractReferencedHandoffId,
  extractReplacedHandoffId,
  extractRequiredCheckCommands,
  extractRunCheckUnderlyingCommand,
  extractRunCheckUnderlyingCommands,
  extractSavedHandoffId,
  extractShowChecksScreenshotIssues,
  extractTargetFilePath,
  findMissingExecutedCommands,
  focusStyleReminderNote,
  formatDocSlug,
  formatWorkdeskStatusLine,
  hasVerifierCodeInspectionStats,
  hasWorkdeskActivity,
  isBashRepoMutating,
  isBashVerificationInvalidating,
  isBrowserAllowlistTamperTool,
  isBuildLessonsRecordBash,
  isBuildLessonsRecordSavedOutput,
  isBuildResetGraceExpired,
  isBuildResetSafeTool,
  isBuildVerifierPassText,
  isCacheSafeEffortModel,
  isCheckCommandExecutionSuccessful,
  isEngineVersionAtLeast,
  isGraceExpired,
  isHaiku45OrOlder,
  isHandoffSaveComplete,
  isHandoffSafeTool,
  isPathInsideRoot,
  isPlanReaderDisallowedBash,
  isPlanUpdaterDisallowedTool,
  isPlanUpdaterNeedsUser,
  isPlanUpdaterWrapupAllowedBash,
  isStepWorkerDisallowedBash,
  isStuckPlanUpdatePrompt,
  isThrashNoiseBash,
  isTrimmedTool,
  isWorkdeskFocusStyle,
  isWorkdeskStructuredOutput,
  manualHandoffUpdateHeader,
  modelFamily,
  nextCacheStatusRefreshDelayMs,
  nextCommandForBatonPass,
  normalizePlanContract,
  parseTrimConfigJson,
  pitStopHandoffNote,
  pitStopPlanNote,
  planCommandForBatonPass,
  readAutoHandoffThresholds,
  readBuildResetThresholds,
  readModelEnv,
  resolveActiveHandoffId,
  resolveEffectiveTokenBudget,
  resolveModelId,
  resolveStatusBridgePaths,
  rewriteHandoffSaveWithReplaces,
  scopedScoutCall,
  scoutRootsFor,
  selectStatusDocument,
  shouldBypassAutoHandoffForPlan,
  shouldTriggerAutoHandoff,
  shouldTriggerBuildReset,
  snoozeAutoHandoff,
  snoozeBuildReset,
  stepWorkerWatchdogNote,
  stepWorkerWatchdogStage,
  trimToWordLimit,
  utf8ByteLength,
  type FocusStyleDrift,
  type ModelEnv,
  type StepWorkerWatch,
  type TrimConfigState,
  type WorkdeskStatusInput,
  type WorkdeskStatusView,
} from './guardrails'
import {
  askToTick,
  describeSavedAt,
  documentsOpenedBy,
  editedDocumentIdsOf,
  hasItemsLeft,
  idsNamedIn,
  isDocumentEdited,
  isNamedBy,
  isReadOnlyPlanAgent,
  isSaveCommand,
  isSaveOrCheckCommand,
  isTickCommand,
  isWork,
  listSavedDocuments,
  loadAsReference,
  pickDocument,
  wordsToComplete,
} from './picker'

const savedDocuments = atom(
  { plugin: 'workdesk', key: 'savedDocuments' } as const,
  [],
  { shape: 'saved-documents-1' },
)

const openChecklists = atom(
  { plugin: 'workdesk', key: 'openChecklists' } as const,
  [],
  { shape: 'open-checklists-1' },
)

const sessionActivity = atom(
  { plugin: 'workdesk', key: 'sessionActivity' } as const,
  INITIAL_SESSION_ACTIVITY,
  { shape: 'session-activity-1' },
)

const pitStopPrompt = atom(
  { plugin: 'workdesk', key: 'pitStopPrompt' } as const,
  null,
  { shape: 'pit-stop-prompt-1' },
)

const batonPassPrompt = atom(
  { plugin: 'workdesk', key: 'batonPassPrompt' } as const,
  null,
  { shape: 'baton-pass-prompt-1' },
)

const rememberOpened = async ($: EngineInterface, ids: string[]): Promise<void> => {
  if (ids.length === 0) {
    return
  }

  const alreadyOpen = await read($, openChecklists)
  const newlyOpened = ids.filter(id => !alreadyOpen.some(checklist => checklist.id === id))

  if (newlyOpened.length === 0) {
    return
  }

  const opened = (await listSavedDocuments($)).flatMap(({ id, progress }): OpenChecklist[] =>
    newlyOpened.includes(id) && progress !== undefined && hasItemsLeft(progress)
      ? [{ id, progress, isWorkedOn: false }]
      : [],
  )

  await update(
    $,
    openChecklists,
    checklists => [...checklists, ...opened.filter(({ id }) => !checklists.some(checklist => checklist.id === id))],
    { lasts: 'transcript' },
  )
}

async function syncEditedChecklists($: EngineInterface, editedIds: string[]): Promise<void> {
  if (editedIds.length === 0) {
    return
  }

  const alreadyOpen = await read($, openChecklists)
  if (!alreadyOpen.some(checklist => editedIds.includes(checklist.id))) {
    return
  }

  const listed = await listSavedDocuments($).catch(() => [])
  if (listed.length === 0) {
    return
  }

  await update(
    $,
    openChecklists,
    checklists =>
      checklists.map(checklist => {
        if (!editedIds.includes(checklist.id)) {
          return checklist
        }
        const progressNow = listed.find(({ id }) => id === checklist.id)?.progress
        if (progressNow !== undefined && progressNow !== checklist.progress) {
          return { ...checklist, progress: progressNow, isWorkedOn: false }
        }
        return checklist
      }),
    { lasts: 'transcript' },
  )
}

const rememberWork = async ($: EngineInterface): Promise<void> => {
  if ((await read($, openChecklists)).some(checklist => !checklist.isWorkedOn)) {
    await update(
      $,
      openChecklists,
      checklists => checklists.map(checklist => ({ ...checklist, isWorkedOn: true })),
      { lasts: 'transcript' },
    )
  }
}

const CLEAR_BUILD_RESET_CYCLE: Partial<SessionActivity> = {
  buildResetTriggered: false,
  buildResetHard: false,
  buildResetGraceCalls: 0,
  buildResetTriggerPct: undefined,
}

const CLEAR_BUILD_RESET_ALL: Partial<SessionActivity> = {
  ...CLEAR_BUILD_RESET_CYCLE,
  buildResetNextTokens: undefined,
  buildResetNextPct: undefined,
}

const hasEnoughActivity = (activity: SessionActivity, minWork: number): boolean =>
  activity.workCalls >= minWork ||
  (activity.readCalls ?? 0) >= READ_HEAVY_MIN_CALLS ||
  (minWork <= AUTO_HANDOFF_MIN_WORK_CALLS &&
    activity.workCalls * 3 + (activity.readCalls ?? 0) >= minWork * 3)

const resolveAndSyncActiveHandoff = async (
  $: EngineInterface,
  activity: SessionActivity,
): Promise<string | undefined> => {
  const resolved = await resolveActiveHandoffId($, activity)

  if (resolved !== activity.activeHandoffId) {
    await update($, sessionActivity, current => ({ ...current, activeHandoffId: resolved }), {
      lasts: 'transcript',
    })
  }

  return resolved
}

type SpendUsageCache = { at: number; usage: LiveUsage | undefined }

async function isHardGuardrailExempt($: EngineInterface): Promise<boolean> {
  const disabled = await $.env.get('WORKDESK_DISABLE_GUARDRAILS').catch(() => undefined)
  if (disabled === '1') {
    return true
  }
  const modeState = await $.state.get({ plugin: 'engine', key: 'mode' }).catch(() => undefined)
  return modeState?.value === 'plan'
}

async function isGuardrailExempt($: EngineInterface, activity: SessionActivity): Promise<boolean> {
  if (activity.isNonInteractive === true) {
    return true
  }
  return isHardGuardrailExempt($)
}

type BuildCaps = {
  planUpdaterByStep: Record<string, number>
  planUpdaterTotal: number
  unplannedHardSteps: number
}

const EMPTY_BUILD_CAPS: BuildCaps = {
  planUpdaterByStep: {},
  planUpdaterTotal: 0,
  unplannedHardSteps: 0,
}

async function readBuildCaps($: EngineInterface, planId: string): Promise<BuildCaps> {
  const raw = await $.store.get(`build-caps:${planId}`).catch(() => undefined)
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { planUpdaterByStep: {}, planUpdaterTotal: 0, unplannedHardSteps: 0 }
  }
  const obj = raw as Partial<BuildCaps>
  return {
    planUpdaterByStep:
      obj.planUpdaterByStep !== null && typeof obj.planUpdaterByStep === 'object' && !Array.isArray(obj.planUpdaterByStep)
        ? { ...obj.planUpdaterByStep }
        : {},
    planUpdaterTotal: typeof obj.planUpdaterTotal === 'number' ? obj.planUpdaterTotal : 0,
    unplannedHardSteps: typeof obj.unplannedHardSteps === 'number' ? obj.unplannedHardSteps : 0,
  }
}

async function writeBuildCaps($: EngineInterface, planId: string, caps: BuildCaps): Promise<void> {
  await $.store.set(`build-caps:${planId}`, caps).catch(() => undefined)
}

async function readEffectiveUsage(
  $: EngineInterface,
  allowSpendFallback: boolean,
  cacheRef: { current: SpendUsageCache | undefined },
): Promise<LiveUsage | undefined> {
  const live = await readLiveUsage($)
  if (live !== undefined) {
    return live
  }
  if (!allowSpendFallback) {
    return undefined
  }
  const now = await nowMs($)
  if (cacheRef.current !== undefined && now - cacheRef.current.at < SPEND_USAGE_FALLBACK_CACHE_MS) {
    return cacheRef.current.usage
  }
  const spend = await $.process
    .run([`${$.plugin.root}/bin/workdesk`, 'spend', '--current', '--json'])
    .catch(() => undefined)
  const health = spend !== undefined && spend.exitCode === 0 ? parseSpendHealth(spend.stdout) : undefined
  // Unknown window: leave percent/window at 0 so only the absolute token threshold fires
  // instead of fabricating a 200k denominator on 1M-window sessions.
  const fallback: LiveUsage | undefined =
    health !== undefined && health.contextTokens > 0
      ? {
          percent: 0,
          tokens: health.contextTokens,
          hasTokens: true,
          window: 0,
          totalUsd: health.totalUsd,
        }
      : undefined
  cacheRef.current = { at: now, usage: fallback }
  return fallback
}

async function readTrimConfig(
  $: EngineInterface,
  cacheRef: { current: TrimConfigState | undefined },
): Promise<TrimConfigState> {
  if (cacheRef.current !== undefined) {
    return cacheRef.current
  }
  const ran = await $.process
    .run([`${$.plugin.root}/bin/workdesk`, 'trim', 'status', '--json'])
    .catch(() => undefined)
  const parsed = parseTrimConfigJson(ran !== undefined && ran.exitCode === 0 ? ran.stdout : '')
  cacheRef.current = parsed
  return parsed
}

async function snapshotLiveTools($: EngineInterface): Promise<void> {
  const liveTools = await $.tool.list().catch(() => [])
  if (liveTools.length === 0) {
    return
  }
  const payload = liveTools.map(tool => ({
    name: tool.name,
    description: tool.description,
    mcp: tool.mcp,
  }))
  await $.process
    .run([`${$.plugin.root}/bin/workdesk`, 'trim', 'snapshot'], { stdin: JSON.stringify(payload) })
    .catch(() => undefined)
}

async function maybeSuggestClearResume($: EngineInterface): Promise<void> {
  const savedResume = (await $.store.get('clear-resume').catch(() => undefined)) as
    | { command?: unknown; ts?: unknown; cwd?: unknown }
    | undefined
  if (savedResume === undefined || typeof savedResume.command !== 'string' || typeof savedResume.ts !== 'number') {
    return
  }
  const now = await nowMs($)
  if (now - savedResume.ts > CLEAR_RESUME_TTL_MS) {
    await $.store.delete('clear-resume').catch(() => undefined)
    return
  }
  const currentCwd = await $.session.cwd().catch(() => '')
  const savedCwd = typeof savedResume.cwd === 'string' ? savedResume.cwd : ''
  if (savedCwd !== '' && currentCwd !== '' && savedCwd !== currentCwd) {
    return
  }
  await $.store.delete('clear-resume').catch(() => undefined)
  void $.prompt.suggest({ text: savedResume.command }).catch(() => undefined)
}

function armCacheExpiryTimer(
  $: EngineInterface,
  expiresAt: number,
  tokens: number,
  timerState: { timer?: { cancel: () => void }; alertedFor?: number },
): void {
  timerState.timer?.cancel()
  timerState.timer = undefined
  if (timerState.alertedFor === expiresAt) {
    return
  }
  void nowMs($).then(now => {
    const delayMs = expiresAt - now - CACHE_EXPIRY_ALERT_MS
    if (delayMs <= 0) {
      return
    }
    timerState.timer?.cancel()
    timerState.timer = $.clock.after(delayMs, async () => {
      if (timerState.alertedFor === expiresAt) {
        return
      }
      const [latest, nowNow] = await Promise.all([readLiveUsage($), nowMs($)])
      if (latest?.promptCache?.isWarm !== true || latest.promptCache.ttl !== '5m') {
        return
      }
      if (latest.promptCache.expiresAt !== undefined && latest.promptCache.expiresAt > expiresAt) {
        armCacheExpiryTimer($, latest.promptCache.expiresAt, latest.tokens || tokens, timerState)
        return
      }
      const remaining = expiresAt - nowNow
      if (remaining <= 0 || remaining > CACHE_EXPIRY_ALERT_MS + 5_000) {
        return
      }
      timerState.alertedFor = expiresAt
      const roundedK = Math.round(((latest.tokens || tokens) ?? 0) / 1000)
      const focusState = await $.state.get({ plugin: 'engine', key: 'focus' }).catch(() => undefined)
      const msg = `5m prompt cache (~${roundedK}k tokens) expires in ~45s`
      if (focusState?.value === 'blurred') {
        await $.ui.notify(msg, { title: 'Workdesk' }).catch(() => undefined)
      } else {
        $.ui.toast(`Workdesk: ${msg}`)
      }
    })
  })
}

async function finalizeVerifierOutcome(
  $: EngineInterface,
  verifierTelemetry: Map<string, { inspectedCode: boolean; ranBashCommands: string[] }>,
  params: {
    subagentType: string
    childId?: string
    answer: { isError?: boolean; text?: string; result?: unknown }
    reportedText?: string
    reportStatus?: string
    fallbackModel?: string
  },
): Promise<{ outcome: 'passed' | 'not_passed'; reason?: string; guardNotes: string[] }> {
  const guardNotes: string[] = []
  const evaluated = evaluateVerifierOutcome(params.subagentType, params.answer, await readModelEnv($), {
    reportedText: params.reportedText,
    reportStatus: params.reportStatus,
    fallbackModel: params.fallbackModel,
  })
  let outcome = evaluated.outcome
  const reasons: string[] = evaluated.reason !== undefined ? [evaluated.reason] : []
  if (params.subagentType === BUILD_VERIFIER_AGENT) {
    const telemetry = params.childId !== undefined ? verifierTelemetry.get(params.childId) : undefined
    if (params.childId !== undefined) {
      verifierTelemetry.delete(params.childId)
    }
    if (outcome === 'passed' && telemetry !== undefined) {
      const inspectedCode = telemetry.inspectedCode || hasVerifierCodeInspectionStats(params.answer.result)
      if (!inspectedCode) {
        outcome = 'not_passed'
        reasons.push(
          'workdesk:build-verifier returned pass without calling Read, Grep, or Glob to inspect source/test files',
        )
        guardNotes.push(
          'Workdesk verification guard: workdesk:build-verifier returned pass without calling Read, Grep, or Glob to inspect any source or test files. Treat this verdict as incomplete — do NOT run workdesk mark-verified; re-run workdesk:build-verifier once instructing it to read changed/untracked source & test files and callers, or stop with verification pending.',
        )
      }
      const act = await read($, sessionActivity)
      if (act.isBuildActive && act.buildTargetKind !== 'handoff' && act.activePlanId !== undefined) {
        const shown = await $.process
          .run([`${$.plugin.root}/bin/workdesk`, 'show', 'plan', act.activePlanId, '--checks'])
          .catch(() => undefined)
        if (shown?.exitCode === 0 && !SHOWN_INACTIVE_OR_FOREIGN_PATTERN.test(shown.stdout)) {
          const prog = /^Progress:\s*(\d+)\/(\d+)\s*$/m.exec(shown.stdout)
          if (prog !== null && Number(prog[1]) === Number(prog[2]) && Number(prog[2]) > 0) {
            const req = extractRequiredCheckCommands(shown.stdout)
            const missing = req.length > 0 ? findMissingExecutedCommands(req, telemetry.ranBashCommands) : []
            if (missing.length > 0) {
              outcome = 'not_passed'
              reasons.push(
                `workdesk:build-verifier missed required plan checks: ${missing.map(cmd => `\`${cmd}\``).join(', ')}`,
              )
              guardNotes.push(
                `Workdesk verification guard: workdesk:build-verifier returned pass without running all required plan checks on this whole-plan build. Missing checks: ${missing.map(cmd => `\`${cmd}\``).join(', ')}. Do NOT run workdesk mark-verified; re-run workdesk:build-verifier once naming these missing checks, or stop with verification pending.`,
              )
            }
          }
        }
      }
    }
  }
  const reason = outcome === 'passed' ? undefined : reasons.join('; ') || undefined
  await update(
    $,
    sessionActivity,
    current => ({ ...current, buildVerifierOutcome: outcome, buildVerifierReason: reason }),
    { lasts: 'transcript' },
  )
  return { outcome, reason, guardNotes }
}

type MeasuredUsageSnapshot = {
  context: SessionContextUsage
  cost?: SessionCost
  promptCache?: SessionPromptCache
}

type StatusLineRuntime = {
  activeMainTurnModel?: string
  resolvedSessionModel?: { raw: string; resolved: string }
  lastMeasuredUsage?: MeasuredUsageSnapshot
  terminalStatusLineMounted: boolean
  lastPinnedStatusText?: string
  lastBridgeJson?: string
  lastBridgePath?: string
  cacheTimer?: { cancel: () => void }
  lastLoopModel: Map<string, string>
  verifierAgentIds: Set<string>
  planUpdaterAgentIds: Set<string>
  stepWorkerAgentIds: Set<string>
  planReaderAgentIds: Set<string>
  planScoutAgentIds: Set<string>
}

async function resolveSessionBridgePaths(
  $: EngineInterface,
): Promise<{ configDir?: string; bandFlagPath?: string; statusFilePath?: string }> {
  const [info, claudeConfigDir, home] = await Promise.all([
    $.session.info().catch(() => undefined),
    $.env.get('CLAUDE_CONFIG_DIR').catch(() => undefined),
    $.env.get('HOME').catch(() => undefined),
  ])
  const fallbackConfigDir =
    claudeConfigDir !== undefined && claudeConfigDir.trim() !== ''
      ? claudeConfigDir
      : home !== undefined && home.trim() !== ''
        ? `${home.replace(/[\\/]+$/, '')}/.claude`
        : undefined
  return resolveStatusBridgePaths(info?.transcriptPath, fallbackConfigDir)
}

async function isWorkdeskBandHidden($: EngineInterface, bandFlagPath: string | undefined): Promise<boolean> {
  if (bandFlagPath === undefined) {
    return false
  }
  const content = await $.fs.read(bandFlagPath).catch(() => undefined)
  return typeof content === 'string' && content.trim().toLowerCase() === 'off'
}

async function writeWorkdeskStatusBridge(
  $: EngineInterface,
  runtime: StatusLineRuntime,
  statusFilePath: string | undefined,
  view: WorkdeskStatusView,
  now: number,
): Promise<void> {
  if (statusFilePath === undefined) {
    return
  }
  const payload = buildWorkdeskStatusBridgePayload(view, now)
  const fingerprint = JSON.stringify({ ...payload, updatedAt: 0 })
  if (runtime.lastBridgePath === statusFilePath && runtime.lastBridgeJson === fingerprint) {
    return
  }
  try {
    await $.fs.write(statusFilePath, JSON.stringify(payload))
    runtime.lastBridgePath = statusFilePath
    runtime.lastBridgeJson = fingerprint
  } catch {
    // Best-effort bridge write for external status lines such as cc-settings
  }
}

async function removeWorkdeskStatusBridge($: EngineInterface, runtime: StatusLineRuntime): Promise<void> {
  const target = runtime.lastBridgePath
  runtime.lastBridgePath = undefined
  runtime.lastBridgeJson = undefined
  if (target === undefined) {
    return
  }
  await $.fs.remove(target).catch(() => undefined)
}

function cancelStatusCacheTimer(runtime: StatusLineRuntime): void {
  runtime.cacheTimer?.cancel()
  runtime.cacheTimer = undefined
}

function activeWorkdeskSubagentLabel(runtime: StatusLineRuntime): string | undefined {
  if (runtime.verifierAgentIds.size > 0) return 'verifying'
  if (runtime.planUpdaterAgentIds.size > 0) return 'plan-updater'
  if (runtime.stepWorkerAgentIds.size > 0) return 'worker'
  if (runtime.planReaderAgentIds.size > 0) return 'teach-back'
  if (runtime.planScoutAgentIds.size > 0) return 'scout'
  return undefined
}

function invalidateStatusRender($: EngineInterface): void {
  try {
    $.ui.invalidate('ui.render')
  } catch {
    // Ignore if host surface does not support invalidation
  }
}

function clearPinnedStatus($: EngineInterface, runtime: StatusLineRuntime): void {
  if (runtime.lastPinnedStatusText !== undefined) {
    try {
      $.ui.status(undefined)
    } catch {
      // Ignore if host surface does not support ui.status
    }
    runtime.lastPinnedStatusText = undefined
  }
}

async function resolveCurrentMainModel(
  $: EngineInterface,
  runtime: StatusLineRuntime,
  activity: SessionActivity,
  modelEnv: ModelEnv,
): Promise<string> {
  if (runtime.activeMainTurnModel !== undefined) {
    return runtime.activeMainTurnModel
  }
  if (activity.isBuildActive && activity.buildPinnedModel !== undefined) {
    return activity.buildPinnedModel
  }
  if (activity.isBuildActive && activity.awaitingBuildPin === true) {
    return resolveModelId('haiku', modelEnv)
  }
  const sessionModel = (await $.session.model().catch(() => '')).trim()
  if (sessionModel !== '') {
    if (runtime.resolvedSessionModel !== undefined && runtime.resolvedSessionModel.raw === sessionModel) {
      return runtime.resolvedSessionModel.resolved
    }
    return resolveModelId(sessionModel, modelEnv)
  }
  if (runtime.resolvedSessionModel !== undefined) {
    return runtime.resolvedSessionModel.resolved
  }
  return runtime.lastLoopModel.get('main') ?? ''
}

async function collectStatusData(
  $: EngineInterface,
  runtime: StatusLineRuntime,
  measureOverride?: MeasuredUsageSnapshot,
): Promise<{
  disabled: boolean
  bandHidden: boolean
  input: WorkdeskStatusInput
  view: WorkdeskStatusView
  promptCache?: SessionPromptCache
  now: number
}> {
  const [activity, checklists, docs, statusEnv, useBedrockRaw, modelEnv, now, usageSnapshot, bridgePaths] =
    await Promise.all([
      read($, sessionActivity),
      read($, openChecklists),
      read($, savedDocuments),
      $.env.get('WORKDESK_STATUSLINE').catch(() => undefined),
      $.env.get('CLAUDE_CODE_USE_BEDROCK').catch(() => undefined),
      readModelEnv($),
      nowMs($),
      measureOverride !== undefined
        ? Promise.resolve(measureOverride)
        : $.session
            .usage()
            .then(
              usage =>
                ({
                  context: usage.context,
                  ...(usage.cost !== undefined ? { cost: usage.cost } : {}),
                  ...(usage.promptCache !== undefined ? { promptCache: usage.promptCache } : {}),
                }) satisfies MeasuredUsageSnapshot,
            )
            .catch(() => runtime.lastMeasuredUsage),
      resolveSessionBridgePaths($),
    ])

  if (statusEnv === '0' || activity.isNonInteractive === true) {
    return { disabled: true, bandHidden: false, input: {}, view: {}, now }
  }

  const activeModel = await resolveCurrentMainModel($, runtime, activity, modelEnv)
  const useBedrock =
    useBedrockRaw === '1' ||
    BEDROCK_ARN_PATTERN.test(activeModel) ||
    /^(?:global|us|eu|apac|jp|us-gov)\.anthropic\./i.test(activeModel)
  const guardrailsExempt = await isHardGuardrailExempt($)
  const window =
    typeof usageSnapshot?.context.window === 'number' &&
    Number.isFinite(usageSnapshot.context.window) &&
    usageSnapshot.context.window > 0
      ? usageSnapshot.context.window
      : 0
  const tokens =
    typeof usageSnapshot?.context.tokens === 'number' &&
    Number.isFinite(usageSnapshot.context.tokens) &&
    usageSnapshot.context.tokens > 0
      ? usageSnapshot.context.tokens
      : undefined

  const buildResetThresholds =
    activity.isBuildActive === true && !guardrailsExempt
      ? await readBuildResetThresholds($, activity, activeModel, modelEnv)
      : undefined
  const buildTickThreshold =
    activity.isBuildActive === true && !guardrailsExempt
      ? Math.max(buildResetTickThresholdFor(activeModel, modelEnv), activity.buildResetNextTokens ?? 0)
      : undefined
  const autoHandoffThresholds =
    activity.isBuildActive !== true && !guardrailsExempt && activity.autoHandoffSilenced !== true
      ? await readAutoHandoffThresholds($, activity)
      : undefined

  const budget = resolveEffectiveTokenBudget({
    isBuildActive: activity.isBuildActive,
    isPlanActive: activity.isPlanActive,
    autoHandoffSilenced: activity.autoHandoffSilenced,
    guardrailsExempt,
    window,
    ...(buildResetThresholds !== undefined ? { buildResetThresholds } : {}),
    ...(buildTickThreshold !== undefined ? { buildTickThreshold } : {}),
    ...(autoHandoffThresholds !== undefined ? { autoHandoffThresholds } : {}),
  })

  const selectedDoc = selectStatusDocument({
    planId: activity.activePlanId,
    handoffId: activity.activeHandoffId,
    pendingPlanBuildId: activity.pendingPlanBuildId,
    isBuildActive: activity.isBuildActive,
    buildTargetKind: activity.buildTargetKind,
    isPlanActive: activity.isPlanActive,
    fromPickup: activity.fromPickup,
  })
  const docProgress =
    selectedDoc !== undefined
      ? (checklists.find(c => c.id === selectedDoc.id)?.progress ?? docs.find(d => d.id === selectedDoc.id)?.progress)
      : undefined

  const promptCache = usageSnapshot?.promptCache
  const activeSubagent = activeWorkdeskSubagentLabel(runtime)
  const input: WorkdeskStatusInput = {
    ...(activity.activePlanId !== undefined ? { planId: activity.activePlanId } : {}),
    ...(activity.activeHandoffId !== undefined ? { handoffId: activity.activeHandoffId } : {}),
    ...(activity.pendingPlanBuildId !== undefined ? { pendingPlanBuildId: activity.pendingPlanBuildId } : {}),
    ...(activity.pendingReplanId !== undefined ? { pendingReplanId: activity.pendingReplanId } : {}),
    isBuildActive: activity.isBuildActive,
    ...(activity.buildTargetKind !== undefined ? { buildTargetKind: activity.buildTargetKind } : {}),
    ...(activity.isPlanActive !== undefined ? { isPlanActive: activity.isPlanActive } : {}),
    ...(activity.fromPickup !== undefined ? { fromPickup: activity.fromPickup } : {}),
    ...(activity.autoHandoffPhase !== undefined ? { autoHandoffPhase: activity.autoHandoffPhase } : {}),
    ...(activity.buildResetTriggered !== undefined ? { buildResetTriggered: activity.buildResetTriggered } : {}),
    ...(activity.buildResetHard !== undefined ? { buildResetHard: activity.buildResetHard } : {}),
    ...(activity.buildVerifierOutcome !== undefined ? { buildVerifierOutcome: activity.buildVerifierOutcome } : {}),
    planReaderMissing: activity.pendingPlanBuildId !== undefined && activity.planReaderRan !== true,
    ...(docProgress !== undefined ? { docProgress } : {}),
    ...(activeModel !== '' ? { modelId: activeModel } : {}),
    modelEnv,
    useBedrock,
    ...(activeSubagent !== undefined ? { activeSubagent } : {}),
    ...(tokens !== undefined ? { tokens } : {}),
    ...(window > 0 ? { window } : {}),
    ...(budget.limitTokens !== undefined ? { limitTokens: budget.limitTokens } : {}),
    ...(budget.warnTokens !== undefined ? { warnTokens: budget.warnTokens } : {}),
    ...(promptCache !== undefined ? { promptCache } : {}),
    ...(promptCache === undefined && activity.detectedCacheTtl !== undefined
      ? { cacheTtl: activity.detectedCacheTtl }
      : {}),
    now,
    ...(usageSnapshot?.cost?.usd !== undefined ? { costUsd: usageSnapshot.cost.usd } : {}),
    ...(usageSnapshot?.cost?.hasUnknownPrice === true ? { costHasUnknownPrice: true } : {}),
  }

  const view = buildWorkdeskStatusView(input)
  const bandHidden =
    statusEnv === 'force' ? false : await isWorkdeskBandHidden($, bridgePaths.bandFlagPath)
  await writeWorkdeskStatusBridge($, runtime, bridgePaths.statusFilePath, view, now)

  return {
    disabled: false,
    bandHidden,
    input,
    view,
    ...(promptCache !== undefined ? { promptCache } : {}),
    now,
  }
}

async function syncStatusLine(
  $: EngineInterface,
  runtime: StatusLineRuntime,
  options?: { measure?: MeasuredUsageSnapshot; allowTerminalFallback?: boolean },
): Promise<void> {
  invalidateStatusRender($)
  const [statusEnv, activity, surfaces] = await Promise.all([
    $.env.get('WORKDESK_STATUSLINE').catch(() => undefined),
    read($, sessionActivity),
    $.session.surfaces().catch(() => [] as readonly string[]),
  ])
  if (statusEnv === '0' || activity.isNonInteractive === true) {
    cancelStatusCacheTimer(runtime)
    clearPinnedStatus($, runtime)
    return
  }
  const collected = await collectStatusData($, runtime, options?.measure)
  if (collected.disabled || collected.bandHidden) {
    clearPinnedStatus($, runtime)
    return
  }
  const hasTerminal = surfaces.includes('terminal')
  const hasNonTerminal = surfaces.some(surface => surface !== 'terminal')
  if (runtime.terminalStatusLineMounted && !hasNonTerminal) {
    clearPinnedStatus($, runtime)
    return
  }
  if (hasTerminal && !hasNonTerminal && !runtime.terminalStatusLineMounted && options?.allowTerminalFallback !== true) {
    return
  }
  const nextText = formatWorkdeskStatusLine(collected.input)
  if (nextText !== runtime.lastPinnedStatusText) {
    try {
      $.ui.status(nextText)
    } catch {
      // Ignore if host surface does not support ui.status
    }
    runtime.lastPinnedStatusText = nextText
  }
}

function armStatusCacheTimer(
  $: EngineInterface,
  runtime: StatusLineRuntime,
  promptCache: SessionPromptCache | undefined,
  now: number,
): void {
  cancelStatusCacheTimer(runtime)
  const delayMs = nextCacheStatusRefreshDelayMs(promptCache, now)
  if (delayMs === undefined || promptCache?.expiresAt === undefined) {
    return
  }
  const targetExpiresAt = promptCache.expiresAt
  try {
    runtime.cacheTimer = $.clock.after(delayMs, async () => {
      runtime.cacheTimer = undefined
      const [latestUsage, nowNow] = await Promise.all([
        $.session.usage().catch(() => undefined),
        nowMs($),
      ])
      if (latestUsage !== undefined) {
        runtime.lastMeasuredUsage = {
          context: latestUsage.context,
          ...(latestUsage.cost !== undefined ? { cost: latestUsage.cost } : {}),
          ...(latestUsage.promptCache !== undefined ? { promptCache: latestUsage.promptCache } : {}),
        }
      }
      const latestCache = latestUsage?.promptCache ?? runtime.lastMeasuredUsage?.promptCache
      await syncStatusLine($, runtime, { allowTerminalFallback: !runtime.terminalStatusLineMounted })
      if (
        latestCache?.isWarm === true &&
        latestCache.expiresAt !== undefined &&
        latestCache.expiresAt > nowNow &&
        latestCache.expiresAt >= targetExpiresAt
      ) {
        armStatusCacheTimer($, runtime, latestCache, nowNow)
      }
    })
  } catch {
    runtime.cacheTimer = undefined
  }
}

export { continueAfterBatonClear, nextCommandForBatonPass }

export const register: Register = on => {
  let autocompleteCache: { at: number; documents: ListedDocument[] } | undefined
  const spendUsageCache: { current: SpendUsageCache | undefined } = { current: undefined }
  const trimConfigCache: { current: TrimConfigState | undefined } = { current: undefined }
  const cacheExpiryState: { timer?: { cancel: () => void }; alertedFor?: number } = {}
  let isBatonPassOpen = false
  const lastLoopModel = new Map<string, string>()
  const turnPinnedModel = new Map<string, { pinned: string; rawAtStart: string } | null>()
  const stepWorkerAgentIds = new Set<string>()
  const planUpdaterAgentIds = new Set<string>()
  const planUpdaterRecordedLesson = new Set<string>()
  const planReaderAgentIds = new Set<string>()
  const planScoutAgentIds = new Set<string>()
  const verifierAgentIds = new Set<string>()
  const statusRuntime: StatusLineRuntime = {
    terminalStatusLineMounted: false,
    lastLoopModel,
    verifierAgentIds,
    planUpdaterAgentIds,
    stepWorkerAgentIds,
    planReaderAgentIds,
    planScoutAgentIds,
  }
  const stepWorkerWatches = new Map<string, StepWorkerWatch>()
  const scoutStepIndices = new Map<string, number>()
  const verifierTelemetry = new Map<string, { inspectedCode: boolean; ranBashCommands: string[] }>()
  const verifierMeta = new Map<
    string,
    { subagentType: string; model?: string; reportText?: string; reportStatus?: string; isAsync?: boolean }
  >()
  const setVerifierMeta = (
    agentId: string,
    entry: { subagentType: string; model?: string; reportText?: string; reportStatus?: string; isAsync?: boolean },
  ) => {
    if (!verifierMeta.has(agentId) && verifierMeta.size >= 50) {
      const oldestKey = verifierMeta.keys().next().value
      if (oldestKey !== undefined) {
        verifierMeta.delete(oldestKey)
      }
    }
    verifierMeta.set(agentId, entry)
  }
  const builderRanCommands: string[] = []
  const pendingDirectBuildScreenshots = new Set<string>()
  let buildThrash = {
    editedSinceLastBash: false,
    hasFailedSinceTick: false,
    postEditFailedBash: 0,
    editsSinceProgress: 0,
    editsByFile: new Map<string, number>(),
    failSignatures: new Map<string, number>(),
    failCommands: new Map<string, number>(),
    hasNudged: false,
  }
  const resetBuildThrash = () => {
    buildThrash = {
      editedSinceLastBash: false,
      hasFailedSinceTick: false,
      postEditFailedBash: 0,
      editsSinceProgress: 0,
      editsByFile: new Map<string, number>(),
      failSignatures: new Map<string, number>(),
      failCommands: new Map<string, number>(),
      hasNudged: false,
    }
  }
  const stepWorkerFailCommands = new Map<string, Map<string, number>>()
  const stepWorkerTurnWarned = new Set<string>()
  let activeOutputStyle: { name: string; isKeepingCodingInstructions: boolean } | null = null
  let focusStyleDrift: FocusStyleDrift = { narratedTools: false, denseWall: false }
  let plainTurnsSinceStyleCue = 0
  let lastTurnWasSlashCommand = false
  const resetFocusStyleState = (clearActiveStyle = false) => {
    if (clearActiveStyle) {
      activeOutputStyle = null
    }
    focusStyleDrift = { narratedTools: false, denseWall: false }
    plainTurnsSinceStyleCue = 0
    lastTurnWasSlashCommand = false
  }
  const cancelCacheExpiryTimer = () => {
    cacheExpiryState.timer?.cancel()
    cacheExpiryState.timer = undefined
  }

  on('prompt.compose', async ($, e, next) => {
    if (!e.traits.includes('teammate')) {
      activeOutputStyle = e.outputStyle
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('session.start', async ($, e, next) => {
    const graphRunner = (await $.env.get('WORKDESK_GRAPH_RUNNER').catch(() => undefined)) === '1'
    const nonInteractive = e.isInteractive === false || graphRunner
    await update($, sessionActivity, current => ({ ...current, isNonInteractive: nonInteractive }), {
      lasts: 'transcript',
    })
    await snapshotLiveTools($)
    const started = await next(e)
    await maybeSuggestClearResume($)
    await syncStatusLine($, statusRuntime)
    return started
  }).catch(($, e, next) => next(e))

  on('session.attach', async ($, e, next) => {
    const attached = await next(e)
    await syncStatusLine($, statusRuntime)
    return attached
  }).catch(($, e, next) => next(e))

  on('session.detach', async ($, e, next) => {
    const detached = await next(e)
    await syncStatusLine($, statusRuntime)
    return detached
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    const activity = e.agentId === undefined ? undefined : await read($, sessionActivity)
    const knownScout = e.agentId !== undefined && e.agentId === activity?.planScoutAgentId
    let call = e
    if (knownScout && !activity?.planScoutActive) return { deny: 'This planning scout is no longer authorized.' }
    if (call.tool === 'Bash' || FILE_CHANGING_TOOLS.includes(call.tool)) {
      const customAllowFile = await $.env.get('WORKDESK_BROWSER_ALLOWED_URLS_FILE').catch(() => undefined)
      if (isBrowserAllowlistTamperTool(call, customAllowFile)) {
        return { deny: BROWSER_ALLOW_MUTATION_DENY }
      }
    }
    if (activity?.planScoutActive) {
      const agent = knownScout
        ? { type: PLAN_SCOUT_AGENT }
        : (await $.agent.list().catch(() => undefined))?.find(({ id }) => id === e.agentId)
      if (agent === undefined) {
        return { deny: 'Cannot identify this child while the planning scout is active. Continue without this call.' }
      }
      if (agent.type === PLAN_SCOUT_AGENT) {
        if (e.agentId !== undefined && (scoutStepIndices.get(e.agentId) ?? 0) >= PLAN_SCOUT_WRAPUP_TURN) {
          return { deny: PLAN_SCOUT_WRAPUP_DENY }
        }
        const scoped = await scopedScoutCall($, e, activity.planScoutRoots ?? []).catch(() => undefined)
        if (scoped === undefined) {
          return {
            deny: 'The planning scout can only Read, Glob or Grep an explicit authorized checkout path. Do not read secrets, private configuration, Git metadata or another worktree.',
          }
        }
        call = scoped
      }
    }
    if (e.tool === 'Agent' && e.subagent_type === PLAN_SCOUT_AGENT && e.isolation !== undefined) {
      await update($, sessionActivity, current => ({ ...current, planScoutPending: false }), { lasts: 'transcript' })
      return { deny: `The planning scout must use the existing named checkouts. ${NO_PLAN_SCOUT}` }
    }
    if (e.tool === 'Agent' && e.subagent_type === STEP_WORKER_AGENT && e.isolation !== undefined) {
      return { deny: STEP_WORKER_ISOLATION_DENY }
    }
    if (e.tool === 'Agent' && BUILD_AGENTS.includes(e.subagent_type ?? '') && e.isolation !== undefined) {
      return { deny: BUILD_AGENT_ISOLATION_DENY }
    }
    let isStepWorkerCall = false
    let isPlanUpdaterCall = false
    let isPlanReaderCall = false
    let isPlanScoutCall = knownScout
    if (e.agentId !== undefined) {
      if (stepWorkerAgentIds.has(e.agentId)) {
        isStepWorkerCall = true
      } else if (planUpdaterAgentIds.has(e.agentId)) {
        isPlanUpdaterCall = true
      } else if (planReaderAgentIds.has(e.agentId)) {
        isPlanReaderCall = true
      } else if (planScoutAgentIds.has(e.agentId)) {
        isPlanScoutCall = true
      } else if (verifierAgentIds.has(e.agentId)) {
        // Known verifier subagent
      } else {
        const listedAgent = (await $.agent.list().catch(() => undefined))?.find(({ id }) => id === e.agentId)
        if (listedAgent?.type === STEP_WORKER_AGENT) {
          stepWorkerAgentIds.add(e.agentId)
          isStepWorkerCall = true
        } else if (listedAgent?.type === PLAN_UPDATER_AGENT) {
          planUpdaterAgentIds.add(e.agentId)
          isPlanUpdaterCall = true
        } else if (listedAgent?.type === PLAN_READER_AGENT) {
          planReaderAgentIds.add(e.agentId)
          isPlanReaderCall = true
        } else if (listedAgent?.type === PLAN_SCOUT_AGENT) {
          planScoutAgentIds.add(e.agentId)
          isPlanScoutCall = true
        }
      }
      if (
        (call.tool === 'EnterWorktree' || call.tool === 'ExitWorktree') &&
        (isStepWorkerCall || isPlanUpdaterCall || isPlanReaderCall || isPlanScoutCall || verifierTelemetry.has(e.agentId))
      ) {
        return { deny: WORKTREE_TOOL_DENY }
      }
      if (isPlanReaderCall) {
        if ((scoutStepIndices.get(e.agentId) ?? 0) >= PLAN_READER_WRAPUP_TURN) {
          return { deny: PLAN_READER_WRAPUP_DENY }
        }
        if (call.tool === 'Bash' && isPlanReaderDisallowedBash(call.command)) {
          return { deny: PLAN_READER_MUTATING_BASH_DENY }
        }
      }
      if (isStepWorkerCall) {
        if (isDocumentEdited(call)) {
          return { deny: STEP_WORKER_DOC_DENY }
        }
        if (call.tool === 'Bash') {
          const disallowed = isStepWorkerDisallowedBash(call.command)
          if (disallowed !== undefined) {
            return {
              deny:
                disallowed.reason === 'doc'
                  ? STEP_WORKER_DOC_DENY
                  : disallowed.reason === 'cli'
                    ? STEP_WORKER_CLI_DENY
                    : STEP_WORKER_GIT_DENY,
            }
          }
        }
        const workerWatch = stepWorkerWatches.get(e.agentId)
        if (
          workerWatch !== undefined &&
          workerWatch.cacheTtl === '5m' &&
          workerWatch.wasWarmAtSpawn === true &&
          FILE_CHANGING_TOOLS.includes(call.tool)
        ) {
          const now = await nowMs($)
          const nearExpiry =
            workerWatch.cacheExpiresAt !== undefined
              ? workerWatch.cacheExpiresAt - now > 0 &&
                workerWatch.cacheExpiresAt - now <= STEP_WORKER_URGENT_REMAINING_MS
              : now - workerWatch.startedAt >= STEP_WORKER_URGENT_ELAPSED_MS
          if (nearExpiry) {
            workerWatch.stage = 2
            return { deny: STEP_WORKER_CACHE_HARD_DENY }
          }
        }
      }
      if (isPlanUpdaterCall) {
        if (
          (scoutStepIndices.get(e.agentId) ?? 0) >= PLAN_UPDATER_WRAPUP_TURN &&
          !(call.tool === 'Bash' && isPlanUpdaterWrapupAllowedBash(call.command))
        ) {
          return { deny: PLAN_UPDATER_WRAPUP_DENY }
        }
        const disallowed = isPlanUpdaterDisallowedTool(call, activity?.activePlanId)
        if (disallowed !== undefined) {
          return {
            deny: disallowed === 'repo' ? PLAN_UPDATER_REPO_EDIT_DENY : PLAN_UPDATER_NON_PLAN_DOC_DENY,
          }
        }
      }
    }
    if (e.agentId === undefined) {
      const mainActivity = await read($, sessionActivity)
      if ((call.tool === 'EnterWorktree' || call.tool === 'ExitWorktree') && mainActivity.isBuildActive) {
        return { deny: WORKTREE_TOOL_DENY }
      }
      const exempt = await isGuardrailExempt($, mainActivity)
      if (!exempt) {
        const buildResetTargetId = mainActivity.activePlanId ?? mainActivity.activeHandoffId
        const buildResetTargetKind: 'plan' | 'handoff' = mainActivity.activePlanId !== undefined ? 'plan' : 'handoff'
        if (
          mainActivity.isBuildActive &&
          buildResetTargetId !== undefined &&
          mainActivity.buildResetTriggered === true &&
          !isBuildResetSafeTool($, call)
        ) {
          const usage = mainActivity.buildResetHard === true ? undefined : await readLiveUsage($)
          if (isBuildResetGraceExpired(mainActivity, usage)) {
            if (mainActivity.buildResetHard !== true) {
              await update($, sessionActivity, current => ({ ...current, buildResetHard: true }), {
                lasts: 'transcript',
              })
            }
            return { deny: buildResetDenyMessage(buildResetTargetId, buildResetTargetKind) }
          }
        }
        if (mainActivity.autoHandoffPhase === 'saved' && !isHandoffSafeTool($, call)) {
          return { deny: AUTO_HANDOFF_ALREADY_SAVED_DENY }
        }
        if (mainActivity.autoHandoffPhase === 'required' && !isHandoffSafeTool($, call)) {
          const existingHandoffId = await resolveAndSyncActiveHandoff($, mainActivity)
          return { deny: autoHandoffDenyMessage(existingHandoffId) }
        }
        if (mainActivity.autoHandoffPhase === 'winding_down' && !isHandoffSafeTool($, call)) {
          const usage = await readLiveUsage($)
          if (isGraceExpired(mainActivity, usage)) {
            await update($, sessionActivity, current => ({ ...current, autoHandoffPhase: 'required' as const }), {
              lasts: 'transcript',
            })
            const existingHandoffId = await resolveAndSyncActiveHandoff($, mainActivity)
            return { deny: autoHandoffDenyMessage(existingHandoffId) }
          }
        }
      }
      if (
        mainActivity.isBuildActive &&
        mainActivity.buildTargetKind !== 'handoff' &&
        call.tool === 'Bash' &&
        MARK_VERIFIED_COMMAND_PATTERN.test(call.command.split('<<')[0] ?? '') &&
        !/\s--clear(?:\s|$)/.test(call.command.split('<<')[0] ?? '')
      ) {
        if (pendingDirectBuildScreenshots.size > 0) {
          const list = [...pendingDirectBuildScreenshots].join(', ')
          return {
            deny: `Workdesk screenshot gate: workdesk browser verify captured screenshot(s) not yet added to the plan (${list}). Attach them with \`workdesk tick "<plan file>" <step> --screenshot "<path>"\` (or embed \`![After: ...](...)\` and run \`workdesk check\`), then complete visual verification before running \`workdesk mark-verified\`.`,
          }
        }
        if (mainActivity.buildVerifierOutcome !== 'passed') {
          const [sessionModel, modelEnv, locoHome] = await Promise.all([
            $.session.model().catch(() => ''),
            readModelEnv($),
            $.env.get('LOCO_HOME').catch(() => undefined),
          ])
          const effectiveModel = lastLoopModel.get('main') ?? mainActivity.buildPinnedModel ?? sessionModel
          const isLocal =
            LOCAL_MODEL_PATTERN.test(effectiveModel) ||
            (modelFamily(effectiveModel, modelEnv) === 'unknown' &&
              !BEDROCK_ARN_PATTERN.test(effectiveModel) &&
              locoHome !== undefined)
          if (!isLocal) {
            const detail =
              mainActivity.buildVerifierReason !== undefined
                ? ` Reason: ${mainActivity.buildVerifierReason}.`
                : mainActivity.buildVerifierOutcome === undefined
                  ? ' No independent Sonnet verification has completed on the current state yet.'
                  : ''
            return { deny: `${MARK_VERIFIED_GATE_DENY}${detail}` }
          }
        }
      }
      if (
        mainActivity.isBuildActive &&
        mainActivity.buildTargetKind !== 'handoff' &&
        mainActivity.activePlanId !== undefined &&
        isDocumentEdited(call)
      ) {
        const targetPath = extractTargetFilePath(call) ?? ''
        if (targetPath.includes(mainActivity.activePlanId)) {
          const beforeText = await $.fs.read(targetPath).catch(() => undefined)
          if (beforeText !== undefined) {
            let afterText: string | undefined
            if (call.tool === 'Write' && typeof call.content === 'string') {
              afterText = call.content
            } else if (
              call.tool === 'Edit' &&
              typeof call.old_string === 'string' &&
              typeof call.new_string === 'string' &&
              beforeText.includes(call.old_string)
            ) {
              const replacement = call.new_string
              afterText =
                call.replace_all === true
                  ? beforeText.replaceAll(call.old_string, () => replacement)
                  : beforeText.replace(call.old_string, () => replacement)
            }
            if (afterText !== undefined && normalizePlanContract(beforeText) !== normalizePlanContract(afterText)) {
              return { deny: PLAN_CONTRACT_TAMPER_DENY }
            }
          }
        }
      }
      if (
        call.tool === 'Skill' &&
        typeof call.skill === 'string' &&
        PICKUP_SKILL_PATTERN.test(call.skill)
      ) {
        const pickupUpdate = extractPickupHandoffUpdate(call.args ?? '', 'nothing to pick')
        if (pickupUpdate !== undefined) {
          await update($, sessionActivity, current => ({ ...current, ...pickupUpdate }), {
            lasts: 'transcript',
          })
        }
      }
      if (
        call.tool === 'Bash' &&
        !mainActivity.newHandoffRequested &&
        (mainActivity.activeHandoffId !== undefined || mainActivity.activePlanId !== undefined) &&
        rewriteHandoffSaveWithReplaces(call, '2026-01-01-000000-probe') !== call
      ) {
        const existingHandoffId = await resolveAndSyncActiveHandoff($, mainActivity)
        if (existingHandoffId !== undefined) {
          call = rewriteHandoffSaveWithReplaces(call, existingHandoffId)
        }
      }
    }
    const isCandidateFileEdit =
      FILE_CHANGING_TOOLS.includes(call.tool) &&
      !isDocumentEdited(call) &&
      !((call.tool === 'Write' || call.tool === 'Edit') && PLAN_DRAFT_PATH_PATTERN.test(call.file_path))
    const isCandidateBashEdit = call.tool === 'Bash' && isBashRepoMutating(call.command)
    // Only block Sonnet subagents (never block the user's own main session when they explicitly choose Sonnet/Opus)
    if (e.agentId !== undefined && (isCandidateFileEdit || isCandidateBashEdit)) {
      const allowSonnet = await $.env.get('WORKDESK_ALLOW_SONNET_EDITS').catch(() => undefined)
      if (allowSonnet !== '1') {
        const loopModel =
          lastLoopModel.get(e.agentId) ??
          (await $.agent.list().catch(() => undefined))?.find(({ id }) => id === e.agentId)?.model
        if (modelFamily(loopModel, await readModelEnv($)) === 'sonnet') {
          if (isCandidateBashEdit) {
            return { deny: SONNET_CODE_EDIT_DENY }
          }
          const targetPath =
            call.tool === 'NotebookEdit'
              ? 'notebook_path' in call && typeof call.notebook_path === 'string'
                ? call.notebook_path
                : ''
              : call.tool === 'Edit' || call.tool === 'Write'
                ? call.file_path
                : ''
          const [repo, cwd] = await Promise.all([
            $.session.repo().catch(() => null),
            $.session.cwd().catch(() => ''),
          ])
          const checkoutRoot = repo?.root ?? cwd
          if (checkoutRoot === '' || isPathInsideRoot(targetPath, checkoutRoot)) {
            return { deny: SONNET_CODE_EDIT_DENY }
          }
        }
      }
    }
    const answer = await next(call)
    if (
      e.agentId === undefined &&
      e.tool === 'Agent' &&
      e.subagent_type === PLAN_SCOUT_AGENT &&
      (await read($, sessionActivity)).planScoutActive
    ) {
      await update($, sessionActivity, current => ({ ...current, planScoutActive: false, planScoutRoots: [] }), {
        lasts: 'transcript',
      })
    }

    if (answer.deny === undefined) {
      const documentEdited = isDocumentEdited(e)
      const tickCommand = isTickCommand(e)
      const markVerifiedCommand =
        e.tool === 'Bash' && MARK_VERIFIED_COMMAND_PATTERN.test(e.command.split('<<')[0] ?? '')
      const saveCommand = isSaveCommand(e)
      const workCall = isWork(e, answer.isReadOnly === true)
      let didWork = false

      if (documentEdited || isSaveOrCheckCommand(e)) {
        autocompleteCache = undefined
      }

      const isKnownReadOnlyChild =
        isPlanReaderCall || isPlanScoutCall || (e.agentId !== undefined && verifierAgentIds.has(e.agentId))
      if (documentEdited || tickCommand || saveCommand) {
        if (e.agentId === undefined) {
          resetBuildThrash()
        }
        await update(
          $,
          sessionActivity,
          current => ({ ...current, callsSinceCheckpoint: 0, hasNudgedCheckpoint: false }),
          { lasts: 'transcript' },
        )
        if (documentEdited || tickCommand) {
          await syncEditedChecklists($, editedDocumentIdsOf(e, answer.text ?? ''))
        }
      } else if (
        workCall &&
        !isStepWorkerCall &&
        !isPlanUpdaterCall &&
        !isKnownReadOnlyChild &&
        !(await isReadOnlyPlanAgent($, e.agentId))
      ) {
        didWork = true
        await rememberWork($)
        await update(
          $,
          sessionActivity,
          current => ({
            ...current,
            workCalls: current.workCalls + 1,
            callsSinceCheckpoint: current.callsSinceCheckpoint + 1,
          }),
          { lasts: 'transcript' },
        )
      } else if (e.agentId === undefined && !workCall) {
        await update(
          $,
          sessionActivity,
          current => ({ ...current, readCalls: (current.readCalls ?? 0) + 1 }),
          { lasts: 'transcript' },
        )
      }

      let verifierGuardNotes: string[] = []

      if (isPlanUpdaterCall && e.agentId !== undefined) {
        if (
          call.tool === 'Bash' &&
          isBuildLessonsRecordBash(call.command) &&
          answer.isError !== true &&
          isBuildLessonsRecordSavedOutput(answer.text ?? '')
        ) {
          if (planUpdaterRecordedLesson.size >= 50) {
            const oldest = planUpdaterRecordedLesson.values().next().value
            if (oldest !== undefined) planUpdaterRecordedLesson.delete(oldest)
          }
          planUpdaterRecordedLesson.add(e.agentId)
        } else if (
          FILE_CHANGING_TOOLS.includes(call.tool) &&
          answer.isError !== true &&
          !planUpdaterRecordedLesson.has(e.agentId)
        ) {
          verifierGuardNotes.push(PLAN_UPDATER_EDIT_BEFORE_LESSON_NOTE)
        }
      }

      if (e.agentId === undefined && e.tool === 'Bash') {
        if (isCheckCommandExecutionSuccessful(e.command, answer)) {
          builderRanCommands.push(e.command)
          for (const runCheckInner of extractRunCheckUnderlyingCommands(e.command)) {
            builderRanCommands.push(runCheckInner)
          }
          const directShots = extractDirectBrowserScreenshots(e.command, answer.text ?? '')
          if (directShots.length > 0 && (await read($, sessionActivity)).isBuildActive) {
            for (const shot of directShots) {
              if (pendingDirectBuildScreenshots.size >= 20) {
                const oldest = pendingDirectBuildScreenshots.values().next().value
                if (oldest !== undefined) pendingDirectBuildScreenshots.delete(oldest)
              }
              pendingDirectBuildScreenshots.add(shot)
            }
          }
        }
        if (tickCommand && answer.isError !== true && pendingDirectBuildScreenshots.size > 0) {
          for (const shot of pendingDirectBuildScreenshots) {
            const unprefixed = shot.replace(/^\/private(?=\/(?:var|tmp)\/)/, '')
            if (e.command.includes(shot) || e.command.includes(unprefixed)) {
              pendingDirectBuildScreenshots.delete(shot)
            }
          }
          if (pendingDirectBuildScreenshots.size > 0) {
            const actForShot = await read($, sessionActivity)
            if (actForShot.isBuildActive && actForShot.buildTargetKind !== 'handoff') {
              const remaining = [...pendingDirectBuildScreenshots]
              verifierGuardNotes.push(
                `Workdesk screenshot reminder: direct \`workdesk browser\` screenshot(s) are not yet added to the plan (${remaining.join(', ')}). Attach them with \`workdesk tick "<plan file>" <step> --screenshot "${remaining[0]}"\` (or embed \`![After: ...](...)\` and run \`workdesk check\`) before verification.`,
              )
            }
          }
        }
      } else if (e.agentId === undefined && documentEdited && answer.isError !== true && pendingDirectBuildScreenshots.size > 0) {
        const editedText =
          call.tool === 'Write'
            ? typeof call.content === 'string'
              ? call.content
              : ''
            : call.tool === 'Edit'
              ? typeof call.new_string === 'string'
                ? call.new_string
                : ''
              : ''
        if (/\bNo screenshot:/i.test(editedText)) {
          pendingDirectBuildScreenshots.clear()
        } else {
          for (const shot of pendingDirectBuildScreenshots) {
            const unprefixed = shot.replace(/^\/private(?=\/(?:var|tmp)\/)/, '')
            if (editedText.includes(shot) || editedText.includes(unprefixed)) {
              pendingDirectBuildScreenshots.delete(shot)
            }
          }
        }
      } else if (
        e.agentId !== undefined &&
        !isStepWorkerCall &&
        !isPlanUpdaterCall &&
        !isPlanReaderCall &&
        !isPlanScoutCall &&
        !stepWorkerAgentIds.has(e.agentId) &&
        (e.tool === 'Read' || e.tool === 'Bash' || ['Grep', 'Glob', 'LSP'].includes(e.tool))
      ) {
        let telemetry = verifierTelemetry.get(e.agentId)
        if (telemetry === undefined) {
          const listedAgent = (await $.agent.list().catch(() => undefined))?.find(({ id }) => id === e.agentId)
          if (listedAgent?.type === BUILD_VERIFIER_AGENT) {
            telemetry = { inspectedCode: false, ranBashCommands: [] }
            verifierTelemetry.set(e.agentId, telemetry)
          }
        }
        if (telemetry !== undefined) {
          if (e.tool === 'Bash') {
            if (isCheckCommandExecutionSuccessful(e.command, answer)) {
              telemetry.ranBashCommands.push(e.command)
              for (const runCheckInner of extractRunCheckUnderlyingCommands(e.command)) {
                telemetry.ranBashCommands.push(runCheckInner)
              }
            }
          } else {
            telemetry.inspectedCode = true
          }
        }
      }

      if (
        e.agentId === undefined &&
        e.tool === 'Agent' &&
        e.subagent_type === PLAN_READER_AGENT &&
        answer.isError !== true
      ) {
        await update($, sessionActivity, current => ({ ...current, planReaderRan: true }), {
          lasts: 'transcript',
        })
        await syncStatusLine($, statusRuntime)
      }

      if (
        e.agentId === undefined &&
        e.tool === 'Agent' &&
        e.subagent_type === HARD_STEP_AGENT &&
        extractHardStepPlanFix(answer)
      ) {
        const currentActivity = await read($, sessionActivity)
        if (currentActivity.activePlanId !== undefined) {
          await update(
            $,
            sessionActivity,
            current => ({ ...current, pendingReplanId: currentActivity.activePlanId }),
            { lasts: 'transcript' },
          )
        }
      }

      if (
        e.agentId === undefined &&
        e.tool === 'Agent' &&
        e.subagent_type === PLAN_UPDATER_AGENT
      ) {
        const currentActivity = await read($, sessionActivity)
        if (isPlanUpdaterNeedsUser(answer)) {
          if (currentActivity.activePlanId !== undefined) {
            await update(
              $,
              sessionActivity,
              current => ({ ...current, pendingReplanId: currentActivity.activePlanId }),
              { lasts: 'transcript' },
            )
          }
        } else if (currentActivity.pendingReplanId !== undefined) {
          await update($, sessionActivity, current => ({ ...current, pendingReplanId: undefined }), {
            lasts: 'transcript',
          })
        }
      }

      const agentResultObj =
        e.tool === 'Agent' && answer.result !== null && typeof answer.result === 'object'
          ? (answer.result as { agentId?: unknown; agentType?: unknown; status?: unknown })
          : undefined
      const verifierSubagentType =
        e.agentId === undefined && e.tool === 'Agent'
          ? e.subagent_type === FOCUSED_VERIFIER_AGENT || e.subagent_type === BUILD_VERIFIER_AGENT
            ? e.subagent_type
            : typeof agentResultObj?.agentType === 'string' &&
                (agentResultObj.agentType === FOCUSED_VERIFIER_AGENT ||
                  agentResultObj.agentType === BUILD_VERIFIER_AGENT)
              ? agentResultObj.agentType
              : undefined
          : undefined
      if (verifierSubagentType !== undefined) {
        const childId = typeof agentResultObj?.agentId === 'string' ? agentResultObj.agentId : undefined
        if (agentResultObj?.status === 'async_launched' || agentResultObj?.status === 'remote_launched') {
          if (childId !== undefined) {
            const existingMeta = verifierMeta.get(childId)
            setVerifierMeta(childId, { subagentType: verifierSubagentType, ...existingMeta, isAsync: true })
          }
          await update(
            $,
            sessionActivity,
            current => ({
              ...current,
              buildVerifierOutcome: undefined,
              buildVerifierReason: `${verifierSubagentType} is still running in the background`,
            }),
            { lasts: 'transcript' },
          )
        } else {
          const meta = childId !== undefined ? verifierMeta.get(childId) : undefined
          if (childId !== undefined) {
            verifierMeta.delete(childId)
          }
          const finalized = await finalizeVerifierOutcome($, verifierTelemetry, {
            subagentType: verifierSubagentType,
            childId,
            answer,
            reportedText: meta?.reportText,
            reportStatus: meta?.reportStatus,
            fallbackModel: (childId !== undefined ? lastLoopModel.get(childId) : undefined) ?? meta?.model,
          })
          verifierGuardNotes.push(...finalized.guardNotes)
        }
      } else if (!answer.isError && !isKnownReadOnlyChild && !(await isReadOnlyPlanAgent($, e.agentId))) {
        const markVerifiedClearCommand =
          markVerifiedCommand && /\s--clear(?:\s|$)/.test(e.command.split('<<')[0] ?? '')
        const isVerificationBashEdit =
          call.tool === 'Bash' && !markVerifiedCommand && isBashVerificationInvalidating(call.command)
        if (isCandidateFileEdit || isVerificationBashEdit) {
          builderRanCommands.length = 0
          pendingDirectBuildScreenshots.clear()
        }
        const currentAct = await read($, sessionActivity)
        const editedIds = documentEdited || tickCommand ? editedDocumentIdsOf(e, answer.text ?? '') : []
        const activePlanTouched =
          (documentEdited || tickCommand) &&
          (currentAct.activePlanId !== undefined
            ? editedIds.includes(currentAct.activePlanId) || (tickCommand && editedIds.length === 0)
            : (documentEdited && /[/\\]Plans[/\\]/i.test(extractTargetFilePath(call) ?? '')) || tickCommand)
        if (
          (isCandidateFileEdit || isVerificationBashEdit || activePlanTouched || markVerifiedClearCommand) &&
          currentAct.buildVerifierOutcome !== undefined
        ) {
          const editedFile = isCandidateFileEdit ? extractTargetFilePath(call) : undefined
          const invalidationReason = markVerifiedClearCommand
            ? 'verification was cleared via workdesk mark-verified --clear'
            : isCandidateFileEdit
              ? `working tree was modified by ${call.tool}${editedFile ? ` (${editedFile})` : ''} after verification`
              : activePlanTouched
                ? 'the active plan document was modified after verification'
                : 'working tree was modified by a mutating Bash command after verification'
          await update(
            $,
            sessionActivity,
            current => ({
              ...current,
              buildVerifierOutcome: undefined,
              buildVerifierReason: invalidationReason,
            }),
            { lasts: 'transcript' },
          )
        }
      }

      await rememberOpened($, documentsOpenedBy(e, answer.text ?? ''))

      if (e.agentId === undefined) {
        const savedHandoffId = extractSavedHandoffId(call, answer.text ?? '')
        let afterActivity = await read($, sessionActivity)

        if (
          didWork &&
          !afterActivity.hasNudgedOpusModel &&
          !afterActivity.hasPlanned &&
          afterActivity.fromPickup !== true &&
          afterActivity.workCalls >= OPUS_TOAST_MIN_WORK_CALLS
        ) {
          const opusToastEnv = await $.env.get('WORKDESK_OPUS_TOAST').catch(() => undefined)

          if (opusToastEnv !== '0') {
            const [model, modelEnv] = await Promise.all([$.session.model().catch(() => ''), readModelEnv($)])
            const effectiveModel = lastLoopModel.get('main') ?? model

            if (modelFamily(effectiveModel, modelEnv) === 'opus') {
              await update($, sessionActivity, current => ({ ...current, hasNudgedOpusModel: true }), {
                lasts: 'transcript',
              })
              $.ui.toast(
                'Workdesk: Multi-step edits on Opus — /workdesk:plan + /workdesk:build keeps routine steps verified at lower cost (set WORKDESK_OPUS_TOAST=0 to hide).',
              )
            }
          }
        }

        if (
          savedHandoffId !== undefined &&
          (afterActivity.autoHandoffPhase === 'winding_down' || afterActivity.autoHandoffPhase === 'required')
        ) {
          const linkedPlanId = extractLinkedPlanId(call)
          const replacedHandoffId = extractReplacedHandoffId(call, answer.text ?? '')
          const isComplete = isHandoffSaveComplete(call)
          const readyCounts = extractHandoffReadyCounts(answer.text ?? '')
          await update(
            $,
            sessionActivity,
            current => ({
              ...current,
              activeHandoffId: savedHandoffId,
              pendingPickupHandoff: false,
              newHandoffRequested: false,
              autoHandoffPhase: 'saved' as const,
              autoHandoffSavedId: savedHandoffId,
              autoHandoffReplacedId: replacedHandoffId,
              autoHandoffLinkedPlanId: linkedPlanId,
              autoHandoffComplete: isComplete,
              autoHandoffOpenItems: readyCounts?.open,
              autoHandoffReadyItems: readyCounts?.ready,
              autoHandoffGraceCalls: 0,
            }),
            { lasts: 'transcript' },
          )
          const updatedClause =
            replacedHandoffId === undefined ? '' : ` (updated #handoff:${replacedHandoffId})`
          return {
            ...answer,
            context: [
              ...(answer.context ?? []),
              isComplete
                ? `Workdesk Auto-Handoff: Saved #handoff:${savedHandoffId}${updatedClause} with no remaining next steps. Summarize what was completed and stop.`
                : `Workdesk Auto-Handoff: Saved #handoff:${savedHandoffId}${updatedClause}. Reply with a 2-line summary of the current state and first next step, and stop immediately.`,
            ],
          }
        }

        const archivedDoc = extractArchivedDocument(call, answer.text ?? '')
        if (archivedDoc !== undefined) {
          const currentChecklists = await read($, openChecklists)
          if (currentChecklists.some(checklist => checklist.id === archivedDoc.id)) {
            await update(
              $,
              openChecklists,
              checklists => checklists.filter(checklist => checklist.id !== archivedDoc.id),
              { lasts: 'transcript' },
            )
          }
        }
        const handoffUpdate = extractHandoffTrackingUpdate(call, answer.text ?? '', afterActivity)
        const planUpdate = extractPlanTrackingUpdate(call, answer.text ?? '', afterActivity)
        const savedPlanId = SAVED_PLAN_LINE_PATTERN.exec(answer.text ?? '')?.[1]
        const autoHandoffInProgress =
          afterActivity.autoHandoffPhase === 'winding_down' ||
          afterActivity.autoHandoffPhase === 'required' ||
          afterActivity.autoHandoffPhase === 'saved'
        const archivedUpdate: Partial<SessionActivity> =
          archivedDoc === undefined
            ? {}
            : {
                ...(archivedDoc.kind === 'handoff' && afterActivity.activeHandoffId === archivedDoc.id
                  ? { activeHandoffId: undefined }
                  : {}),
                ...(archivedDoc.kind === 'plan' && afterActivity.activePlanId === archivedDoc.id
                  ? { activePlanId: undefined }
                  : {}),
                ...(archivedDoc.kind === 'plan' && afterActivity.pendingPlanBuildId === archivedDoc.id
                  ? { pendingPlanBuildId: undefined }
                  : {}),
                ...(archivedDoc.kind === 'plan' && afterActivity.pendingReplanId === archivedDoc.id
                  ? { pendingReplanId: undefined }
                  : {}),
              }
        const pivotedOffPlan =
          afterActivity.isPlanActive === true &&
          (afterActivity.planPlainTurns ?? 0) > 0 &&
          isCandidateFileEdit
        const planPathIdPattern = /\/Plans\/(?:[^/\s]+\/)?(\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9-]+)\.md\b/i
        const editedTargetPath = documentEdited ? extractTargetFilePath(call) : undefined
        const checkTargetId =
          call.tool === 'Bash' &&
          /\b(?:workdesk|workdesk\.mjs)["']?\s+check\b/.test(call.command.split('<<')[0] ?? '') &&
          (answer.text ?? '').includes('follows the plan layout')
            ? (planPathIdPattern.exec(answer.text ?? '')?.[1] ?? planPathIdPattern.exec(call.command)?.[1])
            : undefined
        const editedPlanId =
          editedTargetPath !== undefined ? planPathIdPattern.exec(editedTargetPath)?.[1] : undefined
        const activePlanForCaps = planUpdate?.activePlanId ?? afterActivity.activePlanId ?? editedPlanId ?? checkTargetId
        if (savedPlanId !== undefined) {
          await $.store.delete(`build-caps:${savedPlanId}`).catch(() => undefined)
        } else if (
          e.agentId === undefined &&
          afterActivity.isPlanActive === true &&
          activePlanForCaps !== undefined &&
          answer.isError !== true &&
          ((editedTargetPath !== undefined && editedTargetPath.includes(activePlanForCaps)) ||
            checkTargetId !== undefined)
        ) {
          await $.store.delete(`build-caps:${activePlanForCaps}`).catch(() => undefined)
        }
        const trackingUpdate: Partial<SessionActivity> = {
          ...handoffUpdate,
          ...planUpdate,
          ...archivedUpdate,
          ...(savedHandoffId !== undefined ? { newHandoffRequested: false } : {}),
          ...(savedPlanId !== undefined
            ? {
                isPlanActive: false,
                planPlainTurns: 0,
                planReaderRan: false,
                ...(!autoHandoffInProgress ? { pendingPlanBuildId: savedPlanId } : {}),
              }
            : pivotedOffPlan
              ? { isPlanActive: false, planPlainTurns: 0 }
              : {}),
        }
        if (Object.keys(trackingUpdate).length > 0) {
          await update($, sessionActivity, current => ({ ...current, ...trackingUpdate }), {
            lasts: 'transcript',
          })
          afterActivity = { ...afterActivity, ...trackingUpdate }
        }
        if (
          Object.keys(trackingUpdate).length > 0 ||
          documentEdited ||
          tickCommand ||
          saveCommand ||
          archivedDoc !== undefined ||
          verifierSubagentType !== undefined
        ) {
          await syncStatusLine($, statusRuntime)
        }

        const afterHardExempt = await isHardGuardrailExempt($)
        const buildResetTargetId = afterActivity.activePlanId ?? afterActivity.activeHandoffId
        const buildResetTargetKind: 'plan' | 'handoff' = afterActivity.activePlanId !== undefined ? 'plan' : 'handoff'
        const hasBuildResetTarget = afterActivity.isBuildActive && buildResetTargetId !== undefined
        if (hasBuildResetTarget && !afterHardExempt) {
          if (afterActivity.buildResetTriggered === true) {
            if ((documentEdited || tickCommand) && afterActivity.buildResetHard !== true) {
              await update($, sessionActivity, current => ({ ...current, buildResetHard: true }), {
                lasts: 'transcript',
              })
              return {
                ...answer,
                context: [
                  ...(answer.context ?? []),
                  ...verifierGuardNotes,
                  buildResetTickedNote(buildResetTargetId, buildResetTargetKind),
                ],
              }
            }
            if (!isBuildResetSafeTool($, call) && afterActivity.buildResetHard !== true) {
              const nextGrace = (afterActivity.buildResetGraceCalls ?? 0) + 1
              const usage = await readLiveUsage($)
              if (
                nextGrace >= BUILD_RESET_GRACE_WORK_CALLS ||
                (usage !== undefined &&
                  usage.percent >=
                    (afterActivity.buildResetTriggerPct ?? DEFAULT_AUTO_HANDOFF_PCT) + BUILD_RESET_HARD_HEADROOM_PCT)
              ) {
                await update(
                  $,
                  sessionActivity,
                  current => ({ ...current, buildResetHard: true, buildResetGraceCalls: nextGrace }),
                  { lasts: 'transcript' },
                )
                return {
                  ...answer,
                  context: [
                    ...(answer.context ?? []),
                    ...verifierGuardNotes,
                    buildResetGraceEndedNote(buildResetTargetId, buildResetTargetKind),
                  ],
                }
              }
              await update($, sessionActivity, current => ({ ...current, buildResetGraceCalls: nextGrace }), {
                lasts: 'transcript',
              })
            }
          } else if (documentEdited || tickCommand) {
            const progMatch = /^Progress:\s*(\d+)\/(\d+)\s*$/m.exec(answer.text ?? '')
            const hasRemaining =
              progMatch !== null
                ? Number(progMatch[1]) < Number(progMatch[2])
                : (await read($, openChecklists)).some(
                    item => item.id === buildResetTargetId && hasItemsLeft(item.progress),
                  )
            if (hasRemaining) {
              const [usage, modelEnv, sessionModel] = await Promise.all([
                readLiveUsage($),
                readModelEnv($),
                $.session.model().catch(() => ''),
              ])
              const activeModel = lastLoopModel.get('main') ?? afterActivity.buildPinnedModel ?? sessionModel
              const tickBase = buildResetTickThresholdFor(activeModel, modelEnv)
              const tickLimit = Math.max(tickBase, afterActivity.buildResetNextTokens ?? 0)
              if (usage !== undefined && usage.hasTokens && usage.tokens >= tickLimit) {
                await update(
                  $,
                  sessionActivity,
                  current => ({
                    ...current,
                    buildResetTriggered: true,
                    buildResetHard: true,
                    buildResetGraceCalls: 0,
                    buildResetTriggerPct: usage.percent,
                  }),
                  { lasts: 'transcript' },
                )
                return {
                  ...answer,
                  context: [
                    ...(answer.context ?? []),
                    ...verifierGuardNotes,
                    buildResetTickedNote(buildResetTargetId, buildResetTargetKind),
                  ],
                }
              }
            }
          } else if (
            hasEnoughActivity(afterActivity, AUTO_HANDOFF_MIN_WORK_CALLS) &&
            !saveCommand &&
            !isBuildResetSafeTool($, call)
          ) {
            const [usage, modelEnv, sessionModel] = await Promise.all([
              readLiveUsage($),
              readModelEnv($),
              $.session.model().catch(() => ''),
            ])
            const activeModel = lastLoopModel.get('main') ?? afterActivity.buildPinnedModel ?? sessionModel
            const thresholds = await readBuildResetThresholds($, afterActivity, activeModel, modelEnv)
            if (usage !== undefined && shouldTriggerBuildReset(usage, thresholds)) {
              await update(
                $,
                sessionActivity,
                current => ({
                  ...current,
                  buildResetTriggered: true,
                  buildResetHard: false,
                  buildResetGraceCalls: 0,
                  buildResetTriggerPct: usage.percent,
                }),
                { lasts: 'transcript' },
              )
              return {
                ...answer,
                context: [
                  ...(answer.context ?? []),
                  ...verifierGuardNotes,
                  buildResetNote(usage, thresholds, buildResetTargetId, buildResetTargetKind),
                ],
              }
            }
          }
        }
        let thrashNote: string | undefined
        if (afterActivity.isBuildActive) {
          if (call.tool === 'Agent' && (call.subagent_type === PLAN_UPDATER_AGENT || call.subagent_type === HARD_STEP_AGENT)) {
            resetBuildThrash()
          } else {
            const knownBuildModel = lastLoopModel.get('main') ?? afterActivity.buildPinnedModel
            const [activeBuildModel, modelEnv] = await Promise.all([
              knownBuildModel !== undefined ? Promise.resolve(knownBuildModel) : $.session.model().catch(() => ''),
              readModelEnv($),
            ])
            if (modelFamily(activeBuildModel, modelEnv) === 'haiku') {
              let sameFileTrigger: string | undefined
              let identicalFailTrigger: string | undefined
              let identicalFailCount = BUILD_THRASH_IDENTICAL_FAILS
              if (isCandidateFileEdit) {
                buildThrash.editsSinceProgress += 1
                buildThrash.editedSinceLastBash = true
                const editedPath = extractTargetFilePath(call)
                if (editedPath !== undefined && editedPath !== '') {
                  const nextCount = (buildThrash.editsByFile.get(editedPath) ?? 0) + 1
                  buildThrash.editsByFile.set(editedPath, nextCount)
                  if (buildThrash.hasFailedSinceTick && nextCount >= BUILD_THRASH_SAME_FILE_EDITS) {
                    sameFileTrigger = editedPath
                  }
                }
              } else if (
                call.tool === 'Bash' &&
                (workCall || extractRunCheckUnderlyingCommand(call.command) !== undefined) &&
                !isThrashNoiseBash(call.command)
              ) {
                if (answer.isError === true) {
                  buildThrash.hasFailedSinceTick = true
                  if (buildThrash.editedSinceLastBash) {
                    buildThrash.postEditFailedBash += 1
                    buildThrash.editedSinceLastBash = false
                  }
                  const sig = extractErrorSignatureFromOutput(answer.text ?? '')
                  if (sig !== undefined) {
                    const nextSig = (buildThrash.failSignatures.get(sig) ?? 0) + 1
                    buildThrash.failSignatures.set(sig, nextSig)
                    if (nextSig >= BUILD_THRASH_SIGNATURE_FAILS) {
                      identicalFailTrigger = `error signature ${sig}`
                      identicalFailCount = BUILD_THRASH_SIGNATURE_FAILS
                    }
                  } else {
                    const normCmd = call.command.trim().replace(/\s+/g, ' ').slice(0, 120)
                    const nextCmd = (buildThrash.failCommands.get(normCmd) ?? 0) + 1
                    buildThrash.failCommands.set(normCmd, nextCmd)
                    if (nextCmd >= BUILD_THRASH_IDENTICAL_FAILS) {
                      identicalFailTrigger = normCmd
                    }
                  }
                } else {
                  buildThrash.postEditFailedBash = 0
                  buildThrash.editedSinceLastBash = false
                }
              }
              if (!buildThrash.hasNudged) {
                if (identicalFailTrigger !== undefined) {
                  buildThrash.hasNudged = true
                  thrashNote = buildThrashAdvisoryNote('identical_fail', identicalFailCount, identicalFailTrigger)
                } else if (sameFileTrigger !== undefined) {
                  buildThrash.hasNudged = true
                  thrashNote = buildThrashAdvisoryNote(
                    'same_file',
                    buildThrash.editsByFile.get(sameFileTrigger) ?? BUILD_THRASH_SAME_FILE_EDITS,
                    sameFileTrigger,
                  )
                } else if (buildThrash.postEditFailedBash >= BUILD_THRASH_FAILED_BASH) {
                  buildThrash.hasNudged = true
                  thrashNote = buildThrashAdvisoryNote('failed_checks', buildThrash.postEditFailedBash)
                } else if (buildThrash.editsSinceProgress >= BUILD_THRASH_EDITS_WITHOUT_PROGRESS) {
                  buildThrash.hasNudged = true
                  thrashNote = buildThrashAdvisoryNote('edits', buildThrash.editsSinceProgress)
                }
              }
            }
          }
        }
        if (!hasBuildResetTarget && !afterHardExempt) {
          if (afterActivity.autoHandoffPhase === 'winding_down' && !isHandoffSafeTool($, call)) {
            const nextGrace = (afterActivity.autoHandoffGraceCalls ?? 0) + 1
            const usage = await readLiveUsage($)

            if (
              nextGrace >= AUTO_HANDOFF_GRACE_WORK_CALLS ||
              (usage !== undefined &&
                usage.percent >= (afterActivity.autoHandoffTriggerPct ?? DEFAULT_AUTO_HANDOFF_PCT) + AUTO_HANDOFF_HARD_HEADROOM_PCT)
            ) {
              await update(
                $,
                sessionActivity,
                current => ({ ...current, autoHandoffPhase: 'required' as const, autoHandoffGraceCalls: nextGrace }),
                { lasts: 'transcript' },
              )
              const existingHandoffId = await resolveAndSyncActiveHandoff($, afterActivity)
              return {
                ...answer,
                context: [
                  ...(answer.context ?? []),
                  ...verifierGuardNotes,
                  autoHandoffGraceEndedNote(existingHandoffId),
                  ...(thrashNote === undefined ? [] : [thrashNote]),
                ],
              }
            }

            await update($, sessionActivity, current => ({ ...current, autoHandoffGraceCalls: nextGrace }), {
              lasts: 'transcript',
            })
          } else if (
            savedPlanId === undefined &&
            (afterActivity.autoHandoffPhase ?? 'idle') === 'idle' &&
            !saveCommand &&
            !documentEdited &&
            !isHandoffSafeTool($, call)
          ) {
            const enoughActivity = hasEnoughActivity(afterActivity, AUTO_HANDOFF_MIN_WORK_CALLS)
            const usage = await readLiveUsage($)

            if (usage !== undefined) {
              const silencedBypass =
                afterActivity.autoHandoffSilenced === true && usage.percent < SILENCED_AUTO_HANDOFF_CEILING_PCT
              const thresholds = await readAutoHandoffThresholds($, afterActivity)
              const highContextOverride =
                thresholds.pctThreshold > 0 && usage.percent >= AUTO_HANDOFF_HIGH_CONTEXT_PCT
              const planBypass = shouldBypassAutoHandoffForPlan(usage, afterActivity, thresholds)

              if (
                (enoughActivity || highContextOverride) &&
                !silencedBypass &&
                !planBypass &&
                shouldTriggerAutoHandoff(usage, thresholds)
              ) {
                const immediateRequired =
                  usage.percent >= thresholds.pctThreshold + AUTO_HANDOFF_HARD_HEADROOM_PCT
                await update(
                  $,
                  sessionActivity,
                  current => ({
                    ...current,
                    autoHandoffPhase: immediateRequired ? ('required' as const) : ('winding_down' as const),
                    autoHandoffGraceCalls: 0,
                    autoHandoffTriggerPct: usage.percent,
                  }),
                  { lasts: 'transcript' },
                )
                const existingHandoffId = await resolveAndSyncActiveHandoff($, afterActivity)
                const note = immediateRequired
                  ? autoHandoffGraceEndedNote(existingHandoffId)
                  : autoHandoffWindingDownNote(usage, thresholds, existingHandoffId)
                return {
                  ...answer,
                  context: [
                    ...(answer.context ?? []),
                    ...verifierGuardNotes,
                    note,
                    ...(thrashNote === undefined ? [] : [thrashNote]),
                  ],
                }
              }
            }
          }
        }
        if (thrashNote !== undefined) {
          return {
            ...answer,
            context: [...(answer.context ?? []), ...verifierGuardNotes, thrashNote],
          }
        }
      } else if ((isStepWorkerCall || isPlanScoutCall || isPlanReaderCall) && e.agentId !== undefined) {
        const extraSubagentNotes: string[] = []
        const now = await nowMs($)
        let watch = stepWorkerWatches.get(e.agentId)
        if (watch === undefined) {
          watch = { startedAt: now, cacheTtl: '5m', stage: 0 }
          stepWorkerWatches.set(e.agentId, watch)
        }
        const nextStage = stepWorkerWatchdogStage(watch, now)
        if (nextStage !== 0 && nextStage > watch.stage) {
          watch.stage = nextStage
          extraSubagentNotes.push(stepWorkerWatchdogNote(nextStage))
        }
        if (isStepWorkerCall) {
          if (
            (scoutStepIndices.get(e.agentId) ?? 0) >= STEP_WORKER_WRAPUP_TURN &&
            !stepWorkerTurnWarned.has(e.agentId)
          ) {
            stepWorkerTurnWarned.add(e.agentId)
            extraSubagentNotes.push(STEP_WORKER_WRAPUP_NOTE)
          }
          if (call.tool === 'Bash' && answer.isError === true) {
            const normCmd = call.command.trim().replace(/\s+/g, ' ').slice(0, 120)
            let fails = stepWorkerFailCommands.get(e.agentId)
            if (fails === undefined) {
              fails = new Map()
              stepWorkerFailCommands.set(e.agentId, fails)
            }
            const count = (fails.get(normCmd) ?? 0) + 1
            fails.set(normCmd, count)
            if (count === 3) {
              extraSubagentNotes.push(
                'Workdesk step-worker loop guard: the same command failed 3 times. Stop retrying and return Result: stuck with exact error details.',
              )
            }
          }
        }
        if (extraSubagentNotes.length > 0) {
          return {
            ...answer,
            context: [...(answer.context ?? []), ...extraSubagentNotes],
          }
        }
      }
      if (verifierGuardNotes.length > 0) {
        return {
          ...answer,
          context: [...(answer.context ?? []), ...verifierGuardNotes],
        }
      }
    }

    return answer
  }).catch(($, e, next) => next(e))

  on('turn.step', async function* ($, e, next) {
    let effectiveModel = e.model
    let effectiveEffort = e.effort

    if (e.agentId === undefined) {
      let stepModelEnv: ModelEnv | undefined
      let stepActivity: SessionActivity | undefined
      try {
        const [activity, modelEnv] = await Promise.all([read($, sessionActivity), readModelEnv($)])
        stepActivity = activity
        stepModelEnv = modelEnv

        if (e.index === 0) {
          if (activity.awaitingBuildPin === true) {
            if (modelFamily(e.model, modelEnv) === 'haiku') {
              await update(
                $,
                sessionActivity,
                current => ({ ...current, awaitingBuildPin: false, buildPinnedModel: e.model }),
                { lasts: 'transcript' },
              )
              turnPinnedModel.set(e.turnId, { pinned: e.model, rawAtStart: e.model })
            } else {
              await update(
                $,
                sessionActivity,
                current => ({ ...current, awaitingBuildPin: false, buildPinnedModel: undefined }),
                { lasts: 'transcript' },
              )
              turnPinnedModel.set(e.turnId, null)
              $.ui.toast(
                `Workdesk: /workdesk:build is running on ${e.model} instead of Haiku — check permission mode or model allowlist.`,
              )
            }
          } else if (
            activity.isBuildActive &&
            activity.buildPinnedModel !== undefined &&
            modelFamily(e.model, modelEnv) !== 'haiku'
          ) {
            let canPin = true
            if (isHaiku45OrOlder(activity.buildPinnedModel, modelEnv)) {
              const live = await readLiveUsage($)
              if (
                live !== undefined &&
                ((live.hasTokens && live.tokens >= HAIKU_4_5_WINDOW_GUARD_TOKENS) ||
                  live.percent >= HAIKU_4_5_WINDOW_GUARD_PCT)
              ) {
                canPin = false
              }
            }
            if (canPin) {
              effectiveModel = activity.buildPinnedModel
              turnPinnedModel.set(e.turnId, { pinned: effectiveModel, rawAtStart: e.model })
            } else {
              turnPinnedModel.set(e.turnId, null)
            }
          } else {
            turnPinnedModel.set(e.turnId, null)
          }
        } else {
          const pinEntry = turnPinnedModel.get(e.turnId)
          if (pinEntry !== null && pinEntry !== undefined && e.model === pinEntry.rawAtStart) {
            effectiveModel = pinEntry.pinned
          }
        }

        if (
          e.index === 0 &&
          e.effort !== undefined &&
          e.effort !== 'low' &&
          activity.lowEffortTurn === true
        ) {
          const [rawEnv, disableBetas, bedrockMantle] = await Promise.all([
            $.env.get('WORKDESK_LOW_EFFORT_BOOKKEEPING').catch(() => undefined),
            $.env.get('CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS').catch(() => undefined),
            $.env.get('CLAUDE_CODE_USE_BEDROCK_MANTLE').catch(() => undefined),
          ])
          const betasDisabled = disableBetas === '1' || disableBetas?.toLowerCase() === 'true'
          const mantleEnabled = bedrockMantle === '1' || bedrockMantle?.toLowerCase() === 'true'
          if (rawEnv !== '0' && !betasDisabled && !mantleEnabled && isCacheSafeEffortModel(effectiveModel)) {
            const versionInfo = await $.session.version().catch(() => undefined)
            if (isEngineVersionAtLeast(versionInfo?.base ?? versionInfo?.version, 2, 1, 347)) {
              effectiveEffort = 'low'
            }
          }
        }
      } catch {
        effectiveModel = e.model
        effectiveEffort = e.effort
      }

      const prevActiveTurnModel = statusRuntime.activeMainTurnModel
      statusRuntime.activeMainTurnModel = effectiveModel
      if (e.index === 0 || prevActiveTurnModel !== effectiveModel) {
        const currentSessionModel = (await $.session.model().catch(() => '')).trim()
        const sessionFamily = modelFamily(resolveModelId(currentSessionModel, stepModelEnv), stepModelEnv)
        const effectiveFamily = modelFamily(effectiveModel, stepModelEnv)
        const isUnpinnedPlainTurn = !lastTurnWasSlashCommand && stepActivity?.isBuildActive !== true
        const matchesExplicitSessionModel =
          currentSessionModel !== '' &&
          currentSessionModel.toLowerCase() !== 'default' &&
          sessionFamily !== 'unknown' &&
          sessionFamily === effectiveFamily
        if (isUnpinnedPlainTurn || matchesExplicitSessionModel) {
          statusRuntime.resolvedSessionModel = { raw: currentSessionModel, resolved: effectiveModel }
        }
        invalidateStatusRender($)
        if (!statusRuntime.terminalStatusLineMounted) {
          await syncStatusLine($, statusRuntime)
        }
      }
    }

    lastLoopModel.set(e.agentId ?? 'main', effectiveModel)
    if (e.agentId !== undefined) {
      scoutStepIndices.set(e.agentId, e.index)
    }

    const stepResult =
      effectiveModel !== e.model || effectiveEffort !== e.effort
        ? yield* next({
            ...e,
            model: effectiveModel,
            ...(effectiveEffort !== undefined ? { effort: effectiveEffort } : {}),
          })
        : yield* next(e)

    if (e.agentId === undefined && isWorkdeskFocusStyle(activeOutputStyle) && stepResult !== undefined) {
      const nonAskToolCount = (stepResult.toolUses ?? []).filter(u => u.name !== 'AskUserQuestion').length
      const drift = detectFocusStyleDrift(stepResult.answer ?? '', nonAskToolCount, lastTurnWasSlashCommand)
      if (drift.narratedTools) {
        focusStyleDrift.narratedTools = true
      }
      if (drift.denseWall) {
        focusStyleDrift.denseWall = true
      }
    }

    return stepResult
  })

  on('skill.prompt', async ($, e, next) => {
    const result = await next(e)

    if (HANDOFF_SKILL_PATTERN.test(e.skill)) {
      const activity = await read($, sessionActivity)

      if (activity.autoHandoffPhase === 'winding_down' || activity.autoHandoffPhase === 'required') {
        const existingHandoffId = activity.newHandoffRequested
          ? undefined
          : await resolveAndSyncActiveHandoff($, activity)
        return { text: compactHandoffSkillPrompt(result.text, existingHandoffId) }
      }

      if (!activity.newHandoffRequested) {
        const existingHandoffId = await resolveAndSyncActiveHandoff($, activity)
        if (existingHandoffId !== undefined) {
          return { text: `${manualHandoffUpdateHeader(existingHandoffId)}\n\n${result.text}` }
        }
      }
    }

    if (/^(?:workdesk:)?plan$/i.test(e.skill)) {
      return { text: compactPlanSkillPrompt(result.text) }
    }

    return result
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const activity = await read($, sessionActivity)
    if (e.agentId === undefined) {
      turnPinnedModel.delete(e.turnId)
      statusRuntime.activeMainTurnModel = undefined
      if (!activity.isBuildActive || activity.buildPinnedModel === undefined) {
        lastLoopModel.delete('main')
      }
      const cache1h = e.usage?.ephemeral_1h_input_tokens ?? 0
      const cache5m = e.usage?.ephemeral_5m_input_tokens ?? 0
      const turnCacheTtl: '5m' | '1h' | undefined =
        cache1h > 0 && cache5m === 0 ? '1h' : cache5m > 0 ? '5m' : undefined
      if (activity.lowEffortTurn || (turnCacheTtl !== undefined && turnCacheTtl !== activity.detectedCacheTtl)) {
        await update(
          $,
          sessionActivity,
          current => ({
            ...current,
            ...(current.lowEffortTurn ? { lowEffortTurn: false } : {}),
            ...(turnCacheTtl !== undefined ? { detectedCacheTtl: turnCacheTtl } : {}),
          }),
          { lasts: 'transcript' },
        )
      }
      await syncStatusLine($, statusRuntime)
    } else {
      const hadTrackedSubagent =
        stepWorkerAgentIds.has(e.agentId) ||
        planUpdaterAgentIds.has(e.agentId) ||
        planReaderAgentIds.has(e.agentId) ||
        planScoutAgentIds.has(e.agentId) ||
        verifierAgentIds.has(e.agentId)
      if (e.agentId !== undefined) {
        stepWorkerWatches.delete(e.agentId)
        stepWorkerAgentIds.delete(e.agentId)
        planUpdaterAgentIds.delete(e.agentId)
        planReaderAgentIds.delete(e.agentId)
        planScoutAgentIds.delete(e.agentId)
        verifierAgentIds.delete(e.agentId)
        scoutStepIndices.delete(e.agentId)
        stepWorkerFailCommands.delete(e.agentId)
        stepWorkerTurnWarned.delete(e.agentId)
      }
      if (activity.planScoutAgentId === e.agentId) {
        await update($, sessionActivity, current => ({ ...current, planScoutActive: false, planScoutRoots: [] }), {
          lasts: 'transcript',
        })
      }
      if (hadTrackedSubagent) {
        await syncStatusLine($, statusRuntime)
      }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('classic.Stop', async ($, e, next) => {
    const answer = await next(e)

    if (answer.block !== undefined) {
      return answer
    }

    const activity = await read($, sessionActivity)
    const exempt = await isGuardrailExempt($, activity)

    const hasBuildResetTarget =
      activity.isBuildActive && (activity.activePlanId ?? activity.activeHandoffId) !== undefined

    if (!exempt && hasBuildResetTarget && !activity.buildResetTriggered && !e.stop_hook_active) {
      const enoughActivity = hasEnoughActivity(activity, AUTO_HANDOFF_MIN_WORK_CALLS)
      const [usage, modelEnv, sessionModel] = await Promise.all([
        readLiveUsage($),
        readModelEnv($),
        $.session.model().catch(() => ''),
      ])
      if (usage !== undefined) {
        const activeModel = lastLoopModel.get('main') ?? activity.buildPinnedModel ?? sessionModel
        const thresholds = await readBuildResetThresholds($, activity, activeModel, modelEnv)
        if (shouldTriggerBuildReset(usage, thresholds) && (enoughActivity || usage.percent >= AUTO_HANDOFF_HIGH_CONTEXT_PCT)) {
          await update(
            $,
            sessionActivity,
            current => ({
              ...current,
              buildResetTriggered: true,
              buildResetHard: true,
              buildResetGraceCalls: 0,
              buildResetTriggerPct: usage.percent,
            }),
            { lasts: 'transcript' },
          )
        }
      }
    }

    if (!exempt && !hasBuildResetTarget) {
      if (activity.autoHandoffPhase === 'winding_down' || activity.autoHandoffPhase === 'required') {
        if (!e.stop_hook_active) {
          await update($, sessionActivity, current => ({ ...current, autoHandoffPhase: 'required' as const }), {
            lasts: 'transcript',
          })
          const existingHandoffId = await resolveAndSyncActiveHandoff($, activity)
          return {
            ...answer,
            block: autoHandoffStopBlockMessage('existing', undefined, existingHandoffId),
          }
        }
      } else if ((activity.autoHandoffPhase ?? 'idle') === 'idle' && !e.stop_hook_active) {
        const enoughActivity = hasEnoughActivity(activity, AUTO_HANDOFF_MIN_WORK_CALLS)
        const usage = await readEffectiveUsage($, enoughActivity, spendUsageCache)
        const silencedBypass =
          activity.autoHandoffSilenced === true && (usage?.percent ?? 0) < SILENCED_AUTO_HANDOFF_CEILING_PCT

        if (usage !== undefined && !silencedBypass) {
          const thresholds = await readAutoHandoffThresholds($, activity)
          const highContextOverride =
            thresholds.pctThreshold > 0 && usage.percent >= AUTO_HANDOFF_HIGH_CONTEXT_PCT
          const planBypass = shouldBypassAutoHandoffForPlan(usage, activity, thresholds)

          if ((enoughActivity || highContextOverride) && !planBypass && shouldTriggerAutoHandoff(usage, thresholds)) {
            await update(
              $,
              sessionActivity,
              current => ({ ...current, autoHandoffPhase: 'required' as const, autoHandoffTriggerPct: usage.percent }),
              { lasts: 'transcript' },
            )
            const existingHandoffId = await resolveAndSyncActiveHandoff($, activity)
            return {
              ...answer,
              block: autoHandoffStopBlockMessage('fresh', usage.percent, existingHandoffId),
            }
          }
        }
      }
    }

    const checklists = await read($, openChecklists)
    let resetBuildActive = false
    let completedPlanId: string | undefined
    let completedHandoffId: string | undefined
    let openPlanIds: Set<string> = new Set()

    if (activity.autoHandoffPhase !== 'saved' && checklists.some(checklist => checklist.isWorkedOn || !hasItemsLeft(checklist.progress))) {
      const listed = await listSavedDocuments($).catch(() => [])
      const stillOpen = checklists.flatMap(checklist => {
        const document = listed.find(({ id }) => id === checklist.id)

        return document?.progress === undefined ? [] : [{ ...checklist, document, progressNow: document.progress }]
      })
      const leftUnticked = stillOpen.filter(
        ({ id, isWorkedOn, progress, progressNow }) =>
          id !== activity.pendingReplanId && isWorkedOn && hasItemsLeft(progressNow) && progress === progressNow,
      )

      if (!exempt && leftUnticked.length > 0 && !e.stop_hook_active) {
        const baseMessage = askToTick(leftUnticked.map(({ document }) => document))
        const block =
          activity.isBuildActive && activity.buildTargetKind !== 'handoff'
            ? `${baseMessage}\n\nIf ticking finishes the last plan step, run Section 3 (independent Sonnet verification and \`workdesk mark-verified\`) before stopping.`
            : baseMessage
        return { ...answer, block }
      }

      completedPlanId = stillOpen.find(
        ({ document, progressNow }) => document.kind === 'plan' && !hasItemsLeft(progressNow),
      )?.id
      completedHandoffId = stillOpen.find(
        ({ document, progressNow }) => document.kind === 'handoff' && !hasItemsLeft(progressNow),
      )?.id
      const settled = stillOpen
        .filter(checklist => !leftUnticked.includes(checklist) && hasItemsLeft(checklist.progressNow))
        .map(({ id, progressNow }) => ({ id, progress: progressNow, isWorkedOn: false }))
      openPlanIds = new Set(settled.map(({ id }) => id))
      await update($, openChecklists, () => settled, { lasts: 'transcript' })
      resetBuildActive = settled.length === 0
    } else {
      openPlanIds = new Set(checklists.filter(checklist => hasItemsLeft(checklist.progress)).map(({ id }) => id))
    }

    if (
      !exempt &&
      activity.isBuildActive &&
      activity.buildTargetKind === 'handoff' &&
      !activity.buildResetTriggered &&
      activity.autoHandoffPhase !== 'saved'
    ) {
      const handoffId = activity.activeHandoffId ?? completedHandoffId
      if (handoffId !== undefined && (completedHandoffId === handoffId || !openPlanIds.has(handoffId))) {
        const [sessionModel, modelEnv, locoHome] = await Promise.all([
          $.session.model().catch(() => ''),
          readModelEnv($),
          $.env.get('LOCO_HOME').catch(() => undefined),
        ])
        const effectiveModel = lastLoopModel.get('main') ?? activity.buildPinnedModel ?? sessionModel
        const parentFamily = modelFamily(effectiveModel, modelEnv)
        const isLocal =
          LOCAL_MODEL_PATTERN.test(effectiveModel) ||
          (parentFamily === 'unknown' && !BEDROCK_ARN_PATTERN.test(effectiveModel) && locoHome !== undefined)
        if (!isLocal && activity.buildVerifierOutcome === undefined) {
          resetBuildActive = false
          if (!e.stop_hook_active) {
            return {
              ...answer,
              block: `All open items of #handoff:${handoffId} are ticked, but independent Sonnet verification (\`workdesk:build-verifier\`) has not run yet. Complete Section 3 before stopping, or explain what blocks verification.`,
            }
          }
        }
      }
    }

    if (
      !exempt &&
      activity.isBuildActive &&
      activity.buildTargetKind !== 'handoff' &&
      !activity.buildResetTriggered &&
      activity.autoHandoffPhase !== 'saved'
    ) {
      const planId = activity.activePlanId ?? completedPlanId
      if (planId !== undefined && (completedPlanId === planId || !openPlanIds.has(planId))) {
        const [sessionModel, modelEnv, locoHome] = await Promise.all([
          $.session.model().catch(() => ''),
          readModelEnv($),
          $.env.get('LOCO_HOME').catch(() => undefined),
        ])
        const effectiveModel = lastLoopModel.get('main') ?? activity.buildPinnedModel ?? sessionModel
        const parentFamily = modelFamily(effectiveModel, modelEnv)
        const isLocal =
          LOCAL_MODEL_PATTERN.test(effectiveModel) ||
          (parentFamily === 'unknown' && !BEDROCK_ARN_PATTERN.test(effectiveModel) && locoHome !== undefined)
        if (!isLocal) {
          const shown = await $.process
            .run([`${$.plugin.root}/bin/workdesk`, 'show', 'plan', planId, '--checks'])
            .catch(() => undefined)
          if (shown?.exitCode === 0 && !SHOWN_INACTIVE_OR_FOREIGN_PATTERN.test(shown.stdout)) {
            if (/^Verification:\s*pending\s*$/m.test(shown.stdout)) {
              resetBuildActive = false
              if (!e.stop_hook_active) {
                const file = SHOWN_FILE_LINE_PATTERN.exec(shown.stdout)?.[1]?.trim()
                const rev = /^Revision:\s*([a-f0-9]{16})\s*$/m.exec(shown.stdout)?.[1]
                if (activity.buildVerifierOutcome === 'passed') {
                  const targetCmd =
                    file !== undefined && rev !== undefined
                      ? `\`workdesk mark-verified "${file}" --revision ${rev}\``
                      : `\`workdesk mark-verified "<plan file>" --revision <revision>\``
                  return {
                    ...answer,
                    block: `All steps of #plan:${planId} are ticked and Sonnet verification passed, but \`Verification: pending\` is still recorded. Confirm the reviewed state is unchanged (re-run \`--fingerprint\` for focused review) and run ${targetCmd} (confirming \`Verified:\` output) before stopping.`,
                  }
                }
                if (activity.buildVerifierOutcome === undefined) {
                  const req = extractRequiredCheckCommands(shown.stdout)
                  const missingBuilder =
                    req.length > 0 ? findMissingExecutedCommands(req, builderRanCommands) : []
                  const missingNote =
                    missingBuilder.length > 0
                      ? ` Missing final checks not yet run by the builder: ${missingBuilder.map(cmd => `\`${cmd}\``).join(', ')}.`
                      : ''
                  const shotIssues = extractShowChecksScreenshotIssues(shown.stdout)
                  const shotNote =
                    pendingDirectBuildScreenshots.size > 0 ||
                    shotIssues.uncopied > 0 ||
                    shotIssues.unattached > 0 ||
                    shotIssues.missing
                      ? ' Browser verification screenshots still need to be added/copied into the plan via `workdesk check` or `workdesk tick --screenshot`.'
                      : ''
                  return {
                    ...answer,
                    block: `All steps of #plan:${planId} are ticked, but independent Sonnet verification has not run on the final state (\`Verification: pending\`).${missingNote}${shotNote} Complete Section 3 (\`workdesk check\`, run every required check, independent Sonnet review, and \`workdesk mark-verified\` on an explicit pass), or explain what blocks verification before stopping.`,
                  }
                }
              }
            } else if (/^Verified:/m.test(shown.stdout)) {
              resetBuildActive = openPlanIds.size === 0
            }
          }
        }
      }
    }

    if (activity.buildResetTriggered === true) {
      resetBuildActive = false
    }
    if (resetBuildActive) {
      builderRanCommands.length = 0
      pendingDirectBuildScreenshots.clear()
      lastLoopModel.delete('main')
    }

    const now = await nowMs($)
    await update(
      $,
      sessionActivity,
      current => ({
        ...current,
        lastTurnAt: now,
        ...(current.planScoutPending || current.planScoutActive || current.planScoutRoots?.length
          ? { planScoutPending: false, planScoutActive: false, planScoutRoots: [] }
          : {}),
        ...(resetBuildActive
          ? {
              isBuildActive: false,
              awaitingBuildPin: false,
              buildPinnedModel: undefined,
              buildTargetKind: undefined,
              buildVerifierOutcome: undefined,
              buildVerifierReason: undefined,
              ...CLEAR_BUILD_RESET_ALL,
            }
          : {}),
      }),
      { lasts: 'transcript' },
    )
    await syncStatusLine($, statusRuntime)

    return answer
  }).catch(($, e, next) => next(e))

  on('prompt.submit', async ($, e, next) => {
    const referencesNamed = [...new Set(Array.from(e.text.matchAll(REFERENCE_PATTERN), ([reference]) => reference))]
    const loadedEntries = await Promise.all(
      referencesNamed.map(async reference => ({ reference, lines: await loadAsReference($, reference) })),
    )
    const references = loadedEntries.flatMap(({ lines }) => lines)
    const referencedHandoffId = loadedEntries
      .flatMap(({ reference, lines }) => lines.map(line => extractReferencedHandoffId(reference, line)))
      .find((id): id is string => id !== undefined)
    await rememberOpened($, idsNamedIn(references.join('\n'), OPENED_LINE_PATTERN))

    const [activity, checklists, now, live] = await Promise.all([
      read($, sessionActivity),
      read($, openChecklists),
      nowMs($),
      readLiveUsage($),
    ])
    const effectiveActivity: SessionActivity =
      referencedHandoffId !== undefined ? { ...activity, referencedHandoffId } : activity
    const trimmedText = e.text.trim()
    const commandName = e.command?.name
    const isBuildSubmission = commandName === BUILD_COMMAND || commandName === PICKUP_HAIKU_COMMAND
    const isPlanSubmission = commandName === 'workdesk:plan'
    const isLowEffortSubmission =
      commandName !== undefined && (LOW_EFFORT_COMMANDS as readonly string[]).includes(commandName)
    const clearsBuildPin =
      commandName !== undefined && !(BUILD_PRESERVING_COMMANDS as readonly string[]).includes(commandName)
    const clearsPlanActive = commandName !== undefined && !isPlanSubmission
    const notes: string[] = []
    lastTurnWasSlashCommand = commandName !== undefined

    if (commandName !== undefined) {
      focusStyleDrift = { narratedTools: false, denseWall: false }
    } else if (!e.isMeta && isWorkdeskFocusStyle(activeOutputStyle)) {
      const styleReminderEnv = await $.env.get('WORKDESK_STYLE_REMINDER').catch(() => undefined)
      if (styleReminderEnv !== '0') {
        plainTurnsSinceStyleCue += 1
        const hasDrift = focusStyleDrift.narratedTools || focusStyleDrift.denseWall
        const periodicDue =
          plainTurnsSinceStyleCue >= FOCUS_STYLE_PERIODIC_TURNS &&
          (live?.tokens ?? 0) >= FOCUS_STYLE_PERIODIC_TOKENS
        if (hasDrift || periodicDue) {
          notes.push(focusStyleReminderNote(focusStyleDrift))
          focusStyleDrift = { narratedTools: false, denseWall: false }
          plainTurnsSinceStyleCue = 0
        }
      } else {
        focusStyleDrift = { narratedTools: false, denseWall: false }
      }
    }

    if (
      BUILD_COMMAND_TEXT_PATTERN.test(trimmedText) &&
      activity.fromPickup !== true &&
      (activity.hasPlanned || activity.workCalls >= DIRTY_SESSION_WORK_CALLS)
    ) {
      notes.push(
        'Note: This session already holds prior exploration context; briefly remind the user that typing `/clear` before `/workdesk:build` saves tokens.',
      )
    }

    if ((!activity.isBuildActive || isPlanSubmission) && isStuckPlanUpdatePrompt(trimmedText)) {
      notes.push(STUCK_PLAN_UPDATE_LESSON_NOTE)
    }

    if (
      activity.isBuildActive &&
      activity.buildPinnedModel === undefined &&
      !trimmedText.startsWith('/') &&
      checklists.length > 0
    ) {
      notes.push(
        "Note: This plain reply runs on the session's default model (which may differ from Haiku); remind the user to prefix `/workdesk:build <answer>` if steps remain.",
      )
    }

    const shouldNudgeCheckpoint =
      activity.callsSinceCheckpoint >= CHECKPOINT_NUDGE_WORK_CALLS && !activity.hasNudgedCheckpoint

    if (shouldNudgeCheckpoint) {
      notes.push(
        `Note: ${activity.callsSinceCheckpoint} work tool calls since the last Workdesk save or checklist edit; suggest a quick \`/workdesk:handoff\` or checklist tick before context grows costly.`,
      )
    }

    const detectedCacheTtl = live?.promptCache?.ttl ?? activity.detectedCacheTtl
    let effectiveCacheTtl = detectedCacheTtl
    let pendingColdCacheNote: string | undefined

    if (!trimmedText.startsWith('/') && hasEnoughActivity(activity, CACHE_COOLING_WORK_CALLS)) {
      if (live?.promptCache !== undefined) {
        const coldTokens = live.promptCache.recacheTokens ?? live.tokens

        if (live.promptCache.isWarm === false && coldTokens >= CACHE_COOLING_MIN_RECACHE_TOKENS) {
          pendingColdCacheNote = `Note: Prompt cache expired (${live.promptCache.ttl} TTL, ~${Math.round(coldTokens / 1000)}k tokens to recache); mention that /workdesk:handoff + /clear can save tokens if continuing.`
        }
      } else if (activity.workCalls >= CACHE_COOLING_WORK_CALLS && activity.lastTurnAt !== undefined) {
        const idleThreshold = detectedCacheTtl === '1h' ? CACHE_COOLING_IDLE_1H_MS : CACHE_COOLING_IDLE_MS

        if (now - activity.lastTurnAt >= idleThreshold) {
          notes.push(
            detectedCacheTtl === '1h'
              ? 'Note: Prompt cache likely expired after 1+ hour idle on a large session; mention that /workdesk:handoff + /clear can save tokens if continuing.'
              : 'Note: Prompt cache likely expired after 5+ min idle on a large session; mention that /workdesk:handoff + /clear can save tokens if continuing.',
          )
        }
      }
    }

    let resetAutoHandoffFromDone: Partial<SessionActivity> = {}

    if (activity.autoHandoffPhase === 'done' && !PITSTOP_EXEMPT_COMMAND_PATTERN.test(trimmedText)) {
      const thresholds = await readAutoHandoffThresholds($, activity)
      resetAutoHandoffFromDone = {
        autoHandoffPhase: 'idle',
        autoHandoffGraceCalls: 0,
        ...snoozeAutoHandoff(
          thresholds,
          live?.percent ?? activity.autoHandoffTriggerPct ?? DEFAULT_AUTO_HANDOFF_PCT,
          live?.tokens ?? 0,
        ),
      }
    }

    const promptExempt = await isGuardrailExempt($, activity)
    let pitStopActivityUpdate: Partial<SessionActivity> = {}
    let pitStopHandledColdCache = false
    let pitStopTriggered = false
    const autoHandoffActive =
      activity.autoHandoffPhase === 'winding_down' ||
      activity.autoHandoffPhase === 'required' ||
      activity.autoHandoffPhase === 'saved'

    if (
      !autoHandoffActive &&
      !promptExempt &&
      !activity.isBuildActive &&
      !activity.pitStopSilenced &&
      hasEnoughActivity(activity, PITSTOP_MIN_WORK_CALLS) &&
      !PITSTOP_EXEMPT_COMMAND_PATTERN.test(trimmedText)
    ) {
      const [rawTokens, rawUsd, rawTurns] = await Promise.all([
        $.env.get('WORKDESK_PITSTOP_TOKENS').catch(() => undefined),
        $.env.get('WORKDESK_PITSTOP_USD').catch(() => undefined),
        $.env.get('WORKDESK_PITSTOP_TURNS').catch(() => undefined),
      ])
      const defaultTokens =
        live !== undefined && live.window >= LARGE_WINDOW_THRESHOLD ? DEFAULT_PITSTOP_1M_TOKENS : DEFAULT_PITSTOP_TOKENS
      const envTokens = parsePositiveNumber(rawTokens, defaultTokens)
      const envUsd = parsePositiveNumber(rawUsd, DEFAULT_PITSTOP_USD)
      const explicitlyDisabledLegacy = rawTokens === '0' && rawUsd === '0' && rawTurns === undefined
      const envTurns =
        rawTurns !== undefined
          ? parsePositiveNumber(rawTurns, 0)
          : explicitlyDisabledLegacy
            ? 0
            : DEFAULT_PITSTOP_OPUS_TURNS
      const tokenThreshold = activity.pitStopNextTokens ?? envTokens
      const usdThreshold = activity.pitStopNextUsd ?? envUsd
      const turnThreshold = activity.pitStopNextTurns ?? envTurns

      if (tokenThreshold > 0 || usdThreshold > 0 || turnThreshold > 0) {
        let health: SpendHealth | undefined

        if (live !== undefined && live.hasTokens) {
          const [turns, model] = await Promise.all([$.session.turns().catch(() => 0), $.session.model().catch(() => '')])
          health = { contextTokens: live.tokens, totalUsd: live.totalUsd ?? 0, turns, model }
        } else {
          const spend = await $.process
            .run([`${$.plugin.root}/bin/workdesk`, 'spend', '--current', '--json'])
            .catch(() => undefined)
          health = spend !== undefined && spend.exitCode === 0 ? parseSpendHealth(spend.stdout) : undefined
        }

        if (health !== undefined) {
          effectiveCacheTtl = detectedCacheTtl ?? health.cacheTtl
          const isOpusPitStop = modelFamily(health.model, await readModelEnv($)) === 'opus'
          const hitTokens = tokenThreshold > 0 && health.contextTokens >= tokenThreshold
          const hitUsd = usdThreshold > 0 && health.totalUsd >= usdThreshold
          const hitTurns =
            turnThreshold > 0 && (rawTurns !== undefined || isOpusPitStop) && health.turns >= turnThreshold
          const hitColdCache =
            tokenThreshold > 0 &&
            live?.promptCache?.isWarm === false &&
            health.contextTokens >= Math.min(tokenThreshold, PITSTOP_COLD_CACHE_TOKENS)

          if (hitTokens || hitUsd || hitColdCache || hitTurns) {
            pitStopTriggered = true
            const hasActiveDoc =
              effectiveActivity.activeHandoffId !== undefined || effectiveActivity.activePlanId !== undefined
            const isDocCurrent = hasActiveDoc && activity.callsSinceCheckpoint === 0 && live?.promptCache?.isWarm === false
            const effectiveTurnThreshold =
              turnThreshold > 0 && (rawTurns !== undefined || isOpusPitStop) ? turnThreshold : undefined
            const promptState: PitStopPrompt = {
              contextTokens: health.contextTokens,
              totalUsd: health.totalUsd,
              turns: health.turns,
              model: health.model,
              ...(isOpusPitStop ? { isOpus: true } : {}),
              ...(isDocCurrent ? { isDocCurrent: true } : {}),
              tokenThreshold,
              usdThreshold,
              ...(effectiveTurnThreshold !== undefined ? { turnThreshold: effectiveTurnThreshold } : {}),
              ...(effectiveCacheTtl !== undefined ? { cacheTtl: effectiveCacheTtl } : {}),
              ...(live?.promptCache?.isWarm !== undefined ? { cacheWarm: live.promptCache.isWarm } : {}),
            }
            await update($, pitStopPrompt, () => promptState)

            const pane = await $.ui.open({
              id: PITSTOP_PANE,
              title: 'Pit stop — save tokens?',
              focus: true,
              closeOnEscape: true,
              holdToasts: true,
              rows: 7 + (isOpusPitStop ? 1 : 0) + (isDocCurrent ? 1 : 0),
              wait: true,
            })

            const nextSnooze = (): Partial<SessionActivity> => ({
              pitStopNextTokens:
                tokenThreshold > 0 ? Math.max(tokenThreshold, health.contextTokens) + PITSTOP_SNOOZE_TOKENS : 0,
              pitStopNextUsd:
                usdThreshold > 0
                  ? Math.round((Math.max(usdThreshold, health.totalUsd) + PITSTOP_SNOOZE_USD) * 100) / 100
                  : 0,
              pitStopNextTurns:
                turnThreshold > 0 ? Math.max(turnThreshold, health.turns) + PITSTOP_SNOOZE_TURNS : 0,
            })

            if (pane.isPlaced) {
              pitStopHandledColdCache = true
              if (pane.value === 'clear_pickup') {
                const existingHandoffId = await resolveActiveHandoffId($, effectiveActivity)
                const nextCommand = nextCommandForBatonPass(existingHandoffId, effectiveActivity.activePlanId)
                return { drop: `Cache is cold and your doc is current. Run /clear, then ${nextCommand}` }
              } else if (pane.value === 'handoff') {
                const existingHandoffId = await resolveActiveHandoffId($, effectiveActivity)
                pitStopActivityUpdate = {
                  pitStopSilenced: true,
                  autoHandoffPhase: 'required' as const,
                  autoHandoffGraceCalls: 0,
                  autoHandoffTriggerPct: live?.percent ?? DEFAULT_AUTO_HANDOFF_PCT,
                  ...(effectiveActivity.activeHandoffId !== undefined && existingHandoffId === undefined
                    ? { activeHandoffId: undefined }
                    : {}),
                }
                notes.push(pitStopHandoffNote(health.contextTokens, health.totalUsd, existingHandoffId))
              } else if (pane.value === 'plan') {
                const existingHandoffId =
                  (await resolveActiveHandoffId($, effectiveActivity)) ?? effectiveActivity.referencedHandoffId
                pitStopActivityUpdate = {
                  pitStopSilenced: true,
                  hasPlanned: true,
                  isPlanActive: true,
                  planPlainTurns: 0,
                }
                notes.push(pitStopPlanNote(health.contextTokens, health.totalUsd, existingHandoffId))
              } else if (pane.value === 'silence') {
                pitStopActivityUpdate = { pitStopSilenced: true }
              } else {
                pitStopActivityUpdate = nextSnooze()
              }
            } else {
              pitStopActivityUpdate = nextSnooze()
              notes.push(
                hitTurns && !hitTokens && !hitUsd
                  ? `Note: This session reached ${health.turns} turns (~${Math.round(health.contextTokens / 1000)}k tokens, est. $${health.totalUsd.toFixed(2)}). Suggest saving a quick /workdesk:handoff + /clear to keep costs low.`
                  : `Note: This session reached ~${Math.round(health.contextTokens / 1000)}k tokens (est. $${health.totalUsd.toFixed(2)}). Suggest saving a quick /workdesk:handoff + /clear to keep costs low.`,
              )
            }
          }
        }
      }
    }

    if (
      !pitStopTriggered &&
      !autoHandoffActive &&
      !promptExempt &&
      !activity.isBuildActive &&
      (activity.autoHandoffPhase ?? 'idle') === 'idle' &&
      !PITSTOP_EXEMPT_COMMAND_PATTERN.test(trimmedText) &&
      live !== undefined
    ) {
      const thresholds = await readAutoHandoffThresholds($, effectiveActivity)
      const silencedBypass =
        effectiveActivity.autoHandoffSilenced === true && live.percent < SILENCED_AUTO_HANDOFF_CEILING_PCT
      const planBypass = shouldBypassAutoHandoffForPlan(live, effectiveActivity, thresholds)
      const enoughActivity = hasEnoughActivity(effectiveActivity, AUTO_HANDOFF_MIN_WORK_CALLS)
      const highContextOverride =
        thresholds.pctThreshold > 0 && live.percent >= AUTO_HANDOFF_HIGH_CONTEXT_PCT

      if (
        (enoughActivity || highContextOverride) &&
        !silencedBypass &&
        !planBypass &&
        shouldTriggerAutoHandoff(live, thresholds)
      ) {
        const existingHandoffId = await resolveAndSyncActiveHandoff($, effectiveActivity)
        pitStopActivityUpdate = {
          ...pitStopActivityUpdate,
          autoHandoffPhase: 'required' as const,
          autoHandoffGraceCalls: 0,
          autoHandoffTriggerPct: live.percent,
        }
        notes.push(autoHandoffGraceEndedNote(existingHandoffId))
      }
    }

    if (pendingColdCacheNote !== undefined && !pitStopHandledColdCache) {
      notes.push(pendingColdCacheNote)
    }

    await update(
      $,
      sessionActivity,
      current => ({
        ...current,
        lastTurnAt: now,
        ...(e.command?.name !== 'workdesk:plan' && e.turnId === undefined && current.planScoutPending
          ? { planScoutPending: false, planScoutRoots: [] }
          : {}),
        ...(shouldNudgeCheckpoint ? { hasNudgedCheckpoint: true } : {}),
        ...(effectiveCacheTtl !== undefined && effectiveCacheTtl !== activity.detectedCacheTtl
          ? { detectedCacheTtl: effectiveCacheTtl }
          : {}),
        ...(referencedHandoffId !== undefined ? { referencedHandoffId } : {}),
        ...(isBuildSubmission
          ? {
              awaitingBuildPin: true,
              ...CLEAR_BUILD_RESET_ALL,
              pendingReplanId: undefined,
            }
          : {}),
        ...(isPlanSubmission
          ? { isPlanActive: true, planPlainTurns: 0, pendingReplanId: undefined, pendingPlanBuildId: undefined }
          : clearsPlanActive
            ? { isPlanActive: false, planPlainTurns: 0, pendingPlanBuildId: undefined }
            : current.isPlanActive === true && commandName === undefined
              ? (current.planPlainTurns ?? 0) + 1 > PLAN_MAX_PLAIN_TURNS
                ? { isPlanActive: false, planPlainTurns: 0, pendingPlanBuildId: undefined }
                : { planPlainTurns: (current.planPlainTurns ?? 0) + 1, pendingPlanBuildId: undefined }
              : current.pendingPlanBuildId !== undefined
                ? { pendingPlanBuildId: undefined }
                : {}),
        ...(isLowEffortSubmission ? { lowEffortTurn: true } : {}),
        ...(clearsBuildPin
          ? {
              isBuildActive: false,
              awaitingBuildPin: false,
              buildPinnedModel: undefined,
              buildTargetKind: undefined,
              buildVerifierOutcome: undefined,
              buildVerifierReason: undefined,
              ...CLEAR_BUILD_RESET_ALL,
              pendingReplanId: undefined,
            }
          : {}),
        ...resetAutoHandoffFromDone,
        ...pitStopActivityUpdate,
      }),
      { lasts: 'transcript' },
    )
    if (clearsBuildPin) {
      lastLoopModel.delete('main')
    }
    if (
      isBuildSubmission ||
      isPlanSubmission ||
      clearsBuildPin ||
      clearsPlanActive ||
      Object.keys(pitStopActivityUpdate).length > 0 ||
      Object.keys(resetAutoHandoffFromDone).length > 0
    ) {
      await syncStatusLine($, statusRuntime)
    }

    const extraContext = [...references, ...notes]

    return extraContext.length === 0 ? next(e) : next({ ...e, context: [...(e.context ?? []), ...extraContext] })
  }).catch(($, e, next) => next(e))

  on('prompt.autocomplete', { token: /^#/ }, async ($, e, next) => {
    const typedSoFar = REFERENCE_TYPED_SO_FAR_PATTERN.exec(e.token)

    if (typedSoFar === null) {
      return next(e)
    }

    const [, kindTyped = '', idPartTyped] = typedSoFar
    const now = Date.now()
    const cached =
      autocompleteCache !== undefined && now - autocompleteCache.at < AUTOCOMPLETE_CACHE_TTL_MS
        ? autocompleteCache.documents
        : undefined
    const [beneath, listed] = await Promise.all([
      next(e),
      cached !== undefined ? undefined : $.process.run([`${$.plugin.root}/bin/workdesk`, 'list', '--fast']),
    ])
    const documents =
      cached !== undefined
        ? cached
        : listed !== undefined && listed.exitCode === 0
          ? parseListedDocuments(listed.stdout)
          : []

    if (cached === undefined && listed !== undefined && listed.exitCode === 0) {
      autocompleteCache = { at: now, documents }
    }

    return {
      suggestions: [
        ...documents.filter(isNamedBy(kindTyped, idPartTyped)).map(document => ({
          text: `#${document.kind}:${document.id}`,
          label: document.title,
          description: `${document.kind}${document.progress === undefined ? '' : ` ${document.progress}`} ${describeSavedAt(document.id)}`,
        })),
        ...beneath.suggestions,
      ],
    }
  }).catch(($, e, next) => next(e))

  on('prompt.autocomplete', { text: /^\// }, async ($, e, next) => {
    const beneath = await next(e)

    return { suggestions: [...wordsToComplete(e), ...beneath.suggestions] }
  }).catch(($, e, next) => next(e))

  on('command.run', { command: PARK_COMMAND }, async ($, e) => {
    const trimmed = e.args.trim()
    const parkArgs =
      trimmed === '' ? ['--list'] : PARK_LIST_FLAGS_PATTERN.test(trimmed) ? trimmed.split(/\s+/) : [trimmed]
    const ran = await $.process.run([`${$.plugin.root}/bin/workdesk`, 'park', ...parkArgs])

    return {
      text: (ran.exitCode === 0 ? ran.stdout : ran.stderr || ran.stdout).trim() || 'Parked.',
      isTextDisplayOnly: true,
    }
  }).catch(($, e, next) => next(e))

  on('command.run', { command: TRIM_COMMAND }, async ($, e) => {
    const tokens = e.args.trim() === '' ? ['status'] : e.args.trim().split(/\s+/)
    const sub = (tokens[0] ?? 'status').toLowerCase()
    if (sub === 'status' || sub === 'list' || sub === 'apply' || sub === 'strict') {
      await snapshotLiveTools($)
    }
    const ran = await $.process.run([`${$.plugin.root}/bin/workdesk`, 'trim', ...tokens])
    if (
      ran.exitCode === 0 &&
      ['apply', 'strict', 'allow', 'off', 'deny', 'disable', 'on', 'enable', 'reset'].includes(sub)
    ) {
      trimConfigCache.current = undefined
      try {
        $.ui.invalidate('tool.offer')
      } catch {
        // Ignore if host surface does not support invalidation
      }
    }

    return {
      text: (ran.exitCode === 0 ? ran.stdout : ran.stderr || ran.stdout).trim() || 'Done.',
      isTextDisplayOnly: true,
    }
  }).catch(($, e, next) => next(e))

  on('tool.offer', async ($, e, next) => {
    const config = await readTrimConfig($, trimConfigCache)
    if ((config.mode === 'allowlist' || config.disabled.size > 0) && isTrimmedTool(e.tool, config)) {
      return { isOffered: false }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: PICKUP_COMMAND }, async ($, e, next) => {
    const words = e.args.trim().split(/\s+/).filter(Boolean)
    const [kind = KIND_PICKED_WITH_NO_ARGUMENTS] = words
    const picked =
      words.length > 1
        ? 'nothing to pick'
        : await pickDocument($, kind, 'Pick up', async documents => {
            await update($, savedDocuments, () => documents)
          })

    if (picked === 'nothing picked') {
      return { text: NOTHING_PICKED_TEXT, isTextDisplayOnly: true }
    }

    const pickupHandoffUpdate = extractPickupHandoffUpdate(e.args, picked)

    lastLoopModel.delete('main')
    await update(
      $,
      sessionActivity,
      current => ({
        ...current,
        fromPickup: true,
        isBuildActive: false,
        awaitingBuildPin: false,
        buildPinnedModel: undefined,
        buildTargetKind: undefined,
        buildVerifierOutcome: undefined,
        buildVerifierReason: undefined,
        ...CLEAR_BUILD_RESET_ALL,
        isPlanActive: false,
        planPlainTurns: 0,
        pendingReplanId: undefined,
        ...pickupHandoffUpdate,
      }),
      {
        lasts: 'transcript',
      },
    )
    await syncStatusLine($, statusRuntime)

    return picked === 'nothing to pick' ? next(e) : next({ ...e, args: `${kind} ${picked.id}` })
  }).catch(($, e, next) => next(e))

  on('command.run', { command: PICKUP_HAIKU_COMMAND }, async ($, e, next) => {
    const refuse = async (text: string) => {
      await update($, sessionActivity, current => ({ ...current, awaitingBuildPin: false }), { lasts: 'transcript' })
      return { text, isTextDisplayOnly: true as const }
    }
    const [modelEnv, workerEnv, useBedrock, sessionModel, live] = await Promise.all([
      readModelEnv($),
      $.env.get('WORKDESK_HAIKU_WORKER').catch(() => undefined),
      $.env.get('CLAUDE_CODE_USE_BEDROCK').catch(() => undefined),
      $.session.model().catch(() => ''),
      readLiveUsage($),
    ])
    // pickup-haiku runs in the main session (follows ANTHROPIC_DEFAULT_HAIKU_MODEL, NOT CLAUDE_CODE_SUBAGENT_MODEL)
    const gate = evaluateHaiku55Gate({
      workerEnv,
      useBedrock,
      parentModel: lastLoopModel.get('main') ?? sessionModel,
      modelEnv,
    })
    if (gate === 'disabled') {
      return refuse(STEP_WORKER_DISABLED_DENY)
    }
    if (gate === 'unconfirmed') {
      return refuse(
        'Refused /workdesk:pickup-haiku because Haiku 5.5 is not confirmed (pin ANTHROPIC_DEFAULT_HAIKU_MODEL to Claude Haiku 5.5, or set WORKDESK_HAIKU_WORKER=1 for an opaque Bedrock ARN). Run /workdesk:pickup on Opus instead.',
      )
    }
    if (live !== undefined && live.hasTokens && live.tokens > PICKUP_HAIKU_MAX_CONTEXT_TOKENS) {
      return refuse(
        `Context is ~${Math.round(live.tokens / 1000)}k tokens (limit ${Math.round(PICKUP_HAIKU_MAX_CONTEXT_TOKENS / 1000)}k for /workdesk:pickup-haiku). Type /clear first, then run /workdesk:pickup-haiku${e.args.trim() ? ` ${e.args.trim()}` : ''}.`,
      )
    }

    const trimmedArgs = e.args.trim()
    const picked =
      trimmedArgs === ''
        ? await pickDocument($, 'handoff', 'Pick up on Haiku', async documents => {
            await update($, savedDocuments, () => documents)
          })
        : 'nothing to pick'
    if (picked === 'nothing picked') {
      return refuse(NOTHING_PICKED_TEXT)
    }
    const rawTarget = picked === 'nothing to pick' ? trimmedArgs : picked.id
    const lookupId = (rawTarget.split(/\s+/)[0] ?? '').replace(/^#handoff:/i, '')
    const showArgs = lookupId === '' ? ['show', 'handoff'] : ['show', 'handoff', lookupId]
    const shown = await $.process.run([`${$.plugin.root}/bin/workdesk`, ...showArgs]).catch(() => undefined)
    if (shown === undefined || shown.exitCode !== 0) {
      return refuse((shown?.stderr || shown?.stdout || 'Could not load handoff.').trim())
    }
    const continuedPlan = CONTINUED_BY_PLAN_LINE_PATTERN.exec(shown.stdout)?.[1]
    if (continuedPlan !== undefined) {
      return refuse(`This handoff is continued by #plan:${continuedPlan}. Run /workdesk:build ${continuedPlan} instead.`)
    }
    const readyCounts = extractHandoffReadyCounts(shown.stdout)
    if (readyCounts === undefined || readyCounts.open === 0 || readyCounts.ready < readyCounts.open) {
      const summary = readyCounts === undefined ? '0/0' : `${readyCounts.ready}/${readyCounts.open}`
      return refuse(
        `Refused /workdesk:pickup-haiku: not all open items are Haiku-ready (Haiku-ready: ${summary}). Run /workdesk:pickup${lookupId ? ` ${lookupId}` : ''} on Opus instead — Opus will delegate ready items to Haiku.`,
      )
    }
    const shownPath = SHOWN_FILE_LINE_PATTERN.exec(shown.stdout)?.[1]?.trim() ?? ''
    const resolvedId = DOCUMENT_FILE_ID_PATTERN.exec(shownPath)?.[1] ?? (lookupId !== '' ? lookupId : undefined)

    resetBuildThrash()
    await update(
      $,
      sessionActivity,
      current => ({
        ...current,
        fromPickup: true,
        isBuildActive: true,
        awaitingBuildPin: true,
        buildTargetKind: 'handoff' as const,
        buildVerifierOutcome: undefined,
        buildVerifierReason: undefined,
        isPlanActive: false,
        planPlainTurns: 0,
        pendingPickupHandoff: false,
        ...CLEAR_BUILD_RESET_ALL,
        pendingReplanId: undefined,
        activePlanId: undefined,
        ...(resolvedId !== undefined ? { activeHandoffId: resolvedId } : {}),
      }),
      { lasts: 'transcript' },
    )
    await syncStatusLine($, statusRuntime)

    const rewrittenArgs =
      picked !== 'nothing to pick'
        ? picked.id
        : rawTarget.replace(/^#handoff:/i, '')
    return rewrittenArgs === e.args ? next(e) : next({ ...e, args: rewrittenArgs })
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'model' }, async ($, e, next) => {
    const answer = await next(e)
    if (!/\bkept model\b/i.test(answer.text ?? '')) {
      statusRuntime.activeMainTurnModel = undefined
      statusRuntime.resolvedSessionModel = undefined
      lastLoopModel.delete('main')
      await update(
        $,
        sessionActivity,
        current => ({
          ...current,
          isBuildActive: false,
          awaitingBuildPin: false,
          buildPinnedModel: undefined,
          buildTargetKind: undefined,
          buildVerifierOutcome: undefined,
          buildVerifierReason: undefined,
          ...CLEAR_BUILD_RESET_ALL,
          pendingReplanId: undefined,
        }),
        { lasts: 'transcript' },
      )
      await syncStatusLine($, statusRuntime)
    }
    return answer
  }).catch(($, e, next) => next(e))

  on('classic.PostModelSwitch', async ($, e, next) => {
    statusRuntime.activeMainTurnModel = undefined
    const [rawSessionModelRaw, modelEnv] = await Promise.all([
      $.session.model().catch(() => ''),
      readModelEnv($),
    ])
    const rawSessionModel = rawSessionModelRaw.trim()
    const rawMatchesTarget =
      rawSessionModel === '' ||
      rawSessionModel.toLowerCase() === 'default' ||
      modelFamily(resolveModelId(rawSessionModel, modelEnv), modelEnv) === modelFamily(e.to_model, modelEnv)
    const nextResolved = rawMatchesTarget ? { raw: rawSessionModel, resolved: e.to_model } : undefined
    if (e.source !== 'auto' && e.source !== 'resume') {
      lastLoopModel.set('main', e.to_model)
      statusRuntime.resolvedSessionModel = nextResolved
      await update(
        $,
        sessionActivity,
        current => ({
          ...current,
          isBuildActive: false,
          awaitingBuildPin: false,
          buildPinnedModel: undefined,
          buildTargetKind: undefined,
          buildVerifierOutcome: undefined,
          buildVerifierReason: undefined,
          ...CLEAR_BUILD_RESET_ALL,
          pendingReplanId: undefined,
        }),
        { lasts: 'transcript' },
      )
    } else {
      const currentActivity = await read($, sessionActivity)
      const isPinnedBuild = currentActivity.isBuildActive && currentActivity.buildPinnedModel !== undefined
      if (!isPinnedBuild) {
        lastLoopModel.set('main', e.to_model)
        statusRuntime.resolvedSessionModel = nextResolved
      } else if (e.source === 'resume') {
        statusRuntime.resolvedSessionModel = nextResolved
      }
    }
    await syncStatusLine($, statusRuntime)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: HANDOFF_COMMAND }, async ($, e, next) => {
    const trimmedArgs = e.args.trim()
    const isNewHandoff = NEW_HANDOFF_ARG_PATTERN.test(trimmedArgs)
    await update(
      $,
      sessionActivity,
      current => ({ ...current, newHandoffRequested: isNewHandoff }),
      { lasts: 'transcript' },
    )

    return isNewHandoff
      ? next({ ...e, args: trimmedArgs.replace(NEW_HANDOFF_ARG_PATTERN, '').trim() })
      : next(e)
  }).catch(($, e, next) => next(e))

  for (const { command, typed, kind, verb, activityUpdate } of COMMANDS_THAT_PICK) {
    on('command.run', { command }, async ($, e, next) => {
      const picked =
        e.args.trim().toLowerCase() === typed
          ? await pickDocument($, kind, verb, async documents => {
              await update($, savedDocuments, () => documents)
            })
          : 'nothing to pick'

      if (picked === 'nothing picked') {
        return { text: NOTHING_PICKED_TEXT, isTextDisplayOnly: true }
      }

      const newTypedPlan =
        command === 'workdesk:plan' &&
        ['composer', 'bridge', 'sdk'].includes(e.origin.kind) &&
        e.args.trim() !== '' &&
        !/^simplify(?:\s|$)/i.test(e.args.trim())
      const roots = newTypedPlan ? await scoutRootsFor($, e.args).catch(() => []) : []
      const buildPlanUpdate = command === BUILD_COMMAND ? extractBuildPlanUpdate(e.args, picked) : undefined
      const buildPinUpdate: Partial<SessionActivity> =
        command === 'workdesk:plan'
          ? {
              awaitingBuildPin: false,
              buildPinnedModel: undefined,
              buildTargetKind: undefined,
              buildVerifierOutcome: undefined,
              buildVerifierReason: undefined,
              ...CLEAR_BUILD_RESET_ALL,
              pendingReplanId: undefined,
              isPlanActive: true,
              planPlainTurns: 0,
            }
          : command === BUILD_COMMAND
            ? {
                isPlanActive: false,
                planPlainTurns: 0,
                ...CLEAR_BUILD_RESET_CYCLE,
                buildTargetKind: 'plan',
                pendingReplanId: undefined,
              }
            : {}
      const trimmedCommandArgs = e.args.trim()
      const currentForBuild = command === BUILD_COMMAND ? await read($, sessionActivity) : undefined
      const isBuildFollowupAnswer =
        command === BUILD_COMMAND &&
        currentForBuild?.isBuildActive === true &&
        trimmedCommandArgs !== '' &&
        buildPlanUpdate === undefined &&
        !/\bfull\s+review\b/i.test(trimmedCommandArgs)
      if (command === BUILD_COMMAND && !isBuildFollowupAnswer) {
        resetBuildThrash()
        builderRanCommands.length = 0
        pendingDirectBuildScreenshots.clear()
      }
      if (command === 'workdesk:plan') {
        lastLoopModel.delete('main')
      }
      await update(
        $,
        sessionActivity,
        current => ({
          ...current,
          ...activityUpdate,
          ...(command === BUILD_COMMAND
            ? buildPlanUpdate !== undefined
              ? { activePlanId: buildPlanUpdate.activePlanId }
              : !current.isBuildActive || trimmedCommandArgs === ''
                ? { activePlanId: undefined }
                : {}
            : {}),
          ...buildPinUpdate,
          ...(command === BUILD_COMMAND && !isBuildFollowupAnswer
            ? { buildVerifierOutcome: undefined, buildVerifierReason: undefined }
            : {}),
          ...(roots.length > 0 || current.planScoutPending || current.planScoutActive || current.planScoutRoots?.length
            ? { planScoutPending: roots.length > 0, planScoutActive: false, planScoutRoots: roots }
            : {}),
        }),
        { lasts: 'transcript' },
      )
      await syncStatusLine($, statusRuntime)

      return picked === 'nothing to pick' ? next(e) : next({ ...e, args: `${typed} ${picked.id}`.trim() })
    }).catch(($, e, next) => next(e))
  }

  on('agent.spawn', async ($, e, next) => {
    const modelEnv = await readModelEnv($)
    const activityForParent = e.parentAgentId === undefined ? await read($, sessionActivity) : undefined
    const effectiveParentModel =
      e.parentAgentId === undefined
        ? (lastLoopModel.get('main') ?? activityForParent?.buildPinnedModel ?? e.parentModel)
        : e.parentModel
    const parentFamily = modelFamily(effectiveParentModel, modelEnv)

    if (e.subagentType === PLAN_SCOUT_AGENT) {
      const activity = activityForParent ?? (await read($, sessionActivity))
      if (!activity.planScoutPending || (activity.planScoutRoots?.length ?? 0) < 1) {
        return {
          deny: `A new typed plan must identify an accessible checkout root. ${NO_PLAN_SCOUT}`,
        }
      }
      await update($, sessionActivity, current => ({ ...current, planScoutPending: false }), { lasts: 'transcript' })
      const [scoutEnv, loco, forcedModel, subagentModel] = await Promise.all([
        $.env.get('WORKDESK_PLAN_SCOUT').catch(() => undefined),
        $.env.get('LOCO_HOME').catch(() => 'unknown'),
        $.env.get('CLAUDE_CODE_SUBAGENT_MODEL_FORCE').catch(() => 'unknown'),
        $.env.get('CLAUDE_CODE_SUBAGENT_MODEL').catch(() => 'unknown'),
      ])
      if (
        scoutEnv === '0' ||
        e.parentAgentId !== undefined ||
        e.fork ||
        e.isTeammate ||
        e.workflow ||
        e.resume ||
        parentFamily !== 'opus' ||
        LOCAL_MODEL_PATTERN.test(effectiveParentModel) ||
        loco !== undefined ||
        (forcedModel !== undefined && !/^(?:0|false)?$/i.test(forcedModel)) ||
        (subagentModel !== undefined && modelFamily(subagentModel, modelEnv) !== 'haiku')
      ) {
        return {
          deny: `A scout requires a recognized Opus planning session without a forced subagent model. ${NO_PLAN_SCOUT}`,
        }
      }
      await update($, sessionActivity, current => ({ ...current, planScoutActive: true }), { lasts: 'transcript' })
      const started = await next({
        ...e,
        model: 'haiku',
        background: false,
        cwd: activity.planScoutRoots![0],
        prompt: `Authorized checkout roots (read only):\n${activity.planScoutRoots!.join('\n')}\n\n${e.prompt}`,
      })
      await update(
        $,
        sessionActivity,
        current => ({
          ...current,
          ...(started.agentId !== undefined ? { planScoutAgentId: started.agentId } : {}),
          ...(started.deny !== undefined || modelFamily(started.model, modelEnv) !== 'haiku'
            ? { planScoutActive: false, planScoutRoots: [] }
            : {}),
        }),
        { lasts: 'transcript' },
      )
      if (started.deny === undefined && started.agentId !== undefined) {
        planScoutAgentIds.add(started.agentId)
        const [live, now] = await Promise.all([readLiveUsage($), nowMs($)])
        stepWorkerWatches.set(started.agentId, {
          startedAt: now,
          ...(live?.promptCache?.expiresAt !== undefined ? { cacheExpiresAt: live.promptCache.expiresAt } : {}),
          cacheTtl: live?.promptCache?.ttl ?? activity.detectedCacheTtl ?? '5m',
          stage: 0,
        })
        invalidateStatusRender($)
      }
      return started
    }

    const isLocal =
      LOCAL_MODEL_PATTERN.test(effectiveParentModel) ||
      (parentFamily === 'unknown' &&
        !BEDROCK_ARN_PATTERN.test(effectiveParentModel) &&
        (await $.env.get('LOCO_HOME').catch(() => undefined)) !== undefined)

    if (e.subagentType === STEP_WORKER_AGENT) {
      const activity = activityForParent ?? (await read($, sessionActivity))
      const [workerEnv, forcedModel, subagentModel, useBedrock, runningAgents] = await Promise.all([
        $.env.get('WORKDESK_HAIKU_WORKER').catch(() => undefined),
        $.env.get('CLAUDE_CODE_SUBAGENT_MODEL_FORCE').catch(() => undefined),
        $.env.get('CLAUDE_CODE_SUBAGENT_MODEL').catch(() => undefined),
        $.env.get('CLAUDE_CODE_USE_BEDROCK').catch(() => undefined),
        $.agent.list().catch(() => []),
      ])
      if (workerEnv === '0' || activity.stepWorkerDisabled === true) {
        return { deny: STEP_WORKER_DISABLED_DENY }
      }
      if (
        e.parentAgentId !== undefined ||
        e.fork ||
        e.isTeammate ||
        e.workflow !== undefined ||
        e.resume ||
        isLocal ||
        parentFamily !== 'opus'
      ) {
        return { deny: STEP_WORKER_REQUIRES_OPUS }
      }
      if (runningAgents.some(agent => agent.type === STEP_WORKER_AGENT && agent.status === 'running')) {
        return { deny: STEP_WORKER_CONCURRENT_DENY }
      }
      const gate = evaluateHaiku55Gate({
        workerEnv,
        forcedModel,
        subagentModel,
        useBedrock,
        parentModel: effectiveParentModel,
        modelEnv,
      })
      if (gate === 'disabled') {
        return { deny: STEP_WORKER_DISABLED_DENY }
      }
      if (gate === 'unconfirmed') {
        return { deny: STEP_WORKER_HAIKU_5_5_DENY }
      }

      const started = await next({ ...e, model: 'haiku', background: false })
      if (started.deny === undefined) {
        if (started.agentId !== undefined) {
          stepWorkerAgentIds.add(started.agentId)
          const [live, now] = await Promise.all([readLiveUsage($), nowMs($)])
          const cacheTtl = live?.promptCache?.ttl ?? activity.detectedCacheTtl ?? '5m'
          const wasWarmAtSpawn =
            live?.promptCache?.isWarm === true &&
            (live.promptCache.expiresAt === undefined || live.promptCache.expiresAt > now)
          stepWorkerWatches.set(started.agentId, {
            startedAt: now,
            ...(live?.promptCache?.expiresAt !== undefined ? { cacheExpiresAt: live.promptCache.expiresAt } : {}),
            cacheTtl,
            wasWarmAtSpawn,
            stage: 0,
          })
          invalidateStatusRender($)
        }
        if (
          started.model !== undefined &&
          (modelFamily(started.model, modelEnv) !== 'haiku' ||
            (workerEnv !== '1' && isHaiku45OrOlder(started.model, modelEnv)))
        ) {
          await update($, sessionActivity, current => ({ ...current, stepWorkerDisabled: true }), {
            lasts: 'transcript',
          })
          $.ui.toast(
            `Workdesk: step-worker resolved to ${started.model} instead of Haiku 5.5 — disabling further worker spawns this session. Pin ANTHROPIC_DEFAULT_HAIKU_MODEL to Haiku 5.5.`,
          )
        }
      }
      return started
    }

    if (
      e.subagentType === EXPLORE_AGENT &&
      !e.fork &&
      !e.resume &&
      !e.isTeammate &&
      e.workflow === undefined &&
      (e.model === undefined || e.model === 'inherit') &&
      !isLocal &&
      parentFamily === 'opus'
    ) {
      const [haikuExplore, subagentModel] = await Promise.all([
        $.env.get('WORKDESK_HAIKU_EXPLORE').catch(() => undefined),
        $.env.get('CLAUDE_CODE_SUBAGENT_MODEL').catch(() => undefined),
      ])
      if (haikuExplore !== '0' && (subagentModel === undefined || subagentModel.trim() === '')) {
        const started = await next({ ...e, model: 'haiku' })
        if (
          started.deny === undefined &&
          started.model !== undefined &&
          modelFamily(started.model, modelEnv) !== 'haiku'
        ) {
          $.ui.toast(
            `Workdesk: Explore resolved to ${started.model} instead of Haiku — check ANTHROPIC_DEFAULT_HAIKU_MODEL.`,
          )
        }
        return started
      }
    }

    if (e.subagentType === PLAN_READER_AGENT) {
      const started = await next({ ...e, background: false })
      if (started.deny === undefined && started.agentId !== undefined) {
        planReaderAgentIds.add(started.agentId)
        const [live, now] = await Promise.all([readLiveUsage($), nowMs($)])
        stepWorkerWatches.set(started.agentId, {
          startedAt: now,
          ...(live?.promptCache?.expiresAt !== undefined ? { cacheExpiresAt: live.promptCache.expiresAt } : {}),
          cacheTtl: live?.promptCache?.ttl ?? activityForParent?.detectedCacheTtl ?? '5m',
          stage: 0,
        })
        invalidateStatusRender($)
      }
      return started
    }

    if (!BUILD_AGENTS.includes(e.subagentType ?? '')) {
      return next(e)
    }

    if (isLocal) {
      return { deny: NO_PAID_BUILD_AGENT }
    }

    if (e.subagentType === HARD_STEP_AGENT && parentFamily === 'opus') {
      return { deny: DO_THE_HARD_STEP_HERE }
    }
    if (e.subagentType === PLAN_UPDATER_AGENT && parentFamily === 'opus') {
      return { deny: DO_THE_PLAN_UPDATE_HERE }
    }
    if (e.subagentType === STEP_RECOVERY_AGENT) {
      return { deny: DO_THE_RECOVERY_HERE }
    }

    const capActivity = activityForParent ?? (await read($, sessionActivity))
    const capPlanId = capActivity.activePlanId
    let activeCaps: BuildCaps = EMPTY_BUILD_CAPS
    let updaterStepKey: string | undefined
    let isUnplannedHardStep = false
    if (capActivity.isBuildActive && capPlanId !== undefined && e.parentAgentId === undefined) {
      activeCaps = await readBuildCaps($, capPlanId)
      if (e.subagentType === PLAN_UPDATER_AGENT) {
        updaterStepKey = /\bstep\s+(\d+)\b/i.exec(e.prompt ?? '')?.[1]
        if (activeCaps.planUpdaterTotal >= 2) {
          return {
            deny: 'Workdesk cap reached: 2 plan-updater replans already ran for this plan build. Stop cleanly and run /workdesk:plan to tighten the plan.',
          }
        }
        if (updaterStepKey !== undefined && (activeCaps.planUpdaterByStep[updaterStepKey] ?? 0) >= 1) {
          return {
            deny: `Workdesk cap reached: step ${updaterStepKey} was already replanned once by plan-updater. Escalate once via hard-step or stop and run /workdesk:plan.`,
          }
        }
      } else if (e.subagentType === HARD_STEP_AGENT) {
        const promptText = e.prompt ?? ''
        let isPlannedOrReview = /--review\b|\bsection 3\b|\b(?:focused-verifier|build-verifier)\b/i.test(promptText)
        if (!isPlannedOrReview) {
          const stepMatch = /\bstep\s+(\d+)\b/i.exec(promptText)?.[1]
          if (stepMatch !== undefined) {
            const shown = await $.process
              .run([`${$.plugin.root}/bin/workdesk`, 'show', 'plan', capPlanId, '--step', stepMatch])
              .catch(() => undefined)
            if (shown?.exitCode === 0) {
              isPlannedOrReview = /\bNeeds judgement:/i.test(shown.stdout)
            } else {
              isPlannedOrReview = /\bneeds judgement:/i.test(promptText)
            }
          } else {
            isPlannedOrReview = /\bneeds judgement:/i.test(promptText)
          }
        }
        if (!isPlannedOrReview) {
          isUnplannedHardStep = true
          if (activeCaps.unplannedHardSteps >= 1) {
            return {
              deny: 'Workdesk cap reached: 1 unplanned hard-step escalation already ran for this plan build. Stop cleanly and point to /workdesk:plan or an Opus session.',
            }
          }
        }
      }
    }

    if (e.subagentType === HARD_STEP_AGENT) {
      const [allowSonnet, forcedSubagent] = await Promise.all([
        $.env.get('WORKDESK_ALLOW_SONNET_EDITS').catch(() => undefined),
        $.env.get('CLAUDE_CODE_SUBAGENT_MODEL_FORCE').catch(() => undefined),
      ])
      if (allowSonnet !== '1') {
        const forcedFamily =
          forcedSubagent !== undefined && !/^(?:0|false)?$/i.test(forcedSubagent)
            ? modelFamily(forcedSubagent, modelEnv)
            : 'unknown'
        const opusPinFamily =
          modelEnv.opus !== undefined && modelEnv.opus.trim() !== '' ? modelFamily(modelEnv.opus) : 'unknown'
        if (forcedFamily === 'sonnet' || opusPinFamily === 'sonnet') {
          return { deny: HARD_STEP_SONNET_DENY }
        }
      }
    }

    const isVerifier =
      e.subagentType === BUILD_VERIFIER_AGENT ||
      e.subagentType === FOCUSED_VERIFIER_AGENT ||
      e.subagentType === UI_CRITIC_AGENT
    if (
      isVerifier &&
      capActivity.isBuildActive &&
      capActivity.buildTargetKind !== 'handoff' &&
      capPlanId !== undefined &&
      e.parentAgentId === undefined
    ) {
      if (pendingDirectBuildScreenshots.size > 0) {
        const list = [...pendingDirectBuildScreenshots].join(', ')
        return {
          deny: `Workdesk screenshot gate: direct \`workdesk browser\` screenshot(s) are not yet added to the plan (${list}). Attach them with \`workdesk tick "<plan file>" <step> --screenshot "<path>"\` (or embed \`![After: ...](...)\` and run \`workdesk check\`) before spawning ${e.subagentType}.`,
        }
      }
      const shown = await $.process
        .run([`${$.plugin.root}/bin/workdesk`, 'show', 'plan', capPlanId, '--checks'])
        .catch(() => undefined)
      if (shown?.exitCode === 0 && !SHOWN_INACTIVE_OR_FOREIGN_PATTERN.test(shown.stdout)) {
        const shotIssues = extractShowChecksScreenshotIssues(shown.stdout)
        if (shotIssues.uncopied > 0 || shotIssues.unattached > 0 || shotIssues.missing) {
          const planFile = SHOWN_FILE_LINE_PATTERN.exec(shown.stdout)?.[1]?.trim() ?? '<plan file>'
          const layoutFile = `${$.plugin.root}/layouts/plan.json`
          if (shotIssues.unattached > 0 || shotIssues.uncopied > 0) {
            const detail =
              shotIssues.unattached > 0
                ? `${shotIssues.unattached} passing browser verify screenshot(s) are not yet added to the plan`
                : `${shotIssues.uncopied} screenshot(s) in the plan are not yet copied beside the document`
            return {
              deny: `Workdesk screenshot gate: ${detail}. Run \`workdesk check "${layoutFile}" "${planFile}"\` first to embed/copy them and refresh \`Revision:\` before spawning ${e.subagentType}.`,
            }
          }
          return {
            deny: `Workdesk screenshot gate: this plan requires browser verification screenshots, but none are added under ## Steps or ## Checks yet. Run the browser verify check(s) with \`--screenshot\` (via \`workdesk run-check\`) and attach them via \`workdesk tick "${planFile}" <step> --screenshot <path>\` or \`workdesk check "${layoutFile}" "${planFile}"\` (or write \`No screenshot: <reason>\`) before spawning ${e.subagentType}.`,
          }
        }
      }
    }
    const spawnRequest =
      isVerifier && (e.model === undefined || modelFamily(e.model, modelEnv) !== 'sonnet')
        ? { ...e, model: 'sonnet', background: false }
        : { ...e, background: false }
    const started = await next(spawnRequest)
    if (isVerifier && started.deny === undefined && started.agentId !== undefined) {
      verifierAgentIds.add(started.agentId)
      if (e.subagentType === BUILD_VERIFIER_AGENT || e.subagentType === FOCUSED_VERIFIER_AGENT) {
        setVerifierMeta(started.agentId, {
          subagentType: e.subagentType,
          ...(started.model !== undefined ? { model: started.model } : {}),
        })
      }
    }
    if (e.subagentType === BUILD_VERIFIER_AGENT && started.deny === undefined && started.agentId !== undefined) {
      if (verifierTelemetry.size >= 50) {
        const oldestKey = verifierTelemetry.keys().next().value
        if (oldestKey !== undefined) {
          verifierTelemetry.delete(oldestKey)
        }
      }
      verifierTelemetry.set(started.agentId, { inspectedCode: false, ranBashCommands: [] })
    }
    if (
      isVerifier &&
      started.deny === undefined &&
      started.model !== undefined &&
      modelFamily(started.model, modelEnv) !== 'sonnet'
    ) {
      $.ui.toast(
        `Workdesk: ${e.subagentType} resolved to ${started.model} instead of Sonnet — check ANTHROPIC_DEFAULT_SONNET_MODEL and CLAUDE_CODE_SUBAGENT_MODEL.`,
      )
    }
    if (
      e.subagentType === HARD_STEP_AGENT &&
      started.deny === undefined &&
      isUnplannedHardStep &&
      capPlanId !== undefined
    ) {
      await writeBuildCaps($, capPlanId, {
        ...activeCaps,
        unplannedHardSteps: activeCaps.unplannedHardSteps + 1,
      })
    }
    if (
      e.subagentType === HARD_STEP_AGENT &&
      started.deny === undefined &&
      started.model !== undefined &&
      modelFamily(started.model, modelEnv) !== 'opus'
    ) {
      $.ui.toast(
        `Workdesk: hard-step resolved to ${started.model} instead of Opus — check ANTHROPIC_DEFAULT_OPUS_MODEL.`,
      )
    }
    if (e.subagentType === PLAN_UPDATER_AGENT && started.deny === undefined) {
      if (capPlanId !== undefined && capActivity.isBuildActive) {
        const nextByStep = { ...activeCaps.planUpdaterByStep }
        if (updaterStepKey !== undefined) {
          nextByStep[updaterStepKey] = (nextByStep[updaterStepKey] ?? 0) + 1
        }
        await writeBuildCaps($, capPlanId, {
          ...activeCaps,
          planUpdaterByStep: nextByStep,
          planUpdaterTotal: activeCaps.planUpdaterTotal + 1,
        })
      }
      if (started.agentId !== undefined) {
        planUpdaterAgentIds.add(started.agentId)
      }
      if (started.model !== undefined && modelFamily(started.model, modelEnv) !== 'opus') {
        $.ui.toast(
          `Workdesk: plan-updater resolved to ${started.model} instead of Opus — check ANTHROPIC_DEFAULT_OPUS_MODEL.`,
        )
      }
    }
    if (started.deny === undefined && started.agentId !== undefined && (isVerifier || e.subagentType === PLAN_UPDATER_AGENT)) {
      invalidateStatusRender($)
    }
    return started
  }).catch(($, e, next) => (e.subagentType === PLAN_SCOUT_AGENT ? { deny: NO_PLAN_SCOUT } : next(e)))

  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    const beneath = await next(e)
    if (e.props.maxRows <= 0) {
      return beneath
    }
    const collected = await collectStatusData($, statusRuntime)
    if (collected.disabled || collected.bandHidden) {
      return beneath
    }
    const { view } = collected
    const hasBeneathContent =
      beneath.type !== 'engine' || (e.props.text !== null && e.props.text.trim() !== '')
    if (hasBeneathContent) {
      if (e.props.maxRows < 2 || !hasWorkdeskActivity(view)) {
        return beneath
      }
    } else if (
      view.mode === undefined &&
      view.doc === undefined &&
      view.model === undefined &&
      view.context === undefined &&
      view.alert === undefined
    ) {
      return beneath
    }
    statusRuntime.terminalStatusLineMounted = true

    const { Box, Text } = $.ui.resolve(e)
    const cols = e.props.columns
    const isCompact = cols > 0 && cols < 75
    const isMedium = cols >= 75 && cols < 105
    const isWide = !isCompact && !isMedium
    const divider = isCompact ? '·' : '│'

    const modeColor =
      view.mode?.tone === 'build'
        ? ('autoAccept' as const)
        : view.mode?.tone === 'plan'
          ? ('planMode' as const)
          : view.mode?.tone === 'pickup'
            ? ('ide' as const)
            : view.mode?.tone === 'error'
              ? ('error' as const)
              : ('warning' as const)

    const contextColor =
      view.context?.tone === 'error'
        ? ('error' as const)
        : view.context?.tone === 'warning'
          ? ('warning' as const)
          : view.context?.tone === 'success'
            ? ('success' as const)
            : undefined

    const cacheColor =
      view.cache?.tone === 'success'
        ? ('success' as const)
        : view.cache?.tone === 'warning'
          ? ('warning' as const)
          : undefined

    const alertColor =
      view.alert?.tone === 'error'
        ? ('error' as const)
        : view.alert?.tone === 'warning'
          ? ('warning' as const)
          : ('success' as const)

    const docSlug =
      view.doc !== undefined
        ? formatDocSlug(view.doc.id, isCompact ? 10 : isMedium ? 14 : 22)
        : undefined
    const docLabel =
      view.doc !== undefined && docSlug !== undefined
        ? view.doc.showKindPrefix
          ? `${view.doc.kind}:${docSlug}`
          : docSlug
        : undefined

    const showBar = !hasBeneathContent && !isCompact && view.context?.bar !== undefined
    const showSubagent = !isCompact && view.subagent !== undefined
    const showCost =
      !hasBeneathContent && isWide && view.costText !== undefined && (view.alert === undefined || cols >= 120)

    const brandText = isWide || (isMedium && view.doc === undefined) ? ' Workdesk' : isMedium ? ' WD' : ''
    const leftItems: RenderElement[] = [
      <Box flexDirection="row" flexWrap="nowrap">
        <Text color="claude" weight="semibold">
          ◆
        </Text>
        {brandText !== '' ? <Text weight="semibold">{brandText}</Text> : null}
      </Box>,
    ]
    if (view.mode !== undefined) {
      leftItems.push(
        <Text color={modeColor} weight="semibold">
          {view.mode.label}
        </Text>,
      )
    }
    if (docLabel !== undefined) {
      leftItems.push(
        <Box flexDirection="row" flexWrap="nowrap">
          <Text color="text" wrap="truncate-end">
            {docLabel}
          </Text>
          {view.doc?.progress !== undefined ? (
            <Text
              {...(view.doc.isComplete ? { color: 'success' as const, weight: 'medium' as const } : { dimColor: true })}
            >
              {` ${view.doc.progress}`}
            </Text>
          ) : null}
        </Box>,
      )
    }

    const segments: RenderElement[] = [
      <Box flexDirection="row" flexWrap="nowrap" gap={1}>
        {leftItems}
      </Box>,
    ]

    if (!hasBeneathContent && view.model !== undefined) {
      segments.push(
        <Box flexDirection="row" flexWrap="nowrap">
          <Text
            color={view.model.isHaiku45Warning ? 'warning' : 'text'}
            weight={view.model.isHaiku45Warning ? 'semibold' : 'medium'}
          >
            {view.model.isHaiku45Warning ? `${view.model.label}!` : view.model.label}
          </Text>
          {showSubagent ? <Text color="claude">{` ▸ ${view.subagent}`}</Text> : null}
        </Box>,
      )
    } else if (showSubagent) {
      segments.push(<Text color="claude">{`▸ ${view.subagent}`}</Text>)
    }

    if (!hasBeneathContent && view.context !== undefined) {
      const ctxParts: RenderElement[] = []
      if (showBar && view.context.bar !== undefined) {
        if (view.context.bar.filled !== '') {
          ctxParts.push(
            <Text {...(contextColor !== undefined ? { color: contextColor } : { dimColor: true })}>
              {view.context.bar.filled}
            </Text>,
          )
        }
        if (view.context.bar.empty !== '') {
          ctxParts.push(<Text dimColor>{view.context.bar.empty}</Text>)
        }
        ctxParts.push(<Text> </Text>)
      }
      ctxParts.push(
        <Text
          {...(view.context.tone === 'error' || view.context.tone === 'warning'
            ? { color: contextColor, weight: 'medium' as const }
            : view.context.tone === 'muted'
              ? { dimColor: true }
              : { color: 'text' as const })}
        >
          {view.context.text}
        </Text>,
      )
      segments.push(
        <Box flexDirection="row" flexWrap="nowrap">
          {ctxParts}
        </Box>,
      )
    }

    if (!hasBeneathContent && view.cache !== undefined) {
      segments.push(
        <Text {...(cacheColor !== undefined ? { color: cacheColor } : { dimColor: true })}>{view.cache.text}</Text>,
      )
    }

    if (view.alert !== undefined) {
      segments.push(
        <Text
          color={alertColor}
          {...(view.alert.tone === 'error' ? { weight: 'semibold' as const } : { weight: 'medium' as const })}
        >
          {view.alert.text}
        </Text>,
      )
    }

    if (showCost && view.costText !== undefined) {
      segments.push(<Text dimColor>{view.costText}</Text>)
    }

    const rowChildren: RenderElement[] = []
    for (let i = 0; i < segments.length; i += 1) {
      if (i > 0) {
        rowChildren.push(<Text dimColor>{divider}</Text>)
      }
      rowChildren.push(segments[i]!)
    }

    const workdeskRow = (
      <Box flexDirection="row" flexWrap="nowrap" gap={1}>
        {rowChildren}
      </Box>
    )

    return (
      <Box flexDirection="column">
        {beneath}
        {workdeskRow}
      </Box>
    )
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PICKER_PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const documents = await read($, savedDocuments)

    return (
      <Box flexDirection="column">
        <Text dimColor>{PICKER_HINT}</Text>
        <Box flexDirection="column" overflowY="scroll">
          {documents.map((document, position) => (
            <Button
              key={document.id}
              plain
              {...(position === 0 ? { autoFocus: true as const } : {})}
              {...(position < HOTKEYS.length ? { hotkey: HOTKEYS.charAt(position) } : {})}
              onPress={() => $.ui.close({ id: PICKER_PANE, value: document.id })}
            >
              {document.title}
              {document.progress === undefined ? '' : ' '}
              {document.progress === undefined ? null : <Text dimColor>[{document.progress}]</Text>}{' '}
              <Text dimColor>{describeSavedAt(document.id)}</Text>
            </Button>
          ))}
        </Box>
      </Box>
    )
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PITSTOP_PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const prompt = await read($, pitStopPrompt)

    if (prompt === null) {
      return (
        <Box flexDirection="column">
          <Text dimColor>No pit-stop summary.</Text>
        </Box>
      )
    }

    const isOpus = prompt.isOpus === true || modelFamily(prompt.model) === 'opus'
    const isDocCurrent = prompt.isDocCurrent === true
    const cacheNote =
      prompt.cacheTtl === undefined
        ? ''
        : ` · ${prompt.cacheTtl} cache${prompt.cacheWarm === undefined ? '' : prompt.cacheWarm ? ' (warm)' : ' (cold)'}`
    const summary = `~${Math.round(prompt.contextTokens / 1000)}k tokens · est. $${prompt.totalUsd.toFixed(2)} · ${prompt.turns} turns${prompt.model ? ` · ${prompt.model}` : ''}${cacheNote}`
    const hitTurnsOnly =
      prompt.turnThreshold !== undefined &&
      prompt.turnThreshold > 0 &&
      prompt.turns >= prompt.turnThreshold &&
      (prompt.tokenThreshold === 0 || prompt.contextTokens < prompt.tokenThreshold)
    const snoozeLabel = hitTurnsOnly ? `Continue (+${PITSTOP_SNOOZE_TURNS} turns / +40k tokens)` : 'Continue (+40k tokens)'
    let nextHotkey = 1
    const takeHotkey = () => String(nextHotkey++)
    const totalOptions = 3 + (isOpus ? 1 : 0) + (isDocCurrent ? 1 : 0)

    return (
      <Box flexDirection="column">
        <Text dimColor>{summary}</Text>
        <Text dimColor>{`Arrows move, Enter picks, 1-${totalOptions} selects, Esc continues.`}</Text>
        <Box flexDirection="column">
          {isDocCurrent ? (
            <Button
              key="clear_pickup"
              plain
              autoFocus
              hotkey={takeHotkey()}
              onPress={() => $.ui.close({ id: PITSTOP_PANE, value: 'clear_pickup' })}
            >
              {'Clear & pick up directly (cache cold, doc current)'}
            </Button>
          ) : null}
          <Button
            key="handoff"
            plain
            {...(isDocCurrent ? {} : { autoFocus: true as const })}
            hotkey={takeHotkey()}
            onPress={() => $.ui.close({ id: PITSTOP_PANE, value: 'handoff' })}
          >
            Save handoff now (recommended)
          </Button>
          {isOpus ? (
            <Button
              key="plan"
              plain
              hotkey={takeHotkey()}
              onPress={() => $.ui.close({ id: PITSTOP_PANE, value: 'plan' })}
            >
              {'Turn into /workdesk:plan for Haiku build'}
            </Button>
          ) : null}
          <Button
            key="snooze"
            plain
            hotkey={takeHotkey()}
            onPress={() => $.ui.close({ id: PITSTOP_PANE, value: 'snooze' })}
          >
            {snoozeLabel}
          </Button>
          <Button
            key="silence"
            plain
            hotkey={takeHotkey()}
            onPress={() => $.ui.close({ id: PITSTOP_PANE, value: 'silence' })}
          >
            Silence for this session
          </Button>
        </Box>
      </Box>
    )
  }).catch(($, e, next) => next(e))

  on('session.load', async ($, e, next) => {
    spendUsageCache.current = undefined
    trimConfigCache.current = undefined
    cancelCacheExpiryTimer()
    cancelStatusCacheTimer(statusRuntime)
    cacheExpiryState.alertedFor = undefined
    isBatonPassOpen = false
    statusRuntime.activeMainTurnModel = undefined
    statusRuntime.resolvedSessionModel = undefined
    statusRuntime.lastMeasuredUsage = undefined
    lastLoopModel.clear()
    turnPinnedModel.clear()
    stepWorkerAgentIds.clear()
    planUpdaterAgentIds.clear()
    planUpdaterRecordedLesson.clear()
    planReaderAgentIds.clear()
    planScoutAgentIds.clear()
    verifierAgentIds.clear()
    stepWorkerWatches.clear()
    stepWorkerFailCommands.clear()
    stepWorkerTurnWarned.clear()
    scoutStepIndices.clear()
    verifierTelemetry.clear()
    verifierMeta.clear()
    builderRanCommands.length = 0
    pendingDirectBuildScreenshots.clear()
    resetBuildThrash()
    resetFocusStyleState(true)
    const loaded = await next(e)
    if (loaded.skip === undefined) {
      await maybeSuggestClearResume($)
      await syncStatusLine($, statusRuntime)
    }
    return loaded
  }).catch(($, e, next) => next(e))

  on('session.compact', async ($, e, next) => {
    if (e.agentId !== undefined) {
      return next(e)
    }
    const activity = await read($, sessionActivity)
    const exempt = await isGuardrailExempt($, activity)
    if (e.trigger === 'precompute') {
      const thresholds = await readAutoHandoffThresholds($, activity)
      if (!exempt && !activity.autoHandoffSilenced && (thresholds.pctThreshold > 0 || thresholds.tokenThreshold > 0)) {
        return { skip: 'Workdesk manages context via fresh-session handoff or Build Reset.' }
      }
      return next(e)
    }
    if (e.trigger === 'auto') {
      if (!exempt && activity.isBuildActive && (activity.activePlanId ?? activity.activeHandoffId) !== undefined) {
        await update(
          $,
          sessionActivity,
          current => ({ ...current, buildResetTriggered: true, buildResetHard: true, buildResetGraceCalls: 0 }),
          { lasts: 'transcript' },
        )
        return { skip: 'Workdesk build uses clean Build Reset instead of auto-compaction.' }
      }
      return next(e)
    }
    if (e.trigger === 'manual') {
      const preserveParts = [
        activity.activePlanId !== undefined ? `Active plan: #plan:${activity.activePlanId}` : '',
        activity.activeHandoffId !== undefined ? `Active handoff: #handoff:${activity.activeHandoffId}` : '',
        'Preserve exact file paths, baseline commit SHAs, test results, user constraints, and remaining checklist steps.',
      ].filter(Boolean)
      const instructions = [e.instructions ?? '', ...preserveParts].filter(Boolean).join('\n')
      const compacted = await next({ ...e, instructions })
      if (compacted.skip === undefined) {
        statusRuntime.lastMeasuredUsage = undefined
        cancelStatusCacheTimer(statusRuntime)
        await update(
          $,
          sessionActivity,
          current => ({
            ...current,
            autoHandoffPhase: 'idle' as const,
            autoHandoffGraceCalls: 0,
            callsSinceCheckpoint: 0,
            ...CLEAR_BUILD_RESET_CYCLE,
          }),
          { lasts: 'transcript' },
        )
        await syncStatusLine($, statusRuntime)
      }
      return compacted
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.offer', { kind: 'suggestion' }, async ($, e, next) => {
    const [useBedrock, disableSuggestions] = await Promise.all([
      $.env.get('CLAUDE_CODE_USE_BEDROCK').catch(() => undefined),
      $.env.get('WORKDESK_DISABLE_LLM_SUGGESTIONS').catch(() => undefined),
    ])
    if (useBedrock === '1' && disableSuggestions !== '0') {
      return { isShown: false }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('session.append', { door: 'tool-result' }, async ($, e, next) => {
    if (e.origin.kind !== 'tool' || e.origin.tool !== 'Bash') {
      return next(e)
    }
    if (e.agentId !== undefined && verifierAgentIds.has(e.agentId)) {
      return next(e)
    }
    const rawBudget = await $.env.get('WORKDESK_OUTPUT_BUDGET_BYTES').catch(() => undefined)
    if (rawBudget === '0') {
      return next(e)
    }
    const isHaikuSub = e.agentId !== undefined && stepWorkerAgentIds.has(e.agentId)
    const activity = await read($, sessionActivity)
    const defaultBudget =
      isHaikuSub || activity.isBuildActive ? DEFAULT_OUTPUT_BUDGET_HAIKU_BYTES : DEFAULT_OUTPUT_BUDGET_OPUS_BYTES
    const parsedBudget = parsePositiveNumber(rawBudget, defaultBudget)
    const budgetBytes = parsedBudget > 0 ? parsedBudget : defaultBudget
    let changed = false
    const updatedContent = await Promise.all(
      e.message.content.map(async block => {
        if (block.type !== 'tool_result') {
          return block
        }
        const raw = block.content
        let text: string | undefined
        if (typeof raw === 'string') {
          text = raw
        } else if (
          Array.isArray(raw) &&
          raw.every(
            item =>
              item !== null &&
              typeof item === 'object' &&
              (item as { type?: unknown }).type === 'text' &&
              typeof (item as { text?: unknown }).text === 'string',
          )
        ) {
          text = raw.map(item => (item as { text: string }).text).join('\n')
        }
        if (text === undefined || isWorkdeskStructuredOutput(text) || utf8ByteLength(text) <= budgetBytes) {
          return block
        }
        let spillPath: string | undefined
        const info = await $.session.info().catch(() => undefined)
        const scratchDir =
          info !== undefined && typeof (info as { scratchpadDir?: unknown }).scratchpadDir === 'string'
            ? (info as { scratchpadDir: string }).scratchpadDir
            : undefined
        if (scratchDir !== undefined && scratchDir !== '') {
          const candidate = `${scratchDir}/workdesk-tool-out-${e.uuid}.log`
          const written = await $.fs
            .write(candidate, text)
            .then(() => true)
            .catch(() => false)
          if (written) {
            spillPath = candidate
          }
        }
        const compacted = compactToolOutput(text, budgetBytes, spillPath)
        changed = true
        return {
          ...block,
          content:
            typeof raw === 'string'
              ? compacted
              : [{ type: 'text', text: compacted }],
        }
      }),
    )
    if (!changed) {
      return next(e)
    }
    return next({ ...e, message: { ...e.message, content: updatedContent } })
  }).catch(($, e, next) => next(e))

  on('classic.SubagentStop', async ($, e, next) => {
    const answer = await next(e)
    if (answer.block !== undefined || e.stop_hook_active) {
      return answer
    }
    if (e.agent_type === BUILD_VERIFIER_AGENT && isBuildVerifierPassText(e.last_assistant_message ?? '')) {
      const telemetry = verifierTelemetry.get(e.agent_id)
      if (telemetry !== undefined && !telemetry.inspectedCode) {
        return {
          ...answer,
          block:
            'Workdesk verification guard: you returned pass without reading changed source/test files or callers. Batch Read/Grep calls on changed files and update your report before stopping.',
        }
      }
      const act = await read($, sessionActivity)
      if (
        telemetry !== undefined &&
        act.isBuildActive &&
        act.buildTargetKind !== 'handoff' &&
        act.activePlanId !== undefined
      ) {
        const shown = await $.process
          .run([`${$.plugin.root}/bin/workdesk`, 'show', 'plan', act.activePlanId, '--checks'])
          .catch(() => undefined)
        if (shown?.exitCode === 0 && !SHOWN_INACTIVE_OR_FOREIGN_PATTERN.test(shown.stdout)) {
          const prog = /^Progress:\s*(\d+)\/(\d+)\s*$/m.exec(shown.stdout)
          if (prog !== null && Number(prog[1]) === Number(prog[2]) && Number(prog[2]) > 0) {
            const req = extractRequiredCheckCommands(shown.stdout)
            const missing = req.length > 0 ? findMissingExecutedCommands(req, telemetry.ranBashCommands) : []
            if (missing.length > 0) {
              return {
                ...answer,
                block: `Workdesk verification guard: missing passing executions of required checks: ${missing.map(cmd => `\`${cmd}\``).join(', ')}. Run them before returning pass.`,
              }
            }
          }
        }
      }
    }
    if (e.agent_type === PLAN_UPDATER_AGENT && !planUpdaterRecordedLesson.has(e.agent_id)) {
      return {
        ...answer,
        block: PLAN_UPDATER_MISSING_LESSON_STOP_BLOCK,
      }
    }
    return answer
  }).catch(($, e, next) => next(e))

  on('agent.report', async ($, e, next) => {
    let reportText = e.text
    if (e.subagentType === BUILD_VERIFIER_AGENT || e.subagentType === FOCUSED_VERIFIER_AGENT) {
      const existingMeta = verifierMeta.get(e.agentId)
      if (e.status !== 'completed') {
        setVerifierMeta(e.agentId, {
          subagentType: e.subagentType,
          ...existingMeta,
          reportText: e.text,
          reportStatus: e.status,
        })
        await update(
          $,
          sessionActivity,
          current => ({
            ...current,
            buildVerifierOutcome: 'not_passed' as const,
            buildVerifierReason: `${e.subagentType} ended with status "${e.status}" instead of "completed"`,
          }),
          { lasts: 'transcript' },
        )
        reportText = `[Workdesk verifier warning: subagent ended with status "${e.status}" — verdict is NOT valid for mark-verified.]\n\n${reportText}`
      } else if (existingMeta?.isAsync === true) {
        verifierMeta.delete(e.agentId)
        const finalized = await finalizeVerifierOutcome($, verifierTelemetry, {
          subagentType: e.subagentType,
          childId: e.agentId,
          answer: { text: e.text },
          reportedText: e.text,
          reportStatus: e.status,
          fallbackModel: lastLoopModel.get(e.agentId) ?? existingMeta.model,
        })
        if (finalized.guardNotes.length > 0) {
          reportText = `${finalized.guardNotes.join('\n')}\n\n${reportText}`
        }
      } else {
        setVerifierMeta(e.agentId, {
          subagentType: e.subagentType,
          ...existingMeta,
          reportText: e.text,
          reportStatus: e.status,
        })
      }
    } else if (e.subagentType === STEP_WORKER_AGENT) {
      const capped =
        utf8ByteLength(reportText) > 4096
          ? `${reportText.slice(0, 3800)}\n... [worker report trimmed to 4 KB]`
          : reportText
      const [statusRes, statRes] = await Promise.all([
        $.process.run(['git', 'status', '--short']).catch(() => undefined),
        $.process.run(['git', 'diff', '--stat']).catch(() => undefined),
      ])
      const statusOut = statusRes?.exitCode === 0 ? statusRes.stdout.trim() : ''
      const statOut = statRes?.exitCode === 0 ? statRes.stdout.trim() : ''
      if (statusOut !== '' || statOut !== '') {
        reportText = `${capped}\n\n[Workdesk verified working tree]\n${statusOut || '(clean)'}${statOut ? `\n${statOut}` : ''}`
      } else {
        reportText = capped
      }
    } else if (e.subagentType === PLAN_UPDATER_AGENT) {
      const recorded = planUpdaterRecordedLesson.has(e.agentId)
      planUpdaterRecordedLesson.delete(e.agentId)
      if (!recorded) {
        reportText = `${reportText}\n\n[Workdesk build-lessons note: plan-updater did not record a build lesson — run the fallback \`workdesk build-lessons record "<plan file>" <step number or review> haiku opus\` command before resuming.]`
      }
    } else if (e.subagentType === PLAN_SCOUT_AGENT) {
      reportText = trimToWordLimit(reportText, 750)
    }
    const clearedSubagent =
      stepWorkerAgentIds.delete(e.agentId) ||
      planUpdaterAgentIds.delete(e.agentId) ||
      planReaderAgentIds.delete(e.agentId) ||
      planScoutAgentIds.delete(e.agentId) ||
      verifierAgentIds.delete(e.agentId)
    if (clearedSubagent) {
      await syncStatusLine($, statusRuntime)
    }
    return reportText === e.text ? next(e) : next({ ...e, text: reportText })
  }).catch(($, e, next) => next(e))

  on('session.measure', async ($, e, next) => {
    const measured: MeasuredUsageSnapshot = {
      context: e.context,
      ...(e.cost !== undefined ? { cost: e.cost } : {}),
      ...(e.promptCache !== undefined ? { promptCache: e.promptCache } : {}),
    }
    statusRuntime.lastMeasuredUsage = measured
    await syncStatusLine($, statusRuntime, { measure: measured, allowTerminalFallback: true })
    if (e.promptCache?.lastMissCauses && e.promptCache.lastMissCauses.length > 0) {
      $.ui.log(`Workdesk cache miss causes: ${e.promptCache.lastMissCauses.join(', ')}`, { to: 'debug' })
    }
    const tokens = e.context.tokens
    if (
      e.changed.includes('promptCache') &&
      e.promptCache?.isWarm === true &&
      e.promptCache.ttl === '5m' &&
      e.promptCache.expiresAt !== undefined &&
      (tokens ?? 0) >= CACHE_EXPIRY_MIN_TOKENS
    ) {
      armCacheExpiryTimer($, e.promptCache.expiresAt, tokens ?? 0, cacheExpiryState)
    }
    if (e.promptCache?.isWarm === true && e.promptCache.expiresAt !== undefined) {
      armStatusCacheTimer($, statusRuntime, e.promptCache, await nowMs($))
    } else if (e.promptCache !== undefined && e.promptCache.isWarm === false) {
      cancelStatusCacheTimer(statusRuntime)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('classic.PreModelSwitch', async ($, e, next) => {
    const answer = await next(e)
    if (answer.permissionDecision !== undefined) {
      return answer
    }
    if (e.source !== 'sdk' && e.prompt_cache_warm && e.context_tokens >= PRE_MODEL_SWITCH_MIN_TOKENS) {
      return {
        ...answer,
        permissionDecision: 'ask' as const,
        permissionDecisionReason: `Switching models forfeits a warm ~${Math.round(e.context_tokens / 1000)}k prompt cache (est. $${e.estimated_cache_write_usd.toFixed(2)} recache). Run /workdesk:handoff + /clear first, or confirm to switch anyway.`,
      }
    }
    const [useBedrock, modelEnv] = await Promise.all([
      $.env.get('CLAUDE_CODE_USE_BEDROCK').catch(() => undefined),
      readModelEnv($),
    ])
    if (useBedrock === '1' && isHaiku45OrOlder(e.to_model, modelEnv)) {
      return {
        ...answer,
        permissionDecision: 'ask' as const,
        permissionDecisionReason:
          'Target model resolves to Haiku 4.5 on Bedrock (10x pricier than Haiku 5.5 on cache reads). Pin ANTHROPIC_DEFAULT_HAIKU_MODEL to Haiku 5.5, or confirm.',
      }
    }
    return answer
  }).catch(($, e, next) => next(e))

  on('session.end', { reason: 'clear' }, async ($, e, next) => {
    cancelCacheExpiryTimer()
    cancelStatusCacheTimer(statusRuntime)
    statusRuntime.activeMainTurnModel = undefined
    statusRuntime.resolvedSessionModel = undefined
    statusRuntime.lastMeasuredUsage = undefined
    clearPinnedStatus($, statusRuntime)
    await removeWorkdeskStatusBridge($, statusRuntime)
    resetFocusStyleState(true)
    const activity = await read($, sessionActivity)
    const targetCmd =
      activity.activePlanId !== undefined
        ? `/workdesk:build ${activity.activePlanId}`
        : activity.activeHandoffId !== undefined
          ? `/workdesk:pickup ${activity.activeHandoffId}`
          : undefined
    if (targetCmd !== undefined) {
      const [now, cwd] = await Promise.all([nowMs($), $.session.cwd().catch(() => '')])
      await $.store.set('clear-resume', { command: targetCmd, ts: now, cwd }).catch(() => undefined)
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('session.state', async ($, e, next) => {
    const answer = await next(e)

    if (e.status === 'idle' && statusRuntime.activeMainTurnModel !== undefined) {
      statusRuntime.activeMainTurnModel = undefined
      const currentAct = await read($, sessionActivity)
      if (!currentAct.isBuildActive || currentAct.buildPinnedModel === undefined) {
        lastLoopModel.delete('main')
      }
      await syncStatusLine($, statusRuntime)
    }

    if (e.status !== 'idle' || isBatonPassOpen) {
      return answer
    }

    const activity = await read($, sessionActivity)

    if (activity.autoHandoffPhase === 'saved') {
      if (activity.autoHandoffComplete === true) {
        await update(
          $,
          sessionActivity,
          current => ({ ...current, autoHandoffPhase: 'done' as const, autoHandoffComplete: false }),
          { lasts: 'transcript' },
        )
        const ref = activity.autoHandoffSavedId !== undefined ? `#handoff:${activity.autoHandoffSavedId}` : 'handoff'
        const message =
          activity.autoHandoffReplacedId !== undefined
            ? `Updated #handoff:${activity.autoHandoffReplacedId} -> ${ref} — all next steps complete.`
            : `Saved ${ref} — all next steps complete.`
        $.ui.toast(message)
        $.ui.log(message)
        return answer
      }

      isBatonPassOpen = true
      try {
        const [live, model, modelEnv, workerEnv, useBedrock] = await Promise.all([
          readLiveUsage($),
          $.session.model().catch(() => ''),
          readModelEnv($),
          $.env.get('WORKDESK_HAIKU_WORKER').catch(() => undefined),
          $.env.get('CLAUDE_CODE_USE_BEDROCK').catch(() => undefined),
        ])
        const effectiveModel = lastLoopModel.get('main') ?? model
        const canPickupHaiku =
          evaluateHaiku55Gate({
            workerEnv,
            useBedrock,
            parentModel: effectiveModel,
            modelEnv,
          }) === 'ok'
        const promptState: BatonPassPrompt = {
          mode: 'handoff',
          ...(activity.autoHandoffSavedId !== undefined ? { handoffId: activity.autoHandoffSavedId } : {}),
          ...(activity.autoHandoffReplacedId !== undefined ? { replacedHandoffId: activity.autoHandoffReplacedId } : {}),
          ...(activity.autoHandoffLinkedPlanId !== undefined ? { linkedPlanId: activity.autoHandoffLinkedPlanId } : {}),
          contextPercent: live?.percent ?? activity.autoHandoffTriggerPct ?? DEFAULT_AUTO_HANDOFF_PCT,
          contextTokens: live?.tokens ?? 0,
          contextWindow: live?.window ?? 0,
          ...(live?.totalUsd !== undefined ? { totalUsd: live.totalUsd } : {}),
          ...(modelFamily(effectiveModel, modelEnv) === 'opus' ? { isOpus: true } : {}),
          ...(live?.promptCache?.isWarm !== undefined ? { cacheWarm: live.promptCache.isWarm } : {}),
          ...(activity.autoHandoffOpenItems !== undefined ? { openItems: activity.autoHandoffOpenItems } : {}),
          ...(activity.autoHandoffReadyItems !== undefined ? { haikuReadyItems: activity.autoHandoffReadyItems } : {}),
          ...(canPickupHaiku ? { canPickupHaiku: true } : {}),
        }

        await update($, sessionActivity, current => ({ ...current, autoHandoffPhase: 'done' as const }), {
          lasts: 'transcript',
        })
        await update($, batonPassPrompt, () => promptState)

        const nextCommand = nextCommandForBatonPass(promptState.handoffId, promptState.linkedPlanId)

        const allReadyForHaiku =
          promptState.linkedPlanId === undefined &&
          promptState.isOpus === true &&
          promptState.canPickupHaiku === true &&
          (promptState.openItems ?? 0) > 0 &&
          (promptState.openItems ?? 0) < BATON_PLAN_DEFAULT_MIN_OPEN_ITEMS &&
          promptState.haikuReadyItems === promptState.openItems
        const pane = await $.ui.open({
          id: BATON_PANE,
          title:
            promptState.replacedHandoffId !== undefined
              ? 'Handoff updated — start fresh session?'
              : 'Handoff saved — start fresh session?',
          focus: true,
          closeOnEscape: true,
          holdToasts: true,
          rows: promptState.linkedPlanId === undefined && promptState.isOpus === true ? (allReadyForHaiku ? 10 : 9) : 8,
          wait: true,
        })

        const fallbackNotice = (cmd = nextCommand) => {
          const ref = promptState.handoffId !== undefined ? `#handoff:${promptState.handoffId}` : 'handoff'
          const lead =
            promptState.replacedHandoffId !== undefined
              ? `Updated #handoff:${promptState.replacedHandoffId} -> ${ref}.`
              : `Saved ${ref}.`
          const message = `${lead} Run /clear then ${cmd} to continue in a fresh session.`
          $.ui.toast(message)
          $.ui.log(message)
        }

        if (!pane.isPlaced) {
          fallbackNotice()
          return answer
        }

        if (pane.value === 'plan') {
          const planCommand = planCommandForBatonPass(promptState.handoffId)
          const planArgs = promptState.handoffId !== undefined ? `#handoff:${promptState.handoffId}` : ''
          if (promptState.cacheWarm === true) {
            await update(
              $,
              sessionActivity,
              current => ({
                ...current,
                autoHandoffPhase: 'idle' as const,
                isPlanActive: true,
                planPlainTurns: 0,
                hasPlanned: true,
                pitStopSilenced: true,
              }),
              { lasts: 'transcript' },
            )
            const ran = await $.command.run({ command: 'workdesk:plan', args: planArgs }).catch(() => undefined)
            if (ran === undefined) {
              await $.prompt.fill({ text: planCommand, mode: 'replace' }).catch(() => undefined)
              fallbackNotice(planCommand)
            }
          } else {
            const loaded = await $.session.load({ messages: [] }).catch(() => undefined)

            if (loaded !== undefined && loaded.skip === undefined) {
              const ran = await $.command.run({ command: 'workdesk:plan', args: planArgs }).catch(() => undefined)
              if (ran === undefined) {
                await $.prompt.fill({ text: planCommand, mode: 'replace' }).catch(() => undefined)
                fallbackNotice(planCommand)
              }
            } else {
              fallbackNotice(planCommand)
            }
          }

          return answer
        }

        if (pane.value === 'silence') {
          await update(
            $,
            sessionActivity,
            current => ({
              ...current,
              autoHandoffPhase: 'idle' as const,
              autoHandoffGraceCalls: 0,
              autoHandoffSilenced: true,
            }),
            { lasts: 'transcript' },
          )
          return answer
        }

        if (pane.value === 'pickup_haiku') {
          const haikuCommand =
            promptState.handoffId !== undefined
              ? `/workdesk:pickup-haiku ${promptState.handoffId}`
              : '/workdesk:pickup-haiku'
          const loaded = await $.session.load({ messages: [] }).catch(() => undefined)

          if (loaded !== undefined && loaded.skip === undefined) {
            await $.prompt.fill({ text: haikuCommand, mode: 'replace' }).catch(() => undefined)
            $.ui.toast(`Session cleared — press Enter to run ${haikuCommand} on Haiku.`)
          } else {
            fallbackNotice(haikuCommand)
          }

          return answer
        }

        if (pane.value === 'pickup' || pane.value === 'clear') {
          const loaded = await $.session.load({ messages: [] }).catch(() => undefined)

          if (loaded !== undefined && loaded.skip === undefined) {
            await continueAfterBatonClear($, pane.value, nextCommand, promptState.linkedPlanId)
          } else {
            fallbackNotice()
          }

          return answer
        }

        const [snoozed, currentTurns] = await Promise.all([
          readAutoHandoffThresholds($, activity).then(thresholds =>
            snoozeAutoHandoff(thresholds, promptState.contextPercent, promptState.contextTokens),
          ),
          $.session.turns().catch(() => 0),
        ])

        await update(
          $,
          sessionActivity,
          current => ({
            ...current,
            autoHandoffPhase: 'idle' as const,
            autoHandoffGraceCalls: 0,
            ...snoozed,
            ...(promptState.contextTokens > 0
              ? {
                  pitStopNextTokens:
                    Math.max(current.pitStopNextTokens ?? DEFAULT_PITSTOP_TOKENS, promptState.contextTokens) +
                    PITSTOP_SNOOZE_TOKENS,
                }
              : {}),
            ...(currentTurns > 0
              ? {
                  pitStopNextTurns:
                    Math.max(current.pitStopNextTurns ?? DEFAULT_PITSTOP_OPUS_TURNS, currentTurns) +
                    PITSTOP_SNOOZE_TURNS,
                }
              : {}),
          }),
          { lasts: 'transcript' },
        )
      } finally {
        isBatonPassOpen = false
        await syncStatusLine($, statusRuntime)
      }
    } else if (activity.pendingReplanId !== undefined) {
      const replanId = activity.pendingReplanId
      isBatonPassOpen = true
      try {
        await update(
          $,
          sessionActivity,
          current => ({ ...current, pendingReplanId: undefined }),
          { lasts: 'transcript' },
        )
        const [live, model, modelEnv] = await Promise.all([
          readLiveUsage($),
          $.session.model().catch(() => ''),
          readModelEnv($),
        ])
        const promptState: BatonPassPrompt = {
          mode: 'replan',
          linkedPlanId: replanId,
          contextPercent: live?.percent ?? 0,
          contextTokens: live?.tokens ?? 0,
          contextWindow: live?.window ?? 0,
          ...(live?.totalUsd !== undefined ? { totalUsd: live.totalUsd } : {}),
          ...(modelFamily(lastLoopModel.get('main') ?? model, modelEnv) === 'opus' ? { isOpus: true } : {}),
        }
        await update($, batonPassPrompt, () => promptState)

        const planCommand = `/workdesk:plan ${replanId}`
        const pane = await $.ui.open({
          id: BATON_PANE,
          title: 'Plan needs your input — update on Opus?',
          focus: true,
          closeOnEscape: true,
          holdToasts: true,
          rows: 6,
          wait: true,
        })

        const fallbackNotice = () => {
          const message = `Plan #plan:${replanId} needs your input. Run /clear then ${planCommand} to update it on Opus.`
          $.ui.toast(message)
          $.ui.log(message)
        }

        if (!pane.isPlaced) {
          fallbackNotice()
          return answer
        }

        if (pane.value === 'replan') {
          const loaded = await $.session.load({ messages: [] }).catch(() => undefined)

          if (loaded !== undefined && loaded.skip === undefined) {
            await continueAfterReplanClear($, replanId, fallbackNotice)
          } else {
            fallbackNotice()
          }
        }
      } finally {
        isBatonPassOpen = false
      }
    } else if (
      activity.pendingPlanBuildId !== undefined ||
      (activity.buildResetTriggered === true && (activity.activePlanId !== undefined || activity.activeHandoffId !== undefined))
    ) {
      const isBuildReset = activity.pendingPlanBuildId === undefined
      const isHandoffBuildReset = isBuildReset && activity.activePlanId === undefined && activity.activeHandoffId !== undefined
      const planId = activity.pendingPlanBuildId ?? activity.activePlanId
      const handoffId = isHandoffBuildReset ? activity.activeHandoffId : undefined
      isBatonPassOpen = true
      try {
        await update(
          $,
          sessionActivity,
          current => ({
            ...current,
            pendingPlanBuildId: undefined,
            ...(isBuildReset ? CLEAR_BUILD_RESET_CYCLE : {}),
          }),
          { lasts: 'transcript' },
        )
        const [live, model, modelEnv] = await Promise.all([
          readLiveUsage($),
          $.session.model().catch(() => ''),
          readModelEnv($),
        ])
        const promptState: BatonPassPrompt = {
          mode: isBuildReset ? 'build-reset' : 'plan',
          ...(planId !== undefined ? { linkedPlanId: planId } : {}),
          ...(handoffId !== undefined ? { handoffId } : {}),
          contextPercent: live?.percent ?? 0,
          contextTokens: live?.tokens ?? 0,
          contextWindow: live?.window ?? 0,
          ...(live?.totalUsd !== undefined ? { totalUsd: live.totalUsd } : {}),
          ...(modelFamily(lastLoopModel.get('main') ?? model, modelEnv) === 'opus' ? { isOpus: true } : {}),
        }
        await update($, batonPassPrompt, () => promptState)

        const buildCommand = isHandoffBuildReset
          ? `/workdesk:pickup-haiku ${handoffId}`
          : nextCommandForBatonPass(undefined, planId)
        const pane = await $.ui.open({
          id: BATON_PANE,
          title: isBuildReset ? 'Build paused — clear & continue on Haiku?' : 'Plan saved — build on Haiku?',
          focus: true,
          closeOnEscape: true,
          holdToasts: true,
          rows: 6,
          wait: true,
        })

        const fallbackNotice = () => {
          const ref = isHandoffBuildReset ? `#handoff:${handoffId}` : `#plan:${planId}`
          const message = isBuildReset
            ? `Build paused at ${ref}. Run /clear then ${buildCommand} to continue on Haiku.`
            : `Saved #plan:${planId}. Run /clear then ${buildCommand} to build on Haiku (lower cost).`
          $.ui.toast(message)
          $.ui.log(message)
        }

        if (!pane.isPlaced) {
          fallbackNotice()
          return answer
        }

        if (pane.value === 'pickup') {
          const loaded = await $.session.load({ messages: [] }).catch(() => undefined)

          if (loaded !== undefined && loaded.skip === undefined) {
            if (isHandoffBuildReset) {
              await $.prompt.fill({ text: buildCommand, mode: 'replace' }).catch(() => undefined)
              $.ui.toast(`Session cleared — press Enter to run ${buildCommand} on Haiku.`)
            } else {
              await continueAfterBatonClear($, 'pickup', buildCommand, planId)
            }
          } else {
            fallbackNotice()
          }
        } else if (isBuildReset) {
          const activeModel = lastLoopModel.get('main') ?? activity.buildPinnedModel ?? model
          const thresholds = await readBuildResetThresholds($, activity, activeModel, modelEnv)
          const snoozed = snoozeBuildReset(thresholds, promptState.contextPercent, promptState.contextTokens)
          await update($, sessionActivity, current => ({ ...current, ...snoozed }), {
            lasts: 'transcript',
          })
        }
      } finally {
        isBatonPassOpen = false
        await syncStatusLine($, statusRuntime)
      }
    }

    return answer
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: BATON_PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const prompt = await read($, batonPassPrompt)

    if (prompt === null) {
      return (
        <Box flexDirection="column">
          <Text dimColor>No handoff baton-pass summary.</Text>
        </Box>
      )
    }

    const tokenNote =
      prompt.contextTokens > 0 && prompt.contextWindow > 0
        ? ` (~${Math.round(prompt.contextTokens / 1000)}k/${Math.round(prompt.contextWindow / 1000)}k)`
        : ''
    const usdNote = prompt.totalUsd !== undefined ? ` · est. $${prompt.totalUsd.toFixed(2)}` : ''

    if (prompt.mode === 'replan' && prompt.linkedPlanId !== undefined) {
      const summary = `#plan:${prompt.linkedPlanId}${tokenNote}${usdNote}`
      return (
        <Box flexDirection="column">
          <Text dimColor>{summary}</Text>
          <Text dimColor>Arrows move, Enter picks, 1-2 selects, Esc stays here.</Text>
          <Box flexDirection="column">
            <Button
              key="replan"
              plain
              autoFocus
              hotkey="1"
              onPress={() => $.ui.close({ id: BATON_PANE, value: 'replan' })}
            >
              {'Clear & open /workdesk:plan on Opus to update the plan (recommended)'}
            </Button>
            <Button
              key="stay"
              plain
              hotkey="2"
              onPress={() => $.ui.close({ id: BATON_PANE, value: 'stay' })}
            >
              Stay here
            </Button>
          </Box>
        </Box>
      )
    }

    if (
      (prompt.mode === 'plan' || prompt.mode === 'build-reset') &&
      (prompt.linkedPlanId !== undefined || prompt.handoffId !== undefined)
    ) {
      const currentAct = prompt.mode === 'plan' ? await read($, sessionActivity) : undefined
      const teachBackNote =
        currentAct !== undefined && currentAct.planReaderRan !== true ? ' · Teach-Back not run yet' : ''
      const isHandoffReset = prompt.mode === 'build-reset' && prompt.linkedPlanId === undefined && prompt.handoffId !== undefined
      const summary = `${isHandoffReset ? `#handoff:${prompt.handoffId}` : `#plan:${prompt.linkedPlanId}`}${tokenNote}${usdNote}${teachBackNote}`
      return (
        <Box flexDirection="column">
          <Text dimColor>{summary}</Text>
          <Text dimColor>Arrows move, Enter picks, 1-2 selects, Esc stays here.</Text>
          <Box flexDirection="column">
            <Button
              key="pickup"
              plain
              autoFocus
              hotkey="1"
              onPress={() => $.ui.close({ id: BATON_PANE, value: 'pickup' })}
            >
              {isHandoffReset
                ? 'Clear & prefill /workdesk:pickup-haiku to continue on Haiku (recommended)'
                : prompt.mode === 'build-reset'
                  ? 'Clear & prefill /workdesk:build to continue on Haiku (recommended)'
                  : 'Clear & prefill /workdesk:build (Haiku, lower cost) (recommended)'}
            </Button>
            <Button
              key="stay"
              plain
              hotkey="2"
              onPress={() => $.ui.close({ id: BATON_PANE, value: 'stay' })}
            >
              {prompt.mode === 'build-reset' ? 'Stay here' : 'Stay here to refine the plan'}
            </Button>
          </Box>
        </Box>
      )
    }

    const handoffNote = prompt.handoffId
      ? prompt.replacedHandoffId !== undefined
        ? ` · #handoff:${prompt.handoffId} (replaces #handoff:${prompt.replacedHandoffId})`
        : ` · #handoff:${prompt.handoffId}`
      : ''
    const summary = `Context ${Math.round(prompt.contextPercent)}%${tokenNote}${usdNote}${handoffNote}`
    const offerPlan = prompt.linkedPlanId === undefined && prompt.isOpus === true
    const recommendPlan = offerPlan && (prompt.openItems ?? 0) >= BATON_PLAN_DEFAULT_MIN_OPEN_ITEMS
    const allReadyForHaiku =
      offerPlan &&
      !recommendPlan &&
      prompt.canPickupHaiku === true &&
      (prompt.openItems ?? 0) > 0 &&
      prompt.haikuReadyItems === prompt.openItems
    const readySuffix =
      prompt.haikuReadyItems !== undefined && prompt.haikuReadyItems > 0 && prompt.openItems !== undefined
        ? ` (${prompt.haikuReadyItems}/${prompt.openItems} Haiku-ready)`
        : ''
    let nextHotkey = 1
    const takeHotkey = () => String(nextHotkey++)
    const totalOptions = 4 + (offerPlan ? 1 : 0) + (allReadyForHaiku ? 1 : 0)

    const pickupHaikuButton = allReadyForHaiku ? (
      <Button
        key="pickup_haiku"
        plain
        autoFocus
        hotkey={takeHotkey()}
        onPress={() => $.ui.close({ id: BATON_PANE, value: 'pickup_haiku' })}
      >
        {`Clear & prefill /workdesk:pickup-haiku (all ${prompt.haikuReadyItems}/${prompt.openItems} Haiku-ready) (recommended)`}
      </Button>
    ) : null
    const renderPlanButton = () =>
      offerPlan ? (
        <Button
          key="plan"
          plain
          {...(recommendPlan ? { autoFocus: true as const } : {})}
          hotkey={takeHotkey()}
          onPress={() => $.ui.close({ id: BATON_PANE, value: 'plan' })}
        >
          {prompt.cacheWarm === true
            ? recommendPlan
              ? 'Plan in warm session for Haiku build (recommended)'
              : 'Plan in warm session for Haiku build'
            : recommendPlan
              ? 'Clear & plan for Haiku build (recommended)'
              : 'Clear & plan for Haiku build'}
        </Button>
      ) : null
    const renderPickupButton = () => (
      <Button
        key="pickup"
        plain
        {...(recommendPlan || allReadyForHaiku ? {} : { autoFocus: true as const })}
        hotkey={takeHotkey()}
        onPress={() => $.ui.close({ id: BATON_PANE, value: 'pickup' })}
      >
        {prompt.linkedPlanId !== undefined
          ? 'Clear & prefill /workdesk:build (Haiku, lower cost) (recommended)'
          : recommendPlan || allReadyForHaiku
            ? `Clear & pick up directly on current model${readySuffix}`
            : `Clear & pick up in fresh session${readySuffix} (recommended)`}
      </Button>
    )

    return (
      <Box flexDirection="column">
        <Text dimColor>{summary}</Text>
        <Text dimColor>{`Arrows move, Enter picks, 1-${totalOptions} selects, Esc stays here.`}</Text>
        <Box flexDirection="column">
          {pickupHaikuButton}
          {recommendPlan ? renderPlanButton() : renderPickupButton()}
          {recommendPlan ? renderPickupButton() : renderPlanButton()}
          <Button
            key="clear"
            plain
            hotkey={takeHotkey()}
            onPress={() => $.ui.close({ id: BATON_PANE, value: 'clear' })}
          >
            {'Clear & prefill next command'}
          </Button>
          <Button
            key="stay"
            plain
            hotkey={takeHotkey()}
            onPress={() => $.ui.close({ id: BATON_PANE, value: 'stay' })}
          >
            Stay here (+50k tokens or +15%)
          </Button>
          <Button
            key="silence"
            plain
            hotkey={takeHotkey()}
            onPress={() => $.ui.close({ id: BATON_PANE, value: 'silence' })}
          >
            Silence auto-handoff for this session
          </Button>
        </Box>
      </Box>
    )
  }).catch(($, e, next) => next(e))
}
