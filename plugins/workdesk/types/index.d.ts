export type SavedDocument = { id: string; title: string; progress?: string }
export type OpenChecklist = { id: string; progress: string; isWorkedOn: boolean }
export type PitStopPrompt = {
  contextTokens: number
  totalUsd: number
  turns: number
  model: string
  isOpus?: boolean
  isDocCurrent?: boolean
  tokenThreshold: number
  usdThreshold: number
  turnThreshold?: number
  cacheTtl?: '5m' | '1h'
  cacheWarm?: boolean
}
export type AutoHandoffPhase = 'idle' | 'winding_down' | 'required' | 'saved' | 'done'
export type BatonPassPrompt = {
  mode?: 'handoff' | 'plan' | 'build-reset' | 'replan'
  handoffId?: string
  replacedHandoffId?: string
  linkedPlanId?: string
  contextPercent: number
  contextTokens: number
  contextWindow: number
  totalUsd?: number
  isOpus?: boolean
  cacheWarm?: boolean
  openItems?: number
  haikuReadyItems?: number
  canPickupHaiku?: boolean
}
export type SessionActivity = {
  workCalls: number
  readCalls?: number
  callsSinceCheckpoint: number
  hasPlanned: boolean
  isBuildActive: boolean
  hasNudgedCheckpoint: boolean
  hasNudgedOpusModel?: boolean
  lowEffortTurn?: boolean
  detectedCacheTtl?: '5m' | '1h'
  fromPickup?: boolean
  planScoutPending?: boolean
  planScoutActive?: boolean
  planScoutAgentId?: string
  planScoutRoots?: string[]
  lastTurnAt?: number
  pitStopNextTokens?: number
  pitStopNextUsd?: number
  pitStopNextTurns?: number
  pitStopSilenced?: boolean
  autoHandoffPhase?: AutoHandoffPhase
  autoHandoffGraceCalls?: number
  autoHandoffTriggerPct?: number
  autoHandoffNextPct?: number
  autoHandoffNextTokens?: number
  activeHandoffId?: string
  referencedHandoffId?: string
  activePlanId?: string
  isPlanActive?: boolean
  planPlainTurns?: number
  planReaderRan?: boolean
  isNonInteractive?: boolean
  buildPinnedModel?: string
  awaitingBuildPin?: boolean
  buildTargetKind?: 'plan' | 'handoff'
  buildVerifierOutcome?: 'passed' | 'not_passed'
  buildVerifierReason?: string
  buildResetTriggered?: boolean
  buildResetHard?: boolean
  buildResetGraceCalls?: number
  buildResetTriggerPct?: number
  buildResetNextTokens?: number
  buildResetNextPct?: number
  pendingPlanBuildId?: string
  pendingReplanId?: string
  pendingPickupHandoff?: boolean
  newHandoffRequested?: boolean
  autoHandoffSavedId?: string
  autoHandoffReplacedId?: string
  autoHandoffLinkedPlanId?: string
  autoHandoffComplete?: boolean
  autoHandoffSilenced?: boolean
  autoHandoffOpenItems?: number
  autoHandoffReadyItems?: number
  stepWorkerDisabled?: boolean
}

declare module 'claude-code' {
  interface PluginState {
    workdesk: {
      savedDocuments: Shaped<SavedDocument[]>
      openChecklists: Shaped<OpenChecklist[]>
      sessionActivity: Shaped<SessionActivity>
      pitStopPrompt: Shaped<PitStopPrompt | null>
      batonPassPrompt: Shaped<BatonPassPrompt | null>
    }
  }
}
