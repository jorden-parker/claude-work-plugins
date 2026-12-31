import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { useDocRun, useDocument, type DocumentData, type RunSummary } from '@/lib/api'
import type { DocumentIdentity } from '@/lib/addresses'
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

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('a checklist shows how much is done, and ticking a box saves it', async () => {
  const initial = { ...plan('- [x] Add the middleware.\n- [ ] Remove the old check.', 1), revision: 'rev-1' }
  const saved = { ...plan('- [x] Add the middleware.\n- [x] Remove the old check.', 2), revision: 'rev-2' }
  const fetchMock = respondWith(200, saved)
  vi.stubGlobal('fetch', fetchMock)
  render(<DocumentPage initialDocument={initial} />)
  const steps = screen.getByRole('region', { name: 'Steps' })

  expect(within(steps).getByText('1 of 2 done')).toBeInTheDocument()

  await userEvent.click(within(steps).getByRole('checkbox', { name: 'Remove the old check.' }))

  expect(fetchMock).toHaveBeenCalledWith(
    '/api/doc/plan/acme-api/2026-12-16-090000-move-sign-in/sections/1/tasks/1',
    expect.objectContaining({ method: 'PUT', body: JSON.stringify({ isDone: true, revision: 'rev-1' }) }),
  )
  expect(await within(steps).findByText('All done')).toBeInTheDocument()
  expect(within(steps).getByRole('checkbox', { name: 'Remove the old check.' })).toBeChecked()
})

test('a 409 conflict reverts the checkbox, does not retry, reloads the document, and shows the conflict alert', async () => {
  const id = '2026-12-16-090000-conflict-check'
  const docAddress = `/api/doc/plan/acme-api/${id}`
  const initial = {
    ...plan('- [ ] First task\n- [ ] Second task', 0),
    id,
    revision: 'rev-1',
  }
  const reloaded = {
    ...plan('- [ ] First task\n- [x] Second task', 1),
    id,
    revision: 'rev-2',
  }

  let getCount = 0
  const putCalls: Array<{ address: string; body?: string }> = []
  const fetchMock = vi.fn(async (address: string, options?: RequestInit) => {
    if (options?.method === 'PUT') {
      putCalls.push({ address, body: typeof options.body === 'string' ? options.body : undefined })
      return new Response(JSON.stringify({ error: 'The file changed on disk.' }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    getCount += 1
    return new Response(JSON.stringify(getCount === 1 ? initial : reloaded), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  })
  vi.stubGlobal('fetch', fetchMock)

  const LiveDocument = ({ identity }: { identity: DocumentIdentity }) => {
    const { data } = useDocument(identity)
    return data === undefined ? null : <DocumentPage initialDocument={data} />
  }

  render(<LiveDocument identity={{ kind: 'plan', project: 'acme-api', id }} />)

  const firstBox = await screen.findByRole('checkbox', { name: 'First task' })
  expect(screen.getByRole('checkbox', { name: 'Second task' })).not.toBeChecked()

  await userEvent.click(firstBox)

  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('Document changed since you opened it')
  expect(alert).toHaveTextContent('The file changed on disk.')
  expect(putCalls).toEqual([
    {
      address: `${docAddress}/sections/1/tasks/0`,
      body: JSON.stringify({ isDone: true, revision: 'rev-1' }),
    },
  ])
  await waitFor(() => expect(getCount).toBe(2))
  await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Second task' })).toBeChecked())
  expect(screen.getByRole('checkbox', { name: 'First task' })).not.toBeChecked()
  expect(putCalls).toHaveLength(1)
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

test('unset body sections are collapsed into a single quiet line', () => {
  const doc = plan('- [ ] Add the middleware.', 0)
  doc.sections.push({ name: 'Alternatives', body: 'None.', isUnset: true, isAttribute: false })

  render(<DocumentPage initialDocument={doc} />)

  expect(screen.getByText('Nothing recorded: Risks · Alternatives')).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Risks' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Copy Alternatives' })).toBeNull()
})

test('rail shows On this page outline with progress and attention indicators', () => {
  const doc = plan('- [x] Add the middleware.\n- [ ] Remove the old check.', 1)
  doc.sections = [
    { ...doc.sections[0], emphasis: 'lead' },
    doc.sections[1],
    { name: 'Blockers', body: 'Waiting on key rotation.', isUnset: false, isAttribute: false, emphasis: 'attention' },
  ]

  render(<DocumentPage initialDocument={doc} />)

  const outline = screen.getByRole('navigation', { name: 'On this page' })
  expect(within(outline).getByRole('link', { name: 'Goal' })).toHaveAttribute('href', '#section-1')
  expect(within(outline).getByRole('link', { name: /Steps/ })).toHaveTextContent('1/2')
  expect(within(outline).getByRole('link', { name: 'Blockers' })).toHaveAttribute('href', '#section-3')
})

test('a document in the wrong folder says so and names the command that moves it', () => {
  const { rerender } = render(<DocumentPage initialDocument={plan('Nothing.', 0)} />)
  expect(screen.queryByText('/workdesk:organise')).toBeNull()

  rerender(<DocumentPage initialDocument={{ ...plan('Nothing.', 0), isMisplaced: true }} />)
  expect(screen.getByText('/workdesk:organise')).toBeInTheDocument()
})

test('rail names the epic a document is part of, and keeps what belongs to it apart from what names it', () => {
  const linked = (id: string, title: string) => ({ kind: 'epic', label: 'Epic', project: 'Workdesk', id, title })
  const doc = plan('Nothing.', 0)
  doc.belongsTo = linked('2026-12-01-090000-checkout', 'Faster Checkout')
  doc.backlinks = [{ ...linked('2026-12-02-090000-a', 'A part'), isPart: true }, linked('2026-12-03-090000-b', 'A mention')]

  render(<DocumentPage initialDocument={doc} />)

  const listUnder = (name: string) => within(screen.getByRole('heading', { name }).parentElement!)
  expect(listUnder('Part of').getByRole('link', { name: /Faster Checkout/ })).toBeInTheDocument()
  expect(listUnder('Belonging to it').getAllByRole('link')).toHaveLength(1)
  expect(listUnder('Referenced by').getByRole('link', { name: /A mention/ })).toBeInTheDocument()
})

test('rail shows outgoing linked documents and incoming backlinks', () => {
  const doc = plan('Continue #plan:2026-12-21-090000-gateway.', 0)
  doc.sections[0].linkDetails = {
    '#plan:2026-12-21-090000-gateway': {
      href: '/doc?kind=plan&project=acme-api&id=2026-12-21-090000-gateway',
      kind: 'plan',
      label: 'Plan',
      tone: 'violet',
      title: 'Gateway plan',
    },
  }
  doc.backlinks = [
    {
      kind: 'handoff',
      label: 'Handoff',
      tone: 'amber',
      project: 'acme-api',
      id: '2026-12-18-100000-session',
      title: 'Friday handoff',
    },
  ]

  render(<DocumentPage initialDocument={doc} />)

  expect(screen.getByRole('heading', { name: 'Links to' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /Gateway plan.*Plan/ })).toHaveAttribute(
    'href',
    '/doc?kind=plan&project=acme-api&id=2026-12-21-090000-gateway',
  )
  expect(screen.getByRole('heading', { name: 'Referenced by' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /Friday handoff.*Handoff/ })).toHaveAttribute(
    'href',
    '/doc?kind=handoff&project=acme-api&id=2026-12-18-100000-session',
  )
})

test('checklist section can hide and show completed items while preserving task numbers', async () => {
  const saved = plan('- [x] Add the middleware.\n- [x] Remove the old check.', 2)
  const fetchMock = respondWith(200, saved)
  vi.stubGlobal('fetch', fetchMock)

  render(<DocumentPage initialDocument={plan('- [x] Add the middleware.\n- [ ] Remove the old check.', 1)} />)
  const steps = screen.getByRole('region', { name: 'Steps' })

  await userEvent.click(within(steps).getByRole('button', { name: 'Hide done' }))
  expect(within(steps).queryByText('Add the middleware.')).toBeNull()
  expect(within(steps).getByRole('button', { name: 'Show done (1)' })).toBeInTheDocument()

  await userEvent.click(within(steps).getByRole('checkbox', { name: 'Remove the old check.' }))
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/doc/plan/acme-api/2026-12-16-090000-move-sign-in/sections/1/tasks/1',
    expect.objectContaining({ method: 'PUT', body: JSON.stringify({ isDone: true }) }),
  )
})

test('reference sections start collapsed and can be expanded and collapsed again', async () => {
  const doc = plan('- [ ] Add the middleware.', 0)
  doc.sections.push({
    name: 'Transcript',
    body: 'Detailed logs here.',
    isUnset: false,
    isAttribute: false,
    emphasis: 'reference',
  })

  render(<DocumentPage initialDocument={doc} />)
  const transcript = screen.getByRole('region', { name: 'Transcript' })

  expect(within(transcript).queryByText('Detailed logs here.')).toBeNull()
  await userEvent.click(within(transcript).getByRole('button', { name: 'Show' }))
  expect(within(transcript).getByText('Detailed logs here.')).toBeInTheDocument()

  await userEvent.click(within(transcript).getByRole('button', { name: 'Hide' }))
  expect(within(transcript).queryByText('Detailed logs here.')).toBeNull()
})

test('unset attributes are tucked under Not set in the attributes card', () => {
  const doc = plan('- [ ] Add the middleware.', 0)
  doc.sections.push(
    { name: 'Team', body: 'Platform', isUnset: false, isAttribute: true, copyText: 'Platform' },
    { name: 'Priority', body: 'None.', isUnset: true, isAttribute: true },
    { name: 'Assignee', body: 'None.', isUnset: true, isAttribute: true },
  )

  render(<DocumentPage initialDocument={doc} />)
  const aside = screen.getByRole('complementary', { name: 'Fields' })

  expect(within(aside).getByRole('heading', { name: 'Team' })).toBeInTheDocument()
  expect(within(aside).getByRole('button', { name: 'Copy Team' })).toBeInTheDocument()
  expect(within(aside).getByText('Not set: Priority, Assignee')).toBeInTheDocument()
  expect(within(aside).queryByRole('heading', { name: 'Priority' })).toBeNull()
})

test('no section name or linked title in the rail is cut short', () => {
  const doc = plan('- [ ] Add the middleware.', 0)
  doc.backlinks = [
    { kind: 'handoff', label: 'Handoff', project: 'acme-api', id: '2026-12-18-100000-session', title: 'Friday handoff' },
  ]

  render(<DocumentPage initialDocument={doc} />)
  const rail = screen.getByRole('complementary', { name: 'Document details' })

  expect(within(rail).getByText('Friday handoff')).toBeInTheDocument()
  expect(rail.querySelectorAll('.truncate')).toHaveLength(0)
})

test('a document is archived with one button, and the same button restores it', async () => {
  const active = plan('- [ ] Add the middleware.', 0)
  const archived = { ...active, isArchived: true }
  const fetchMock = vi.fn(async (_address: string, options?: RequestInit) =>
    new Response(JSON.stringify(options?.body === JSON.stringify({ isArchived: true }) ? archived : active), { status: 200 }),
  )
  vi.stubGlobal('fetch', fetchMock)
  render(<DocumentPage initialDocument={active} />)

  expect(screen.queryByText(/This plan is archived/)).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Archive' }))

  expect(fetchMock).toHaveBeenCalledWith(
    '/api/doc/plan/acme-api/2026-12-16-090000-move-sign-in/archived',
    expect.objectContaining({ method: 'PUT', body: JSON.stringify({ isArchived: true }) }),
  )
  expect(await screen.findByText(/This plan is archived/)).toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: 'Restore' }))
  expect(await screen.findByRole('button', { name: 'Archive' })).toBeInTheDocument()
  expect(screen.queryByText(/This plan is archived/)).toBeNull()
})

test('a document that could not be archived stays as it was, and the page says why', async () => {
  vi.stubGlobal('fetch', respondWith(500, { error: 'The disk is full.' }))
  render(<DocumentPage initialDocument={plan('- [ ] Add the middleware.', 0)} />)

  await userEvent.click(screen.getByRole('button', { name: 'Archive' }))

  expect(await screen.findByText('The disk is full.')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Archive' })).toBeInTheDocument()
})

test('the change log lists what changed and when, newest first', () => {
  const doc = plan('- [x] Add the middleware.', 1)
  doc.changeLog = [
    { at: '2026-12-16T09:00:00+0000', changes: ['Saved'] },
    { at: '2026-12-17T14:05:09+0000', changes: ['Ticked: Add the middleware.', 'Edited Goal'] },
  ]

  render(<DocumentPage initialDocument={doc} />)
  const entries = within(screen.getByRole('list', { name: 'Change log' })).getAllByRole('listitem')

  expect(entries).toHaveLength(2)
  expect(entries[0]).toHaveTextContent('2026-12-17 14:05')
  expect(entries[0]).toHaveTextContent('Ticked: Add the middleware.')
  expect(entries[0]).toHaveTextContent('Edited Goal')
  expect(entries[1]).toHaveTextContent('2026-12-16 09:00')
  expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull()
})

test('a long change log shows its newest five entries until all are asked for', async () => {
  const doc = plan('- [ ] Add the middleware.', 0)
  doc.changeLog = Array.from({ length: 7 }, (_, day) => ({ at: `2026-12-1${day}T09:00:00+0000`, changes: [`Edited part ${day}`] }))

  render(<DocumentPage initialDocument={doc} />)
  const log = screen.getByRole('list', { name: 'Change log' })

  expect(within(log).getAllByRole('listitem')).toHaveLength(5)
  expect(within(log).queryByText('Edited part 1')).toBeNull()

  await userEvent.click(screen.getByRole('button', { name: 'Show all 7' }))
  expect(within(log).getAllByRole('listitem')).toHaveLength(7)
})

const confettiIn = (container: HTMLElement) => container.querySelector('[data-part="confetti"]')

test('ticking the last item throws paper confetti once the tick is saved', async () => {
  vi.stubGlobal('fetch', respondWith(200, plan('- [x] Add the middleware.\n- [x] Remove the old check.', 2)))
  const { container } = render(<DocumentPage initialDocument={plan('- [x] Add the middleware.\n- [ ] Remove the old check.', 1)} />)

  expect(confettiIn(container)).toBeNull()
  await userEvent.click(screen.getByRole('checkbox', { name: 'Remove the old check.' }))

  await waitFor(() => expect(confettiIn(container)).not.toBeNull())
})

test('there is no confetti when items are left, when the tick is not saved, or when the page opens finished', async () => {
  vi.stubGlobal('fetch', respondWith(200, plan('- [x] Add the middleware.\n- [ ] Remove the old check.', 1)))
  const unfinished = render(<DocumentPage initialDocument={plan('- [ ] Add the middleware.\n- [ ] Remove the old check.', 0)} />)
  await userEvent.click(screen.getByRole('checkbox', { name: 'Add the middleware.' }))
  expect(confettiIn(unfinished.container)).toBeNull()
  unfinished.unmount()

  vi.stubGlobal('fetch', respondWith(500, { error: 'The disk is full.' }))
  const unsaved = render(<DocumentPage initialDocument={plan('- [x] Add the middleware.\n- [ ] Remove the old check.', 1)} />)
  await userEvent.click(screen.getByRole('checkbox', { name: 'Remove the old check.' }))
  await screen.findByText('The disk is full.')
  expect(confettiIn(unsaved.container)).toBeNull()
  unsaved.unmount()

  const finished = render(<DocumentPage initialDocument={plan('- [x] Add the middleware.\n- [x] Remove the old check.', 2)} />)
  expect(confettiIn(finished.container)).toBeNull()
})

test('the pal walks the trail of a checklist: it stands at the next step, and at the flag when all are done', () => {
  const unfinished = render(<DocumentPage initialDocument={plan('- [x] Add the middleware.\n- [ ] Remove the old check.', 1)} />)
  const steps = screen.getByRole('region', { name: 'Steps' })

  expect(steps.querySelectorAll('[data-part="trail-pal"]')).toHaveLength(1)
  expect(steps.querySelector('[data-stop="here"]')).toHaveTextContent('Remove the old check.')
  unfinished.unmount()

  render(<DocumentPage initialDocument={plan('- [x] Add the middleware.\n- [x] Remove the old check.', 2)} />)
  expect(screen.getByRole('region', { name: 'Steps' }).querySelector('[data-stop="here"]')).toHaveAttribute('data-part', 'finish')
})

test('a section without a checklist has no trail', () => {
  render(<DocumentPage initialDocument={plan('- [ ] Add the middleware.\n- [ ] Remove the old check.', 0)} />)

  expect(screen.getByRole('region', { name: 'Goal' }).querySelector('[data-part="trail-pal"]')).toBeNull()
})

const withRisk = (risk: string) => {
  const document = plan('- [x] 1. Add the middleware (about 15 minutes)\n- [ ] 2. Remove the old check (about 45 minutes)', 1)

  return {
    ...document,
    sections: document.sections.map(section => (section.name === 'Risks' ? { ...section, body: risk, isUnset: false } : section)),
  }
}

test('a risk that names a step links to it in the checklist', () => {
  render(<DocumentPage initialDocument={withRisk('- Step 2 breaks sign-in.')} />)
  const link = screen.getByRole('link', { name: 'Step 2' })

  expect(document.getElementById(link.getAttribute('href')!.slice(1))).toHaveTextContent('Remove the old check')
})

test('a checklist with estimates says how much time is left', () => {
  render(<DocumentPage initialDocument={withRisk('None.')} />)

  expect(within(screen.getByRole('region', { name: 'Steps' })).getByText('About 45 min left')).toBeInTheDocument()
})

test('while the next step is out of sight, the pal peeks in with a link to it', async () => {
  const scrollStepTo = async (top: number) =>
    act(async () => {
      vi.spyOn(document.querySelector('[data-stop="here"]')!, 'getBoundingClientRect').mockReturnValue({ top, bottom: top + 40 } as DOMRect)
      window.dispatchEvent(new Event('scroll'))
      await new Promise<void>(resolve => {
        requestAnimationFrame(() => resolve())
      })
    })

  render(<DocumentPage initialDocument={withRisk('None.')} />)
  await scrollStepTo(200)
  expect(screen.queryByRole('link', { name: 'Go to step 2, next up' })).toBeNull()

  await scrollStepTo(2000)
  const link = screen.getByRole('link', { name: 'Go to step 2, next up' })
  expect(document.getElementById(link.getAttribute('href')!.slice(1))).toHaveTextContent('Remove the old check')

  await scrollStepTo(-20)
  expect(screen.queryByRole('link', { name: 'Go to step 2, next up' })).toBeNull()
})

test('scrolling does not draw the sections again, so what is focused or highlighted stays', async () => {
  render(<DocumentPage initialDocument={withRisk('- Step 2 breaks sign-in.')} />)
  const step = document.querySelector('[data-stop="here"]')

  for (const heading of screen.getAllByRole('region')) {
    vi.spyOn(heading, 'getBoundingClientRect').mockReturnValue({ top: -100, bottom: -50 } as DOMRect)
  }
  await act(async () => {
    window.dispatchEvent(new Event('scroll'))
    await new Promise<void>(resolve => {
      requestAnimationFrame(() => resolve())
    })
  })

  expect(screen.getByRole('link', { name: 'Risks' })).toHaveAttribute('aria-current', 'location')
  expect(document.querySelector('[data-stop="here"]')).toBe(step)
})

test('rapid checkbox clicks do not let an earlier PUT response overwrite a newer optimistic toggle', async () => {
  let resolveFirst!: (value: Response) => void
  let resolveSecond!: (value: Response) => void
  const firstResponse = new Promise<Response>(resolve => {
    resolveFirst = resolve
  })
  const secondResponse = new Promise<Response>(resolve => {
    resolveSecond = resolve
  })
  const fetchMock = vi.fn().mockReturnValueOnce(firstResponse).mockReturnValueOnce(secondResponse)
  vi.stubGlobal('fetch', fetchMock)

  render(<DocumentPage initialDocument={plan('- [ ] First task\n- [ ] Second task', 0)} />)

  await userEvent.click(screen.getByRole('checkbox', { name: 'First task' }))
  await userEvent.click(screen.getByRole('checkbox', { name: 'Second task' }))

  expect(screen.getByRole('checkbox', { name: 'First task' })).toBeChecked()
  expect(screen.getByRole('checkbox', { name: 'Second task' })).toBeChecked()

  await act(async () => {
    resolveFirst(new Response(JSON.stringify(plan('- [x] First task\n- [ ] Second task', 1)), { status: 200 }))
    await Promise.resolve()
  })

  // Earlier server response must NOT uncheck Second task while second PUT is still in flight
  expect(screen.getByRole('checkbox', { name: 'First task' })).toBeChecked()
  expect(screen.getByRole('checkbox', { name: 'Second task' })).toBeChecked()

  await act(async () => {
    resolveSecond(new Response(JSON.stringify(plan('- [x] First task\n- [x] Second task', 2)), { status: 200 }))
    await Promise.resolve()
  })

  expect(screen.getByRole('checkbox', { name: 'First task' })).toBeChecked()
  expect(screen.getByRole('checkbox', { name: 'Second task' })).toBeChecked()
})

test('header paper pal hops on finishing all steps, and does not hop when unticking a step', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(new Response(JSON.stringify(plan('- [x] Add the middleware.\n- [x] Remove the old check.', 2)), { status: 200 }))
    .mockResolvedValueOnce(new Response(JSON.stringify(plan('- [x] Add the middleware.\n- [ ] Remove the old check.', 1)), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)

  const { container } = render(<DocumentPage initialDocument={plan('- [x] Add the middleware.\n- [ ] Remove the old check.', 1)} />)
  const headerPal = () => container.querySelector('header .pal')

  expect(headerPal()).not.toHaveClass('pal-hop')

  await userEvent.click(screen.getByRole('checkbox', { name: 'Remove the old check.' }))
  await waitFor(() => expect(headerPal()).toHaveClass('pal-hop'))

  await userEvent.click(screen.getByRole('checkbox', { name: 'Remove the old check.' }))
  await waitFor(() => expect(headerPal()).not.toHaveClass('pal-hop'))
})

test('focus mode isolates the next step with its sub-bullets, time-box controls, and mark done flow', async () => {
  const bodyInitial = [
    '- [ ] 1. Add the middleware (about 20 minutes)',
    '  - Read: `src/auth.ts`',
    '  - Done when: `npm test` passes',
    '- [ ] 2. Remove the old check (about 10 minutes)',
  ].join('\n')
  const bodyAfterFirst = bodyInitial.replace('- [ ] 1.', '- [x] 1.')
  const bodyAfterAll = bodyAfterFirst.replace('- [ ] 2.', '- [x] 2.')

  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(new Response(JSON.stringify(plan(bodyAfterFirst, 1)), { status: 200 }))
    .mockResolvedValueOnce(new Response(JSON.stringify(plan(bodyAfterAll, 2)), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)

  const { container } = render(<DocumentPage initialDocument={plan(bodyInitial, 0)} />)

  // Open via keyboard shortcut `f`
  await userEvent.keyboard('f')

  const getFocusRegion = () => screen.getByRole('region', { name: 'Focus mode' })
  expect(within(getFocusRegion()).getByText('Step 1 of 2')).toBeInTheDocument()
  expect(within(getFocusRegion()).getByText(/Add the middleware/)).toBeInTheDocument()
  expect(within(getFocusRegion()).getByText(/src\/auth\.ts/)).toBeInTheDocument()
  expect(within(getFocusRegion()).getByLabelText('Time remaining')).toHaveTextContent('20:00')
  expect(screen.queryByRole('region', { name: 'Goal' })).toBeNull()

  // Toggle timer Start -> Pause -> Reset
  await userEvent.click(within(getFocusRegion()).getByRole('button', { name: 'Start' }))
  expect(within(getFocusRegion()).getByRole('button', { name: 'Pause' })).toBeInTheDocument()
  await userEvent.click(within(getFocusRegion()).getByRole('button', { name: 'Reset' }))
  expect(within(getFocusRegion()).getByRole('button', { name: 'Start' })).toBeInTheDocument()

  // Mark done advances to step 2 and resets time-box to 10:00
  await userEvent.click(within(getFocusRegion()).getByRole('button', { name: 'Mark done' }))
  await waitFor(() => expect(within(getFocusRegion()).getByText('Step 2 of 2')).toBeInTheDocument())
  expect(within(getFocusRegion()).getByText(/Remove the old check/)).toBeInTheDocument()
  expect(within(getFocusRegion()).getByLabelText('Time remaining')).toHaveTextContent('10:00')

  // Mark final step done -> confetti and completion card
  await userEvent.click(within(getFocusRegion()).getByRole('button', { name: 'Mark done' }))
  await waitFor(() => expect(confettiIn(container)).not.toBeNull())
  expect(within(getFocusRegion()).getByText('All done')).toBeInTheDocument()

  // Esc exits focus mode
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('region', { name: 'Focus mode' })).toBeNull()
  expect(screen.getByRole('region', { name: 'Goal' })).toBeInTheDocument()
})

test('header includes 1-click Copy #ref and resume command buttons, and details card shows spend', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

  const doc: DocumentData = {
    ...plan('- [ ] 1. Add middleware', 0),
    spend: {
      totalUsd: 0.42,
      cacheHitRate: 0.81,
      byModel: { opus: { usd: 0.28, turns: 4 }, sonnet: { usd: 0.14, turns: 8 } },
    },
  }

  render(<DocumentPage initialDocument={doc} />)

  await userEvent.click(screen.getByRole('button', { name: 'Copy reference #plan:2026-12-16-090000-move-sign-in' }))
  expect(writeText).toHaveBeenCalledWith('#plan:2026-12-16-090000-move-sign-in')

  await userEvent.click(screen.getByRole('button', { name: 'Copy resume command /workdesk:build 2026-12-16-090000-move-sign-in' }))
  expect(writeText).toHaveBeenCalledWith('/workdesk:build 2026-12-16-090000-move-sign-in')

  expect(screen.getByText('est. $0.42 (81% cache) · opus $0.28, sonnet $0.14')).toBeInTheDocument()
})

test('details card renders server-shaped spend contract with model breakdown, unpriced models, and estimate tooltip', () => {
  const doc: DocumentData = {
    ...plan('- [ ] 1. Add middleware', 0),
    repo: 'acme/api',
    verifiedCommit: 'abc1234',
    spend: {
      days: 30,
      isEstimate: true,
      totalUsd: 0.42,
      cacheHitRate: 0.81,
      sessions: 3,
      byModel: {
        sonnet: { usd: 0.14, inputTokens: 1000, outputTokens: 200 },
        opus: { usd: 0.28, inputTokens: 500, outputTokens: 300, cacheReadTokens: 4000, cacheWriteTokens: 100 },
      },
      unpricedTokens: 5000,
      unpricedModels: ['qwen3-coder'],
    },
  }

  const { unmount } = render(<DocumentPage initialDocument={doc} />)

  const spendText = screen.getByText('est. $0.42 (81% cache) · opus $0.28, sonnet $0.14 · + 5k unpriced (qwen3-coder)')
  expect(spendText).toBeInTheDocument()
  expect(spendText).toHaveAttribute('title', expect.stringMatching(/estimate/i))

  unmount()

  const unpricedOnlyDoc: DocumentData = {
    ...plan('- [ ] 1. Add middleware', 0),
    spend: {
      isEstimate: true,
      totalUsd: 0,
      cacheHitRate: 0,
      sessions: 1,
      byModel: {},
      unpricedTokens: 5000,
      unpricedModels: ['qwen3-coder'],
    },
  }

  render(<DocumentPage initialDocument={unpricedOnlyDoc} />)
  expect(screen.getByText('est. $0.00 (0% cache) · + 5k unpriced (qwen3-coder)')).toBeInTheDocument()
})

test('rapid sequential checkbox ticks with revision serialize and send the fresh revision from each previous save', async () => {
  const initial = { ...plan('- [ ] First task\n- [ ] Second task', 0), revision: 'rev-1' }
  const savedAfterFirst = { ...plan('- [x] First task\n- [ ] Second task', 1), revision: 'rev-2' }
  const savedAfterSecond = { ...plan('- [x] First task\n- [x] Second task', 2), revision: 'rev-3' }

  let resolveFirst!: (value: Response) => void
  let resolveSecond!: (value: Response) => void
  const firstResponse = new Promise<Response>(resolve => {
    resolveFirst = resolve
  })
  const secondResponse = new Promise<Response>(resolve => {
    resolveSecond = resolve
  })

  const putBodies: Array<{ address: string; body: unknown }> = []
  const fetchMock = vi.fn((address: string, options?: RequestInit) => {
    putBodies.push({
      address,
      body: typeof options?.body === 'string' ? JSON.parse(options.body) : undefined,
    })
    return putBodies.length === 1 ? firstResponse : secondResponse
  })
  vi.stubGlobal('fetch', fetchMock)

  render(<DocumentPage initialDocument={initial} />)

  await userEvent.click(screen.getByRole('checkbox', { name: 'First task' }))
  await userEvent.click(screen.getByRole('checkbox', { name: 'Second task' }))

  // Optimistic UI updates both immediately, while Request 2 waits for Request 1
  expect(screen.getByRole('checkbox', { name: 'First task' })).toBeChecked()
  expect(screen.getByRole('checkbox', { name: 'Second task' })).toBeChecked()
  expect(putBodies).toEqual([
    {
      address: '/api/doc/plan/acme-api/2026-12-16-090000-move-sign-in/sections/1/tasks/0',
      body: { isDone: true, revision: 'rev-1' },
    },
  ])

  await act(async () => {
    resolveFirst(new Response(JSON.stringify(savedAfterFirst), { status: 200 }))
    await Promise.resolve()
  })

  await waitFor(() => expect(putBodies).toHaveLength(2))
  expect(putBodies[1]).toEqual({
    address: '/api/doc/plan/acme-api/2026-12-16-090000-move-sign-in/sections/1/tasks/1',
    body: { isDone: true, revision: 'rev-2' },
  })

  await act(async () => {
    resolveSecond(new Response(JSON.stringify(savedAfterSecond), { status: 200 }))
    await Promise.resolve()
  })

  expect(screen.queryByRole('alert')).toBeNull()
  expect(await within(screen.getByRole('region', { name: 'Steps' })).findByText('All done')).toBeInTheDocument()
  expect(screen.getByRole('checkbox', { name: 'First task' })).toBeChecked()
  expect(screen.getByRole('checkbox', { name: 'Second task' })).toBeChecked()
})

test('a 409 conflict on the first queued tick aborts subsequent queued ticks and reverts all optimistic changes', async () => {
  const initial = { ...plan('- [ ] First task\n- [ ] Second task', 0), revision: 'rev-1' }
  let resolveFirst!: (value: Response) => void
  const firstResponse = new Promise<Response>(resolve => {
    resolveFirst = resolve
  })
  const fetchMock = vi.fn().mockReturnValueOnce(firstResponse)
  vi.stubGlobal('fetch', fetchMock)

  render(<DocumentPage initialDocument={initial} />)

  await userEvent.click(screen.getByRole('checkbox', { name: 'First task' }))
  await userEvent.click(screen.getByRole('checkbox', { name: 'Second task' }))

  expect(fetchMock).toHaveBeenCalledTimes(1)

  await act(async () => {
    resolveFirst(
      new Response(JSON.stringify({ error: 'The file changed on disk.' }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    await Promise.resolve()
  })

  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('Document changed since you opened it')
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('checkbox', { name: 'First task' })).not.toBeChecked()
  expect(screen.getByRole('checkbox', { name: 'Second task' })).not.toBeChecked()
})

test('focus mode surfaces unchecked subtasks even when the parent step is ticked, and ticks subtasks before the parent', async () => {
  const tickedParentBody = [
    '- [x] 1. Add the middleware',
    '  - [ ] Wire route guard',
    '- [ ] 2. Remove the old check',
  ].join('\n')
  const tickedParentDoc: DocumentData = {
    ...plan(tickedParentBody, 1),
    sections: plan(tickedParentBody, 1).sections.map(section =>
      section.name === 'Steps' ? { ...section, progress: { done: 1, total: 3 } } : section,
    ),
  }
  const afterSubtaskDoc: DocumentData = {
    ...tickedParentDoc,
    sections: tickedParentDoc.sections.map(section =>
      section.name === 'Steps'
        ? { ...section, body: tickedParentBody.replace('  - [ ] Wire route guard', '  - [x] Wire route guard'), progress: { done: 2, total: 3 } }
        : section,
    ),
  }

  const untickedParentBody = [
    '- [ ] 1. Add the middleware',
    '  - [ ] Wire route guard',
  ].join('\n')
  const untickedParentInitial: DocumentData = {
    ...plan(untickedParentBody, 0),
    sections: plan(untickedParentBody, 0).sections.map(section =>
      section.name === 'Steps' ? { ...section, progress: { done: 0, total: 2 } } : section,
    ),
  }
  const untickedParentAfterSubtask: DocumentData = {
    ...untickedParentInitial,
    sections: untickedParentInitial.sections.map(section =>
      section.name === 'Steps'
        ? { ...section, body: untickedParentBody.replace('  - [ ] Wire route guard', '  - [x] Wire route guard'), progress: { done: 1, total: 2 } }
        : section,
    ),
  }
  const untickedParentAllDone: DocumentData = {
    ...untickedParentAfterSubtask,
    sections: untickedParentAfterSubtask.sections.map(section =>
      section.name === 'Steps'
        ? { ...section, body: untickedParentAfterSubtask.sections[1].body.replace('- [ ] 1.', '- [x] 1.'), progress: { done: 2, total: 2 } }
        : section,
    ),
  }

  const putPaths: string[] = []
  const fetchMock = vi.fn(async (address: string) => {
    putPaths.push(address)
    const responseDoc =
      putPaths.length === 1
        ? afterSubtaskDoc
        : putPaths.length === 2
          ? untickedParentAfterSubtask
          : untickedParentAllDone
    return new Response(JSON.stringify(responseDoc), { status: 200 })
  })
  vi.stubGlobal('fetch', fetchMock)

  const { unmount } = render(<DocumentPage initialDocument={tickedParentDoc} />)

  const getFocusRegion = () => screen.getByRole('region', { name: 'Focus mode' })

  await userEvent.click(screen.getByRole('button', { name: 'Focus' }))
  expect(within(getFocusRegion()).queryByText('All done')).toBeNull()
  expect(within(getFocusRegion()).getByText('Step 1 of 2')).toBeInTheDocument()
  expect(within(getFocusRegion()).getByText('Remaining subtask')).toBeInTheDocument()
  expect(within(getFocusRegion()).getAllByText('Wire route guard').length).toBeGreaterThan(0)

  await userEvent.click(within(getFocusRegion()).getByRole('button', { name: 'Mark subtask done' }))
  expect(putPaths[0]).toBe('/api/doc/plan/acme-api/2026-12-16-090000-move-sign-in/sections/1/tasks/1')
  await waitFor(() => expect(within(getFocusRegion()).getByText('Step 2 of 2')).toBeInTheDocument())
  expect(within(getFocusRegion()).getByRole('button', { name: 'Mark done' })).toBeInTheDocument()

  unmount()

  render(<DocumentPage initialDocument={untickedParentInitial} />)
  await userEvent.click(screen.getByRole('button', { name: 'Focus' }))

  await userEvent.click(within(getFocusRegion()).getByRole('button', { name: 'Mark subtask done' }))
  expect(putPaths[1]).toBe('/api/doc/plan/acme-api/2026-12-16-090000-move-sign-in/sections/1/tasks/1')
  await waitFor(() => expect(within(getFocusRegion()).getByRole('button', { name: 'Mark done' })).toBeInTheDocument())

  await userEvent.click(within(getFocusRegion()).getByRole('button', { name: 'Mark done' }))
  expect(putPaths[2]).toBe('/api/doc/plan/acme-api/2026-12-16-090000-move-sign-in/sections/1/tasks/0')
  await waitFor(() => expect(within(getFocusRegion()).getByText('All done')).toBeInTheDocument())
})

test('focus mode never shows All done when unticked tasks remain even if nextStep cannot be resolved', async () => {
  const blockedBody = '- [ ] 1. Blocked step'
  const blockedDoc: DocumentData = {
    ...plan(blockedBody, 0),
    sections: plan(blockedBody, 0).sections.map(section =>
      section.name === 'Steps'
        ? { ...section, progress: { done: 0, total: 1 }, stepDependencies: { 1: [1] } }
        : section,
    ),
  }

  // Start Focus Mode on an unblocked doc, then re-render with a doc that still has done < total
  const unblockedDoc: DocumentData = {
    ...plan('- [ ] 1. Open step', 0),
    sections: plan('- [ ] 1. Open step', 0).sections.map(section =>
      section.name === 'Steps' ? { ...section, progress: { done: 0, total: 1 } } : section,
    ),
  }

  const { rerender } = render(<DocumentPage initialDocument={unblockedDoc} />)
  await userEvent.click(screen.getByRole('button', { name: 'Focus' }))
  expect(screen.getByRole('region', { name: 'Focus mode' })).toHaveTextContent('Open step')

  rerender(<DocumentPage initialDocument={blockedDoc} />)
  const focusRegion = screen.getByRole('region', { name: 'Focus mode' })
  expect(within(focusRegion).queryByText('All done')).toBeNull()
  expect(within(focusRegion).getByText('Tasks remaining')).toBeInTheDocument()
})

test('focus mode uses wall-clock timer, updates and restores document.title, announces completion, and offers +5 min', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const originalTitle = document.title
  document.title = 'Move sign-in — Workdesk'

  try {
    const doc = plan('- [ ] 1. Ship auth middleware (about 10 minutes)', 0)
    doc.sections[1].progress = { done: 0, total: 1 }

    const { unmount } = render(<DocumentPage initialDocument={doc} />)

    const focusButton = screen.getByRole('button', { name: 'Focus' })
    expect(focusButton.querySelector('kbd')).toHaveTextContent('f')

    await userEvent.click(focusButton)
    const focusRegion = screen.getByRole('region', { name: 'Focus mode' })
    expect(within(focusRegion).getByLabelText('Time remaining')).toHaveTextContent('10:00')
    expect(within(focusRegion).queryByRole('button', { name: '+5 min' })).toBeNull()

    await userEvent.click(within(focusRegion).getByRole('button', { name: 'Start' }))
    expect(document.title).toBe('⏱ 10:00 · Step 1 — Workdesk')

    // Simulate background tab sleeping for 6 minutes (wall-clock target prevents drift)
    await act(async () => {
      vi.advanceTimersByTime(6 * 60 * 1000)
    })
    expect(within(focusRegion).getByLabelText('Time remaining')).toHaveTextContent('04:00')
    expect(document.title).toBe('⏱ 04:00 · Step 1 — Workdesk')
    expect(within(focusRegion).getByRole('button', { name: '+5 min' })).toBeInTheDocument()

    // Pause restores previous document.title
    await userEvent.click(within(focusRegion).getByRole('button', { name: 'Pause' }))
    expect(document.title).toBe('Move sign-in — Workdesk')

    // Resume and let timer finish
    await userEvent.click(within(focusRegion).getByRole('button', { name: 'Start' }))
    expect(document.title).toBe('⏱ 04:00 · Step 1 — Workdesk')

    await act(async () => {
      vi.advanceTimersByTime(4 * 60 * 1000)
    })

    const status = within(focusRegion).getByRole('status')
    expect(status).toHaveAttribute('aria-live', 'polite')
    expect(status).toHaveTextContent('Time box complete — take a breath or keep going.')
    expect(document.title).toBe('Move sign-in — Workdesk')

    // +5 min extends and resumes countdown
    await userEvent.click(within(focusRegion).getByRole('button', { name: '+5 min' }))
    expect(within(focusRegion).getByLabelText('Time remaining')).toHaveTextContent('05:00')
    expect(document.title).toBe('⏱ 05:00 · Step 1 — Workdesk')

    // Unmounting while running restores document.title
    unmount()
    expect(document.title).toBe('Move sign-in — Workdesk')
  } finally {
    document.title = originalTitle
  }
})

test('Copy resume is available on any unfinished document kind with a checklist (e.g. pr-guide)', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

  const prGuide: DocumentData = {
    ...plan('- [ ] Check auth diff', 0),
    kind: 'pr-guide',
    id: '2026-12-16-090000-review-guide',
    kindInfo: { label: 'PR guide', pluralLabel: 'PR guides', tone: 'blue', titleLabel: 'title', attributesLabel: 'Fields' },
  }
  prGuide.sections[1].progress = { done: 0, total: 1 }

  render(<DocumentPage initialDocument={prGuide} />)

  await userEvent.click(
    screen.getByRole('button', { name: 'Copy resume command /workdesk:pickup pr-guide 2026-12-16-090000-review-guide' }),
  )
  expect(writeText).toHaveBeenCalledWith('/workdesk:pickup pr-guide 2026-12-16-090000-review-guide')
})

test('archiving shows a 5-second Undo toast that restores the document in one click', async () => {
  const active = plan('- [ ] Add the middleware.', 0)
  const archived = { ...active, isArchived: true }
  const fetchMock = vi.fn(async (_address: string, options?: RequestInit) =>
    new Response(JSON.stringify(options?.body === JSON.stringify({ isArchived: true }) ? archived : active), { status: 200 }),
  )
  vi.stubGlobal('fetch', fetchMock)

  render(<DocumentPage initialDocument={active} />)

  await userEvent.click(screen.getByRole('button', { name: 'Archive' }))

  const undoButton = await screen.findByRole('button', { name: 'Undo' })
  const toast = undoButton.closest('[role="status"]')
  expect(toast).not.toBeNull()
  expect(toast).toHaveAttribute('aria-live', 'polite')
  expect(toast).toHaveTextContent('Archived')

  await userEvent.click(undoButton)

  await waitFor(() => expect(screen.getByRole('button', { name: 'Archive' })).toBeInTheDocument())
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/doc/plan/acme-api/2026-12-16-090000-move-sign-in/archived',
    expect.objectContaining({ method: 'PUT', body: JSON.stringify({ isArchived: false }) }),
  )
})

test('backticked project names in titles render as inline code and Copy title strips backticks', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

  const doc = plan('- [ ] Update config.', 0)
  doc.title = 'Migrate `acme-api` to v2'
  doc.earlierVersions = [{ id: '2026-12-15-090000-old-plan', title: 'Audit `acme-api` routes' }]
  doc.sections[0].linkDetails = {
    '#plan:2026-12-15-090000-related': {
      href: '/doc?kind=plan&project=acme-api&id=2026-12-15-090000-related',
      kind: 'plan',
      label: 'Plan',
      tone: 'violet',
      title: 'Check `checkout-web` links',
    },
  }
  doc.backlinks = [
    {
      kind: 'handoff',
      label: 'Handoff',
      tone: 'amber',
      project: 'acme-api',
      id: '2026-12-14-090000-handoff',
      title: 'Wrap up `acme-api` prep',
    },
  ]

  render(<DocumentPage initialDocument={doc} />)

  const heading = screen.getByRole('heading', { level: 1 })
  expect(heading).toHaveTextContent('Migrate acme-api to v2')
  expect(heading.textContent).not.toContain('`')
  expect(heading.querySelector('code')).toHaveTextContent('acme-api')

  const relatedLink = screen.getByRole('link', { name: /Check checkout-web links.*Plan/ })
  expect(relatedLink.textContent).not.toContain('`')
  expect(relatedLink.querySelector('code')).toHaveTextContent('checkout-web')

  const backlink = screen.getByRole('link', { name: /Wrap up acme-api prep.*Handoff/ })
  expect(backlink.textContent).not.toContain('`')
  expect(backlink.querySelector('code')).toHaveTextContent('acme-api')

  const earlierLink = screen.getByRole('link', { name: /Audit acme-api routes/ })
  expect(earlierLink.textContent).not.toContain('`')
  expect(earlierLink.querySelector('code')).toHaveTextContent('acme-api')

  await userEvent.click(screen.getByRole('button', { name: 'Copy title' }))
  expect(writeText).toHaveBeenCalledWith('Migrate acme-api to v2')
})

test('build lessons card renders on a plan page with step anchor link, review label, route, and Show all toggle, and is omitted when empty', async () => {
  const withoutLessons = plan('- [x] 1. Add middleware\n- [ ] 2. Remove old check', 1)
  const { rerender } = render(<DocumentPage initialDocument={withoutLessons} />)

  expect(screen.queryByRole('heading', { name: 'Build lessons' })).toBeNull()
  expect(screen.queryByRole('list', { name: 'Build lessons' })).toBeNull()

  const withLessons: DocumentData = {
    ...withoutLessons,
    buildLessons: [
      {
        project: 'acme-api',
        plan: withoutLessons.id,
        context: '2',
        from: 'haiku',
        to: 'sonnet',
        why: 'Step 2 needed deeper type analysis.',
        lesson: 'Use sonnet for auth refactors.',
        recordedAt: '2026-12-17T10:15:00Z',
      },
      {
        project: 'acme-api',
        plan: withoutLessons.id,
        context: 'review',
        from: 'sonnet',
        to: 'opus',
        why: 'Cross-module edge case missed during step review.',
        lesson: 'Escalate final review on security boundary changes.',
        recordedAt: '2026-12-17T11:30:00Z',
      },
      {
        project: 'acme-api',
        plan: withoutLessons.id,
        context: '1',
        from: 'haiku',
        to: 'sonnet',
        why: 'Missed edge case in middleware.',
        lesson: 'Check cookie parsing first.',
        recordedAt: '2026-12-16T09:30:00Z',
      },
      {
        project: 'acme-api',
        plan: withoutLessons.id,
        context: '9',
        from: 'sonnet',
        to: 'opus',
        why: 'Missing step anchor fallback test.',
        lesson: 'Verify step anchors gracefully fall back to text.',
        recordedAt: '2026-12-15T08:00:00Z',
      },
    ],
  }

  rerender(<DocumentPage initialDocument={withLessons} />)

  const list = screen.getByRole('list', { name: 'Build lessons' })
  const card = list.closest('[data-slot="card"]') as HTMLElement
  expect(within(card).getByText('4')).toBeInTheDocument()

  expect(within(list).getAllByRole('listitem')).toHaveLength(3)
  expect(within(list).queryByText('Verify step anchors gracefully fall back to text.')).toBeNull()

  const stepLink = within(list).getByRole('link', { name: 'Step 2' })
  expect(stepLink).toHaveAttribute('href', '#section-2-step-2')
  expect(document.getElementById(stepLink.getAttribute('href')!.slice(1))).toHaveTextContent('Remove old check')

  expect(within(list).getByText('Whole-plan review')).toBeInTheDocument()
  expect(within(list).getAllByText('haiku → sonnet')).toHaveLength(2)
  expect(within(list).getByText('sonnet → opus')).toBeInTheDocument()
  expect(within(list).getAllByText('2026-12-17')).toHaveLength(2)
  expect(within(list).getByText(/Step 2 needed deeper type analysis\./)).toBeInTheDocument()
  expect(within(list).getByText(/Use sonnet for auth refactors\./)).toBeInTheDocument()

  await userEvent.click(within(card).getByRole('button', { name: 'Show all 4' }))
  expect(within(list).getAllByRole('listitem')).toHaveLength(4)
  expect(within(list).getByText(/Verify step anchors gracefully fall back to text\./)).toBeInTheDocument()
  expect(within(list).queryByRole('link', { name: 'Step 9' })).toBeNull()
  expect(within(list).getByText('Step 9')).toBeInTheDocument()

  await userEvent.click(within(card).getByRole('button', { name: 'Show fewer' }))
  expect(within(list).getAllByRole('listitem')).toHaveLength(3)
})

test('agent graph run status & cost ledger card renders on plan pages with a run and stays hidden without one or on non-plans', () => {
  const withoutRun = plan('- [ ] 1. Add middleware\n- [ ] 2. Remove old check', 0)
  const { rerender } = render(<DocumentPage initialDocument={withoutRun} />)

  expect(screen.queryByRole('heading', { name: 'Agent Graph Run' })).toBeNull()

  const run: RunSummary = {
    runId: 'run-2026-12-31-auth',
    graphName: 'build-graph',
    docId: withoutRun.id,
    planPath: withoutRun.path,
    status: 'paused',
    currentNode: 'OPUS_RESCUE',
    supersteps: 7,
    totalUsd: 0.1842,
    maxRunUsd: 2.5,
    updatedAt: '2026-12-31T14:45:00Z',
    pauseReason: {
      code: 'approve_opus',
      message: 'Step 2 hit circuit breaker; approve OPUS_RESCUE?',
      choices: [
        { key: 'Enter', label: 'Run OPUS_RESCUE' },
        { key: 's', label: 'Steer hint' },
        { key: 'q', label: 'Pause' },
      ],
    },
    telemetry: {
      cacheHitRate: 0.82,
      totalTurns: 9,
      byAgent: {
        STEP_EDITOR: { usd: 0.0242, turns: 6, cacheHitRate: 0.86 },
        VERIFIER: { usd: 0.16, turns: 3, cacheHitRate: 0.45 },
      },
    },
    loopCounts: { stepAttempts: 2 },
  }

  rerender(<DocumentPage initialDocument={{ ...withoutRun, latestRun: run }} />)

  const heading = screen.getByRole('heading', { name: 'Agent Graph Run' })
  const card = heading.closest('[data-slot="card"]') as HTMLElement
  expect(within(card).getByText('Paused')).toBeInTheDocument()
  expect(within(card).getByText('OPUS_RESCUE')).toBeInTheDocument()
  expect(within(card).getByText('7')).toBeInTheDocument()
  expect(within(card).getByText('$0.1842')).toBeInTheDocument()
  expect(within(card).getByText('/ $2.50')).toBeInTheDocument()
  expect(within(card).getByText('82%')).toBeInTheDocument()
  expect(within(card).getByText('Step 2 hit circuit breaker; approve OPUS_RESCUE?')).toBeInTheDocument()
  expect(within(card).getByText('Run OPUS_RESCUE')).toBeInTheDocument()
  expect(within(card).getByText('Steer hint')).toBeInTheDocument()

  const agentList = within(card).getByRole('list', { name: 'Agent cost breakdown' })
  const agentItems = within(agentList).getAllByRole('listitem')
  expect(agentItems).toHaveLength(2)
  expect(agentItems[0]).toHaveTextContent('VERIFIER')
  expect(agentItems[0]).toHaveTextContent('3t')
  expect(agentItems[0]).toHaveTextContent('$0.1600')
  expect(agentItems[1]).toHaveTextContent('STEP_EDITOR')
  expect(agentItems[1]).toHaveTextContent('6t')
  expect(agentItems[1]).toHaveTextContent('$0.0242')

  // Non-plan documents do not render the Agent Graph Run card even if latestRun is set
  rerender(
    <DocumentPage
      initialDocument={{
        ...withoutRun,
        kind: 'handoff',
        kindInfo: { label: 'Handoff', pluralLabel: 'Handoffs', tone: 'amber', titleLabel: 'title', attributesLabel: 'Fields' },
        latestRun: run,
      }}
    />,
  )
  expect(screen.queryByRole('heading', { name: 'Agent Graph Run' })).toBeNull()
})

test('useDocRun fetches GET /api/runs?docId=<id> and updates the live run panel on plan pages', async () => {
  const doc: DocumentData = {
    ...plan('- [ ] 1. Add middleware', 0),
    id: '2026-12-31-150000-live-run-panel',
  }
  const liveRun: RunSummary = {
    runId: 'run-live-1',
    graphName: 'build-graph',
    docId: doc.id,
    planPath: doc.path,
    status: 'completed',
    currentNode: 'VERIFIER',
    supersteps: 5,
    totalUsd: 0.095,
    maxRunUsd: 2.5,
    updatedAt: '2026-12-31T15:00:00Z',
    pauseReason: null,
    telemetry: {
      cacheHitRate: 0.9,
      totalTurns: 6,
      byAgent: { STEP_EDITOR: { usd: 0.015, turns: 4 }, VERIFIER: { usd: 0.08, turns: 2 } },
    },
    loopCounts: {},
  }

  const fetchMock = vi.fn(async (address: string) => {
    if (address === `/api/runs?docId=${encodeURIComponent(doc.id)}`) {
      return new Response(JSON.stringify({ runs: [liveRun] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({ error: 'not found' }), { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)

  const LivePlan = () => {
    const { data: polledRun } = useDocRun(doc.id)
    return <DocumentPage initialDocument={doc} liveRun={polledRun} />
  }

  render(<LivePlan />)

  const heading = await screen.findByRole('heading', { name: 'Agent Graph Run' })
  const card = heading.closest('[data-slot="card"]') as HTMLElement
  expect(within(card).getByText('Completed')).toBeInTheDocument()
  expect(within(card).getAllByText('VERIFIER')).toHaveLength(2)
  expect(within(card).getByText('$0.0950')).toBeInTheDocument()
  expect(fetchMock).toHaveBeenCalledWith(`/api/runs?docId=${encodeURIComponent(doc.id)}`)
})
