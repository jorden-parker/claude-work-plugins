import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { recordChanges } from './changes.mjs'
import {
  NOTHING_TO_RECORD,
  SECTION_LINE_PATTERN,
  describeMoment,
  invalidateDocumentCache,
  readDocument,
  storeLayout,
  tasksOf,
  workdeskRootDir,
  writeFileAtomic,
} from './documents.mjs'
import { PERSONAL_FOLDER_NAME } from './places.mjs'
import type { Layout, TaskItem } from './types.mjs'

const PARKING_LOT_PROJECT = 'Workdesk'
const PARKING_LOT_ID = 'parking-lot'
const PARKING_LOT_SECTION = 'Items'
const MAX_PARK_TEXT_LENGTH = 500
const SAFE_PROJECT_PATTERN = /^[A-Za-z0-9._ -]{1,100}$/

const PARKING_LOT_LAYOUT: Layout = {
  kind: 'parking-lot',
  label: 'Parking lot',
  pluralLabel: 'Parking Lot',
  tone: 'amber',
  isPersonal: true,
  filedUnder: PARKING_LOT_PROJECT,
  titleGuidance: '<Parking Lot>',
  sections: [
    {
      name: PARKING_LOT_SECTION,
      guidance: '<Checklist of parked thoughts.>',
      isChecklist: true,
    },
  ],
}

export interface ParkThoughtOptions {
  project?: string | null
}

export interface ParkThoughtResult {
  kind: string
  project: string
  id: string
  path: string
  item: string
}

export interface ListParkedOptions {
  includeDone?: boolean
}

export const parkingLotPath = (): string =>
  readDocument(PARKING_LOT_LAYOUT.kind, PARKING_LOT_PROJECT, PARKING_LOT_ID)?.path ??
  join(workdeskRootDir(), PERSONAL_FOLDER_NAME, PARKING_LOT_LAYOUT.pluralLabel, `${PARKING_LOT_ID}.md`)

const formatTimestamp = (moment: Date): string => {
  const twoDigits = (value: number): string => String(value).padStart(2, '0')
  const date = [moment.getFullYear(), twoDigits(moment.getMonth() + 1), twoDigits(moment.getDate())].join('-')
  const time = [twoDigits(moment.getHours()), twoDigits(moment.getMinutes())].join(':')

  return `${date} ${time}`
}

const buildNewDocument = (moment: Date, itemLine: string): string => {
  const { createdAt } = describeMoment(moment)

  return [
    '---',
    'title: "Parking Lot"',
    `project: ${PARKING_LOT_PROJECT}`,
    'branch: none',
    'commit: none',
    `created: ${createdAt}`,
    '---',
    '',
    '# Parking Lot',
    '',
    `## ${PARKING_LOT_SECTION}`,
    '',
    itemLine,
    '',
  ].join('\n')
}

const appendToExistingDocument = (fileText: string, itemLine: string): string => {
  const normalized = fileText.replace(/\r/g, '')
  const lines = normalized.split('\n')
  const sectionStart = lines.findIndex(line => SECTION_LINE_PATTERN.exec(line)?.[1].trim() === PARKING_LOT_SECTION)

  if (sectionStart === -1) {
    const trimmedEnd = normalized.trimEnd()

    return `${trimmedEnd}\n\n## ${PARKING_LOT_SECTION}\n\n${itemLine}\n`
  }

  const nextSection = lines.findIndex((line, index) => index > sectionStart && SECTION_LINE_PATTERN.test(line))
  const sectionEnd = nextSection === -1 ? lines.length : nextSection
  const sectionLines = lines.slice(sectionStart + 1, sectionEnd)
  const nonBlank = sectionLines.filter(line => line.trim() !== '')

  if (nonBlank.length === 1 && nonBlank[0].trim() === NOTHING_TO_RECORD) {
    const updated = [
      ...lines.slice(0, sectionStart + 1),
      '',
      itemLine,
      ...(nextSection === -1 ? [''] : ['', ...lines.slice(sectionEnd)]),
    ]

    return `${updated.join('\n').trimEnd()}\n`
  }

  let insertAt = sectionEnd

  while (insertAt > sectionStart + 1 && lines[insertAt - 1].trim() === '') {
    insertAt -= 1
  }

  const updated = [
    ...lines.slice(0, insertAt),
    ...(insertAt === sectionStart + 1 ? [''] : []),
    itemLine,
    ...lines.slice(insertAt),
  ]

  return `${updated.join('\n').trimEnd()}\n`
}

export const parkThought = (text: string, { project }: ParkThoughtOptions = {}): ParkThoughtResult => {
  const cleanText = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : ''

  if (cleanText === '' || cleanText.length > MAX_PARK_TEXT_LENGTH) {
    throw new Error(`Thought must be 1 to ${MAX_PARK_TEXT_LENGTH} characters.`)
  }

  let cleanProject = ''

  if (project !== undefined && project !== null && project !== '') {
    if (typeof project !== 'string') {
      throw new Error('Invalid project name.')
    }
    cleanProject = project.replace(/\s+/g, ' ').trim()
    if (!SAFE_PROJECT_PATTERN.test(cleanProject) || cleanProject === '.' || cleanProject === '..') {
      throw new Error('Invalid project name.')
    }
  }

  const now = new Date()
  const item = `${formatTimestamp(now)} ${cleanText}${cleanProject === '' ? '' : ` (${cleanProject})`}`
  const itemLine = `- [ ] ${item}`
  const filePath = parkingLotPath()

  storeLayout(PARKING_LOT_LAYOUT)
  mkdirSync(dirname(filePath), { recursive: true })

  if (existsSync(filePath)) {
    const existing = readDocument(PARKING_LOT_LAYOUT.kind, PARKING_LOT_PROJECT, PARKING_LOT_ID)

    if (existing !== undefined) {
      recordChanges(existing)
    }

    const updatedText = appendToExistingDocument(readFileSync(filePath, 'utf8'), itemLine)
    writeFileAtomic(filePath, updatedText)
  } else {
    writeFileAtomic(filePath, buildNewDocument(now, itemLine))
  }

  invalidateDocumentCache(filePath)

  const saved = readDocument(PARKING_LOT_LAYOUT.kind, PARKING_LOT_PROJECT, PARKING_LOT_ID)

  if (saved !== undefined) {
    recordChanges(saved)
  }

  return {
    kind: PARKING_LOT_LAYOUT.kind,
    project: PARKING_LOT_PROJECT,
    id: PARKING_LOT_ID,
    path: filePath,
    item,
  }
}

export const listParked = ({ includeDone = false }: ListParkedOptions = {}): TaskItem[] => {
  const filePath = parkingLotPath()

  if (!existsSync(filePath)) {
    return []
  }

  const document = readDocument(PARKING_LOT_LAYOUT.kind, PARKING_LOT_PROJECT, PARKING_LOT_ID)
  const itemsSection = document?.sections.find(section => section.name === PARKING_LOT_SECTION)

  if (itemsSection === undefined || itemsSection.body === NOTHING_TO_RECORD) {
    return []
  }

  const items = tasksOf(itemsSection.body)

  return includeDone ? items : items.filter(item => !item.isDone)
}
