import { readTaskLines } from '@/lib/task-lines'

const MINUTES_IN_HOUR = 60
const HOURS_IN_WORKDAY = 8

const ESTIMATE_PATTERN =
  /(?:\babout |\baround |~ ?|\(|\bto |-)(half an|half a|an?|\d+(?:\.\d+)?) ?(minutes?|mins?|hours?|hrs?|h|days?)\b(?:,? (?:and )?(\d+) ?min(?:ute)?s?\b)?/gi

const amountOf = (words: string) => (/^half/i.test(words) ? 0.5 : /^an?$/i.test(words) ? 1 : Number(words))

const minutesIn = (unit: string) =>
  /^m/i.test(unit) ? 1 : /^h/i.test(unit) ? MINUTES_IN_HOUR : MINUTES_IN_HOUR * HOURS_IN_WORKDAY

const estimateOf = (step: string) => {
  const [, amount, unit, extraMinutes = '0'] = [...step.matchAll(ESTIMATE_PATTERN)].at(-1) ?? []

  return unit === undefined ? undefined : amountOf(amount) * minutesIn(unit) + Number(extraMinutes)
}

export const describeTimeLeft = (checklist: string) => {
  const estimates = readTaskLines(checklist)
    .steps.filter(({ isDone }) => !isDone)
    .map(({ text }) => estimateOf(text))
  const known = estimates.filter(estimate => estimate !== undefined)

  if (known.length === 0) {
    return undefined
  }
  const total = Math.round(known.reduce((sum, estimate) => sum + estimate, 0))
  const hours = Math.floor(total / MINUTES_IN_HOUR)
  const minutes = total % MINUTES_IN_HOUR
  const time = [hours > 0 && `${hours} h`, minutes > 0 && `${minutes} min`].filter(Boolean).join(' ')

  return `${known.length === estimates.length ? 'About' : 'At least'} ${time} left`
}
