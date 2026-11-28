export const KEEP_ANSWERS = 30
export const LONG_ANSWER_LINES = 30
export const STYLES = ['frame', 'header', 'off'] as const

export function normalize(text: unknown): string {
  return String(text ?? '').replace(/\s+/g, ' ').trim()
}

/** True when a transcript block is part of a stored final answer. */
export function isAnswerBlock(block: string, answer: string): boolean {
  if (!block || !answer) return false
  if (block === answer) return true
  return block.length >= 20 && answer.includes(block)
}

export function isAnswerStart(block: string, answer: string): boolean {
  return answer.startsWith(block.slice(0, 120))
}

export function remember(list: readonly string[], answer: string): string[] {
  return [...list.filter((a) => a !== answer), answer].slice(-KEEP_ANSWERS)
}

export function isStyle(value: unknown): value is (typeof STYLES)[number] {
  return typeof value === 'string' && (STYLES as readonly string[]).includes(value)
}
