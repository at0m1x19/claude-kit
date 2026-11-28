import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import type { Unverified } from '../types'
import { bandText, claimsDone, failedRun, isCode, isTestCommand, shortPath, verifyRequest } from './rules'

const unverified = atom({ plugin: 'verify-gate', key: 'unverified' } as const, null as Unverified)

const USER_ORIGINS = new Set(['composer', 'bridge', 'sdk'])
const edited = new Set<string>()
let failed: string | null = null
let active = false
let cwd = ''

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    cwd = await $.session.cwd()
    edited.clear()
    failed = null
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    edited.clear()
    failed = null
    await update($, unverified, () => null)
    return next(e)
  })

  on('tool.call', { tool: ['Edit', 'Write'] }, async ($, e, next) => {
    const ran = await next(e)
    const path = String((e as { file_path?: unknown }).file_path ?? '')
    if (!('deny' in ran && ran.deny !== undefined) && !ran.isError && isCode(path)) {
      edited.add(path)
      active = true
    }
    return ran
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const ran = await next(e)
    const command = String((e as { command?: unknown }).command ?? '')
    if (!('deny' in ran && ran.deny !== undefined) && isTestCommand(command)) {
      active = true
      if (failedRun(ran)) {
        failed = command.length > 120 ? `${command.slice(0, 119)}…` : command
      } else {
        failed = null
        edited.clear()
      }
    }
    return ran
  })

  on('prompt.submit', async ($, e, next) => {
    if (!e.isMeta && !e.command && (e.origin === undefined || USER_ORIGINS.has(e.origin.kind))) {
      await update($, unverified, () => null)
      active = false
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined && e.reason === 'answer') {
      const files = [...edited].map((p) => shortPath(p, cwd))
      const due = active && claimsDone(e.answer) && (files.length > 0 || failed !== null)
      await update($, unverified, () => (due ? { files, failed } : null))
    }
    return done
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const u = await read($, unverified)
    if (!u || e.props.hasSurvey || e.props.isWorking) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    return (
      <Box>
        <Text color="warning">{bandText(u)} </Text>
        <Button key="verify" label="Run the tests" onPress={() => verify($, u)} />
      </Box>
    )
  })
}

async function verify($: EngineInterface, u: { files: string[]; failed: string | null }): Promise<void> {
  await update($, unverified, () => null)
  await $.prompt.submit({ text: verifyRequest(u.files, u.failed), asUser: true })
}
