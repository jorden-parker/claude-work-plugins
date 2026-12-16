import type { Register } from 'claude-code'

const OPEN_COMMAND = 'workdesk:open'
const SCRIPT_COMMANDS_BY_ARGUMENT = new Map([
  ['', 'open'],
  ['stop', 'stop'],
  ['install', 'install'],
])

export const register: Register = on => {
  on('command.run', { command: OPEN_COMMAND }, async ($, e, next) => {
    const scriptCommand = SCRIPT_COMMANDS_BY_ARGUMENT.get(e.args.trim())

    if (scriptCommand === undefined) {
      return next(e)
    }

    const ran = await $.process.run([`${$.plugin.root}/scripts/workdesk.mjs`, scriptCommand])

    return { text: ran.stdout + ran.stderr, isTextDisplayOnly: true }
  }).catch(($, e, next) => next(e))
}
