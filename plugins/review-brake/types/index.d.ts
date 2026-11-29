export type ReviewRound = {
  round: number
  title: string
  turnId: string
  agents: { id: string; verdict: 'pending' | 'clean' | 'regressions' | 'stopped' }[]
}

declare module 'claude-code' {
  interface PluginState {
    'review-brake': { rounds: Shaped<ReviewRound[]> }
  }
}
