// @ts-nocheck
import { expect, test } from 'claude-code/testing'
import { bashCounts, bashSummary, counts, lineKind, summary } from '../hooks/rules'

const editOutput = { filePath: '/repo/src/app.py', oldString: 'a', newString: 'b', originalFile: 'a', userModified: false, replaceAll: false,
  structuredPatch: [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 3, lines: [' ctx', '-old', '+new', '+more'] }] }

test('counts and a one-line summary', async () => {
  const c = counts(editOutput)
  expect(c).toEqual({ file: '/repo/src/app.py', added: 2, removed: 1, created: false })
  expect(summary(c, '/repo')).toBe('edited src/app.py · +2 −1')
  expect(counts({ filePath: '/r/new.ts', type: 'create', content: 'a\nb\nc', structuredPatch: [] }).added).toBe(3)
  expect(lineKind('@@ -1 +1 @@')).toBe('hunk')
  expect(lineKind('diff --git a/x b/x')).toBe('file')
})

function setup(on) {
  on('command.register', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
}

const row = (extra = {}) => ({ plugin: 'quiet-diff', surface: 'terminal', component: 'ToolResult',
  props: { tool_use_id: 't1', tool: 'Edit', output: editOutput, isErrored: false, ...extra } })

test('an edit result draws as one line, and in full under ctrl+o', async ($, on) => {
  setup(on)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const quietRow = await $.ui.mount(row())
  expect(JSON.stringify(await quietRow.find({ type: 'Text' }))).toContain('edited src/app.py · +2 −1')
  await quietRow.unmount()
  const full = await $.ui.mount(row({ isExpanded: true }))
  expect(JSON.stringify(await full.find({ type: 'Text' }) ?? '')).not.toContain('edited src/app.py')
  await full.unmount()
  await $.command.run({ command: 'quiet-diff', args: 'off' })
  const off = await $.ui.mount(row())
  expect(JSON.stringify(await off.find({ type: 'Text' }) ?? '')).not.toContain('edited src/app.py')
  await off.unmount()
})

test('a new two-line file counts two lines', async () => {
  expect(counts({ filePath: '/r/n.py', type: 'create', content: 'a\nb\n', structuredPatch: [] }).added).toBe(2)
})

test('a shell command that edited files shows one line instead of its diff', async ($, on) => {
  setup(on)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const output = { stdout: 'ok', stderr: '', interrupted: false,
    bashEditDiff: { files: [{ filePath: '/repo/a.mjs', hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: ['-x', '+y', '+z'] }] }], moreFiles: 0 } }
  expect(bashSummary(bashCounts(output), '/repo')).toBe('changed a.mjs +2 −1')
  const row = await $.ui.mount({ plugin: 'quiet-diff', surface: 'terminal', component: 'ToolResult', props: { tool_use_id: 't2', tool: 'Bash', output, isErrored: false } })
  expect(JSON.stringify(await row.find({ type: 'Text' }))).toContain('changed a.mjs +2 −1')
  await row.unmount()
})
