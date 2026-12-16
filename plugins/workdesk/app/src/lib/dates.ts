const DOCUMENT_ID_PATTERN = /^(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})\d{2}/

export const describeSavedAt = (documentId: string) => {
  const [, day, hour, minute] = DOCUMENT_ID_PATTERN.exec(documentId) ?? []

  return day === undefined ? { day: undefined, time: '' } : { day, time: `${hour}:${minute}` }
}

const dayOf = (moment: Date) =>
  [moment.getFullYear(), moment.getMonth() + 1, moment.getDate()].map(part => String(part).padStart(2, '0')).join('-')

export const describeDay = (day: string | undefined, now: Date) => {
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)

  if (day === undefined) {
    return 'No date'
  }
  if (day === dayOf(now)) {
    return 'Today'
  }
  if (day === dayOf(yesterday)) {
    return 'Yesterday'
  }

  return new Date(`${day}T00:00:00`).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}
