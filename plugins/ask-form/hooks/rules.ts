export const ASK_RULE = [
  "Questions to the user (from the user's ask-form mod):",
  '- Whenever you need the user to choose, decide or confirm something, ask with the AskUserQuestion tool, never as questions written into your reply.',
  '- Give each question 2-4 concrete options; the user can always type their own answer.',
  '- Up to 4 questions per call; for more, make another call after the answers come back.',
  '- Rhetorical questions and questions you answer yourself are fine in text.',
].join('\n')

export const FORM_REQUEST = 'Ask me the questions from your last message again with the AskUserQuestion tool, not as text: '
  + 'one entry per question with 2-4 concrete options (I can type my own), up to 4 per call and another call for the rest. '
  + 'Do not repeat the rest of that message.'

const TAIL_LINES = 40

/** Questions put to the reader near the end of an answer: lines that end in "?" outside code and quotes. */
export function textQuestions(answer: string): string[] {
  const lines = String(answer ?? '').split('\n')
  let inCode = false
  const found: string[] = []
  lines.forEach((raw, i) => {
    const t = raw.trim()
    if (t.startsWith('```')) {
      inCode = !inCode
      return
    }
    if (inCode || t.startsWith('>') || t.startsWith('|') || i < lines.length - TAIL_LINES) return
    const plain = t.replace(/^([-*+]|\d+[.)])\s+/, '').replace(/[*_`]/g, '').trim()
    if (/\?\s*\)?$/.test(plain) && plain.length > 3 && !/^https?:\/\//.test(plain)) found.push(plain)
  })
  return found
}

export function questionsLabel(n: number): string {
  return n === 1 ? 'Claude asked a question in text' : `Claude asked ${n} questions in text`
}
