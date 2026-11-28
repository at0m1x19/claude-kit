// @ts-nocheck
import { expect, test } from 'claude-code/testing'
import { describeCall, elapsed, mergeRows, rowText } from '../hooks/rules'

const agent = (over = {}) => ({ id: 'a1', description: 'Review claude-kit repo', type: 'general-purpose', status: 'running', startTime: 0, tokenCount: 12345, ...over })

test('time, calls and rows', async () => {
  expect(elapsed(5000)).toBe('5s')
  expect(elapsed(134000)).toBe('2m14s')
  expect(describeCall('Read', { file_path: '/repo/plugins/x/rules.mjs' })).toBe('Read rules.mjs')
  expect(describeCall('Bash', { command: 'git   status --short' })).toBe('Bash git status --short')
  const row = mergeRows([], [agent()], new Map([['a1', { tools: 37, last: 'Read rules.mjs' }]]), 134000)[0]
  expect(rowText(row, 2, 134000)).toEqual({ mark: '⠹', text: 'Review claude-kit repo · general-purpose · 2m14s · 37 tools · 12.3k tok · Read rules.mjs' })
})

test('a finished agent shows a tick for a few seconds, then goes', async () => {
  const running = mergeRows([], [agent()], new Map(), 1000)
  const done = mergeRows(running, [agent({ status: 'completed' })], new Map(), 2000)
  expect(rowText(done[0], 0, 2000).mark).toBe('✔')
  expect(mergeRows(done, [agent({ status: 'completed' })], new Map(), 20000)).toEqual([])
  expect(mergeRows([], [agent({ status: 'completed' })], new Map(), 1000)).toEqual([])
  expect(rowText(mergeRows(running, [agent({ status: 'failed' })], new Map(), 2000)[0], 0, 2000).mark).toBe('✘')
})

const BAND = { plugin: 'agent-progress', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 3, bodyColumns: 100 } }

test('the band draws a row per agent and folds the rest', async ($, on) => {
  const rows = [1, 2, 3, 4].map((i) => ({ ...mergeRows([], [agent({ id: `a${i}`, description: `Task ${i}` })], new Map(), 1000)[0] }))
  on('state.get', (_, e) => ({ value: { value: e.key === 'rows' ? rows : 3, version: 1 } }))
  const ui = await $.ui.mount(BAND)
  expect(await ui.find({ type: 'Text', text: /Task 1 · general-purpose/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /\+2 more agents/ })).toBeDefined()
  await ui.unmount()
})

test('no agents, no band', async ($, on) => {
  on('state.get', (_, e) => ({ value: { value: e.key === 'rows' ? [] : 0, version: 1 } }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return h(Text, null, 'engine')
  })
  const ui = await $.ui.mount(BAND)
  expect(await ui.find({ type: 'Text', text: /agents/ })).toBeUndefined()
  await ui.unmount()
})

test("an agent stopped by the user is marked stopped, not failed", async () => {
  const listed = [{ id: "a1", description: "Review", type: "general-purpose", status: "killed", startTime: 0, tokenCount: 10 }]
  const prev = [{ id: "a1", title: "Review", type: "general-purpose", startedAt: 0, tools: 3, tokens: 5, last: "Read x", state: "running" as const }]
  const [row] = mergeRows(prev, listed, new Map(), 1000)
  expect(row.state).toBe("stopped")
  expect(rowText(row, 0, 1000).mark).toBe("■")
})
