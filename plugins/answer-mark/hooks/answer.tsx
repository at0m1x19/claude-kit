import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import type { AnswerStyle } from '../types'
import { LONG_ANSWER_LINES, isAnswerBlock, isAnswerStart, isStyle, normalize, remember } from './rules'

const answers = atom({ plugin: 'answer-mark', key: 'answers' } as const, [] as string[])
const style = atom({ plugin: 'answer-mark', key: 'style' } as const, 'frame' as AnswerStyle)
const isLong = atom({ plugin: 'answer-mark', key: 'isLong' } as const, false)
const mine = atom({ plugin: 'answer-mark', key: 'mine' } as const, true)
const USER_ORIGINS = new Set(['composer', 'bridge', 'sdk'])

let latestStart: string | null = null

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'answer',
      description: 'answer-mark: jump to the last answer; /answer frame|header|off sets its look, /answer mine on|off frames your messages',
      argumentHint: '[frame|header|off|mine on|mine off]',
      immediate: true,
    })
    const saved = await $.store.get('style')
    if (isStyle(saved)) await update($, style, () => saved)
    const savedMine = await $.store.get('mine')
    if (typeof savedMine === 'boolean') await update($, mine, () => savedMine)
    return next(e)
  })

  on('command.run', { command: 'answer' }, async ($, e) => {
    const arg = String(e.args ?? '').trim()
    const mineArg = /^mine\s+(on|off)$/.exec(arg)
    if (mineArg) {
      await update($, mine, () => mineArg[1] === 'on')
      await $.store.set('mine', mineArg[1] === 'on')
      return { text: `answer-mark: your messages ${mineArg[1] === 'on' ? 'in a green frame' : 'as usual'}` }
    }
    if (isStyle(arg)) {
      await update($, style, () => arg)
      await $.store.set('style', arg)
      return { text: `answer-mark: ${arg}` }
    }
    return { text: await jump($) }
  })

  on('prompt.submit', async ($, e, next) => {
    await update($, isLong, () => false)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    const text = normalize(e.answer)
    if (e.agentId === undefined && e.reason === 'answer' && text) {
      latestStart = null
      await update($, answers, (list) => remember(list ?? [], text))
      await update($, isLong, () => String(e.answer).split('\n').length > LONG_ANSWER_LINES)
    }
    return done
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const look = await read($, style)
    if (look === 'off' || e.props.isSummary) return next(e)
    const list = await read($, answers)
    const block = normalize(e.props.text)
    const answer = list.find((a) => isAnswerBlock(block, a))
    if (!answer) return next(e)
    const isStart = isAnswerStart(block, answer)
    if (isStart && answer === list.at(-1)) latestStart = e.requestId
    const drawn = await next(e)
    const { Box, Text } = $.ui.resolve(e)
    const title = <Text bold color="claude">{look === 'header' ? '▌ Answer' : 'Answer'}</Text>
    if (look === 'header') {
      return isStart ? <Box flexDirection="column">{title}{drawn}</Box> : drawn
    }
    return (
      <Box flexDirection="column" borderStyle="round" borderColor="claude" paddingX={1}>
        {isStart ? title : null}
        {drawn}
      </Box>
    )
  })

  on('ui.render', { component: 'UserMessage' }, async ($, e, next) => {
    if (!(await read($, mine)) || !USER_ORIGINS.has(e.props.origin.kind)) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box marginTop={1} borderStyle="round" borderColor="success" paddingX={1}>
        <Text dimColor>{'❯ '}</Text>
        <Text>{e.props.text}</Text>
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey || !(await read($, isLong)) || (await read($, style)) === 'off') return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    return (
      <Box>
        <Text dimColor>The last answer is long </Text>
        <Button key="jump" label="↑ Jump to the answer" onPress={() => jump($)} />
      </Box>
    )
  })
}

async function jump($: EngineInterface): Promise<string> {
  if (!latestStart) return 'answer-mark: no answer to jump to yet'
  try {
    const moved = await $.ui.scroll({ to: { requestId: latestStart }, block: 'start' })
    return 'deny' in moved ? `answer-mark: could not scroll (${moved.deny})` : 'answer-mark: jumped to the start of the last answer'
  } catch (error) {
    return `answer-mark: could not scroll (${String(error instanceof Error ? error.message : error)})`
  }
}
