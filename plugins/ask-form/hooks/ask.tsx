import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'
import { ASK_RULE, FORM_REQUEST, questionsLabel, textQuestions } from './rules'

const pending = atom({ plugin: 'ask-form', key: 'pending' } as const, 0)

let askedThisTurn = false

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'ask',
      description: 'ask-form: have Claude ask the questions from its last answer again as a form',
      immediate: true,
    })
    return next(e)
  })

  on('command.run', { command: 'ask' }, async ($) => {
    await askAsForm($)
    return { text: 'ask-form: asking Claude to put its questions into a form' }
  })

  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    if (!e.tools.includes('AskUserQuestion')) return composed
    return { sections: [...composed.sections, { id: 'ask-form:rule', text: ASK_RULE, scope: 'session' as const }] }
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) askedThisTurn = false
    return next(e)
  })

  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    if (e.agentId === undefined && next.origin.plugin === 'engine') askedThisTurn = true
    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    if (!e.isMeta && (e.origin === undefined || ['composer', 'bridge', 'sdk'].includes(e.origin.kind))) await update($, pending, () => 0)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined) {
      const n = e.reason === 'answer' && !askedThisTurn ? textQuestions(e.answer).length : 0
      askedThisTurn = false
      await update($, pending, () => n)
    }
    return done
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const n = await read($, pending)
    if (e.props.hasSurvey || e.props.isWorking || n === 0) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    return (
      <Box>
        <Text dimColor>{questionsLabel(n)} </Text>
        <Button key="form" label="Answer in a form" onPress={() => askAsForm($)} />
      </Box>
    )
  })
}

async function askAsForm($: EngineInterface): Promise<void> {
  await update($, pending, () => 0)
  await $.prompt.submit({ text: FORM_REQUEST, asUser: true })
}
