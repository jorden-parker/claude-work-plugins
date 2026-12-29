import { documentAddress } from '@/lib/addresses'
import type { DocumentSummary } from '@/lib/api'

const UP_NEXT_LIMIT = 5
export const PINNED_STORAGE_KEY = 'workdesk-pinned-doc'

export const readPinnedAddress = () => {
  if (typeof window === 'undefined') {
    return undefined
  }
  try {
    return window.localStorage.getItem(PINNED_STORAGE_KEY) ?? undefined
  } catch {
    return undefined
  }
}

export const writePinnedAddress = (address: string | undefined) => {
  if (typeof window === 'undefined') {
    return
  }
  try {
    if (address === undefined) {
      window.localStorage.removeItem(PINNED_STORAGE_KEY)
    } else {
      window.localStorage.setItem(PINNED_STORAGE_KEY, address)
    }
  } catch {
    // Storage unavailable (private mode or quota exceeded).
  }
}

export type UpNextEntry = {
  document: DocumentSummary
  pairedDocument?: DocumentSummary
  sortKey: string
}

const summaryKey = ({ kind, project, id }: Pick<DocumentSummary, 'kind' | 'project' | 'id'>) => `${kind}/${project}/${id}`

export const isUpNextCandidate = (document: DocumentSummary) =>
  !document.isArchived &&
  document.kind !== 'parking-lot' &&
  document.progress !== undefined &&
  document.progress.done < document.progress.total

export const buildUpNextEntries = (visible: DocumentSummary[], pinnedAddress: string | undefined): UpNextEntry[] => {
  const candidates = visible.filter(isUpNextCandidate)
  const bySummaryKey = new Map(candidates.map(doc => [summaryKey(doc), doc]))
  const pairedHandoffsByPlan = new Map<string, DocumentSummary[]>()
  const absorbedHandoffs = new Set<string>()

  for (const doc of candidates) {
    if (doc.kind === 'handoff' && doc.linkedPlanAddress !== undefined && bySummaryKey.has(doc.linkedPlanAddress)) {
      const existing = pairedHandoffsByPlan.get(doc.linkedPlanAddress) ?? []
      existing.push(doc)
      pairedHandoffsByPlan.set(doc.linkedPlanAddress, existing)
      absorbedHandoffs.add(summaryKey(doc))
    }
  }

  const sortValueOf = (doc: DocumentSummary) => doc.updatedAt ?? doc.id
  const entries: UpNextEntry[] = []

  for (const doc of candidates) {
    const key = summaryKey(doc)

    if (absorbedHandoffs.has(key)) {
      const plan = doc.linkedPlanAddress === undefined ? undefined : bySummaryKey.get(doc.linkedPlanAddress)

      if (
        pinnedAddress !== undefined &&
        documentAddress(doc) === pinnedAddress &&
        plan !== undefined &&
        documentAddress(plan) !== pinnedAddress
      ) {
        const sortKey = sortValueOf(doc) >= sortValueOf(plan) ? sortValueOf(doc) : sortValueOf(plan)
        entries.push({ document: doc, pairedDocument: plan, sortKey })
      }
      continue
    }

    const linkedHandoffs = pairedHandoffsByPlan.get(key)
    if (linkedHandoffs !== undefined && linkedHandoffs.length > 0) {
      const pinnedHandoff = linkedHandoffs.find(
        handoff => pinnedAddress !== undefined && documentAddress(handoff) === pinnedAddress,
      )
      if (pinnedHandoff !== undefined && documentAddress(doc) !== pinnedAddress) {
        continue
      }
      const primaryHandoff = [...linkedHandoffs].sort((a, b) => sortValueOf(b).localeCompare(sortValueOf(a)))[0]
      const sortKey =
        sortValueOf(doc) >= sortValueOf(primaryHandoff) ? sortValueOf(doc) : sortValueOf(primaryHandoff)
      entries.push({ document: doc, pairedDocument: primaryHandoff, sortKey })
    } else {
      entries.push({ document: doc, sortKey: sortValueOf(doc) })
    }
  }

  entries.sort((a, b) => b.sortKey.localeCompare(a.sortKey))

  if (pinnedAddress !== undefined) {
    const pinnedIndex = entries.findIndex(entry => documentAddress(entry.document) === pinnedAddress)
    if (pinnedIndex > 0) {
      const [pinnedEntry] = entries.splice(pinnedIndex, 1)
      entries.unshift(pinnedEntry)
    }
  }

  return entries.slice(0, UP_NEXT_LIMIT)
}
