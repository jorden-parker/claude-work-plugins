export type SavedDocument = { id: string; title: string; progress?: string }
export type OpenChecklist = { id: string; progress: string; isWorkedOn: boolean }

declare module 'claude-code' {
  interface PluginState {
    workdesk: { savedDocuments: Shaped<SavedDocument[]>; openChecklists: Shaped<OpenChecklist[]> }
  }
}
