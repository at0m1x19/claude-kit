// @ts-nocheck
import { expect, test } from 'claude-code/testing'
import { badStreak, isReview, verdictOf } from '../hooks/rules'

const r = (...v) => ({ agents: v.map((verdict) => ({ verdict })) })

test('which agents are reviews', async () => {
  for (const d of ['Fable review of claude-kit', 'Reviewer pass', 'Reviewing the diff', 'Audits of deps', 'Отдай на ревью', 'Final review of claude-kit']) {
    expect(`${d} ${isReview(d)}`).toBe(`${d} true`)
  }
  for (const d of ['Сделай превью страницы', 'Анализ аудитории', 'Fix the issues from the review', 'Research new mod ideas', 'Estimate token cost of mods']) {
    expect(`${d} ${isReview(d)}`).toBe(`${d} false`)
  }
})

test('verdicts: the VERDICT line wins, wording is the fallback', async () => {
  expect(verdictOf('Lots of text about regressions…\nVERDICT: CLEAN')).toBe('clean')
  expect(verdictOf('All good.\n**Verdict:** REGRESSIONS')).toBe('regressions')
  for (const t of ['Added regression tests for the parser.', 'Regressions: none.', 'ready, regression-free.', 'Zero regressions; ready to ship.', 'нет регрессий', 'Регрессии не найдены.']) {
    expect(`${t} ${verdictOf(t)}`).toBe(`${t} clean`)
  }
  for (const t of ['The patch regresses login handling.', 'No regressions in the parser. Separately, the fix regresses the lexer.', 'Verdict: not ready.']) {
    expect(`${t} ${verdictOf(t)}`).toBe(`${t} regressions`)
  }
})

test('streaks', async () => {
  expect(badStreak([r('regressions'), r('clean'), r('regressions'), r('stopped'), r('regressions')])).toBe(2)
  expect(badStreak([r('regressions'), r('clean')])).toBe(0)
})

function setup(on, answer) {
  const seen = { asked: [], spawned: [], edits: 0 }
  let id = 0
  on('command.register', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', () => ({ value: '/home/me' }))
  on('fs.read', () => ({ deny: 'no config' }))
  on('ui.notify', () => ({ value: { isSent: true } }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('agent.spawn', (_, e) => {
    seen.spawned.push(e.prompt)
    id += 1
    return { model: 'm', agentId: `a${id}` }
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('tool.call', ($, e) => {
    if (e.tool === 'AskUserQuestion') {
      const q = e.questions[0].question
      seen.asked.push(q)
      return { result: { answers: { [q]: answer } } }
    }
    seen.edits += 1
    return { result: { ok: true } }
  })
  return seen
}

const turn = ($, n) => $.turn.start({ prompt: `p${n}`, turnId: `t${n}` })
const review = ($, n) => $.agent.spawn({ prompt: 'review the branch', description: `Review ${n}`, subagentType: 'general-purpose', background: true, fork: false, parentModel: 'm', provider: { plugin: 'engine', tier: 'core' } })
const report = ($, id, text) => $.turn.complete({ answer: text, durationMs: 1, isAborted: false, reason: 'answer', turnId: `x${id}`, agentId: id })

test('the reviewer is asked for a VERDICT line; two bad rounds tell Claude to rethink, without asking the user', async ($, on) => {
  const seen = setup(on, 'Stop and rethink')
  await $.session.start({ cwd: '/r', surface: 'terminal', isInteractive: true })
  await turn($, 1)
  await review($, 1)
  expect(seen.spawned[0]).toContain('VERDICT: REGRESSIONS')
  await report($, 'a1', 'Found issues.\nVERDICT: REGRESSIONS')
  await turn($, 2)
  await review($, 2)
  await report($, 'a2', 'More issues.\nVERDICT: REGRESSIONS')
  const sub = await $.tool.call({ tool: 'Edit', file_path: '/r/a.mjs', old_string: 'a', new_string: 'b', agentId: 'worker' })
  expect(sub.deny).toBeUndefined()
  const edit = await $.tool.call({ tool: 'Edit', file_path: '/r/a.mjs', old_string: 'a', new_string: 'b' })
  expect(edit.deny).toBeUndefined()
  expect(edit.context?.[0]).toContain('retrospective')
  await turn($, 3)
  const third = await review($, 3)
  expect(third.deny).toContain('the last 2 rounds in a row found regressions')
  expect(seen.spawned.length).toBe(2)
  await review($, 3)
  expect(seen.spawned.length).toBe(3)
  expect(seen.asked.length).toBe(0)
})

test('many clean rounds never stop a review', async ($, on) => {
  const seen = setup(on, 'Continue')
  await $.session.start({ cwd: '/r', surface: 'terminal', isInteractive: true })
  for (let n = 1; n <= 5; n += 1) {
    await turn($, n)
    await review($, n)
    await report($, `a${n}`, 'VERDICT: CLEAN')
  }
  expect(seen.spawned.length).toBe(5)
  expect(seen.asked.length).toBe(0)
})

test('parallel reviewers in one turn are one round and keep their own verdicts', async ($, on) => {
  const seen = setup(on, 'Continue')
  await $.session.start({ cwd: '/r', surface: 'terminal', isInteractive: true })
  await turn($, 1)
  await review($, 1)
  await review($, 2)
  await report($, 'a1', 'VERDICT: REGRESSIONS')
  await report($, 'a2', 'VERDICT: CLEAN')
  const out = await $.command.run({ command: 'reviews', args: '' })
  expect(out.text).toContain('1 review round')
  expect(out.text).toContain('(2 reviewers) — found regressions')
  expect(seen.asked.length).toBe(0)
})

test('resumed agents and non-reviews are not counted', async ($, on) => {
  setup(on, 'Continue')
  await $.session.start({ cwd: '/r', surface: 'terminal', isInteractive: true })
  await turn($, 1)
  await $.agent.spawn({ prompt: 'x', description: 'Research mod ideas', subagentType: 'general-purpose', background: true, fork: false, parentModel: 'm', provider: { plugin: 'engine', tier: 'core' } })
  await $.agent.spawn({ prompt: 'x', description: 'Review again', subagentType: 'general-purpose', background: true, fork: false, parentModel: 'm', provider: { plugin: 'engine', tier: 'core' }, resume: { agentId: 'a0' } })
  const out = await $.command.run({ command: 'reviews', args: '' })
  expect(out.text).toContain('no review rounds')
})
