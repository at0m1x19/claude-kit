export type ReviewRound = { round: number; title: string; verdict: 'pending' | 'clean' | 'regressions' }

declare module 'claude-code' {
  interface PluginState {
    'review-brake': { rounds: ReviewRound[] }
  }
}
