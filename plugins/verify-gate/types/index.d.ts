export type Unverified = { files: string[]; failed: string | null } | null

declare module 'claude-code' {
  interface PluginState {
    'verify-gate': { unverified: Unverified }
  }
}
