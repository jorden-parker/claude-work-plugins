import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import type { DocumentData } from '@/lib/api'
import { DocumentPage } from '@/components/document-page'

const plan = (stepsBody: string, done: number): DocumentData => ({
  kind: 'plan',
  project: 'acme-api',
  id: '2026-12-16-090000-move-sign-in',
  path: '/Users/me/Documents/Workdesk/Plans/acme-api/2026-12-16-090000-move-sign-in.md',
  title: 'Move sign-in to the gateway',
  fields: { branch: 'main', commit: 'abc1234', created: '2026-12-16T09:00:00+00:00' },
  kindInfo: { label: 'Plan', pluralLabel: 'Plans', tone: 'violet', titleLabel: 'title', attributesLabel: 'Fields' },
  copyAll: '# Move sign-in to the gateway',
  sections: [
    { name: 'Goal', body: 'One session check.', isUnset: false, isAttribute: false, copyText: 'One session check.' },
    {
      name: 'Steps',
      body: stepsBody,
      isUnset: false,
      isAttribute: false,
      copyText: stepsBody,
      progress: { done, total: 2 },
    },
    { name: 'Risks', body: 'None.', isUnset: true, isAttribute: false },
  ],
})

const respondWith = (status: number, body: unknown) =>
  vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))

afterEach(() => vi.unstubAllGlobals())

test('a checklist shows how much is done, and ticking a box saves it', async () => {
  const saved = plan('- [x] Add the middleware.\n- [x] Remove the old check.', 2)
  const fetchMock = respondWith(200, saved)
  vi.stubGlobal('fetch', fetchMock)
  render(<DocumentPage initialDocument={plan('- [x] Add the middleware.\n- [ ] Remove the old check.', 1)} />)
  const steps = screen.getByRole('region', { name: 'Steps' })

  expect(within(steps).getByText('1 of 2 done')).toBeInTheDocument()

  await userEvent.click(within(steps).getByRole('checkbox', { name: 'Remove the old check.' }))

  expect(fetchMock).toHaveBeenCalledWith(
    '/api/doc/plan/acme-api/2026-12-16-090000-move-sign-in/sections/1/tasks/1',
    expect.objectContaining({ method: 'PUT', body: JSON.stringify({ isDone: true }) }),
  )
  expect(await within(steps).findByText('All done')).toBeInTheDocument()
  expect(within(steps).getByRole('checkbox', { name: 'Remove the old check.' })).toBeChecked()
})

test('a tick that could not be saved is undone, and the page says why', async () => {
  vi.stubGlobal('fetch', respondWith(403, { error: 'Boxes can be ticked only from the Workdesk page.' }))
  render(<DocumentPage initialDocument={plan('- [ ] Add the middleware.\n- [ ] Remove the old check.', 0)} />)

  await userEvent.click(screen.getByRole('checkbox', { name: 'Add the middleware.' }))

  expect(await screen.findByText('Boxes can be ticked only from the Workdesk page.')).toBeInTheDocument()
  expect(screen.getByRole('checkbox', { name: 'Add the middleware.' })).not.toBeChecked()
})

test('every section that is set has a copy button, and one that is not set has none', () => {
  render(<DocumentPage initialDocument={plan('- [ ] Add the middleware.\n- [ ] Remove the old check.', 0)} />)

  expect(screen.getByRole('button', { name: 'Copy Goal' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Copy all sections as markdown' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Copy file path' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Copy Risks' })).toBeNull()
})

test('a saved document that a section names is a link to its page', () => {
  const handoff = plan('- [ ] Continue #plan:2026-12-21-090000-gateway at its first unticked step.', 0)
  const planPage = '/doc?kind=plan&project=acme-api&id=2026-12-21-090000-gateway'
  const sections = handoff.sections.map(section =>
    section.name === 'Steps' ? { ...section, links: { '#plan:2026-12-21-090000-gateway': planPage } } : section,
  )

  render(<DocumentPage initialDocument={{ ...handoff, sections }} />)

  expect(screen.getByRole('link', { name: '#plan:2026-12-21-090000-gateway' })).toHaveAttribute('href', planPage)
})

test('a page links the earlier versions it replaces, and the newer one that replaces it', () => {
  const current = plan('- [ ] Add the middleware.\n- [ ] Remove the old check.', 0)
  const earlierVersions = [
    { id: '2026-12-15-140500-move-sign-in', title: 'Move sign-in, second try' },
    { id: '2026-12-14-093000-move-sign-in', title: 'Move sign-in, first try' },
  ]

  const { unmount } = render(<DocumentPage initialDocument={{ ...current, earlierVersions }} />)
  const earlier = screen.getAllByRole('link', { name: /Move sign-in, (first|second) try/ })

  expect(earlier.map(link => link.getAttribute('href'))).toEqual([
    '/doc?kind=plan&project=acme-api&id=2026-12-15-140500-move-sign-in',
    '/doc?kind=plan&project=acme-api&id=2026-12-14-093000-move-sign-in',
  ])
  expect(earlier[0]).toHaveTextContent('2026-12-15 14:05')
  expect(screen.queryByText(/replaces this one/)).toBeNull()

  unmount()
  render(
    <DocumentPage
      initialDocument={{ ...current, replacedBy: { id: '2026-12-17-110000-move-sign-in', title: 'Move sign-in, done' } }}
    />,
  )

  expect(screen.getByText(/A newer plan replaces this one/)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /Move sign-in, done/ })).toHaveAttribute(
    'href',
    '/doc?kind=plan&project=acme-api&id=2026-12-17-110000-move-sign-in',
  )
  expect(screen.queryByText('Earlier versions')).toBeNull()
})
