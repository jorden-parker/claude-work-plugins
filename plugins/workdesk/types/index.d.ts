export type SavedDocument = { id: string; title: string; progress?: string }
export type OpenChecklist = { id: string; progress: string; isWorkedOn: boolean }
export type SessionActivity = {
  workCalls: number
  callsSinceCheckpoint: number
  hasPlanned: boolean
  isBuildActive: boolean
  hasNudgedCheckpoint: boolean
  fromPickup?: boolean
  lastTurnAt?: number
}

declare module 'claude-code' {
  interface PluginState {
    workdesk: {
      savedDocuments: Shaped<SavedDocument[]>
      openChecklists: Shaped<OpenChecklist[]>
      sessionActivity: Shaped<SessionActivity>
    }
  }
}
