import { homedir } from 'node:os'
import { basename, dirname } from 'node:path'

import { inStore } from './answers.mjs'
import { workdeskRootDir } from './documents.mjs'
import type { MoveEntry } from './moves.mjs'
import type { FileQuestion, OrganisePlan, OrganiseQuestion, OwnerQuestion, PlannedMove } from './organise.mjs'
import { describeOwner } from './owners.mjs'

const MAX_NAMES = 5

export interface DescribePlanOptions {
  scope?: string
  isFull?: boolean
}

export interface FailedReportEntry {
  from: string
  copiedFrom?: string
  to: string
  reason: string
}

export interface AppliedReportInput {
  moved: MoveEntry[]
  failed: FailedReportEntry[]
  corrected?: string[]
  broken: string[]
  backupDir?: string
}

export interface UndoneReportInput {
  moved: MoveEntry[]
  failed: FailedReportEntry[]
  backupDir: string
}

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`
const shortPath = (path: string): string => {
  const inside = inStore(path)

  return inside === path && path.startsWith(`${homedir()}/`) ? `~/${path.slice(homedir().length + 1)}` : inside
}
const folderOf = (path: string): string =>
  dirname(path) === workdeskRootDir() ? 'the Workdesk folder itself' : `${shortPath(dirname(path))}/`

const groupBy = <T,>(entries: T[], keyOf: (entry: T) => string): T[][] => {
  const groups = new Map<string, T[]>()

  entries.forEach(entry => groups.set(keyOf(entry), [...(groups.get(keyOf(entry)) ?? []), entry]))

  return [...groups.values()]
}

const listSome = (lines: string[], isFull: boolean, indent: string): string => {
  const shown = isFull ? lines : lines.slice(0, MAX_NAMES)
  const left = lines.length - shown.length

  return [...shown, ...(left === 0 ? [] : [`and ${left} more (--full lists them)`])]
    .map(line => `${indent}${line}\n`)
    .join('')
}

// There may be hundreds of moves, so those of one kind, folder and reason are one entry.
const describeMoves = (entries: PlannedMove[], isFull: boolean): string =>
  groupBy(entries, ({ kind, from, to, reason, isCopy }) => [kind, dirname(from), dirname(to), reason, isCopy].join('\n'))
    .map(group => {
      const [{ kind, from, to, reason, isCopy }] = group
      const names = group.map(entry =>
        basename(entry.from) === basename(entry.to)
          ? basename(entry.from)
          : `${basename(entry.from)} -> ${basename(entry.to)}`,
      )
      const isMoved = dirname(from) !== dirname(to)

      return `  ${kind}, ${plural(group.length, 'file')}: ${reason}\n    ${
        isMoved
          ? `${isCopy ? 'copy ' : ''}${folderOf(from)} -> ${folderOf(to)}`
          : `stays in ${folderOf(to)}, and its details change`
      }\n${listSome(names, isFull, '      ')}`
    })
    .join('')

const describeQuestions = (questions: OrganiseQuestion[], isFull: boolean): string => {
  const ofOwners = questions.filter((question): question is OwnerQuestion => question.owner !== undefined)
  const ofFiles = questions.filter((question): question is FileQuestion => question.owner === undefined)

  return [
    ...groupBy(ofFiles, ({ reason, path }) => [reason, dirname(path)].join('\n')).map(
      group =>
        `  ${plural(group.length, 'file')} in ${folderOf(group[0].path)}: ${group[0].reason}\n${listSome(
          group.map(({ path }) => basename(path)),
          isFull,
          '      ',
        )}`,
    ),
    ...ofOwners.map(
      ({ owner, project, paths }) =>
        `  ${plural(paths.length, 'document')} of ${project}, a repository of ${describeOwner(owner)}: which of them are part of it?\n${listSome(
          paths.map(shortPath),
          isFull,
          '      ',
        )}`,
    ),
  ].join('')
}

/** The clean-up that is planned, in the groups the user decides about. */
export const describePlan = (
  {
    certain,
    assumed,
    questions,
    leftAlone,
    revision,
  }: Pick<OrganisePlan, 'certain' | 'assumed' | 'questions' | 'leftAlone' | 'revision'>,
  { scope = '', isFull = false }: DescribePlanOptions = {},
): string => {
  const moveCount = certain.length + assumed.length

  if (moveCount + questions.length + leftAlone.length === 0) {
    return 'Everything is where it belongs.\n'
  }
  const section = (heading: string, text: string): string => (text === '' ? '' : `${heading}\n${text}\n`)
  const applyCommand = `workdesk organise apply${scope} --revision ${revision}`

  return [
    section(`Certain, ${plural(certain.length, 'file')}:`, describeMoves(certain, isFull)),
    section(`Assumed, ${plural(assumed.length, 'file')}:`, describeMoves(assumed, isFull)),
    section('Questions, nothing moves until they are answered:', describeQuestions(questions, isFull)),
    section(
      'Left alone:',
      groupBy(leftAlone, ({ reason }) => reason)
        .map(
          group =>
            `  ${group[0].reason}\n${listSome(
              group.map(({ path }) => shortPath(path)),
              isFull,
              '      ',
            )}`,
        )
        .join(''),
    ),
    moveCount === 0
      ? 'There is nothing to move.\n'
      : `Nothing was moved. This makes a backup and moves the ${plural(moveCount, 'file')} above: ${applyCommand}\n${
          certain.length > 0 && assumed.length > 0 ? `Only the certain ones: ${applyCommand} --certain\n` : ''
        }`,
  ].join('')
}

const describeFailed = (failed: FailedReportEntry[]): string =>
  failed.length === 0
    ? ''
    : `Not moved:\n${failed.map(({ from, copiedFrom, to, reason }) => `  ${shortPath(copiedFrom ?? from)} -> ${shortPath(to)} (${reason})\n`).join('')}`

export const describeApplied = ({
  moved,
  failed,
  corrected = [],
  broken,
  backupDir,
}: AppliedReportInput): string =>
  [
    moved.length === 0 ? 'Nothing was moved.\n' : `Moved ${plural(moved.length, 'file')}.\n`,
    corrected.length === 0 ? '' : `Corrected the paths written in ${plural(corrected.length, 'document')}.\n`,
    describeFailed(failed),
    broken.length === 0 ? '' : `Paths that no longer lead to a file:\n${broken.map(line => `  ${line}\n`).join('')}`,
    backupDir === undefined ? '' : `Backup: ${backupDir}\nTo put everything back: workdesk organise undo\n`,
  ].join('')

export const describeUndone = ({ moved, failed, backupDir }: UndoneReportInput): string =>
  `Put back ${plural(moved.length, 'file')}.\n${describeFailed(failed)}The backup is still there: ${backupDir}\n`
