import { render } from '@testing-library/react'

import { PaperPal } from '@/components/paper-pal'
import type { Progress } from '@/lib/api'
import { moodOf } from '@/lib/paper-pal'

const drawnPal = (seed: string, progress?: Progress) => {
  const { container } = render(<PaperPal seed={seed} tone="amber" mood={moodOf({ progress })} />)

  return container.querySelector('svg')!
}

const normalizeIds = (markup: string) => markup.replaceAll(/id="[^"]+"/g, 'id="ID"').replaceAll(/url\(#[^)]+\)/g, 'url(#ID)')

test.each([
  ['a document without a checklist is calm', {}, 'calm'],
  ['an empty checklist is no checklist', { progress: { done: 0, total: 0 } }, 'calm'],
  ['nothing ticked yet', { progress: { done: 0, total: 3 } }, 'waiting'],
  ['some items ticked', { progress: { done: 1, total: 3 } }, 'busy'],
  ['every item ticked', { progress: { done: 3, total: 3 } }, 'proud'],
  ['an archived document sleeps, also when it is finished', { progress: { done: 3, total: 3 }, isArchived: true }, 'asleep'],
])('the mood follows the document: %s', (_what, document, mood) => {
  expect(moodOf(document)).toBe(mood)
})

test('a document always gets the same pal, and other documents get other ones', () => {
  const seeds = Array.from({ length: 12 }, (_, position) => `/doc?kind=plan&project=web&id=2026-12-${position + 10}-090000-work`)
  const drawings = seeds.map(seed => normalizeIds(drawnPal(seed).innerHTML))

  expect(normalizeIds(drawnPal(seeds[0]).innerHTML)).toBe(drawings[0])
  expect(new Set(drawings).size).toBeGreaterThan(5)
})

test('multiple pals with the same seed never share duplicate SVG gradient IDs', () => {
  const { container } = render(
    <div>
      <PaperPal seed="same-doc" tone="amber" />
      <PaperPal seed="same-doc" tone="amber" />
    </div>,
  )
  const ids = [...container.querySelectorAll('[id]')].map(node => node.id)

  expect(ids.length).toBeGreaterThanOrEqual(2)
  expect(new Set(ids).size).toBe(ids.length)
})

test('only a pal whose document is finished wears a party hat', () => {
  expect(drawnPal('a', { done: 2, total: 2 }).querySelector('[data-part="hat"]')).not.toBeNull()
  expect(drawnPal('a', { done: 1, total: 2 }).querySelector('[data-part="hat"]')).toBeNull()
})

test('a pal is decoration, so a screen reader passes over it', () => {
  expect(drawnPal('a')).toHaveAttribute('aria-hidden', 'true')
})
