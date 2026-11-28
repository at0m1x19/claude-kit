export type AgentRow = {
  id: string
  title: string
  type: string
  startedAt: number
  tools: number
  tokens: number
  last: string
  state: 'running' | 'done' | 'failed'
  endedAt?: number
}

declare module 'claude-code' {
  interface PluginState {
    'agent-progress': { rows: AgentRow[]; frame: number; now: number }
  }
}
