export const EDIT_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit'])

type Patch = { lines?: readonly string[] }
type EditOutput = { filePath?: string; type?: string; content?: string; structuredPatch?: readonly Patch[] }

/** Lines added and removed by an Edit or Write result. */
export function counts(output: unknown): { file: string; added: number; removed: number; created: boolean } | null {
  if (!output || typeof output !== 'object') return null
  const o = output as EditOutput
  if (!o.filePath) return null
  let added = 0
  let removed = 0
  for (const hunk of o.structuredPatch ?? []) {
    for (const line of hunk.lines ?? []) {
      if (line.startsWith('+')) added += 1
      else if (line.startsWith('-')) removed += 1
    }
  }
  const created = o.type === 'create'
  if (created && added === 0) added = String(o.content ?? '').replace(/\n$/, '').split('\n').length
  return { file: o.filePath, added, removed, created }
}

type BashDiff = { files?: readonly { filePath?: string; hunks?: readonly Patch[]; created?: boolean; deleted?: boolean }[]; moreFiles?: number }

/** Per-file counts from a Bash result's diff of the files the command changed; null when it has none. */
export function bashCounts(output: unknown): { files: { file: string; added: number; removed: number; created: boolean }[]; more: number } | null {
  if (!output || typeof output !== 'object') return null
  const diff = (output as { bashEditDiff?: BashDiff }).bashEditDiff
  if (!diff?.files?.length) return null
  const files = diff.files.map((f) => {
    let added = 0
    let removed = 0
    for (const hunk of f.hunks ?? []) {
      for (const line of hunk.lines ?? []) {
        if (line.startsWith('+')) added += 1
        else if (line.startsWith('-')) removed += 1
      }
    }
    return { file: String(f.filePath ?? ''), added, removed, created: Boolean(f.created) }
  })
  return { files, more: diff.moreFiles ?? 0 }
}

export function bashSummary(c: { files: { file: string; added: number; removed: number; created: boolean }[]; more: number }, cwd: string): string {
  const shown = c.files.slice(0, 4).map((f) => `${shortPath(f.file, cwd)} +${f.added} −${f.removed}`)
  const rest = c.files.length - shown.length + c.more
  return `changed ${shown.join(', ')}${rest > 0 ? ` and ${rest} more` : ''}`
}

export function shortPath(path: string, cwd: string): string {
  if (cwd && path.startsWith(`${cwd}/`)) return path.slice(cwd.length + 1)
  const parts = path.split('/')
  return parts.length > 3 ? `…/${parts.slice(-3).join('/')}` : path
}

export function summary(c: { file: string; added: number; removed: number; created: boolean }, cwd: string): string {
  const what = c.created ? 'created' : 'edited'
  return `${what} ${shortPath(c.file, cwd)} · +${c.added} −${c.removed}`
}

/** Colour role of one diff line for the pane. */
export function lineKind(line: string): 'file' | 'hunk' | 'add' | 'del' | 'plain' {
  if (/^(diff --git|\+\+\+ |--- |index |new file|deleted file|rename )/.test(line)) return 'file'
  if (line.startsWith('@@')) return 'hunk'
  if (line.startsWith('+')) return 'add'
  if (line.startsWith('-')) return 'del'
  return 'plain'
}
