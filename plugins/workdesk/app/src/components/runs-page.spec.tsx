import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SWRConfig } from 'swr'

import { RunStatusCard } from '@/components/run-status-card'
import { RunsPage } from '@/components/runs-page'
import { SiteHeader } from '@/components/site-header'
import type { IndexData, RunSummary } from '@/lib/api'
import { resumeCommandForRun } from '@/lib/runs'

const NOW = new Date('2026-12-31T15:30:00Z')

const SAMPLE_INDEX: IndexData = {
  kinds: {
    plan: { label: 'Plan', pluralLabel: 'Plans', tone: 'violet', titleLabel: 'title', attributesLabel: 'Fields' },
  },
  documents: [
    {
      kind: 'plan',
      project: 'acme-api',
      id: '2026-12-31-140000-auth-gateway',
      title: 'Migrate auth gateway',
      progress: { done: 1, total: 3 },
    },
  ],
}

const ACTIVE_RUN: RunSummary = {
  runId: 'run-active-1',
  graphName: 'build-graph',
  title: 'Build auth gateway step 2',
  startedAt: '2026-12-31T15:25:00Z',
  docId: '2026-12-31-140000-auth-gateway',
  planPath: '/desk/Plans/auth.md',
  status: 'running',
  currentNode: 'STEP_EDITOR',
  supersteps: 4,
  totalUsd: 0.0842,
  maxRunUsd: 2.5,
  updatedAt: '2026-12-31T15:29:45Z',
  pauseReason: null,
  telemetry: {
    cacheHitRate: 0.87,
    totalTurns: 7,
    byAgent: {
      STEP_EDITOR: { usd: 0.052, turns: 5, cacheHitRate: 0.9, model: 'claude-sonnet-4-5' },
      VERIFIER: { usd: 0.0322, turns: 2, cacheHitRate: 0.78, model: 'claude-haiku-4-5' },
    },
  },
  loopCounts: { stepAttempts: 1 },
  events: [
    {
      seq: 1,
      ts: '2026-12-31T15:25:05Z',
      node: 'SELECT_STEP',
      kind: 'node_start',
      summary: 'Selected step 2: Add rate limiter',
    },
    {
      seq: 2,
      ts: '2026-12-31T15:26:12Z',
      node: 'STEP_EDITOR',
      kind: 'tool',
      tool: 'Read',
      summary: 'Read src/middleware/rate-limit.ts',
      turn: 1,
    },
    {
      seq: 3,
      ts: '2026-12-31T15:27:30Z',
      node: 'STEP_EDITOR',
      kind: 'tool',
      tool: 'Edit',
      summary: 'Edited src/middleware/rate-limit.ts',
      turn: 2,
      usd: 0.0124,
    },
    {
      seq: 4,
      ts: '2026-12-31T15:28:40Z',
      node: 'VERIFIER',
      kind: 'tool',
      tool: 'Bash',
      summary: 'Running npm test -- auth',
      turn: 3,
    },
    {
      seq: 5,
      ts: '2026-12-31T15:29:15Z',
      node: 'VERIFIER',
      kind: 'check',
      summary: 'All 14 auth tests passed',
      turn: 4,
      usd: 0.0085,
    },
  ],
}

const PAUSED_RUN: RunSummary = {
  runId: 'run-paused-2',
  graphName: 'plan-graph',
  title: 'Plan billing webhooks',
  startedAt: '2026-12-31T15:10:00Z',
  docId: null,
  planPath: null,
  status: 'paused',
  currentNode: 'OPUS_RESCUE',
  supersteps: 6,
  totalUsd: 0.215,
  maxRunUsd: 1.0,
  updatedAt: '2026-12-31T15:20:00Z',
  pauseReason: {
    code: 'approve_opus',
    message: 'Circuit breaker triggered; approve Opus rescue?',
    choices: [
      { key: 'Enter', label: 'Run Opus rescue' },
      { key: 'q', label: 'Pause run' },
    ],
  },
  telemetry: {
    cacheHitRate: 0.72,
    totalTurns: 9,
    byAgent: {
      DRAFTER: { usd: 0.215, turns: 9, model: 'claude-sonnet-4-5' },
    },
  },
  loopCounts: {},
}

const COMPLETED_RUN: RunSummary = {
  runId: 'run-done-3',
  graphName: 'inspect-graph',
  docId: null,
  planPath: null,
  status: 'completed',
  currentNode: null,
  supersteps: 3,
  totalUsd: 0.0195,
  maxRunUsd: null,
  updatedAt: '2026-12-31T15:30:00Z',
  pauseReason: null,
  telemetry: {
    cacheHitRate: 0.91,
    totalTurns: 3,
    byAgent: {
      INSPECTOR: { usd: 0.0195, turns: 3 },
    },
  },
  loopCounts: {},
}

afterEach(() => {
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

test('empty state shows friendly card with copyable starter commands', () => {
  render(<RunsPage initialRuns={[]} now={NOW} />)

  expect(screen.getByRole('heading', { name: 'Agent Runs' })).toBeInTheDocument()
  expect(screen.getByText('Idle')).toBeInTheDocument()
  expect(screen.getByText('No agent runs yet')).toBeInTheDocument()
  expect(screen.getByText(/workdesk ai prompt/)).toBeInTheDocument()
  expect(screen.getByText(/workdesk ai inspect http:\/\/localhost:3000/)).toBeInTheDocument()
  expect(screen.getByText(/workdesk ai plan/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Copy Enhance a prompt command' })).toBeInTheDocument()
})

test('renders active, paused, and completed runs, auto-selects active run, and switches runs on click', async () => {
  render(<RunsPage initialRuns={[COMPLETED_RUN, PAUSED_RUN, ACTIVE_RUN]} initialIndex={SAMPLE_INDEX} now={NOW} />)

  expect(screen.getByText('Live · updating every 1s')).toBeInTheDocument()

  const runList = screen.getByRole('complementary', { name: 'Agent runs list' })
  const cards = within(runList).getAllByRole('button')
  // Sorted newest-first: COMPLETED_RUN (15:30:00), ACTIVE_RUN (15:29:45), PAUSED_RUN (15:20:00)
  expect(cards).toHaveLength(3)
  expect(cards[0]).toHaveTextContent('run-done-3')
  expect(cards[1]).toHaveTextContent('Build auth gateway step 2')
  expect(cards[2]).toHaveTextContent('Plan billing webhooks')

  // Active run is auto-selected over newer completed run
  const monitor = screen.getByRole('region', { name: 'Selected run monitor' })
  expect(within(monitor).getByRole('heading', { name: 'Build auth gateway step 2' })).toBeInTheDocument()
  expect(within(monitor).getByText('5m 0s')).toBeInTheDocument()
  expect(within(monitor).getByText('$0.0842')).toBeInTheDocument()
  expect(within(monitor).getByText('/ $2.50')).toBeInTheDocument()
  expect(within(monitor).getByRole('progressbar', { name: 'Run budget usage' })).toBeInTheDocument()
  expect(within(monitor).getByRole('link', { name: 'Migrate auth gateway' })).toHaveAttribute(
    'href',
    '/doc?kind=plan&project=acme-api&id=2026-12-31-140000-auth-gateway',
  )

  // Per-agent cost strip
  const agents = within(monitor).getByRole('region', { name: 'Per-agent cost breakdown' })
  expect(within(agents).getByText('STEP_EDITOR')).toBeInTheDocument()
  expect(within(agents).getByText('claude-sonnet-4-5')).toBeInTheDocument()
  expect(within(agents).getByText('$0.0520')).toBeInTheDocument()
  expect(within(agents).getByText('VERIFIER')).toBeInTheDocument()
  expect(within(agents).getByText('$0.0322')).toBeInTheDocument()

  // Live tool events timeline defaults to newest-first and toggles to chronological
  const timeline = within(monitor).getByRole('list', { name: 'Live tool and activity timeline' })
  const itemsNewest = within(timeline).getAllByRole('listitem')
  expect(itemsNewest).toHaveLength(5)
  expect(itemsNewest[0]).toHaveTextContent('All 14 auth tests passed')
  expect(itemsNewest[0]).toHaveTextContent('15:29:15')
  expect(itemsNewest[0]).toHaveTextContent('t4')
  expect(itemsNewest[0]).toHaveTextContent('$0.0085')
  expect(itemsNewest[4]).toHaveTextContent('Selected step 2: Add rate limiter')

  await userEvent.click(within(monitor).getByRole('button', { name: 'Chronological' }))
  const itemsChrono = within(timeline).getAllByRole('listitem')
  expect(itemsChrono[0]).toHaveTextContent('Selected step 2: Add rate limiter')
  expect(itemsChrono[4]).toHaveTextContent('All 14 auth tests passed')

  // Switch to paused run and check pause banner + legacy empty-events notice
  await userEvent.click(cards[2])
  expect(within(monitor).getByRole('heading', { name: 'Plan billing webhooks' })).toBeInTheDocument()
  const pauseBanner = within(monitor).getByRole('status', { name: 'Run pause reason' })
  expect(pauseBanner).toHaveTextContent('Circuit breaker triggered; approve Opus rescue?')
  expect(pauseBanner).toHaveTextContent('[Enter]')
  expect(pauseBanner).toHaveTextContent('Run Opus rescue')
  expect(pauseBanner).toHaveTextContent('workdesk plan --resume run-paused-2')
  expect(within(pauseBanner).getByRole('button', { name: 'Copy resume command workdesk plan --resume run-paused-2' })).toBeInTheDocument()
  expect(within(monitor).getByText('Step-level telemetry recorded; live tool events appear for newer runs.')).toBeInTheDocument()
})

test('filter pills filter runs by status and update counts', async () => {
  render(<RunsPage initialRuns={[ACTIVE_RUN, PAUSED_RUN, COMPLETED_RUN]} now={NOW} />)

  const filterGroup = screen.getByRole('group', { name: 'Filter runs by status' })
  expect(within(filterGroup).getByRole('button', { name: /All\s*3/ })).toBeInTheDocument()
  expect(within(filterGroup).getByRole('button', { name: /Active\s*1/ })).toBeInTheDocument()
  expect(within(filterGroup).getByRole('button', { name: /Paused\s*1/ })).toBeInTheDocument()
  expect(within(filterGroup).getByRole('button', { name: /Done\s*1/ })).toBeInTheDocument()

  await userEvent.click(within(filterGroup).getByRole('button', { name: /Paused/ }))
  const runList = screen.getByRole('complementary', { name: 'Agent runs list' })
  expect(within(runList).getAllByRole('button')).toHaveLength(1)
  expect(within(runList).getByText('Plan billing webhooks')).toBeInTheDocument()

  await userEvent.click(within(filterGroup).getByRole('button', { name: /Done/ }))
  expect(within(runList).getAllByRole('button')).toHaveLength(1)
  expect(within(runList).getByText('run-done-3')).toBeInTheDocument()
})

test('live RunsPage fetches /api/runs, /api/runs/:runId, and /api/index and respects ?id param', async () => {
  const fetchMock = vi.fn(async (address: string) => {
    if (address === '/api/runs') {
      return new Response(JSON.stringify({ runs: [COMPLETED_RUN, ACTIVE_RUN] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (address === '/api/runs/run-done-3') {
      return new Response(JSON.stringify(COMPLETED_RUN), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (address === '/api/index') {
      return new Response(JSON.stringify(SAMPLE_INDEX), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({ error: 'not found' }), { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)

  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <RunsPage initialRunId="run-done-3" />
    </SWRConfig>,
  )

  const monitor = await screen.findByRole('region', { name: 'Selected run monitor' })
  expect(within(monitor).getByRole('heading', { name: 'run-done-3' })).toBeInTheDocument()
  expect(fetchMock).toHaveBeenCalledWith('/api/runs')
  expect(fetchMock).toHaveBeenCalledWith('/api/runs/run-done-3')
})

test('SiteHeader renders Runs link with pulsing count when runs are active, and swallows fetch errors cleanly', async () => {
  const fetchMock = vi.fn(async (address: string) => {
    if (address === '/api/runs') {
      return new Response(JSON.stringify({ runs: [ACTIVE_RUN, COMPLETED_RUN] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({ error: 'not found' }), { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)

  const { unmount } = render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <SiteHeader />
    </SWRConfig>,
  )

  const runsLink = await screen.findByRole('link', { name: /Runs\s*·\s*1/ })
  expect(runsLink).toHaveAttribute('href', '/runs')
  expect(runsLink.querySelector('.animate-pulse')).not.toBeNull()

  unmount()

  // Swallows fetch failure silently
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')))
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <SiteHeader />
    </SWRConfig>,
  )
  const quietRunsLink = screen.getByRole('link', { name: 'Runs' })
  expect(quietRunsLink).toHaveAttribute('href', '/runs')
  expect(quietRunsLink.querySelector('.animate-pulse')).toBeNull()
})

test('RunStatusCard renders up to latest 5 events preview and Watch live link', () => {
  const sixEventsRun: RunSummary = {
    ...ACTIVE_RUN,
    events: [
      ...(ACTIVE_RUN.events ?? []),
      {
        seq: 6,
        ts: '2026-12-31T15:29:50Z',
        node: 'STEP_EDITOR',
        kind: 'node_end',
        summary: 'Completed step 2 cleanly',
      },
    ],
  }

  render(<RunStatusCard run={sixEventsRun} />)

  const recentList = screen.getByRole('list', { name: 'Recent run events' })
  const items = within(recentList).getAllByRole('listitem')
  expect(items).toHaveLength(5)
  expect(items[0]).toHaveTextContent('Completed step 2 cleanly')
  expect(screen.queryByText('Selected step 2: Add rate limiter')).toBeNull()

  const watchLink = screen.getByRole('link', { name: 'Watch live →' })
  expect(watchLink).toHaveAttribute('href', '/runs?id=run-active-1')
})

test('resumeCommandForRun safely single-quotes planPath with shell metacharacters', () => {
  const cmd = resumeCommandForRun({
    runId: 'run-quote-1',
    graphName: 'build-graph',
    docId: null,
    planPath: "/tmp/$(whoami) `id` 'plan'.md",
  })
  expect(cmd).toBe("workdesk run '/tmp/$(whoami) `id` '\\''plan'\\''.md' --run-id run-quote-1")
})

test('ActivityMarkdown blocks images, relative/protocol-relative links, and javascript links while rendering safe Markdown', () => {
  const mdRun: RunSummary = {
    ...ACTIVE_RUN,
    events: [
      {
        seq: 1,
        ts: '2026-12-31T15:29:50Z',
        node: 'INSPECTOR',
        kind: 'text',
        summary: [
          'Checked **two iframes** with `snapshot --frame f1`.',
          '',
          '- ![probe](/api/runs)',
          '- [rel](/api/runs)',
          '- [proto](//evil.example/x)',
          '- [bad](javascript:alert(1))',
          '- [ok](https://example.com/docs)',
        ].join('\n'),
      },
    ],
  }

  const { container } = render(<RunStatusCard run={mdRun} />)
  expect(container.querySelector('img')).toBeNull()
  expect(screen.getByText('[image: probe]')).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'rel' })).toBeNull()
  expect(screen.queryByRole('link', { name: 'proto' })).toBeNull()
  expect(screen.queryByRole('link', { name: 'bad' })).toBeNull()
  const okLink = screen.getByRole('link', { name: 'ok' })
  expect(okLink).toHaveAttribute('href', 'https://example.com/docs')
})

test('live RunsPage renders Stop run button for active runs and POSTs /api/runs/:runId/stop', async () => {
  const fetchMock = vi.fn(async (address: string, init?: RequestInit) => {
    if (address === '/api/runs') {
      return new Response(JSON.stringify({ runs: [ACTIVE_RUN] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (address === `/api/runs/${ACTIVE_RUN.runId}`) {
      return new Response(JSON.stringify(ACTIVE_RUN), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (address === `/api/runs/${ACTIVE_RUN.runId}/stop` && init?.method === 'POST') {
      return new Response(
        JSON.stringify({ stopped: true, signaled: true, run: { ...ACTIVE_RUN, status: 'aborted' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }
    if (address === '/api/index') {
      return new Response(JSON.stringify(SAMPLE_INDEX), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({ error: 'not found' }), { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)

  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <RunsPage />
    </SWRConfig>,
  )

  const stopBtn = await screen.findByRole('button', { name: 'Stop run' })
  await userEvent.click(stopBtn)
  expect(fetchMock).toHaveBeenCalledWith(`/api/runs/${ACTIVE_RUN.runId}/stop`, { method: 'POST' })
})

test('failed inspect run renders Run blocked / failed without Paused for input or resume, and check events preserve newlines in pre with tool output label', () => {
  const failedInspectRun: RunSummary = {
    ...COMPLETED_RUN,
    runId: 'inspect-failed-1',
    graphName: 'inspect',
    status: 'failed',
    pauseReason: 'Both iframes loaded and shop dropdown failed to open.',
    events: [
      {
        seq: 1,
        ts: '2026-12-31T18:11:34Z',
        node: 'CODE_TRACE',
        kind: 'check',
        tool: 'Read',
        summary: '384 const [isSyncEnabled] = useState(true)\n385 const containerRef = useRef(null)',
      },
    ],
  }

  const { container } = render(<RunsPage initialRuns={[failedInspectRun]} now={NOW} />)
  expect(screen.getByText('Run blocked / failed')).toBeInTheDocument()
  expect(screen.getByText('Both iframes loaded and shop dropdown failed to open.')).toBeInTheDocument()
  expect(screen.queryByText('Paused for input')).toBeNull()
  expect(screen.queryByRole('button', { name: /Copy resume/ })).toBeNull()

  expect(screen.getByText('Read output')).toBeInTheDocument()
  const pre = container.querySelector('pre')
  expect(pre).not.toBeNull()
  expect(pre?.textContent).toBe('384 const [isSyncEnabled] = useState(true)\n385 const containerRef = useRef(null)')
})

test('activity timeline supports collapsing and expanding individual logs and all logs at once', async () => {
  const multiLineRun: RunSummary = {
    ...ACTIVE_RUN,
    events: [
      {
        seq: 1,
        ts: '2026-12-31T15:25:05Z',
        node: 'CODE_TRACE',
        kind: 'check',
        tool: 'Read',
        summary: 'line 1: alpha\nline 2: beta\nline 3: gamma',
        turn: 1,
      },
      {
        seq: 2,
        ts: '2026-12-31T15:26:12Z',
        node: 'STEP_EDITOR',
        kind: 'text',
        summary: 'First paragraph\n\nSecond paragraph detail',
        turn: 2,
      },
    ],
  }

  render(<RunsPage initialRuns={[multiLineRun]} now={NOW} />)

  const monitor = screen.getByRole('region', { name: 'Selected run monitor' })
  const expandAll = within(monitor).getByRole('button', { name: 'Expand all' })
  const collapseAll = within(monitor).getByRole('button', { name: 'Collapse all' })
  const timeline = within(monitor).getByRole('list', { name: 'Live tool and activity timeline' })
  const items = within(timeline).getAllByRole('listitem')

  // Expanded by default
  expect(expandAll).toBeDisabled()
  expect(collapseAll).toBeEnabled()
  const firstToggle = within(items[0]).getByRole('button')
  const secondToggle = within(items[1]).getByRole('button')
  expect(firstToggle).toHaveAttribute('aria-expanded', 'true')
  expect(secondToggle).toHaveAttribute('aria-expanded', 'true')
  expect(within(items[0]).getByText('Second paragraph detail')).toBeInTheDocument()
  expect(items[1].querySelector('pre')).not.toBeNull()

  // Collapse a single multi-line log and verify preview + line count
  await userEvent.click(secondToggle)
  expect(secondToggle).toHaveAttribute('aria-expanded', 'false')
  expect(items[1].querySelector('pre')).toBeNull()
  expect(within(items[1]).getByText('line 1: alpha')).toBeInTheDocument()
  expect(within(items[1]).getByText('3 lines')).toBeInTheDocument()
  expect(expandAll).toBeEnabled()
  expect(collapseAll).toBeEnabled()

  // Collapse all logs
  await userEvent.click(collapseAll)
  expect(firstToggle).toHaveAttribute('aria-expanded', 'false')
  expect(secondToggle).toHaveAttribute('aria-expanded', 'false')
  expect(within(items[0]).queryByText('Second paragraph detail')).toBeNull()
  expect(expandAll).toBeEnabled()
  expect(collapseAll).toBeDisabled()

  // Expand all logs
  await userEvent.click(expandAll)
  expect(firstToggle).toHaveAttribute('aria-expanded', 'true')
  expect(secondToggle).toHaveAttribute('aria-expanded', 'true')
  expect(within(items[0]).getByText('Second paragraph detail')).toBeInTheDocument()
  expect(items[1].querySelector('pre')).not.toBeNull()
  expect(expandAll).toBeDisabled()
  expect(collapseAll).toBeEnabled()
})

test('live activity timeline stays up to date automatically without reload and preserves collapse state', async () => {
  vi.useFakeTimers()
  try {
    let currentRun: RunSummary = {
      ...ACTIVE_RUN,
      events: [
        {
          seq: 1,
          ts: '2026-12-31T15:25:05Z',
          node: 'SELECT_STEP',
          kind: 'node_start',
          summary: 'Step 1 started',
        },
        {
          seq: 2,
          ts: '2026-12-31T15:26:12Z',
          node: 'STEP_EDITOR',
          kind: 'check',
          tool: 'Read',
          summary: 'first output line\nsecond output line',
          turn: 1,
        },
      ],
    }

    const fetchMock = vi.fn(async (address: string) => {
      if (address === '/api/runs') {
        return new Response(JSON.stringify({ runs: [currentRun] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (address === `/api/runs/${currentRun.runId}`) {
        return new Response(JSON.stringify(currentRun), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (address === '/api/index') {
        return new Response(JSON.stringify(SAMPLE_INDEX), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ error: 'not found' }), { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <RunsPage />
      </SWRConfig>,
    )

    // Flush initial fetches
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })

    const monitor = screen.getByRole('region', { name: 'Selected run monitor' })
    const timeline = within(monitor).getByRole('list', { name: 'Live tool and activity timeline' })
    expect(within(timeline).getAllByRole('listitem')).toHaveLength(2)

    // Collapse all, then expand seq 1 only
    await act(async () => {
      within(monitor).getByRole('button', { name: 'Collapse all' }).click()
    })
    const seq1Item = within(timeline).getAllByRole('listitem')[1]
    await act(async () => {
      within(seq1Item).getByRole('button').click()
    })
    expect(within(seq1Item).getByRole('button')).toHaveAttribute('aria-expanded', 'true')

    // Stream a 3rd event while 1s elapsed timer is also ticking
    currentRun = {
      ...currentRun,
      updatedAt: '2026-12-31T15:29:55Z',
      events: [
        ...(currentRun.events ?? []),
        {
          seq: 3,
          ts: '2026-12-31T15:29:55Z',
          node: 'VERIFIER',
          kind: 'check',
          tool: 'Bash',
          summary: 'New live event streamed\nwith detail line',
          turn: 2,
        },
      ],
    }

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_200)
    })

    // New event appeared automatically without reloading, and respects Collapse all while seq 1 stayed expanded
    const updatedItems = within(timeline).getAllByRole('listitem')
    expect(updatedItems).toHaveLength(3)
    expect(within(updatedItems[0]).getByRole('button')).toHaveAttribute('aria-expanded', 'false')
    expect(within(updatedItems[0]).getByText('New live event streamed')).toBeInTheDocument()
    expect(updatedItems[0].querySelector('pre')).toBeNull()
    expect(within(updatedItems[2]).getByRole('button')).toHaveAttribute('aria-expanded', 'true')
    expect(within(updatedItems[2]).getByText('Step 1 started')).toBeInTheDocument()
  } finally {
    vi.useRealTimers()
  }
})

test('paused run automatically picks up resumed status and new logs without reload', async () => {
  vi.useFakeTimers()
  try {
    let currentRun: RunSummary = {
      ...PAUSED_RUN,
      events: [
        {
          seq: 1,
          ts: '2026-12-31T15:19:00Z',
          node: 'OPUS_RESCUE',
          kind: 'pause',
          summary: 'Waiting for approval',
        },
      ],
    }

    const fetchMock = vi.fn(async (address: string) => {
      if (address === '/api/runs') {
        return new Response(JSON.stringify({ runs: [currentRun] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (address === `/api/runs/${currentRun.runId}`) {
        return new Response(JSON.stringify(currentRun), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (address === '/api/index') {
        return new Response(JSON.stringify(SAMPLE_INDEX), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ error: 'not found' }), { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <RunsPage />
      </SWRConfig>,
    )

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })

    const monitor = screen.getByRole('region', { name: 'Selected run monitor' })
    expect(within(monitor).getByText('Paused for input')).toBeInTheDocument()

    // Resume the run externally
    currentRun = {
      ...currentRun,
      status: 'running',
      pauseReason: null,
      updatedAt: '2026-12-31T15:21:00Z',
      events: [
        ...(currentRun.events ?? []),
        {
          seq: 2,
          ts: '2026-12-31T15:21:00Z',
          node: 'OPUS_RESCUE',
          kind: 'text',
          summary: 'Resumed and applying fix',
        },
      ],
    }

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_200)
    })

    expect(within(monitor).queryByText('Paused for input')).toBeNull()
    expect(within(monitor).getByText('Resumed and applying fix')).toBeInTheDocument()
  } finally {
    vi.useRealTimers()
  }
})
