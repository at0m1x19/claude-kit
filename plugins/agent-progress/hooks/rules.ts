import type { AgentRow } from '../types'

export const FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
export const KEEP_FINISHED_MS = 8000

export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m${String(s % 60).padStart(2, '0')}s` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
}

export function tokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k tok` : `${n} tok`
}

function base(path: unknown): string {
  return String(path ?? '').split('/').pop() ?? ''
}

/** A few words for a tool call: `Read rules.ts`, `Bash git status`, `Grep TODO`. */
export function describeCall(tool: string, input: Record<string, unknown>): string {
  const arg = input.file_path ?? input.notebook_path ?? input.path
  if (arg !== undefined) return `${tool} ${base(arg)}`
  const text = input.command ?? input.pattern ?? input.query ?? input.url ?? input.description ?? ''
  const short = String(text).replace(/\s+/g, ' ').trim()
  return short ? `${tool} ${short.length > 40 ? `${short.slice(0, 39)}…` : short}` : tool
}

export type Listed = { id: string; description: string; type: string; status: string; startTime: number; tokenCount: number; parentId?: string }

/** Merges the engine's agent list with what this plugin saw, dropping rows finished long enough ago. */
export function mergeRows(prev: readonly AgentRow[], listed: readonly Listed[], seen: ReadonlyMap<string, { tools: number; last: string }>, now: number): AgentRow[] {
  const rows: AgentRow[] = []
  for (const a of listed) {
    const before = prev.find((r) => r.id === a.id)
    const running = a.status === 'running' || a.status === 'pending' || a.status === 'waiting'
    if (!running && !before) continue
    const state: AgentRow['state'] = running ? 'running' : a.status === 'completed' || a.status === 'idle' ? 'done' : a.status === 'killed' ? 'stopped' : 'failed'
    const endedAt = state === 'running' ? undefined : before?.endedAt ?? now
    if (endedAt !== undefined && now - endedAt > KEEP_FINISHED_MS) continue
    const s = seen.get(a.id)
    rows.push({
      id: a.id,
      title: a.description || a.type,
      type: a.type,
      startedAt: a.startTime,
      tools: s?.tools ?? before?.tools ?? 0,
      tokens: a.tokenCount,
      last: s?.last ?? before?.last ?? 'starting',
      state,
      endedAt,
    })
  }
  return rows
}

export function rowText(r: AgentRow, frame: number, now: number): { mark: string; text: string } {
  const mark = r.state === 'running' ? (FRAMES[frame % FRAMES.length] ?? '•') : r.state === 'done' ? '✔' : r.state === 'stopped' ? '■' : '✘'
  const took = elapsed((r.endedAt ?? now) - r.startedAt)
  const parts = [r.title, r.type, took, `${r.tools} tool${r.tools === 1 ? '' : 's'}`, tokens(r.tokens)]
  if (r.state === 'running') parts.push(r.last)
  return { mark, text: parts.join(' · ') }
}
