export type SavedHandoff = { id: string; branch: string; title: string }

declare module 'claude-code' {
  interface PluginState {
    handoff: { savedHandoffs: Shaped<SavedHandoff[]> }
  }
}
