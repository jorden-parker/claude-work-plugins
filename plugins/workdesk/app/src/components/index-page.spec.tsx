import { render, screen } from '@testing-library/react'

import type { IndexData } from '@/lib/api'
import { IndexPage } from '@/components/index-page'

const index: IndexData = {
  kinds: {
    handoff: { label: 'Handoff', pluralLabel: 'Handoffs', tone: 'amber', command: '/workdesk:handoff', commandPurpose: 'saves a handoff of the session', titleLabel: 'title', attributesLabel: 'Fields' },
    plan: { label: 'Plan', pluralLabel: 'Plans', tone: 'violet', command: '/workdesk:plan', commandPurpose: 'plans a piece of work', titleLabel: 'title', attributesLabel: 'Fields' },
    'release-notes': { label: 'Release notes', pluralLabel: 'Release notes', titleLabel: 'title', attributesLabel: 'Fields' },
  },
  documents: [
    { kind: 'plan', project: 'acme-api', id: '2026-12-16-090000-move-sign-in', title: 'Move sign-in to the gateway', branch: 'main' },
    { kind: 'handoff', project: 'billing', id: '2020-01-01-090000-old-billing-work', title: 'Old billing work' },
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

test('an empty list names the command that writes each kind', () => {
  render(<IndexPage index={index} selection={{ project: 'nowhere' }} now={now} />)

  expect(screen.getByText('Nothing is saved for nowhere yet.')).toBeInTheDocument()
  expect(screen.getByText('/workdesk:plan')).toBeInTheDocument()
  expect(screen.getByText('/workdesk:handoff')).toBeInTheDocument()
})

test('an empty kind with no command says only that nothing is saved', () => {
  render(<IndexPage index={index} selection={{ kind: 'release-notes' }} now={now} />)

  expect(screen.getByText('No release notes are saved yet.')).toBeInTheDocument()
  expect(screen.queryByText(/In Claude Code/)).toBeNull()
})
