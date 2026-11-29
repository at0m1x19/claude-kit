import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import type { BranchDiff } from '../types'
import { bashCounts, bashSummary, counts, EDIT_TOOLS, lineKind, summary } from './rules'

const PANE = 'branch-diff'
const quiet = atom({ plugin: 'quiet-diff', key: 'quiet' } as const, true)
const diff = atom({ plugin: 'quiet-diff', key: 'diff' } as const, { title: '', lines: [], page: 0, base: '' } as BranchDiff)

let cwd = ''

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'branch-diff', description: 'quiet-diff: the branch diff not yet pushed, in a side pane', argumentHint: '[base]', immediate: true })
    await $.command.register({ name: 'quiet-diff', description: 'quiet-diff: one-line edit rows on or off', argumentHint: '[on|off]', immediate: true })
    const saved = await $.store.get('quiet')
    if (typeof saved === 'boolean') await update($, quiet, () => saved)
    cwd = await $.session.cwd()
    return next(e)
  })

  on('command.run', { command: 'quiet-diff' }, async ($, e) => {
    const arg = String(e.args ?? '').trim()
    if (arg === 'on' || arg === 'off') {
      await update($, quiet, () => arg === 'on')
      await $.store.set('quiet', arg === 'on')
    }
    return { text: `quiet-diff: edit rows ${(await read($, quiet)) ? 'shown as one line (ctrl+o shows the diff)' : 'shown in full'}` }
  })

  on('command.run', { command: 'branch-diff' }, async ($, e) => {
    const loaded = await load($, String(e.args ?? '').trim())
    await update($, diff, () => loaded)
    await $.ui.open({ id: PANE, title: loaded.title })
    return { text: `quiet-diff: ${loaded.title}` }
  })

  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    if (e.props.tool === 'Bash' && !e.props.isExpanded && (await read($, quiet))) {
      const b = bashCounts(e.props.output)
      if (!b) return next(e)
      const { bashEditDiff: _diff, ...rest } = e.props.output as Record<string, unknown>
      const drawn = await next({ ...e, props: { ...e.props, output: rest } })
      const { Box, Text } = $.ui.resolve(e)
      return (
        <Box flexDirection="column">
          {drawn}
          <Text dimColor>  ✎ {bashSummary(b, cwd)}  (ctrl+o for the diff)</Text>
        </Box>
      )
    }
    if (!EDIT_TOOLS.has(e.props.tool) || e.props.isExpanded || e.props.isErrored || !(await read($, quiet))) return next(e)
    const c = counts(e.props.output)
    if (!c) return next(e)
    const { Text } = $.ui.resolve(e)
    return <Text dimColor>  ✎ {summary(c, cwd)}  (ctrl+o for the diff)</Text>
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const d = await read($, diff)
    const size = Math.max(5, (e.viewport?.rows ?? 30) - 6)
    const pages = Math.max(1, Math.ceil(d.lines.length / size))
    const page = Math.min(d.page, pages - 1)
    const shown = d.lines.slice(page * size, (page + 1) * size)
    const turn = (to: number) => update($, diff, (cur) => ({ ...cur, page: Math.max(0, Math.min(pages - 1, to)) }))
    return (
      <Box flexDirection="column">
        <Box>
          <Text bold>{d.title || 'No diff loaded; run /branch-diff'}</Text>
          <Text dimColor>  page {page + 1}/{pages} </Text>
          <Button key="prev" label="↑ prev" onPress={() => turn(page - 1)} />
          <Text> </Text>
          <Button key="next" label="↓ next" onPress={() => turn(page + 1)} />
          <Text> </Text>
          <Button key="reload" label="⟳ reload" onPress={async () => { const fresh = await load($, d.base); await update($, diff, () => fresh) }} />
        </Box>
        {shown.map((line, i) => {
          const kind = lineKind(line)
          const color = kind === 'add' ? 'diffAdded' : kind === 'del' ? 'diffRemoved' : kind === 'hunk' ? 'suggestion' : undefined
          return (
            <Text key={String(i)} color={color} bold={kind === 'file'} wrap="truncate-end">{line || ' '}</Text>
          )
        })}
      </Box>
    )
  })
}

async function git($: EngineInterface, args: string[]): Promise<string | null> {
  try {
    const run = await $.process.run(['git', ...args], { cwd, timeoutMs: 15000 })
    return run.exitCode === 0 ? run.stdout : null
  } catch {
    return null
  }
}

async function load($: EngineInterface, asked: string): Promise<BranchDiff> {
  cwd = await $.session.cwd()
  const upstream = (await git($, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']))?.trim()
  const fallback = (await git($, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']))?.trim() ?? 'origin/main'
  const base = asked || upstream || fallback
  const fork = (await git($, ['merge-base', base, 'HEAD']))?.trim()
  if (!fork) return { title: `cannot compare with ${base}`, lines: [], page: 0, base: asked }
  const commits = (await git($, ['log', '--oneline', `${fork}..HEAD`])) ?? ''
  const stat = (await git($, ['diff', '--stat', fork])) ?? ''
  const body = (await git($, ['diff', '--no-color', fork])) ?? ''
  const untracked = ((await git($, ['-c', 'core.quotePath=false', 'ls-files', '--others', '--exclude-standard'])) ?? '').split('\n').filter(Boolean)
  const added: string[] = []
  for (const file of untracked.slice(0, 20)) {
    try {
      const run = await $.process.run(['git', 'diff', '--no-color', '--no-index', '/dev/null', file], { cwd, timeoutMs: 15000 })
      added.push(...run.stdout.split('\n'))
    } catch {}
  }
  const count = commits.trim() ? commits.trim().split('\n').length : 0
  const lines = [
    ...(count ? ['Commits not pushed:', ...commits.trim().split('\n').map((l) => `  ${l}`), ''] : []),
    ...stat.trimEnd().split('\n'),
    '',
    ...body.split('\n'),
    ...(untracked.length ? ['', `New files not yet added to git (${untracked.length}):`, ...untracked.map((f) => `  ${f}`), '', ...added] : []),
  ]
  return { title: `Diff vs ${base} · ${count} commit${count === 1 ? '' : 's'} + uncommitted${untracked.length ? ` + ${untracked.length} new` : ''}`, lines, page: 0, base: asked }
}
