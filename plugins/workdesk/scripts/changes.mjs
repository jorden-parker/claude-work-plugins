import { mkdirSync, readFileSync, renameSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { describeMoment, tasksOf, withoutTaskMarks, withoutTaskNumber, workdeskRootDir } from './documents.mjs'

const LOG_FOLDER_NAME = '.changes'
const EMPHASIS_MARKS_PATTERN = /\*\*|`/g

const logFileOf = ({ kind, project, id }) => join(workdeskRootDir(), LOG_FOLDER_NAME, kind, project, `${id}.json`)

const readLog = logFile => {
  try {
    const { seen, entries } = JSON.parse(readFileSync(logFile, 'utf8'))

    return Array.isArray(seen?.sections) && Array.isArray(entries) ? { seen, entries } : undefined
  } catch {
    return undefined
  }
}

const writeLog = (logFile, log) => {
  const unfinishedFile = `${logFile}.${process.pid}`

  try {
    mkdirSync(dirname(logFile), { recursive: true })
    writeFileSync(unfinishedFile, JSON.stringify(log))
    renameSync(unfinishedFile, logFile)
  } catch {
    return
  }
}

export const moveChanges = ({ kind, id, oldProject, project }) => {
  const oldLogFile = logFileOf({ kind, id, project: oldProject })
  const logFile = logFileOf({ kind, id, project })

  try {
    mkdirSync(dirname(logFile), { recursive: true })
    renameSync(oldLogFile, logFile)
    rmdirSync(dirname(oldLogFile))
  } catch {
    return
  }
}

// A name that is taken out of a document must not live on in what the log says about it.
export const rewriteChanges = (document, rewrite) => {
  const logFile = logFileOf(document)
  const log = readLog(logFile)

  if (log === undefined) {
    return
  }

  writeLog(logFile, {
    seen: { ...log.seen, title: rewrite(log.seen.title) },
    entries: log.entries.map(entry => ({ ...entry, changes: entry.changes.map(rewrite) })),
  })
}

const marksByTask = body => {
  const marks = new Map()

  for (const { text, isDone } of tasksOf(body)) {
    const key = withoutTaskNumber(text)
    marks.set(key, [...(marks.get(key) ?? []), { text, isDone }])
  }

  return marks
}

const describeTicks = (bodyBefore, bodyNow) => {
  const marksBefore = marksByTask(bodyBefore)

  return [...marksByTask(bodyNow)].flatMap(([key, marks]) =>
    marks.flatMap(({ text, isDone }, position) => {
      const wasDone = marksBefore.get(key)?.[position]?.isDone

      return wasDone === undefined || wasDone === isDone
        ? []
        : [`${isDone ? 'Ticked' : 'Unticked'}: ${text.replace(EMPHASIS_MARKS_PATTERN, '')}`]
    }),
  )
}

const describeSectionChanges = (sectionsBefore, sectionsNow) => {
  const bodiesBefore = new Map(sectionsBefore.map(({ name, body }) => [name, body]))
  const namesNow = new Set(sectionsNow.map(({ name }) => name))

  return [
    ...sectionsBefore.filter(({ name }) => !namesNow.has(name)).map(({ name }) => `Removed ${name}`),
    ...sectionsNow.flatMap(({ name, body }) => {
      const bodyBefore = bodiesBefore.get(name)

      if (bodyBefore === undefined) {
        return [`Added ${name}`]
      }

      return [
        ...(withoutTaskMarks(bodyBefore) === withoutTaskMarks(body) ? [] : [`Edited ${name}`]),
        ...describeTicks(bodyBefore, body),
      ]
    }),
  ]
}

const describeChanges = (before, now) => [
  ...(before.title === now.title ? [] : [`Renamed from: ${before.title}`]),
  ...(before.isArchived === now.isArchived ? [] : [now.isArchived ? 'Archived' : 'Restored']),
  ...describeSectionChanges(before.sections, now.sections),
]

const lastEditedAt = path => describeMoment(statSync(path).mtime).createdAt

export const readChanges = document => readLog(logFileOf(document))?.entries ?? []

export const recordChanges = document => {
  const { path, title, isArchived, sections, fields } = document
  const logFile = logFileOf(document)
  const log = readLog(logFile)
  const seen = { title, isArchived, sections: sections.map(({ name, body }) => ({ name, body })) }
  const changes = log === undefined ? ['Saved'] : describeChanges(log.seen, seen)

  if (changes.length === 0) {
    return log.entries
  }

  const at = log === undefined && fields.created !== undefined ? fields.created : lastEditedAt(path)
  const entries = [...(log?.entries ?? []), { at, changes }]
  writeLog(logFile, { seen, entries })

  return entries
}
