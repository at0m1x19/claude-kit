export type AnswerStyle = 'frame' | 'header' | 'off'

declare module 'claude-code' {
  interface PluginState {
    'answer-mark': { answers: string[]; style: AnswerStyle; isLong: boolean; mine: boolean }
  }
}
