import { mkdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import { workdeskRootDir, writeFileAtomic } from './documents.mjs'

// What the user said about files that Workdesk could not place itself, so that no question comes twice.
const ANSWERS_FILE_NAME = '.organise.json'

export interface FileAnswer {
  place: string
  kind?: string
  isRaw?: boolean
}

export interface Answers {
  files: Record<string, FileAnswer>
  asked: string[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const answersFile = (): string => join(workdeskRootDir(), ANSWERS_FILE_NAME)

export const isInStore = (path: string): boolean => path.startsWith(`${workdeskRootDir()}/`)
export const inStore = (path: string): string => (isInStore(path) ? relative(workdeskRootDir(), path) : path)

export const readAnswers = (): Answers => {
  try {
    const parsed: unknown = JSON.parse(readFileSync(answersFile(), 'utf8'))

    if (!isRecord(parsed)) {
      return { files: {}, asked: [] }
    }

    return {
      files: isRecord(parsed.files) ? (parsed.files as Record<string, FileAnswer>) : {},
      asked: Array.isArray(parsed.asked) ? (parsed.asked as string[]) : [],
    }
  } catch {
    return { files: {}, asked: [] }
  }
}

export const writeAnswers = (answers: Answers): void => {
  mkdirSync(workdeskRootDir(), { recursive: true })
  writeFileAtomic(answersFile(), `${JSON.stringify(answers, null, 2)}\n`)
}

export const answerFor = ({ files }: Pick<Answers, 'files'>, path: string): FileAnswer | undefined => {
  const key = inStore(path)

  return Object.hasOwn(files, key) ? files[key] : undefined
}

export const isRawAnswer = (answer: FileAnswer | undefined): boolean =>
  answer !== undefined && (answer.place === 'raw' || answer.isRaw === true)
