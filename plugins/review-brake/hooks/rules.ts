export const DEFAULT_MAX_ROUNDS = 3

const REVIEW = /\b(re-?)?review(s|er|ers|ing|ed)?\b|\baudit(s|ing|ed)?\b|(?<![а-яё])(ревью|аудит(?!ори)\S*)(?![а-яё])/i
const FIXING = /^\s*(fix|apply|implement|address|resolve|patch|исправ|почини|примени)/i

/** A subagent whose task is to review code, judged by its short description. */
export function isReview(description: string, subagentType = ''): boolean {
  const d = String(description ?? '')
  return !FIXING.test(d) && (REVIEW.test(d) || /review/i.test(String(subagentType ?? '')))
}

export const VERDICT_ASK = '\n\nEnd your report with one line on its own, exactly `VERDICT: CLEAN` if you found no regressions or blocking problems, '
  + 'or `VERDICT: REGRESSIONS` if you did.'

const VERDICT_LINE = /^[\s*_>`-]*verdict[\s*_`]*:[\s*_`]*(clean|regressions)\b/gim
const NOT_READY = /\bverdict\b[^\n]{0,20}\b(not ready|don'?t ship)\b|вердикт[^\n]{0,20}не готово/i
const REGRESSES = /\bregress(ion|ions|ed|es|ing)\b|регресс/i
const NEGATED = /\b(no|none|zero|0|without|free|tests?|suite)\b[^.\n]{0,20}regress|regress\w*[\s:-]{0,3}(none|0|free|tests?)\b|нет регресс|регресс\S* (нет|не найден|не обнаружен)|без регресс/i

/** The review's verdict: its VERDICT line when present, otherwise the wording of its sentences. */
export function verdictOf(report: string): 'clean' | 'regressions' {
  const text = String(report ?? '')
  const lines = [...text.matchAll(VERDICT_LINE)]
  if (lines.length > 0) return lines.at(-1)?.[1]?.toLowerCase() === 'regressions' ? 'regressions' : 'clean'
  if (NOT_READY.test(text)) return 'regressions'
  const sentences = text.split(/(?<=[.!?])\s+|\n+/)
  return sentences.some((s) => REGRESSES.test(s) && !NEGATED.test(s)) ? 'regressions' : 'clean'
}

export type RoundLike = { agents: readonly { verdict: string }[] }

export function roundVerdict(r: RoundLike): 'pending' | 'clean' | 'regressions' | 'stopped' {
  const v = r.agents.map((a) => a.verdict)
  if (v.includes('regressions')) return 'regressions'
  if (v.includes('pending')) return 'pending'
  if (v.length > 0 && v.every((x) => x === 'stopped')) return 'stopped'
  return 'clean'
}

export function badStreak(rounds: readonly RoundLike[]): number {
  let n = 0
  for (let i = rounds.length - 1; i >= 0; i -= 1) {
    const v = roundVerdict(rounds[i] as RoundLike)
    if (v === 'pending' || v === 'stopped') continue
    if (v !== 'regressions') break
    n += 1
  }
  return n
}

export function shouldBrake(rounds: readonly RoundLike[], maxRounds: number): boolean {
  return rounds.length >= maxRounds || badStreak(rounds) >= 2
}

export function situation(rounds: readonly RoundLike[]): string {
  const streak = badStreak(rounds)
  const tail = streak >= 2 ? `, and the last ${streak} rounds in a row found regressions caused by the previous fixes` : ''
  return `${rounds.length} review round${rounds.length === 1 ? '' : 's'} so far${tail}`
}

export const RETHINK = [
  'review-brake: the user stopped the review-and-fix loop. Do not start another review and do not keep patching.',
  'Instead, write a short retrospective for the user:',
  '- which kinds of problems keep coming back across the rounds;',
  '- why the fixes keep causing regressions (what part of the design makes them fragile);',
  '- two or three different approaches, for example: narrow the scope, simplify or remove the fragile part,',
  '  pin current behaviour with tests before changing it, or accept and document a limitation.',
  'Then ask the user which approach to take.',
].join('\n')
