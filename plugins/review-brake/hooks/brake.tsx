import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import type { ReviewRound } from '../types'
import { DEFAULT_MAX_ROUNDS, RETHINK, VERDICT_ASK, badStreak, isReview, roundVerdict, shouldBrake, situation, verdictOf } from './rules'

const rounds = atom({ plugin: 'review-brake', key: 'rounds' } as const, [] as ReviewRound[], { shape: 'rounds-2' })
const CONTINUE = 'Continue'
const STOP = 'Stop and rethink'

let maxRounds = DEFAULT_MAX_ROUNDS
let rethinkDue = false
let turnId = ''
const decided = new Map<string, string | null>()

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'reviews', description: 'review-brake: review rounds so far; /reviews reset starts over', argumentHint: '[reset]', immediate: true })
    maxRounds = await configuredMax($)
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear' || e.reason === 'resume') await reset($)
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) turnId = e.turnId
    return next(e)
  })

  on('command.run', { command: 'reviews' }, async ($, e) => {
    if (String(e.args ?? '').trim() === 'reset') {
      await reset($)
      return { text: 'review-brake: counter reset' }
    }
    const list = await read($, rounds)
    if (list.length === 0) return { text: 'review-brake: no review rounds in this session yet' }
    const word = { pending: 'running', clean: 'clean', regressions: 'found regressions', stopped: 'stopped before it finished' }
    const lines = list.map((r) => `  ${r.round}. ${r.title}${r.agents.length > 1 ? ` (${r.agents.length} reviewers)` : ''} — ${word[roundVerdict(r)]}`)
    return { text: [`review-brake: ${situation(list)}; asks from round ${maxRounds + 1}`, ...lines].join('\n') }
  })

  on('agent.spawn', async ($, e, next) => {
    if (e.resume || e.workflow || e.parentAgentId !== undefined || !isReview(e.description, e.subagentType)) return next(e)
    const list = await read($, rounds)
    const joins = list.at(-1)?.turnId === turnId && turnId !== ''
    if (!joins && shouldBrake(list, maxRounds)) {
      const answer = decided.has(turnId) ? (decided.get(turnId) ?? null) : await ask($, `Claude wants to start review round ${list.length + 1}: "${e.description}".`, list)
      decided.set(turnId, answer)
      const refusal = refusalFor(answer)
      if (refusal) return { deny: refusal }
    }
    const started = await next({ ...e, prompt: `${e.prompt}${VERDICT_ASK}` })
    const id = 'agentId' in started ? started.agentId : undefined
    if (id) {
      await update($, rounds, (all) => {
        const last = all.at(-1)
        if (last && last.turnId === turnId && turnId !== '') {
          return [...all.slice(0, -1), { ...last, agents: [...last.agents, { id, verdict: 'pending' as const }] }]
        }
        return [...all, { round: all.length + 1, title: e.description || 'review', turnId, agents: [{ id, verdict: 'pending' as const }] }]
      })
    }
    return started
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    const id = e.agentId
    if (id === undefined) return done
    const list = await read($, rounds)
    if (!list.some((r) => r.agents.some((a) => a.id === id && a.verdict === 'pending'))) return done
    const verdict = e.reason === 'answer' ? verdictOf(e.answer) : 'stopped'
    const all = await update($, rounds, (rs) => rs.map((r) => ({ ...r, agents: r.agents.map((a) => (a.id === id ? { ...a, verdict } : a)) })))
    if (verdict === 'regressions' && badStreak(all) >= 2) rethinkDue = true
    return done
  })

  on('tool.call', { tool: ['Edit', 'Write'] }, async ($, e, next) => {
    if (!rethinkDue || e.agentId !== undefined) return next(e)
    rethinkDue = false
    const list = await read($, rounds)
    const refusal = refusalFor(await ask($, 'Claude is about to patch the code again after the latest review.', list))
    return refusal ? { deny: refusal } : next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const list = await read($, rounds)
    if (list.length < 2 || e.props.hasSurvey) return next(e)
    const streak = badStreak(list)
    const { Text } = $.ui.resolve(e)
    return (
      <Text color={streak >= 2 ? 'warning' : undefined} dimColor={streak < 2}>
        Review round {list.length}{streak > 0 ? ` · ${streak} in a row found regressions` : ''} · /reviews
      </Text>
    )
  })
}

function refusalFor(answer: string | null): string | null {
  if (answer === CONTINUE) return null
  if (answer === STOP) return RETHINK
  if (answer === null) return 'review-brake: the user closed the question about continuing the review loop. Stop here and ask them how to proceed.'
  return `review-brake: the user did not choose to continue the review loop and wrote: "${answer}". Answer them before anything else.`
}

async function ask($: EngineInterface, what: string, list: readonly ReviewRound[]): Promise<string | null> {
  try {
    await $.ui.notify(`${situation(list)}. ${what}`, { title: 'review-brake: time to rethink?' })
  } catch {}
  const question = [
    what,
    '',
    `There have been ${situation(list)}.`,
    'When each round of fixes brings new problems, more patching usually keeps the loop going.',
    '',
    `${CONTINUE}: go on as planned. ${STOP}: Claude stops, lists what keeps coming back and proposes a different approach.`,
    'Go on?',
  ].join('\n')
  try {
    const answer = String(await $.ui.ask(question, { header: 'reviews', options: [CONTINUE, STOP] })).trim()
    return answer === '' ? null : answer
  } catch {
    return null
  }
}

async function reset($: EngineInterface): Promise<void> {
  rethinkDue = false
  decided.clear()
  await update($, rounds, () => [])
}

async function configuredMax($: EngineInterface): Promise<number> {
  try {
    const dir = (await $.env.get('CLAUDE_CONFIG_DIR')) ?? `${(await $.env.get('HOME')) ?? ''}/.claude`
    const n = JSON.parse(await $.fs.read(`${dir}/claude-kit.json`))?.reviewBrake?.maxRounds
    return typeof n === 'number' && n >= 1 ? n : DEFAULT_MAX_ROUNDS
  } catch {
    return DEFAULT_MAX_ROUNDS
  }
}
