import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import type { ReviewRound } from '../types'
import { RETHINK, VERDICT_ASK, badStreak, isReview, roundVerdict, situation, verdictOf } from './rules'

const rounds = atom({ plugin: 'review-brake', key: 'rounds' } as const, [] as ReviewRound[], { shape: 'rounds-2' })
let rethinkDue = false
let nudgedAt = -1
let turnId = ''

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'reviews', description: 'review-brake: review rounds so far; /reviews reset starts over', argumentHint: '[reset]', immediate: true })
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
    return { text: [`review-brake: ${situation(list)}`, ...lines].join('\n') }
  })

  on('agent.spawn', async ($, e, next) => {
    if (e.resume || e.workflow || e.parentAgentId !== undefined || !isReview(e.description, e.subagentType)) return next(e)
    const list = await read($, rounds)
    const joins = list.at(-1)?.turnId === turnId && turnId !== ''
    if (!joins && badStreak(list) >= 2 && nudgedAt !== list.length) {
      nudgedAt = list.length
      return { deny: `review-brake: ${situation(list)}. ${RETHINK}` }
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
    const ran = await next(e)
    if (ran.deny !== undefined) return ran
    return { ...ran, context: [...(ran.context ?? []), `review-brake: ${situation(list)}. ${RETHINK}`] }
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

async function reset($: EngineInterface): Promise<void> {
  rethinkDue = false
  nudgedAt = -1
  await update($, rounds, () => [])
}
