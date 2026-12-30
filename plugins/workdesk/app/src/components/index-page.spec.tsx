import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SWRConfig } from 'swr'

import type { IndexData } from '@/lib/api'
import { IndexPage } from '@/components/index-page'

const dayCardsOf = (container: HTMLElement) => container.querySelector('.day-cards') as HTMLElement

const index: IndexData = {
  kinds: {
    handoff: { label: 'Handoff', pluralLabel: 'Handoffs', tone: 'amber', command: '/workdesk:handoff', commandPurpose: 'saves a handoff of the session', titleLabel: 'title', attributesLabel: 'Fields' },
    plan: { label: 'Plan', pluralLabel: 'Plans', tone: 'violet', command: '/workdesk:plan', commandPurpose: 'plans a piece of work', titleLabel: 'title', attributesLabel: 'Fields' },
    'release-notes': { label: 'Release notes', pluralLabel: 'Release notes', titleLabel: 'title', attributesLabel: 'Fields' },
  },
  documents: [
    { kind: 'plan', project: 'acme-api', id: '2026-12-16-090000-move-sign-in', title: 'Move sign-in to the gateway', branch: 'main', progress: { done: 2, total: 5 } },
    { kind: 'handoff', project: 'billing', id: '2020-01-01-090000-old-billing-work', title: 'Old billing work', progress: { done: 3, total: 3 } },
  ],
}

const now = new Date('2026-12-16T12:00:00')

test('the list shows every document newest first, linked to its page, grouped by day', () => {
  const { container } = render(<IndexPage index={index} selection={{}} now={now} />)
  const links = within(dayCardsOf(container)).getAllByRole('link', { name: /gateway|Old billing/ })

  expect(links.map(link => link.getAttribute('href'))).toEqual([
    '/doc?kind=plan&project=acme-api&id=2026-12-16-090000-move-sign-in',
    '/doc?kind=handoff&project=billing&id=2020-01-01-090000-old-billing-work',
  ])
  expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: /2020/ })).toBeInTheDocument()
})

test('the list filters by kind and by project, and counts what each filter holds', () => {
  render(<IndexPage index={index} selection={{ project: 'billing' }} now={now} />)

  expect(screen.getByText('Old billing work')).toBeInTheDocument()
  expect(screen.queryByText('Move sign-in to the gateway')).toBeNull()
  expect(screen.getByRole('link', { name: /Handoffs\s*1/ })).toHaveAttribute('href', '/?kind=handoff&project=billing')
  expect(screen.getByRole('link', { name: /Plans\s*0/ })).toHaveAttribute('href', '/?kind=plan&project=billing')
  expect(screen.getByRole('link', { name: /All projects\s*2/ })).toHaveAttribute('href', '/')
})

test('files that do not say what they are form a group of their own, and a misplaced document is marked', () => {
  const [first, ...others] = index.documents
  const files = Array.from({ length: 12 }, (_, position) => ({ name: `note ${position + 1}`, folder: position === 0 ? '' : 'Loose', path: `/desk/${position}.md` }))
  const withUnsorted: IndexData = { ...index, documents: [{ ...first, isMisplaced: true }, ...others], unsorted: files }
  const { rerender } = render(<IndexPage index={withUnsorted} selection={{}} now={now} />)

  const group = within(screen.getByRole('region', { name: 'Unsorted' }))
  expect(group.getByText('In the Workdesk folder itself')).toBeInTheDocument()
  expect(group.getByText('and 2 more')).toBeInTheDocument()
  expect(screen.getAllByText('Wrong folder')).toHaveLength(1)

  rerender(<IndexPage index={withUnsorted} selection={{ project: 'billing' }} now={now} />)
  expect(screen.queryByRole('region', { name: 'Unsorted' })).toBeNull()
})

test('a document of several repositories is listed under each of them', async () => {
  const epic = { kind: 'epic', project: 'Workdesk', id: '2026-12-16-100000-faster-checkout', title: 'Faster Checkout', repositories: ['billing', 'shop-web'] }
  const withEpic: IndexData = {
    kinds: { ...index.kinds, epic: { label: 'Epic', pluralLabel: 'Epics', titleLabel: 'title', attributesLabel: 'Epic' } },
    documents: [...index.documents, epic],
  }
  const { rerender } = render(<IndexPage index={withEpic} selection={{ project: 'shop-web' }} now={now} />)

  expect(screen.getByRole('link', { name: /Faster Checkout/ })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /shop-web\s*1/ })).toHaveAttribute('href', '/?project=shop-web')
  expect(screen.getByRole('link', { name: /billing\s*2/ })).toBeInTheDocument()

  rerender(<IndexPage index={withEpic} selection={{}} now={now} />)
  await userEvent.type(screen.getByRole('searchbox', { name: 'Filter documents' }), 'shop web')
  expect(screen.getByRole('link', { name: /Faster Checkout/ })).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: /Move sign-in/ })).not.toBeInTheDocument()
})

test('a project is named verbatim, keeps its address, and is found by exact or space-separated name', async () => {
  render(<IndexPage index={index} selection={{ project: 'acme-api' }} now={now} />)

  const heading = screen.getByRole('heading', { name: /Everything in acme-api/ })
  expect(heading).toBeInTheDocument()
  expect(heading.querySelector('code')).toHaveTextContent('acme-api')
  expect(screen.getByRole('link', { name: /^acme-api\s*1/ })).toHaveAttribute('href', '/?project=acme-api')
  for (const typed of ['acme api', 'acme-api']) {
    await userEvent.clear(screen.getByRole('searchbox', { name: 'Filter documents' }))
    await userEvent.type(screen.getByRole('searchbox', { name: 'Filter documents' }), typed)
    expect(screen.getByText('Move sign-in to the gateway')).toBeInTheDocument()
  }
})

test('an empty list names the command that writes each kind', () => {
  render(<IndexPage index={index} selection={{ project: 'nowhere' }} now={now} />)

  const emptyMessage = screen.getByText((_, element) => element?.tagName === 'P' && element.textContent === 'Nothing is saved for nowhere yet.')
  expect(emptyMessage).toBeInTheDocument()
  expect(emptyMessage.querySelector('code')).toHaveTextContent('nowhere')
  expect(screen.getByText('/workdesk:plan')).toBeInTheDocument()
  expect(screen.getByText('/workdesk:handoff')).toBeInTheDocument()
})

test('an empty kind with no command says only that nothing is saved', () => {
  render(<IndexPage index={index} selection={{ kind: 'release-notes' }} now={now} />)

  expect(screen.getByText('No release notes are saved yet.')).toBeInTheDocument()
  expect(screen.queryByText(/In Claude Code/)).toBeNull()
})

test('rows show progress badges for documents with checklists', () => {
  render(<IndexPage index={index} selection={{}} now={now} />)

  expect(screen.getByText('2/5')).toBeInTheDocument()
  expect(screen.getByText('All done')).toBeInTheDocument()
})

test('search filters documents by title, project, or branch and offers clear filters when empty', async () => {
  const { container } = render(<IndexPage index={index} selection={{}} now={now} />)

  const input = screen.getByRole('searchbox', { name: 'Filter documents' })
  await userEvent.type(input, 'billing')

  expect(within(dayCardsOf(container)).getByText('Old billing work')).toBeInTheDocument()
  expect(screen.queryByText('Move sign-in to the gateway')).toBeNull()

  await userEvent.click(screen.getByRole('button', { name: 'Clear filter' }))
  expect(within(dayCardsOf(container)).getByText('Move sign-in to the gateway')).toBeInTheDocument()

  await userEvent.type(input, 'main')
  expect(within(dayCardsOf(container)).getByText('Move sign-in to the gateway')).toBeInTheDocument()
  expect(screen.queryByText('Old billing work')).toBeNull()

  await userEvent.clear(input)
  await userEvent.type(input, 'nonexistent')
  expect(screen.getByText('No matching documents.')).toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
  expect(within(dayCardsOf(container)).getByText('Move sign-in to the gateway')).toBeInTheDocument()
  expect(within(dayCardsOf(container)).getByText('Old billing work')).toBeInTheDocument()
})

test('hide all done toggle hides completed documents and can show them again', async () => {
  const { container } = render(<IndexPage index={index} selection={{}} now={now} />)

  await userEvent.click(screen.getByRole('button', { name: 'Hide all done' }))
  expect(within(dayCardsOf(container)).getByText('Move sign-in to the gateway')).toBeInTheDocument()
  expect(screen.queryByText('Old billing work')).toBeNull()

  await userEvent.click(screen.getByRole('button', { name: 'Show all done' }))
  expect(within(dayCardsOf(container)).getByText('Old billing work')).toBeInTheDocument()
})

test('the filters open from one button on a narrow screen, and close once a filter is picked', async () => {
  render(<IndexPage index={index} selection={{}} now={now} />)
  const toggle = screen.getByRole('button', { name: 'Filters' })

  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'true')

  const plans = screen.getByRole('link', { name: /Plans/ })
  plans.addEventListener('click', event => event.preventDefault())
  await userEvent.click(plans)
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
})

test('no title, project or filter in the list is cut short', () => {
  const { container } = render(<IndexPage index={index} selection={{}} now={now} />)

  expect(container.querySelectorAll('.truncate')).toHaveLength(0)
})

test('an archived document is left out of the list and its counts until it is asked for', async () => {
  const [plan, handoff] = index.documents
  render(<IndexPage index={{ ...index, documents: [plan, { ...handoff, isArchived: true }] }} selection={{}} now={now} />)

  expect(screen.queryByText('Old billing work')).toBeNull()
  expect(screen.getByRole('link', { name: /All kinds\s*1/ })).toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: 'Show archived (1)' }))
  expect(screen.getByText('Old billing work')).toBeInTheDocument()
  expect(screen.getByText('Archived')).toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: 'Hide archived' }))
  expect(screen.queryByText('Old billing work')).toBeNull()
})

test('a list whose documents are all archived says so and can show them', async () => {
  const documents = index.documents.map(document => ({ ...document, isArchived: true }))
  render(<IndexPage index={{ ...index, documents }} selection={{ kind: 'plan' }} now={now} />)

  expect(screen.getByText('Everything here is archived.')).toBeInTheDocument()
  expect(screen.queryByText(/saved yet/)).toBeNull()

  await userEvent.click(screen.getByRole('button', { name: 'Show archived (1)' }))
  expect(screen.getByText('Move sign-in to the gateway')).toBeInTheDocument()
})

test('with nothing archived there is no button to show it', () => {
  render(<IndexPage index={index} selection={{}} now={now} />)

  expect(screen.queryByRole('button', { name: /archived/ })).toBeNull()
})

const answerChanges = (failingId?: string) => {
  const fetchMock = vi.fn(async (address: string, options?: RequestInit) =>
    options?.method === 'PUT' && failingId !== undefined && address.includes(failingId)
      ? new Response(JSON.stringify({ error: 'The disk is full.' }), { status: 500 })
      : new Response(JSON.stringify(options?.method === 'PUT' ? index.documents[0] : index), { status: 200 }),
  )
  vi.stubGlobal('fetch', fetchMock)

  return () =>
    fetchMock.mock.calls.flatMap(([address, options]) => (options?.method === 'PUT' ? [[address, options.body]] : []))
}

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.removeItem('workdesk-pinned-doc')
  window.history.replaceState(null, '', '/')
})

const PLAN_ARCHIVED_ADDRESS = '/api/doc/plan/acme-api/2026-12-16-090000-move-sign-in/archived'
const HANDOFF_ARCHIVED_ADDRESS = '/api/doc/handoff/billing/2020-01-01-090000-old-billing-work/archived'

test('several documents are ticked and archived together', async () => {
  const changesSent = answerChanges()
  render(<IndexPage index={index} selection={{}} now={now} />)

  expect(screen.queryByRole('button', { name: /^Archive \d/ })).toBeNull()
  await userEvent.click(screen.getByRole('checkbox', { name: 'Select Move sign-in to the gateway' }))
  await userEvent.click(screen.getByRole('checkbox', { name: 'Select Old billing work' }))
  expect(screen.getByText('2 selected')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Restore/ })).toBeNull()

  await userEvent.click(screen.getByRole('button', { name: 'Archive 2' }))

  expect(changesSent()).toEqual([
    [PLAN_ARCHIVED_ADDRESS, '{"isArchived":true}'],
    [HANDOFF_ARCHIVED_ADDRESS, '{"isArchived":true}'],
  ])
  await waitFor(() => expect(screen.queryByText(/selected/)).toBeNull())
})

test('archived documents that are ticked are restored together, apart from the active ones', async () => {
  const changesSent = answerChanges()
  const [plan, handoff] = index.documents
  render(<IndexPage index={{ ...index, documents: [plan, { ...handoff, isArchived: true }] }} selection={{}} now={now} />)
  await userEvent.click(screen.getByRole('button', { name: 'Show archived (1)' }))
  await userEvent.click(screen.getByRole('checkbox', { name: 'Select Move sign-in to the gateway' }))
  await userEvent.click(screen.getByRole('checkbox', { name: 'Select Old billing work' }))

  expect(screen.getByRole('button', { name: 'Archive 1' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Restore 1' }))

  expect(changesSent()).toEqual([[HANDOFF_ARCHIVED_ADDRESS, '{"isArchived":false}']])
  expect(await screen.findByText('1 selected')).toBeInTheDocument()
})

test('a ticked document that a filter hides is not archived', async () => {
  const changesSent = answerChanges()
  render(<IndexPage index={index} selection={{}} now={now} />)
  await userEvent.click(screen.getByRole('checkbox', { name: 'Select Move sign-in to the gateway' }))
  await userEvent.click(screen.getByRole('checkbox', { name: 'Select Old billing work' }))
  await userEvent.type(screen.getByRole('searchbox', { name: 'Filter documents' }), 'billing')

  await userEvent.click(screen.getByRole('button', { name: 'Archive 1' }))

  expect(changesSent()).toEqual([[HANDOFF_ARCHIVED_ADDRESS, '{"isArchived":true}']])
})

test('one button ticks everything, and a second one archives it', async () => {
  const changesSent = answerChanges()
  render(<IndexPage index={index} selection={{}} now={now} />)

  await userEvent.click(screen.getByRole('button', { name: 'Archive all (2)' }))
  expect(screen.getByText('2 selected')).toBeInTheDocument()
  expect(changesSent()).toEqual([])
  expect(screen.getByRole('button', { name: 'Archive 2' })).toHaveFocus()

  await userEvent.click(screen.getByRole('button', { name: 'Archive 2' }))

  expect(changesSent()).toEqual([
    [PLAN_ARCHIVED_ADDRESS, '{"isArchived":true}'],
    [HANDOFF_ARCHIVED_ADDRESS, '{"isArchived":true}'],
  ])
  await waitFor(() => expect(screen.queryByText(/selected/)).toBeNull())
})

test('archive all takes only the active documents that the filters show', async () => {
  const [plan, handoff] = index.documents
  const documents = [plan, { ...handoff, isArchived: true }]
  const { rerender } = render(<IndexPage index={{ ...index, documents }} selection={{}} now={now} />)
  await userEvent.click(screen.getByRole('button', { name: 'Show archived (1)' }))
  await userEvent.click(screen.getByRole('checkbox', { name: 'Select Old billing work' }))

  await userEvent.click(screen.getByRole('button', { name: 'Archive all (1)' }))
  expect(screen.getByRole('checkbox', { name: 'Select Move sign-in to the gateway' })).toBeChecked()
  expect(screen.getByRole('checkbox', { name: 'Select Old billing work' })).not.toBeChecked()

  rerender(<IndexPage index={{ ...index, documents }} selection={{ project: 'billing' }} now={now} />)
  expect(screen.queryByRole('button', { name: /^Archive all/ })).toBeNull()

  rerender(<IndexPage index={index} selection={{}} now={now} />)
  await userEvent.type(screen.getByRole('searchbox', { name: 'Filter documents' }), 'billing')
  expect(screen.getByRole('button', { name: 'Archive all (1)' })).toBeInTheDocument()
})

test('a document that could not be archived stays ticked, and the list names it and says why', async () => {
  answerChanges('old-billing-work')
  render(<IndexPage index={index} selection={{}} now={now} />)
  await userEvent.click(screen.getByRole('checkbox', { name: 'Select Move sign-in to the gateway' }))
  await userEvent.click(screen.getByRole('checkbox', { name: 'Select Old billing work' }))

  await userEvent.click(screen.getByRole('button', { name: 'Archive 2' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('Old billing work: The disk is full.')
  expect(screen.getByRole('checkbox', { name: 'Select Old billing work' })).toBeChecked()
  expect(screen.getByRole('checkbox', { name: 'Select Move sign-in to the gateway' })).not.toBeChecked()
})

test('the ticks can be cleared without changing anything', async () => {
  const changesSent = answerChanges()
  render(<IndexPage index={index} selection={{}} now={now} />)
  await userEvent.click(screen.getByRole('checkbox', { name: 'Select Old billing work' }))
  await userEvent.click(screen.getByRole('button', { name: 'Clear' }))

  expect(screen.getByRole('checkbox', { name: 'Select Old billing work' })).not.toBeChecked()
  expect(changesSent()).toEqual([])
})

test('up next launchpad shows unfinished active docs sorted by updatedAt with next step, time left, stale indicator, and resume copy', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

  const richIndex: IndexData = {
    ...index,
    documents: [
      {
        kind: 'handoff',
        project: 'billing',
        id: '2026-12-01-090000-stale-handoff',
        title: 'Stale billing handoff',
        progress: { done: 1, total: 3 },
        updatedAt: '2026-12-01T12:00:00Z',
        nextStep: { number: 2, text: 'Verify webhook retries' },
        minutesLeft: 15,
      },
      {
        kind: 'plan',
        project: 'acme-api',
        id: '2026-12-16-090000-move-sign-in',
        title: 'Move sign-in to the gateway',
        progress: { done: 2, total: 5 },
        updatedAt: '2026-12-16T10:00:00Z',
        nextStep: { number: 3, text: 'Remove legacy middleware' },
        minutesLeft: 25,
      },
      {
        kind: 'handoff',
        project: 'billing',
        id: '2020-01-01-090000-done-handoff',
        title: 'Completed handoff',
        progress: { done: 3, total: 3 },
        updatedAt: '2026-12-16T11:00:00Z',
      },
    ],
  }

  render(<IndexPage index={richIndex} selection={{}} now={now} />)

  const upNext = screen.getByRole('region', { name: 'Up next' })
  const items = within(upNext).getAllByRole('listitem')
  expect(items).toHaveLength(2)
  expect(items[0]).toHaveTextContent('Move sign-in to the gateway')
  expect(items[0]).toHaveTextContent('Remove legacy middleware')
  expect(items[0]).toHaveTextContent('~25 min left')
  expect(items[1]).toHaveTextContent('Stale billing handoff')
  expect(items[1]).toHaveTextContent('Verify webhook retries')
  expect(items[1]).toHaveTextContent('~15 min left')
  expect(items[1]).toHaveTextContent('15d quiet')

  await userEvent.click(within(upNext).getByRole('button', { name: 'Copy resume command for Move sign-in to the gateway' }))
  expect(writeText).toHaveBeenCalledWith('/workdesk:build 2026-12-16-090000-move-sign-in')

  await userEvent.click(within(upNext).getByRole('button', { name: 'Copy resume command for Stale billing handoff' }))
  expect(writeText).toHaveBeenCalledWith('/workdesk:pickup 2026-12-01-090000-stale-handoff')
})

test('quick win filter toggle appears for docs <= 20 min and filters the list', async () => {
  const timedIndex: IndexData = {
    ...index,
    documents: [
      { ...index.documents[0], minutesLeft: 45 },
      { kind: 'handoff', project: 'billing', id: '2026-12-16-080000-quick-fix', title: 'Quick cache fix', progress: { done: 0, total: 1 }, minutesLeft: 15 },
    ],
  }

  const { container } = render(<IndexPage index={timedIndex} selection={{}} now={now} />)
  const quickWinBtn = screen.getByRole('button', { name: 'Quick wins (< 20 min)' })

  await userEvent.click(quickWinBtn)
  expect(quickWinBtn).toHaveAttribute('aria-pressed', 'true')
  expect(within(dayCardsOf(container)).getByText('Quick cache fix')).toBeInTheDocument()
  expect(within(dayCardsOf(container)).queryByText('Move sign-in to the gateway')).toBeNull()
})

test('quick park form posts to /api/park with optional project, clears input, and confirms', async () => {
  const fetchMock = vi.fn(async (address: string) =>
    address === '/api/park'
      ? new Response(JSON.stringify({ kind: 'parking-lot', project: 'Workdesk', id: 'parking-lot', path: '/tmp/parking-lot.md', item: 'Check rate limit' }), { status: 200 })
      : new Response(JSON.stringify(index), { status: 200 }),
  )
  vi.stubGlobal('fetch', fetchMock)

  render(<IndexPage index={index} selection={{ project: 'acme-api' }} now={now} />)

  await userEvent.keyboard('n')
  const input = screen.getByRole('textbox', { name: 'Park a thought for later' })
  expect(input).toHaveFocus()

  await userEvent.type(input, 'Check rate limit')
  await userEvent.click(screen.getByRole('button', { name: 'Park' }))

  expect(fetchMock).toHaveBeenCalledWith(
    '/api/park',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ text: 'Check rate limit', project: 'acme-api' }),
    }),
  )
  expect(await screen.findByText('Parked to Parking Lot.')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Open Parking Lot' })).toHaveAttribute(
    'href',
    '/doc?kind=parking-lot&project=Workdesk&id=parking-lot',
  )
  expect(input).toHaveValue('')
})

test('debounced body search queries /api/search and displays matching snippets, and filter state persists in URL', async () => {
  const fetchMock = vi.fn(async (address: string) => {
    if (address.startsWith('/api/search')) {
      return new Response(
        JSON.stringify({
          query: 'jwt',
          results: [
            {
              kind: 'plan',
              project: 'acme-api',
              id: '2026-12-16-090000-move-sign-in',
              title: 'Move sign-in to the gateway',
              snippet: 'Validate JWT signature at the edge',
            },
          ],
        }),
        { status: 200 },
      )
    }

    return new Response(JSON.stringify({}), { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)

  const { unmount } = render(<IndexPage index={index} selection={{}} now={now} />)

  await userEvent.keyboard('/')
  const searchInput = screen.getByRole('searchbox', { name: 'Filter documents' })
  expect(searchInput).toHaveFocus()

  await userEvent.type(searchInput, 'jwt')
  expect(await screen.findByText('Validate JWT signature at the edge')).toBeInTheDocument()
  expect(window.location.search).toContain('q=jwt')

  await userEvent.click(screen.getByRole('button', { name: 'Hide all done' }))
  expect(window.location.search).toContain('hideDone=1')

  // Remounting restores search and hideDone from URL query params
  unmount()
  render(<IndexPage index={index} selection={{}} now={now} />)
  expect(screen.getByRole('searchbox', { name: 'Filter documents' })).toHaveValue('jwt')
  expect(screen.getByRole('button', { name: 'Show all done' })).toBeInTheDocument()

  // Escape clears search
  await userEvent.keyboard('{Escape}')
  expect(screen.getByRole('searchbox', { name: 'Filter documents' })).toHaveValue('')
})

test('weekly spend pill appears in the desk header when /api/spend returns positive spend', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (address: string) =>
      address.startsWith('/api/spend')
        ? new Response(
            JSON.stringify({ days: 7, totalUsd: 1.42, cacheHitRate: 0.84, sessions: 5, byModel: {} }),
            { status: 200 },
          )
        : new Response(JSON.stringify({}), { status: 404 }),
    ),
  )

  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <IndexPage index={index} selection={{}} now={now} />
    </SWRConfig>,
  )

  const spendPill = await screen.findByText('All projects · 7d est: $1.42 · 84% cache')
  expect(spendPill).toBeInTheDocument()
  expect(spendPill).toHaveAttribute('title', expect.stringMatching(/estimate/i))
})

test('weekly spend changes with the project filter and late responses stay under their own project', async () => {
  const pending = new Map<string, (response: Response) => void>()
  vi.stubGlobal('fetch', vi.fn((address: string) => {
    if (address.startsWith('/api/spend')) {
      return new Promise<Response>(resolve => pending.set(address, resolve))
    }

    return Promise.resolve(new Response(JSON.stringify({}), { status: 404 }))
  }))
  const response = (totalUsd: number, cacheHitRate: number, unpricedTokens = 0) => new Response(JSON.stringify({
    days: 7, totalUsd, cacheHitRate, sessions: 1, byModel: {}, unpricedTokens,
  }), { status: 200 })
  const config = { provider: () => new Map() }
  const page = (project?: string) => (
    <SWRConfig value={config}>
      <IndexPage index={index} selection={{ project }} now={now} />
    </SWRConfig>
  )
  const { rerender } = render(page())
  const globalRequest = '/api/spend?days=7'
  const billingRequest = '/api/spend?days=7&project=billing'
  const apiRequest = '/api/spend?days=7&project=acme-api'
  await waitFor(() => expect(pending.has(globalRequest)).toBe(true))
  await act(async () => pending.get(globalRequest)?.(response(8.12, 0.8)))
  const globalLabel = 'All projects · 7d est: $8.12 · 80% cache'
  expect(await screen.findByText(globalLabel)).toBeInTheDocument()

  rerender(page('billing'))
  await waitFor(() => expect(pending.has(billingRequest)).toBe(true))
  expect(screen.queryByText(globalLabel)).not.toBeInTheDocument()
  rerender(page('acme-api'))
  await waitFor(() => expect(pending.has(apiRequest)).toBe(true))
  await act(async () => pending.get(apiRequest)?.(response(3.25, 0.95, 5000)))
  const apiLabel = 'acme-api · 7d est: $3.25 · 95% cache · + 5k unpriced'
  expect(await screen.findByText(apiLabel)).toBeInTheDocument()

  await act(async () => pending.get(billingRequest)?.(response(0.72, 0.2)))
  const billingLabel = 'billing · 7d est: $0.72 · 20% cache'
  expect(screen.getByText(apiLabel)).toBeInTheDocument()
  expect(screen.queryByText(billingLabel)).not.toBeInTheDocument()

  rerender(page('billing'))
  expect(await screen.findByText(billingLabel)).toBeInTheDocument()
  expect(screen.queryByText(apiLabel)).not.toBeInTheDocument()
  rerender(page())
  expect(await screen.findByText(globalLabel)).toBeInTheDocument()
})

test('weekly spend requests encode the selected project and display its zero reported charge', async () => {
  const project = 'api & services'
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({
    days: 7, totalUsd: 0, cacheHitRate: 0, sessions: 0, byModel: {},
  }), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <IndexPage index={index} selection={{ project }} now={now} />
    </SWRConfig>,
  )
  expect(await screen.findByText(/7d est: \$0\.00 · 0% cache/)).toBeInTheDocument()
  expect(fetchMock).toHaveBeenCalledWith('/api/spend?days=7&project=api+%26+services')
})

test('projects with Claude usage and no saved documents remain selectable and show their weekly estimate', async () => {
  const spendResponse = (address: string) => ({
    days: 7, totalUsd: address.includes('project=') ? 0.88 : 4.2,
    cacheHitRate: 0.8, sessions: 2, byModel: { sonnet: { usd: 0.88 } },
    projects: ['billing', 'new-project'], unknownProjectUsd: 0.35,
    from: '2026-12-17T13:00:00Z', to: '2026-12-24T13:00:00Z', unpricedTokens: 2500,
    calendarWeekFrom: '2026-12-17T00:00:00Z', calendarWeekUsd: address.includes('project=') ? 1.04 : 5.62,
  })
  vi.stubGlobal('fetch', vi.fn(async (address: string) => new Response(JSON.stringify(spendResponse(address)), { status: 200 })))
  const config = { provider: () => new Map() }
  const page = (project?: string) => (
    <SWRConfig value={config}>
      <IndexPage index={index} selection={{ project }} now={now} />
    </SWRConfig>
  )
  const { rerender } = render(page())
  const projectLink = await screen.findByRole('link', { name: /^new-project\s*0$/ })
  expect(projectLink).toHaveAttribute('href', '/?project=new-project')
  const total = await screen.findByText(/All projects · 7d est: \$4\.20/)
  expect(total).toHaveAttribute('title', expect.stringContaining('Window:'))
  expect(total).toHaveAttribute('title', expect.stringContaining('$0.35 belongs to projects whose names could not be determined'))
  expect(total).toHaveAttribute('title', expect.stringContaining('Unpriced token costs are excluded'))
  await userEvent.click(total)
  expect(total.closest('details')).toHaveAttribute('open')
  expect(screen.getByText(/Workdesk estimate since then: \$5\.62/)).toHaveTextContent('Earlier hours account for $1.42')

  rerender(page('new-project'))
  expect(await screen.findByText(/new-project · 7d est: \$0\.88/)).toBeInTheDocument()
  const emptyMessage = screen.getByText((_, element) => element?.tagName === 'P' && element.textContent === 'Nothing is saved for new-project yet.')
  expect(emptyMessage).toBeInTheDocument()
  expect(emptyMessage.querySelector('code')).toHaveTextContent('new-project')
  expect(screen.getByRole('link', { name: /^new-project\s*0$/ })).toHaveAttribute('aria-current', 'true')
})

test('parking-lot documents are excluded from Up next even when most recently updated', () => {
  const withParkingLot: IndexData = {
    kinds: {
      ...index.kinds,
      'parking-lot': { label: 'Parking lot', pluralLabel: 'Parking Lot', tone: 'amber', titleLabel: 'title', attributesLabel: 'Fields' },
    },
    documents: [
      {
        kind: 'parking-lot',
        project: 'Workdesk',
        id: 'parking-lot',
        title: 'Parking Lot',
        progress: { done: 0, total: 3 },
        updatedAt: '2026-12-24T12:00:00Z',
        nextStep: { number: 1, text: 'Random parked distraction' },
      },
      {
        kind: 'plan',
        project: 'acme-api',
        id: '2026-12-16-090000-move-sign-in',
        title: 'Move sign-in to the gateway',
        progress: { done: 2, total: 5 },
        updatedAt: '2026-12-16T09:00:00Z',
        nextStep: { number: 3, text: 'Remove legacy middleware' },
      },
    ],
  }

  const { container } = render(<IndexPage index={withParkingLot} selection={{}} now={now} />)

  const upNext = screen.getByRole('region', { name: 'Up next' })
  expect(within(upNext).getByText('Move sign-in to the gateway')).toBeInTheDocument()
  expect(within(upNext).queryByText('Parking Lot')).toBeNull()
  expect(within(dayCardsOf(container)).getByText('Parking Lot')).toBeInTheDocument()
})

test('pinning keeps a document #1 in Up next across newer updates and clears when completed or archived', async () => {
  const sixDocs: IndexData = {
    ...index,
    documents: [
      { kind: 'plan', project: 'acme-api', id: '2026-12-10-090000-oldest-plan', title: 'Oldest plan', progress: { done: 1, total: 4 }, updatedAt: '2026-12-10T09:00:00Z' },
      { kind: 'plan', project: 'acme-api', id: '2026-12-11-090000-plan-2', title: 'Plan two', progress: { done: 1, total: 4 }, updatedAt: '2026-12-11T09:00:00Z' },
      { kind: 'plan', project: 'acme-api', id: '2026-12-12-090000-plan-3', title: 'Plan three', progress: { done: 1, total: 4 }, updatedAt: '2026-12-12T09:00:00Z' },
      { kind: 'plan', project: 'acme-api', id: '2026-12-13-090000-plan-4', title: 'Plan four', progress: { done: 1, total: 4 }, updatedAt: '2026-12-13T09:00:00Z' },
      { kind: 'plan', project: 'acme-api', id: '2026-12-14-090000-plan-5', title: 'Plan five', progress: { done: 1, total: 4 }, updatedAt: '2026-12-14T09:00:00Z' },
      { kind: 'plan', project: 'acme-api', id: '2026-12-15-090000-newest-plan', title: 'Newest plan', progress: { done: 1, total: 4 }, updatedAt: '2026-12-15T09:00:00Z' },
    ],
  }

  const { rerender } = render(<IndexPage index={sixDocs} selection={{}} now={now} />)

  // Initially Oldest plan is outside top 5 in Up next, so pin it from its row
  const upNext = screen.getByRole('region', { name: 'Up next' })
  expect(within(upNext).queryByText('Oldest plan')).toBeNull()

  await userEvent.click(screen.getByRole('button', { name: 'Pin Oldest plan' }))
  expect(window.localStorage.getItem('workdesk-pinned-doc')).toBe(
    '/doc?kind=plan&project=acme-api&id=2026-12-10-090000-oldest-plan',
  )

  const itemsAfterPin = within(upNext).getAllByRole('listitem')
  expect(itemsAfterPin).toHaveLength(5)
  expect(itemsAfterPin[0]).toHaveTextContent('Oldest plan')
  expect(itemsAfterPin[0]).toHaveTextContent('Pinned')

  // Even when a newer document is added, Oldest plan stays #1
  rerender(
    <IndexPage
      index={{
        ...sixDocs,
        documents: [
          ...sixDocs.documents,
          { kind: 'plan', project: 'acme-api', id: '2026-12-16-110000-brand-new', title: 'Brand new plan', progress: { done: 0, total: 2 }, updatedAt: '2026-12-16T11:00:00Z' },
        ],
      }}
      selection={{}}
      now={now}
    />,
  )
  expect(within(upNext).getAllByRole('listitem')[0]).toHaveTextContent('Oldest plan')

  // Completing the pinned document clears the pin from localStorage
  rerender(
    <IndexPage
      index={{
        ...sixDocs,
        documents: sixDocs.documents.map(doc =>
          doc.id === '2026-12-10-090000-oldest-plan' ? { ...doc, progress: { done: 4, total: 4 } } : doc,
        ),
      }}
      selection={{}}
      now={now}
    />,
  )
  await waitFor(() => expect(window.localStorage.getItem('workdesk-pinned-doc')).toBeNull())

  // Pinning Plan two and then archiving it also clears the pin
  await userEvent.click(within(upNext).getByRole('button', { name: /Pin Plan two/ }))
  expect(window.localStorage.getItem('workdesk-pinned-doc')).toBe(
    '/doc?kind=plan&project=acme-api&id=2026-12-11-090000-plan-2',
  )
  rerender(
    <IndexPage
      index={{
        ...sixDocs,
        documents: sixDocs.documents.map(doc =>
          doc.id === '2026-12-11-090000-plan-2' ? { ...doc, isArchived: true } : doc,
        ),
      }}
      selection={{}}
      now={now}
    />,
  )
  await waitFor(() => expect(window.localStorage.getItem('workdesk-pinned-doc')).toBeNull())
})

test('linked handoff and plan pairs are grouped into one Up next card with a link to the paired document', () => {
  const pairedIndex: IndexData = {
    ...index,
    documents: [
      {
        kind: 'plan',
        project: 'acme-api',
        id: '2026-12-16-090000-move-sign-in',
        title: 'Move sign-in to the gateway',
        progress: { done: 2, total: 5 },
        updatedAt: '2026-12-16T09:00:00Z',
        nextStep: { number: 3, text: 'Remove legacy middleware' },
      },
      {
        kind: 'handoff',
        project: 'acme-api',
        id: '2026-12-16-120000-gateway-handoff',
        title: 'Gateway handoff',
        progress: { done: 1, total: 2 },
        updatedAt: '2026-12-16T12:00:00Z',
        linkedPlanAddress: 'plan/acme-api/2026-12-16-090000-move-sign-in',
      },
      {
        kind: 'handoff',
        project: 'billing',
        id: '2026-12-16-100000-other-handoff',
        title: 'Other billing work',
        progress: { done: 0, total: 2 },
        updatedAt: '2026-12-16T10:00:00Z',
      },
    ],
  }

  render(<IndexPage index={pairedIndex} selection={{}} now={now} />)

  const upNext = screen.getByRole('region', { name: 'Up next' })
  const items = within(upNext).getAllByRole('listitem')
  expect(items).toHaveLength(2)
  expect(items[0]).toHaveTextContent('Move sign-in to the gateway')
  expect(within(items[0]).getByRole('link', { name: /Paired handoff: Gateway handoff/ })).toHaveAttribute(
    'href',
    '/doc?kind=handoff&project=acme-api&id=2026-12-16-120000-gateway-handoff',
  )
  expect(items[1]).toHaveTextContent('Other billing work')
})

test('archive shows a 5-second undo toast that restores the archived document when clicked', async () => {
  const changesSent = answerChanges()
  render(<IndexPage index={index} selection={{}} now={now} />)

  await userEvent.click(screen.getByRole('checkbox', { name: 'Select Move sign-in to the gateway' }))
  await userEvent.click(screen.getByRole('button', { name: 'Archive 1' }))

  const toast = (await screen.findByText('Archived 1 document.')).closest('[role="status"]') as HTMLElement
  expect(toast).not.toBeNull()
  expect(toast).toHaveAttribute('aria-live', 'polite')

  await userEvent.click(within(toast).getByRole('button', { name: 'Undo' }))

  expect(changesSent()).toEqual([
    [PLAN_ARCHIVED_ADDRESS, '{"isArchived":true}'],
    [PLAN_ARCHIVED_ADDRESS, '{"isArchived":false}'],
  ])
  await waitFor(() => expect(screen.queryByText('Archived 1 document.')).toBeNull())
})

test('filter links preserve active query params and popstate restores URL filter state', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ error: 'Search index down' }), { status: 500 })),
  )

  render(<IndexPage index={index} selection={{}} now={now} />)

  await userEvent.type(screen.getByRole('searchbox', { name: 'Filter documents' }), 'gateway')
  await userEvent.click(screen.getByRole('button', { name: 'Hide all done' }))

  expect(await screen.findByText('Full-text search unavailable; showing title, project, and branch matches.')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /Plans/ })).toHaveAttribute('href', '/?kind=plan&q=gateway&hideDone=1')

  // Simulate browser Back to cleared URL
  act(() => {
    window.history.pushState(null, '', '/?q=billing')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })

  await waitFor(() => {
    expect(screen.getByRole('searchbox', { name: 'Filter documents' })).toHaveValue('billing')
    expect(screen.getByRole('button', { name: 'Hide all done' })).toBeInTheDocument()
  })
})

test('backticked titles render inline code in list rows and Up next and match search without backticks', async () => {
  const withBackticks: IndexData = {
    kinds: {
      plan: { label: 'Plan', pluralLabel: 'Plans', tone: 'violet', titleLabel: 'title', attributesLabel: 'Fields' },
    },
    documents: [
      {
        kind: 'plan',
        project: 'acme-api',
        id: '2026-12-16-090000-migrate-acme-api',
        title: 'Migrate `acme-api` to v2',
        progress: { done: 0, total: 2 },
        updatedAt: '2026-12-16T09:00:00Z',
      },
    ],
  }

  const { container } = render(<IndexPage index={withBackticks} selection={{}} now={now} />)
  const upNext = screen.getByRole('region', { name: 'Up next' })
  const upNextLink = within(upNext).getByRole('link', { name: /Migrate acme-api to v2/ })
  expect(upNextLink.textContent).not.toContain('`')
  expect(upNextLink.querySelector('code')).toHaveTextContent('acme-api')

  const dayLink = within(dayCardsOf(container)).getByRole('link', { name: /Migrate acme-api to v2/ })
  expect(dayLink.textContent).not.toContain('`')
  expect(dayLink.querySelector('code')).toHaveTextContent('acme-api')

  const selectBox = screen.getByRole('checkbox', { name: 'Select Migrate acme-api to v2' })
  expect(selectBox).toBeInTheDocument()

  await userEvent.type(screen.getByRole('searchbox', { name: 'Filter documents' }), 'migrate acme-api')
  expect(within(dayCardsOf(container)).getByRole('link', { name: /Migrate acme-api to v2/ })).toBeInTheDocument()
})

test('collapsible build lessons panel renders on index and plan views, links to plans, scopes by project, and hides when empty or on non-plan kinds', async () => {
  const lessons = Array.from({ length: 6 }, (_, position) => ({
    project: 'acme-api',
    plan: `2026-12-1${position}-090000-plan-${position + 1}`,
    planTitle: position === 0 ? 'Migrate `acme-api` auth' : position === 5 ? undefined : `Plan ${position + 1}`,
    context: position === 1 ? 'review' : String(position + 1),
    from: 'sonnet',
    to: 'opus',
    why: `Reason ${position + 1}`,
    lesson: `Lesson ${position + 1}`,
    recordedAt: `2026-12-1${position}T12:00:00Z`,
  }))

  const fetchMock = vi.fn(async (address: string) => {
    if (address === '/api/build-lessons' || address === '/api/build-lessons?project=acme-api') {
      return new Response(JSON.stringify({ lessons }), { status: 200 })
    }
    if (address === '/api/build-lessons?project=billing') {
      return new Response(JSON.stringify({ lessons: [] }), { status: 200 })
    }

    return new Response(JSON.stringify({}), { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)

  const config = { provider: () => new Map() }
  const renderPage = (selection: { kind?: string; project?: string }) => (
    <SWRConfig value={config}>
      <IndexPage index={index} selection={selection} now={now} />
    </SWRConfig>
  )

  const { rerender } = render(renderPage({}))

  const region = await screen.findByRole('region', { name: 'Build lessons' })
  const details = region.querySelector('details')!
  expect(details).not.toHaveAttribute('open')
  expect(within(region).getByText('Build lessons (6)')).toBeInTheDocument()
  expect(within(region).getByText('All projects')).toBeInTheDocument()

  await userEvent.click(within(region).getByText('Build lessons (6)'))
  expect(details).toHaveAttribute('open')
  expect(within(region).getAllByRole('listitem')).toHaveLength(5)
  expect(within(region).queryByText(/Lesson 6/)).toBeNull()

  const planLink = within(region).getByRole('link', { name: /Migrate acme-api auth/ })
  expect(planLink).toHaveAttribute('href', '/doc?kind=plan&project=acme-api&id=2026-12-10-090000-plan-1')
  expect(planLink.querySelector('code')).toHaveTextContent('acme-api')
  expect(within(region).getByText('Whole-plan review')).toBeInTheDocument()
  expect(within(region).getAllByText('sonnet → opus').length).toBeGreaterThan(0)
  expect(within(region).getByText(/Reason 1/)).toBeInTheDocument()
  expect(within(region).getByText(/Lesson 1/)).toBeInTheDocument()

  await userEvent.click(within(region).getByRole('button', { name: 'Show all 6' }))
  expect(within(region).getAllByRole('listitem')).toHaveLength(6)
  expect(within(region).getByText(/Lesson 6/)).toBeInTheDocument()
  // Deleted plan (missing planTitle) renders as plain text rather than a broken link
  expect(within(region).getByText('2026-12-15-090000-plan-6')).toBeInTheDocument()
  expect(within(region).queryByRole('link', { name: '2026-12-15-090000-plan-6' })).toBeNull()

  // Hidden on non-plan kinds (e.g. handoff)
  rerender(renderPage({ kind: 'handoff' }))
  expect(screen.queryByRole('region', { name: 'Build lessons' })).toBeNull()

  // Visible on kind: 'plan' and scoped to project
  rerender(renderPage({ kind: 'plan', project: 'acme-api' }))
  const projectRegion = await screen.findByRole('region', { name: 'Build lessons' })
  expect(within(projectRegion.querySelector('summary')!).getByText('acme-api')).toBeInTheDocument()
  expect(fetchMock).toHaveBeenCalledWith('/api/build-lessons?project=acme-api')

  // Hidden when empty for another project
  rerender(renderPage({ project: 'billing' }))
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Build lessons' })).toBeNull())
})
