import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import type { ReviewRound } from '../types'
import { DEFAULT_MAX_ROUNDS, RETHINK, badStreak, isReview, shouldBrake, situation, verdictOf } from './rules'

const rounds = atom({ plugin: 'review-brake', key: 'rounds' } as const, [] as ReviewRound[])
const CONTINUE = 'Continue'
const STOP = 'Stop and rethink'

const reviewAgents = new Map<string, number>()
let maxRounds = DEFAULT_MAX_ROUNDS
let rethinkDue = false

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'reviews', description: 'review-brake: review rounds so far; /reviews reset starts over', argumentHint: '[reset]', immediate: true })
    maxRounds = await configuredMax($)
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') await reset($)
    return next(e)
  })

  on('command.run', { command: 'reviews' }, async ($, e) => {
    if (String(e.args ?? '').trim() === 'reset') {
      await reset($)
      return { text: 'review-brake: counter reset' }
    }
    const list = await read($, rounds)
    if (list.length === 0) return { text: 'review-brake: no review rounds in this session yet' }
    const lines = list.map((r) => `  ${r.round}. ${r.title} — ${r.verdict === 'pending' ? 'running' : r.verdict === 'clean' ? 'clean' : 'found regressions'}`)
    return { text: [`review-brake: ${situation(list)}; asks from round ${maxRounds + 1}`, ...lines].join('\n') }
  })

  on('agent.spawn', async ($, e, next) => {
    if (!isReview(e.description, e.prompt)) return next(e)
    const list = await read($, rounds)
    if (shouldBrake(list, maxRounds)) {
      const answer = await ask($, `Claude wants to start review round ${list.length + 1}: "${e.description}".`, list)
      if (answer !== CONTINUE) {
        rethinkDue = false
        return { deny: RETHINK }
      }
    }
    const started = await next(e)
    if ('agentId' in started && started.agentId) {
      const round = list.length + 1
      reviewAgents.set(started.agentId, round)
      await update($, rounds, (all) => [...all, { round, title: e.description || 'review', verdict: 'pending' as const }])
    }
    return started
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    const round = e.agentId === undefined ? undefined : reviewAgents.get(e.agentId)
    if (round !== undefined && e.reason === 'answer') {
      reviewAgents.delete(e.agentId as string)
      const verdict = verdictOf(e.answer)
      const all = await update($, rounds, (list) => list.map((r) => (r.round === round ? { ...r, verdict } : r)))
      if (verdict === 'regressions' && badStreak(all) >= 2) rethinkDue = true
    }
    return done
  })

  on('tool.call', { tool: ['Edit', 'Write'] }, async ($, e, next) => {
    if (!rethinkDue) return next(e)
    rethinkDue = false
    const list = await read($, rounds)
    const answer = await ask($, 'Claude is about to patch the code again after the latest review.', list)
    if (answer === CONTINUE) return next(e)
    return { deny: RETHINK }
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

async function ask($: EngineInterface, what: string, list: readonly ReviewRound[]): Promise<string> {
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
  ].join('\n')
  try {
    return await $.ui.ask(question, { header: 'reviews', options: [CONTINUE, STOP] })
  } catch {
    return CONTINUE
  }
}

async function reset($: EngineInterface): Promise<void> {
  reviewAgents.clear()
  rethinkDue = false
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
