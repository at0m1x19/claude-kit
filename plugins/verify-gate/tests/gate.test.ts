// @ts-nocheck
import { expect, test } from 'claude-code/testing'
import { bandText, claimsDone, failedRun, isCode, isTestCommand } from '../hooks/rules'

test('rules', async () => {
  expect(claimsDone('Fixed: the login test passes now.')).toBe(true)
  expect(claimsDone('Готово, тесты проходят.')).toBe(true)
  expect(claimsDone('I looked at the code; here is what I found.')).toBe(false)
  expect(isTestCommand('uv run pytest -q tests/api')).toBe(true)
  expect(isTestCommand("git commit -m 'npm test passes'")).toBe(false)
  expect(bandText({ files: ['a.py', 'b.py'], failed: null })).toContain('2 files changed')
})

function setup(on, testFails = false) {
  const sent = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('prompt.submit', (_, e) => {
    sent.push(e)
    return { text: e.text }
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('tool.call', ($, e) => (e.tool === 'Bash' && testFails ? { isError: true, result: 'Exit code 1', text: 'Exit code 1' } : { result: { stdout: '', stderr: '', interrupted: false } }))
  return sent
}

const finish = ($, answer) => $.turn.complete({ answer, durationMs: 1000, isAborted: false, reason: 'answer', turnId: 't1' })
const band = ($) => $.ui.mount({ plugin: 'verify-gate', surface: 'terminal', component: 'AbovePrompt', props: { bodyColumns: 80, hasSurvey: false } })

test('"done" after untested edits shows the button; a passing run clears it', async ($, on) => {
  const sent = setup(on)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Edit', file_path: '/repo/src/app.py', old_string: 'a', new_string: 'b' })
  await finish($, 'Fixed, it works now.')
  const b = await band($)
  expect(await b.find({ type: 'Button', key: 'verify' })).toBeDefined()
  await b.press({ key: 'verify' })
  await b.unmount()
  expect(sent.at(-1).text).toContain('src/app.py')

  await $.tool.call({ tool: 'Edit', file_path: '/repo/src/app.py', old_string: 'b', new_string: 'c' })
  await $.tool.call({ tool: 'Bash', command: 'pytest -q' })
  await finish($, 'Done, tests pass.')
  const after = await band($)
  expect(await after.find({ type: 'Button' })).toBeUndefined()
  await after.unmount()
})

test('a failed test run before "done" shows the button too', async ($, on) => {
  setup(on, true)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'pytest -q' })
  await finish($, 'Готово.')
  const b = await band($)
  expect(await b.find({ type: 'Button', key: 'verify' })).toBeDefined()
  await b.unmount()
})

test('third review: piped failures, honest wording', async () => {
  expect(failedRun({ result: { stdout: '=== 2 failed, 10 passed in 3.1s ===', stderr: '' } })).toBe(true)
  expect(failedRun({ result: { stdout: 'Exit code 1\n...', stderr: '' } })).toBe(true)
  expect(failedRun({ result: { stdout: '12 passed in 2.0s', stderr: '' } })).toBe(false)
  for (const t of ['It is still not working.', 'The fix is ready to implement.', 'Готовы ли вы продолжить?', 'Пока не работает.']) expect(`${t} ${claimsDone(t)}`).toBe(`${t} false`)
})

test('scratch files do not count as edits; claude plugin test counts as a test run', async () => {
  expect(isCode('/Users/me/.claude/jobs/x/tmp/review3/p1.mjs')).toBe(false)
  expect(isCode('/tmp/probe.mjs')).toBe(false)
  expect(isCode('/repo/plugins/a/hooks/rules.mjs')).toBe(true)
  expect(isCode('/repo/.claude/hooks/check.py')).toBe(true)
  expect(isTestCommand('cd plugins/a && claude plugin test .')).toBe(true)
})
