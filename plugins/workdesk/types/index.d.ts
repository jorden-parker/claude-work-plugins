export type SavedDocument = { id: string; title: string; progress?: string }

declare module 'claude-code' {
  interface PluginState {
    workdesk: { savedDocuments: Shaped<SavedDocument[]> }
  }
}
