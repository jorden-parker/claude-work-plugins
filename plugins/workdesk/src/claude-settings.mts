import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

// The same values as the defaults in hooks/constants.ts.
export const CLAUDE_SETTINGS: Record<string, string> = {
  WORKDESK_AUTO_HANDOFF_TOKENS: '150000',
  WORKDESK_AUTO_HANDOFF_PCT: '50',
}

const DEFAULT_INDENT = 2

const settingsFileOf = (): string => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json')

// What Workdesk wrote, by settings file, so that a value the user chose is never changed or removed.
const recordFileOf = (): string =>
  join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'workdesk', 'claude-settings.json')

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const readJsonObject = (file: string): { text: string; value: Record<string, unknown> } => {
  if (!existsSync(file)) {
    return { text: '', value: {} }
  }

  const text = readFileSync(file, 'utf8')
  const value: unknown = JSON.parse(text)

  if (!isPlainObject(value)) {
    throw new Error('it does not hold a JSON object')
  }

  return { text, value }
}

// Written beside the file and moved over it, so that a failure never leaves half a settings file.
// The real path keeps a link to a dotfiles folder a link.
const writeJson = (file: string, value: Record<string, unknown>, earlierText = ''): void => {
  mkdirSync(dirname(file), { recursive: true })
  const target = existsSync(file) ? realpathSync(file) : file
  const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o600
  const indent = /^\{\r?\n([ \t]+)/.exec(earlierText)?.[1] ?? DEFAULT_INDENT
  const temporaryFile = `${target}.workdesk-${process.pid}`

  try {
    writeFileSync(temporaryFile, `${JSON.stringify(value, null, indent)}\n`, { mode })
    renameSync(temporaryFile, target)
  } finally {
    rmSync(temporaryFile, { force: true })
  }
}

const readSettings = (file: string): { text: string; value: Record<string, unknown> } => {
  const settings = readJsonObject(file)

  if (settings.value.env !== undefined && !isPlainObject(settings.value.env)) {
    throw new Error('its "env" is not a JSON object')
  }

  return settings
}

const errorMessageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export const addClaudeSettings = (): string => {
  const file = settingsFileOf()

  try {
    const { text, value: settings } = readSettings(file)
    const record = readJsonObject(recordFileOf()).value
    const recorded = isPlainObject(record[file]) ? record[file] : {}
    const env = isPlainObject(settings.env) ? settings.env : {}
    // A recorded setting that is no longer there was taken out by the user, and stays out.
    const written = Object.entries(CLAUDE_SETTINGS).filter(
      ([name, value]) => env[name] === recorded[name] && env[name] !== value,
    )

    if (written.length === 0) {
      return ''
    }

    const added = Object.fromEntries(written)

    writeJson(recordFileOf(), { ...record, [file]: { ...recorded, ...added } })
    writeJson(file, { ...settings, env: { ...env, ...added } }, text)

    return `Set in ${file}:\n${written.map(([name, value]) => `  ${name}=${value}\n`).join('')}`
  } catch (error) {
    return `The automatic handoff settings were not written to ${file}: ${errorMessageOf(error)}. Workdesk uses the same values without them.\n`
  }
}

export const removeClaudeSettings = (): string => {
  let record: Record<string, unknown>

  try {
    record = readJsonObject(recordFileOf()).value
  } catch (error) {
    return `The settings Workdesk added were not removed: ${recordFileOf()} could not be read: ${errorMessageOf(error)}.\n`
  }

  const kept: Record<string, unknown> = {}
  const messages = Object.entries(record).map(([file, rawRecorded]) => {
    const recorded = isPlainObject(rawRecorded) ? rawRecorded : {}

    try {
      const { text, value: settings } = readSettings(file)
      const env = isPlainObject(settings.env) ? { ...settings.env } : {}
      const removed = Object.keys(recorded).filter(name => env[name] !== undefined && env[name] === recorded[name])

      if (removed.length === 0) {
        return ''
      }

      removed.forEach(name => delete env[name])
      const { env: _, ...otherSettings } = settings
      writeJson(file, Object.keys(env).length === 0 ? otherSettings : { ...settings, env }, text)

      return `Removed from ${file}:\n${removed.map(name => `  ${name}\n`).join('')}`
    } catch (error) {
      kept[file] = recorded
      return `The settings Workdesk added to ${file} were not removed: ${errorMessageOf(error)}. Remove these from its "env": ${Object.keys(recorded).join(', ')}\n`
    }
  })

  if (Object.keys(kept).length > 0) {
    writeJson(recordFileOf(), kept)
  } else {
    rmSync(recordFileOf(), { force: true })
  }

  return messages.join('')
}
