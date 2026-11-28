// @ts-nocheck
import { expect, test } from 'claude-code/testing'

const ANSWER = 'Done: the **status line** now labels the branch.\n\nNothing is committed.'

const block = (text: string, requestId = 'm2') => ({
  plugin: 'answer-mark',
  surface: 'terminal',
  component: 'AssistantMessage',
  requestId,
  props: { text, isFirstOfReply: true },
} as const)

function setup(on) {
  on('command.register', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
}

const finish = ($, answer: string) =>
  $.turn.complete({ answer, durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer' })

test('the final answer is framed with a title, narration is not', async ($, on) => {
  setup(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const early = await $.ui.mount(block(ANSWER))
  expect(await early.find({ type: 'Text', text: /^Answer$/ })).toBeUndefined()
  await early.unmount()

  await finish($, ANSWER)
  const final = await $.ui.mount(block(ANSWER))
  expect(await final.find({ type: 'Text', text: /^Answer$/ })).toBeDefined()
  await final.unmount()

  const narration = await $.ui.mount(block('Let me check how the status line draws the branch.', 'm1'))
  expect(await narration.find({ type: 'Text', text: /Answer/ })).toBeUndefined()
  await narration.unmount()
})

test('/answer header and /answer off change the look', async ($, on) => {
  setup(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await finish($, ANSWER)

  await $.command.run({ command: 'answer', args: 'header' })
  const header = await $.ui.mount(block(ANSWER))
  expect(await header.find({ type: 'Text', text: /▌ Answer/ })).toBeDefined()
  await header.unmount()

  await $.command.run({ command: 'answer', args: 'off' })
  const off = await $.ui.mount(block(ANSWER))
  expect(await off.find({ type: 'Text', text: /Answer/ })).toBeUndefined()
  await off.unmount()
})

test('a long answer gets a jump button until the next prompt', async ($, on) => {
  setup(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const long = Array.from({ length: 40 }, (_, i) => `Line ${i} of a long answer.`).join('\n')
  await finish($, long)
  const row = await $.ui.mount(block(long, 'm9'))
  await row.unmount()

  const band = await $.ui.mount({ plugin: 'answer-mark', surface: 'terminal', component: 'AbovePrompt', props: { bodyColumns: 80 } })
  expect(await band.find({ type: 'Button', key: 'jump' })).toBeDefined()
  await band.unmount()
  expect((await $.command.run({ command: 'answer', args: '' })).text).toContain('could not scroll')

  await $.prompt.submit({ text: 'next', origin: { kind: 'composer' } })
  const after = await $.ui.mount({ plugin: 'answer-mark', surface: 'terminal', component: 'AbovePrompt', props: { bodyColumns: 80 } })
  expect(await after.find({ type: 'Button' })).toBeUndefined()
  await after.unmount()
})

test('/answer with nothing to jump to says so', async ($, on) => {
  setup(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect((await $.command.run({ command: 'answer', args: '' })).text).toContain('no answer')
})

test('your own messages are drawn in green; /answer mine off restores them', async ($, on) => {
  setup(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const row = (kind) => ({ plugin: 'answer-mark', surface: 'terminal', component: 'UserMessage', props: { text: 'fix the login test', origin: { kind }, isExpanded: false } })
  const mineRow = await $.ui.mount(row('composer'))
  expect(JSON.stringify(await mineRow.find({ type: 'Text' }))).toContain('success')
  await mineRow.unmount()
  const note = await $.ui.mount(row('task-notification'))
  expect(JSON.stringify(await note.find({ type: 'Text' }) ?? '')).not.toContain('success')
  await note.unmount()
  await $.command.run({ command: 'answer', args: 'mine off' })
  const off = await $.ui.mount(row('composer'))
  expect(JSON.stringify(await off.find({ type: 'Text' }) ?? '')).not.toContain('success')
  await off.unmount()
})
