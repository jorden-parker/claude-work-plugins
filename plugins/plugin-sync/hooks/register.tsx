import type { Register } from 'claude-code'

const UPDATE_COMMAND = 'plugin-sync:update'
const UPDATE_TIMEOUT_MS = 600_000

export const register: Register = on => {
  on('command.run', { command: UPDATE_COMMAND }, async $ => {
    const updated = await $.process.run([`${$.plugin.root}/scripts/update-all.sh`], {
      timeoutMs: UPDATE_TIMEOUT_MS,
    })

    return { text: updated.stdout + updated.stderr, isTextDisplayOnly: true }
  }).catch(($, e, next) => next(e))
}
