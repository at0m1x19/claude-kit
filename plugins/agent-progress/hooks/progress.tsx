import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import type { AgentRow } from '../types'
import { describeCall, mergeRows, rowText } from './rules'

const rows = atom({ plugin: 'agent-progress', key: 'rows' } as const, [] as AgentRow[])
const frame = atom({ plugin: 'agent-progress', key: 'frame' } as const, 0)
const now = atom({ plugin: 'agent-progress', key: 'now' } as const, 0)

const TICK_MS = 120
const POLL_EVERY = 8

const seen = new Map<string, { tools: number; last: string }>()
let timer: { cancel: () => void } | null = null
let ticks = 0

export const register: Register = (on) => {
  on('agent.spawn', async ($, e, next) => {
    const spawned = await next(e)
    start($)
    return spawned
  })

  on('tool.call', async ($, e, next) => {
    if (e.agentId !== undefined) {
      const s = seen.get(e.agentId) ?? { tools: 0, last: '' }
      seen.set(e.agentId, { tools: s.tools + 1, last: describeCall(String(e.tool), e as unknown as Record<string, unknown>) })
      start($)
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const list = await read($, rows)
    if (list.length === 0) return next(e)
    const f = await read($, frame)
    const t = await read($, now)
    const { Box, Text } = $.ui.resolve(e)
    const room = Math.max(1, e.props.maxRows)
    const shown = list.length > room ? list.slice(0, room - 1) : list
    return (
      <Box flexDirection="column">
        {shown.map((r) => {
          const { mark, text } = rowText(r, f, t)
          return (
            <Box key={r.id}>
              <Text color={r.state === 'failed' ? 'error' : r.state === 'done' ? 'success' : 'claude'}>{mark} </Text>
              <Text dimColor={r.state !== 'running'} wrap="truncate-end">{text}</Text>
            </Box>
          )
        })}
        {shown.length < list.length ? <Text dimColor>+{list.length - shown.length} more agents</Text> : null}
      </Box>
    )
  })
}

function start($: EngineInterface) {
  if (timer) return
  ticks = 0
  timer = $.clock.every(TICK_MS, () => {
    void tick($)
  })
}

async function tick($: EngineInterface) {
  ticks += 1
  const t = await $.clock.now()
  await update($, frame, (n) => (n ?? 0) + 1)
  await update($, now, () => t)
  if (ticks % POLL_EVERY !== 1) return
  const listed = await $.agent.list()
  const merged = mergeRows(await read($, rows), listed, seen, t)
  await update($, rows, () => merged)
  if (merged.length === 0) {
    timer?.cancel()
    timer = null
    seen.clear()
  }
}
