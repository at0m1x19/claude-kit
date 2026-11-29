export const DEFAULT_MAX_ROUNDS = 3

const REVIEW = /\b(review|re-review|audit|code review)\b|ревью|аудит|проверь (код|ветку|изменения)/i

export function isReview(description: string, prompt: string): boolean {
  return REVIEW.test(String(description ?? '')) || REVIEW.test(String(prompt ?? '').slice(0, 400))
}

const BAD = /\b(not ready|don'?t ship|do not ship)\b|не готово|не выпускать/i
const REGRESSION = /\bregress(ion|ions|ed)\b|регресс/i
const NO_REGRESSION = /\bno (new )?regressions?\b|\b0 regressions?\b|регрессий нет|без регрессий|регрессий не (найдено|обнаружено)/i

/** What a review's report says: regressions (or not ready) versus a clean pass. */
export function verdictOf(report: string): 'clean' | 'regressions' {
  const text = String(report ?? '')
  if (BAD.test(text)) return 'regressions'
  if (REGRESSION.test(text) && !NO_REGRESSION.test(text)) return 'regressions'
  return 'clean'
}

export function badStreak(rounds: readonly { verdict: string }[]): number {
  let n = 0
  for (let i = rounds.length - 1; i >= 0; i -= 1) {
    const v = rounds[i]?.verdict
    if (v === 'pending') continue
    if (v !== 'regressions') break
    n += 1
  }
  return n
}

export function shouldBrake(rounds: readonly { verdict: string }[], maxRounds: number): boolean {
  return rounds.length >= maxRounds || badStreak(rounds) >= 2
}

export function situation(rounds: readonly { verdict: string }[]): string {
  const streak = badStreak(rounds)
  const tail = streak >= 2 ? `, and the last ${streak} reviews in a row found regressions caused by the previous fixes` : ''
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
