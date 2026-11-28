export type Pending = number

declare module 'claude-code' {
  interface PluginState {
    'ask-form': { pending: Pending }
  }
}
