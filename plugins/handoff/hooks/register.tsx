import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { SavedHandoff } from '../types'

const PICKUP_COMMAND = 'handoff:pickup'
const PICKER_PANE = 'handoff-picker'
const PICKER_TITLE = 'Pick up a handoff'
const PICKER_HINT = 'Arrows move, Enter picks, Esc cancels.'
const NOTHING_PICKED_TEXT = 'No handoff picked.'
const DOCTOR_ARGUMENT = 'doctor'
const LISTED_HANDOFF_PATTERN = /^(\S+) {2}(\S+) {2}(.*)$/
const HOTKEYS = '123456789'
const MAX_PICKER_ROWS = 14
const REFERENCE_TOKEN = '#handoff:'
const REFERENCE_PATTERN = /#handoff:([a-z0-9-]+)/g

const savedHandoffs = atom(
  { plugin: 'handoff', key: 'savedHandoffs' } as const,
  [],
  { shape: 'saved-handoffs-1' },
)

const parseListedHandoffs = (listOutput: string): SavedHandoff[] =>
  listOutput.split('\n').flatMap(line => {
    const [, id, branch, title] = LISTED_HANDOFF_PATTERN.exec(line) ?? []

    return id !== undefined && branch !== undefined && title !== undefined
      ? [{ id, branch, title }]
      : []
  })

const describeSavedAt = (handoffId: string): string =>
  `${handoffId.slice(0, 10)} ${handoffId.slice(11, 13)}:${handoffId.slice(13, 15)}`

const runHandoffScript = ($: EngineInterface, ...scriptArguments: string[]) =>
  $.process.run([`${$.plugin.root}/scripts/handoff.sh`, ...scriptArguments])

const listSavedHandoffs = async ($: EngineInterface): Promise<SavedHandoff[]> => {
  const listed = await runHandoffScript($, 'list')

  return listed.exitCode === 0 ? parseListedHandoffs(listed.stdout) : []
}

const idTypedSoFar = (token: string): string | undefined => {
  if (token.startsWith(REFERENCE_TOKEN)) {
    return token.slice(REFERENCE_TOKEN.length)
  }

  return REFERENCE_TOKEN.startsWith(token) ? '' : undefined
}

const loadAsReference = async ($: EngineInterface, handoffId: string): Promise<string> => {
  const shown = await runHandoffScript($, 'show', handoffId)

  return shown.exitCode === 0
    ? `The user's message names this saved handoff as ${REFERENCE_TOKEN}${handoffId}. It is reference only: answer from it, and do not pick it up or continue its work unless the user asks. It records the state when it was saved.\n\n${shown.stdout}`
    : `${REFERENCE_TOKEN}${handoffId} could not be loaded. Tell the user what the handoff script said:\n${shown.stderr}`
}

export const register: Register = on => {
  on('prompt.submit', async ($, e, next) => {
    const referencedIds = [
      ...new Set(Array.from(e.text.matchAll(REFERENCE_PATTERN), ([, id = '']) => id)),
    ]

    if (referencedIds.length === 0) {
      return next(e)
    }

    const references = await Promise.all(referencedIds.map(id => loadAsReference($, id)))

    return next({ ...e, context: [...(e.context ?? []), ...references] })
  })

  on('prompt.autocomplete', { token: /^#/ }, async ($, e, next) => {
    const typedId = idTypedSoFar(e.token)

    if (typedId === undefined) {
      return next(e)
    }

    const [beneath, handoffs] = await Promise.all([next(e), listSavedHandoffs($)])

    return {
      suggestions: [
        ...handoffs
          .filter(handoff => handoff.id.includes(typedId))
          .map(handoff => ({
            text: `${REFERENCE_TOKEN}${handoff.id}`,
            label: handoff.title,
            description: `${describeSavedAt(handoff.id)} ${handoff.branch}`,
          })),
        ...beneath.suggestions,
      ],
    }
  })

  on('command.run', { command: PICKUP_COMMAND }, async ($, e, next) => {
    if (e.args.trim() === DOCTOR_ARGUMENT) {
      const diagnosed = await runHandoffScript($, DOCTOR_ARGUMENT)

      return { text: diagnosed.stdout + diagnosed.stderr, isTextDisplayOnly: true }
    }

    if (e.args.trim() !== '') {
      return next(e)
    }

    const handoffs = await listSavedHandoffs($)

    if (handoffs.length < 2) {
      return next(e)
    }

    await update($, savedHandoffs, () => handoffs)
    const picker = await $.ui.open({
      id: PICKER_PANE,
      title: PICKER_TITLE,
      focus: true,
      closeOnEscape: true,
      holdToasts: true,
      rows: Math.min(handoffs.length + 1, MAX_PICKER_ROWS),
      wait: true,
    })

    if (!picker.isPlaced) {
      return next(e)
    }

    if (typeof picker.value !== 'string') {
      return { text: NOTHING_PICKED_TEXT, isTextDisplayOnly: true }
    }

    return next({ ...e, args: picker.value })
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PICKER_PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const handoffs = await read($, savedHandoffs)

    return (
      <Box flexDirection="column">
        <Text dimColor>{PICKER_HINT}</Text>
        <Box flexDirection="column" overflowY="scroll">
          {handoffs.map((handoff, position) => (
            <Button
              key={handoff.id}
              plain
              {...(position === 0 ? { autoFocus: true as const } : {})}
              {...(position < HOTKEYS.length ? { hotkey: HOTKEYS.charAt(position) } : {})}
              onPress={() => $.ui.close({ id: PICKER_PANE, value: handoff.id })}
            >
              {handoff.title}{' '}
              <Text dimColor>
                {describeSavedAt(handoff.id)} {handoff.branch}
              </Text>
            </Button>
          ))}
        </Box>
      </Box>
    )
  })
}
