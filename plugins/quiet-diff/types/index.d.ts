export type BranchDiff = { title: string; lines: string[]; page: number; base: string }

declare module 'claude-code' {
  interface PluginState {
    'quiet-diff': { quiet: boolean; diff: BranchDiff }
  }
}
