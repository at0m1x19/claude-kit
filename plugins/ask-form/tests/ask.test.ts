// @ts-nocheck
import { expect, test } from 'claude-code/testing'
import { ASK_RULE, textQuestions } from '../hooks/rules'

test('questions at the end of an answer are found, code and quotes are not', async () => {
  const answer = [
    'Done. Here is what changed.',
    '```',
    'is this code?',
    '```',
    '> quoted question?',
    '',
    '1. **Fix the 14 findings now?**',
    '2. Which installer option do you want?',
    'That is all.',
  ].join('\n')
  expect(textQuestions(answer)).toEqual(['Fix the 14 findings now?', 'Which installer option do you want?'])
  expect(textQuestions('All done, tests pass.')).toEqual([])
})

function setup(on) {
  const sent = []
  on('command.register', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'hi', scope: 'shared' }] }))
  on('prompt.submit', (_, e) => {
    sent.push(e)
    return { text: e.text }
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('tool.call', () => ({ result: { answers: {} } }))
  return sent
}

const finish = ($, answer) => $.turn.complete({ answer, durationMs: 1000, isAborted: false, reason: 'answer', turnId: 't1' })
const band = ($) => $.ui.mount({ plugin: 'ask-form', surface: 'terminal', component: 'AbovePrompt', props: { bodyColumns: 80, hasSurvey: false } })

test('the rule goes into the system prompt', async ($, on) => {
  setup(on)
  const out = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: [], tools: ['AskUserQuestion'], outputStyle: null, traits: [] })
  expect(out.sections.at(-1).text).toBe(ASK_RULE)
  const sub = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: [], tools: ['Bash'], outputStyle: null, traits: [] })
  expect(sub.sections.at(-1).text).not.toBe(ASK_RULE)
})

test('text questions offer a form; the button asks Claude to re-ask them as one', async ($, on) => {
  const sent = setup(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await finish($, 'Ready.\n\nShould I commit?\nAnd push too?')
  const b = await band($)
  expect(await b.find({ type: 'Button', key: 'form' })).toBeDefined()
  await b.press({ key: 'form' })
  await b.unmount()
  expect(sent.at(-1).text).toContain('AskUserQuestion')
  const after = await band($)
  expect(await after.find({ type: 'Button' })).toBeUndefined()
  await after.unmount()
})

test('no band when Claude already used the form', async ($, on) => {
  setup(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Which?', header: 'Pick', options: [{ label: 'a', description: '' }, { label: 'b', description: '' }], multiSelect: false }] })
  await finish($, 'Thanks. Anything else?')
  const b = await band($)
  expect(await b.find({ type: 'Button' })).toBeUndefined()
  await b.unmount()
})
