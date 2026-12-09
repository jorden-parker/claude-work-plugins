import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { SavedHandoff } from '../types'

const PICKUP_COMMAND = 'handoff:pickup'
const PICKER_PANE = 'handoff-picker'
const PICKER_TITLE = 'Pick up a handoff'
const PICKER_HINT = 'Arrows move, Enter picks, Esc cancels.'
const NOTHING_PICKED_TEXT = 'No handoff picked.'
const LISTED_HANDOFF_PATTERN = /^(\S+) {2}(\S+) {2}(.*)$/
const HOTKEYS = '123456789'
const MAX_PICKER_ROWS = 14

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

export const register: Register = on => {
  on('command.run', { command: PICKUP_COMMAND }, async ($, e, next) => {
    if (e.args.trim() !== '') {
      return next(e)
    }

    const listed = await $.process.run([
      `${$.plugin.root}/scripts/handoff.sh`,
      'list',
    ])
    const handoffs = listed.exitCode === 0 ? parseListedHandoffs(listed.stdout) : []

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
