import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import type { IndexData } from '@/lib/api'
import { IndexPage } from '@/components/index-page'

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
  render(<IndexPage index={index} selection={{}} now={now} />)
  const links = screen.getAllByRole('link', { name: /gateway|Old billing/ })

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

test('a document of several repositories is listed under each of them', async () => {
  const epic = { kind: 'epic', project: 'Workdesk', id: '2026-12-16-100000-faster-checkout', title: 'Faster Checkout', repositories: ['billing', 'shop-web'] }
  const withEpic: IndexData = {
    kinds: { ...index.kinds, epic: { label: 'Epic', pluralLabel: 'Epics', titleLabel: 'title', attributesLabel: 'Epic' } },
    documents: [...index.documents, epic],
  }
  const { rerender } = render(<IndexPage index={withEpic} selection={{ project: 'shop-web' }} now={now} />)

  expect(screen.getByRole('link', { name: /Faster Checkout/ })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /Shop Web\s*1/ })).toHaveAttribute('href', '/?project=shop-web')
  expect(screen.getByRole('link', { name: /Billing\s*2/ })).toBeInTheDocument()

  rerender(<IndexPage index={withEpic} selection={{}} now={now} />)
  await userEvent.type(screen.getByRole('searchbox', { name: 'Filter documents' }), 'shop web')
  expect(screen.getByRole('link', { name: /Faster Checkout/ })).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: /Move sign-in/ })).not.toBeInTheDocument()
})

test('a project is named in title case, keeps its address, and is found by either name', async () => {
  render(<IndexPage index={index} selection={{ project: 'acme-api' }} now={now} />)

  expect(screen.getByRole('heading', { name: /Everything in Acme API/ })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /^Acme API\s*1/ })).toHaveAttribute('href', '/?project=acme-api')
  for (const typed of ['acme api', 'acme-api']) {
    await userEvent.clear(screen.getByRole('searchbox', { name: 'Filter documents' }))
    await userEvent.type(screen.getByRole('searchbox', { name: 'Filter documents' }), typed)
    expect(screen.getByText('Move sign-in to the gateway')).toBeInTheDocument()
  }
})

test('an empty list names the command that writes each kind', () => {
  render(<IndexPage index={index} selection={{ project: 'nowhere' }} now={now} />)

  expect(screen.getByText('Nothing is saved for Nowhere yet.')).toBeInTheDocument()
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
  render(<IndexPage index={index} selection={{}} now={now} />)

  const input = screen.getByRole('searchbox', { name: 'Filter documents' })
  await userEvent.type(input, 'billing')

  expect(screen.getByText('Old billing work')).toBeInTheDocument()
  expect(screen.queryByText('Move sign-in to the gateway')).toBeNull()

  await userEvent.click(screen.getByRole('button', { name: 'Clear filter' }))
  expect(screen.getByText('Move sign-in to the gateway')).toBeInTheDocument()

  await userEvent.type(input, 'main')
  expect(screen.getByText('Move sign-in to the gateway')).toBeInTheDocument()
  expect(screen.queryByText('Old billing work')).toBeNull()

  await userEvent.clear(input)
  await userEvent.type(input, 'nonexistent')
  expect(screen.getByText('No matching documents.')).toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
  expect(screen.getByText('Move sign-in to the gateway')).toBeInTheDocument()
  expect(screen.getByText('Old billing work')).toBeInTheDocument()
})

test('hide all done toggle hides completed documents and can show them again', async () => {
  render(<IndexPage index={index} selection={{}} now={now} />)

  await userEvent.click(screen.getByRole('button', { name: 'Hide all done' }))
  expect(screen.getByText('Move sign-in to the gateway')).toBeInTheDocument()
  expect(screen.queryByText('Old billing work')).toBeNull()

  await userEvent.click(screen.getByRole('button', { name: 'Show all done' }))
  expect(screen.getByText('Old billing work')).toBeInTheDocument()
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

afterEach(() => vi.unstubAllGlobals())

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
