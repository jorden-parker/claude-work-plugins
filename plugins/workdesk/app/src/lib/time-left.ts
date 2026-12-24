import { readTaskLines } from '@/lib/task-lines'

const MINUTES_IN_HOUR = 60
const HOURS_IN_WORKDAY = 8
const MAX_STEP_MINUTES = MINUTES_IN_HOUR * HOURS_IN_WORKDAY

const PREFIX_ESTIMATE_PATTERN =
  /(?:\babout |\baround |~ ?|\(|\bto |-|:\s+)(half an|half a|an?|\d+(?:\.\d+)?) ?(minutes?|mins?|hours?|hrs?|h|days?)\b(?:,? (?:and )?(\d+) ?min(?:ute)?s?\b)?/gi

const COLON_SUFFIX_ESTIMATE_PATTERN =
  /(?:^|[\s(])(half an|half a|an?|\d+(?:\.\d+)?) ?(minutes?|mins?|hours?|hrs?|h|days?)(?:,? (?:and )?(\d+) ?min(?:ute)?s?)?:/gi

const amountOf = (words: string) => (/^half/i.test(words) ? 0.5 : /^an?$/i.test(words) ? 1 : Number(words))

const minutesIn = (unit: string) =>
  /^m/i.test(unit) ? 1 : /^h/i.test(unit) ? MINUTES_IN_HOUR : MINUTES_IN_HOUR * HOURS_IN_WORKDAY

const toValidMinutes = (amountWords: string, unit: string, extraMinutes = '0') => {
  const amount = amountOf(amountWords)
  const total = amount * minutesIn(unit) + Number(extraMinutes)
  const isDayUnit = /^days?$/i.test(unit)

  if (!Number.isFinite(total) || total <= 0) {
    return undefined
  }
  if (isDayUnit) {
    return amount <= 1 ? total : undefined
  }

  return total <= MAX_STEP_MINUTES ? total : undefined
}

export const estimateMinutesOf = (step: string): number | undefined => {
  const matches = [
    ...[...step.matchAll(PREFIX_ESTIMATE_PATTERN)],
    ...[...step.matchAll(COLON_SUFFIX_ESTIMATE_PATTERN)],
  ]
    .map(match => ({
      index: match.index ?? 0,
      minutes: toValidMinutes(match[1], match[2], match[3]),
    }))
    .filter((entry): entry is { index: number; minutes: number } => entry.minutes !== undefined)
    .sort((a, b) => a.index - b.index)

  return matches.at(-1)?.minutes
}

export const formatDuration = (minutes: number) => {
  const total = Math.round(minutes)
  const hours = Math.floor(total / MINUTES_IN_HOUR)
  const remainder = total % MINUTES_IN_HOUR

  return [hours > 0 && `${hours} h`, remainder > 0 && `${remainder} min`].filter(Boolean).join(' ')
}

export const formatShortTimeLeft = (minutes: number, hasUnestimatedSteps = false) => {
  const time = formatDuration(minutes)

  return time === '' ? undefined : `${hasUnestimatedSteps ? '≥' : '~'}${time} left`
}

export const describeTimeLeft = (checklist: string) => {
  const estimates = readTaskLines(checklist)
    .steps.filter(({ isDone }) => !isDone)
    .map(({ text }) => estimateMinutesOf(text))
  const known = estimates.filter(estimate => estimate !== undefined)

  if (known.length === 0) {
    return undefined
  }
  const time = formatDuration(known.reduce((sum, estimate) => sum + estimate, 0))

  return `${known.length === estimates.length ? 'About' : 'At least'} ${time} left`
}
