// @ts-nocheck
import { expect, test } from 'claude-code/testing'
import { badStreak, isReview, shouldBrake, verdictOf } from '../hooks/rules'

test('rules', async () => {
  expect(isReview('Fable review of claude-kit', '')).toBe(true)
  expect(isReview('Research new mod ideas', 'Collect ideas')).toBe(false)
  expect(isReview('x', 'Отдай на ревью: проверь код')).toBe(true)
  expect(verdictOf('Verdict: not ready. Several regressions.')).toBe('regressions')
  expect(verdictOf('Вердикт: не готово')).toBe('regressions')
  expect(verdictOf('Ready. No regressions found; all probes pass.')).toBe('clean')
  expect(verdictOf('Ready with fixes: two low findings.')).toBe('clean')
  expect(badStreak([{ verdict: 'regressions' }, { verdict: 'clean' }, { verdict: 'regressions' }, { verdict: 'regressions' }])).toBe(2)
  expect(shouldBrake([{ verdict: 'clean' }, { verdict: 'clean' }], 3)).toBe(false)
  expect(shouldBrake([{ verdict: 'regressions' }, { verdict: 'regressions' }], 3)).toBe(true)
  expect(shouldBrake([{ verdict: 'clean' }, { verdict: 'clean' }, { verdict: 'clean' }], 3)).toBe(true)
})

function setup(on, answer) {
  const seen = { asked: [], spawned: 0, edits: 0 }
  let id = 0
  on('command.register', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('env.get', () => ({ value: '/home/me' }))
  on('fs.read', () => ({ deny: 'no config' }))
  on('ui.notify', () => ({ value: { isSent: true } }))
  on('agent.spawn', () => {
    seen.spawned += 1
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

const review = ($, n) => $.agent.spawn({ prompt: 'review the branch', description: `review ${n}`, subagentType: 'general-purpose' })
const report = ($, n, text) => $.turn.complete({ answer: text, durationMs: 1, isAborted: false, reason: 'answer', turnId: `t${n}`, agentId: `a${n}` })

test('two reviews in a row with regressions: the next patch and the next review ask; Stop tells Claude to rethink', async ($, on) => {
  const seen = setup(on, 'Stop and rethink')
  await $.session.start({ cwd: '/r', surface: 'terminal', isInteractive: true })
  await review($, 1)
  await report($, 1, 'Verdict: not ready, regressions in the parser')
  await review($, 2)
  await report($, 2, 'Verdict: not ready, the fixes introduced regressions')
  const edit = await $.tool.call({ tool: 'Edit', file_path: '/r/a.mjs', old_string: 'a', new_string: 'b' })
  expect(edit.deny).toContain('retrospective')
  expect(seen.asked[0]).toContain('found regressions')
  const third = await review($, 3)
  expect(third.deny).toContain('Do not start another review')
  expect(seen.spawned).toBe(2)
})

test('clean reviews pass until the round limit; Continue lets it go on', async ($, on) => {
  const seen = setup(on, 'Continue')
  await $.session.start({ cwd: '/r', surface: 'terminal', isInteractive: true })
  for (let n = 1; n <= 3; n += 1) {
    await review($, n)
    await report($, n, 'Ready. No regressions found.')
  }
  expect(seen.asked.length).toBe(0)
  await review($, 4)
  expect(seen.asked.length).toBe(1)
  expect(seen.spawned).toBe(4)
})
