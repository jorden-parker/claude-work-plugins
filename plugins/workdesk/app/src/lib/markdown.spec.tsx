import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { Markdown } from '@/lib/markdown'

test('document text is drawn as text, and markdown as markup', () => {
  const { container } = render(
    <Markdown
      text={[
        'Text with <script>alert(1)</script> and "quotes" & more.',
        '',
        'A **bold** word, `inline <code>`, a [link](https://example.com/a?b=1&c=2), a [trap](javascript:alert(1)) and https://example.com/bare.',
        '',
        '### Alternatives',
        '',
        '```js',
        'const tag = "<b>"',
        '```',
        '',
        '| Option | Cost |',
        '| --- | --- |',
        '| Proxy | Low |',
        '',
        '> A quote',
      ].join('\n')}
    />,
  )

  expect(container.querySelector('script')).toBeNull()
  expect(screen.getByText(/Text with <script>alert\(1\)<\/script>/)).toBeInTheDocument()
  expect(screen.getByText('bold').tagName).toBe('STRONG')
  expect(screen.getByText('inline <code>').tagName).toBe('CODE')
  expect(screen.getByRole('link', { name: 'link' })).toHaveAttribute('href', 'https://example.com/a?b=1&c=2')
  expect(screen.getByRole('link', { name: 'https://example.com/bare' })).toBeInTheDocument()
  expect(container.querySelector('a[href^="javascript:"]')).toBeNull()
  expect(screen.getByRole('heading', { level: 3, name: 'Alternatives' })).toBeInTheDocument()
  expect(container.querySelector('pre code')?.textContent).toBe('const tag = "<b>"\n')
  expect(screen.getByRole('columnheader', { name: 'Option' })).toBeInTheDocument()
  expect(screen.getByRole('cell', { name: 'Low' })).toBeInTheDocument()
  expect(container.querySelector('blockquote')?.textContent?.trim()).toBe('A quote')
})

test('bold works around code, with a star inside and with underscores', () => {
  const { container } = render(
    <Markdown text={'**Run `npm test`** first, **a*b** next, __under__ then `**not bold**` and snake_case_name.'} />,
  )
  const boldTexts = [...container.querySelectorAll('strong')].map(strong => strong.textContent)

  expect(boldTexts).toEqual(['Run npm test', 'a*b', 'under'])
  expect(container.querySelector('strong code')?.textContent).toBe('npm test')
  expect(screen.getByText('**not bold**').tagName).toBe('CODE')
  expect(container.textContent).toContain('snake_case_name')
})

test('every kind of markdown is rendered, with no syntax left as text', () => {
  const { container } = render(
    <Markdown
      text={[
        '# One',
        '',
        '## Two',
        '',
        '*italic* and _also_ and ~~gone~~ and ***both***',
        '',
        '---',
        '',
        '![A picture](https://example.com/a.png)',
        '',
        '1. First',
        '2. Second',
        '   - Nested',
        '',
        '> **Quoted** text',
        '',
        'Line one  ',
        'line two and <https://example.com/auto>',
        '',
        '#### Small',
      ].join('\n')}
    />,
  )

  expect(container.textContent).not.toMatch(/[*#~]|---|!\[|<https/)
  expect(screen.getByRole('heading', { level: 3, name: 'One' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 3, name: 'Two' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 4, name: 'Small' })).toBeInTheDocument()
  expect(screen.getByText('italic').tagName).toBe('EM')
  expect(screen.getByText('gone').tagName).toBe('DEL')
  expect(container.querySelector('[data-slot="separator"]')).not.toBeNull()
  expect(screen.getByRole('img', { name: 'A picture' })).toHaveAttribute('src', 'https://example.com/a.png')
  expect(container.querySelector('ol li ul li')?.textContent).toBe('Nested')
  expect(container.querySelector('blockquote strong')?.textContent).toBe('Quoted')
  expect(container.querySelector('br')).not.toBeNull()
  expect(screen.getByRole('link', { name: 'https://example.com/auto' })).toBeInTheDocument()
})

test('tasks are numbered in order, nested ones included and code left out', async () => {
  const onTick = vi.fn()
  render(<Markdown text={'- [ ] One\n  - [x] Two\n- Plain\n\n```\n- [ ] not a task\n```\n\n1. [X] Three'} onTick={onTick} />)

  for (const name of ['One', 'Two', 'Three']) {
    await userEvent.click(screen.getByRole('checkbox', { name }))
  }

  expect(screen.getAllByRole('checkbox')).toHaveLength(3)
  expect(onTick.mock.calls).toEqual([
    [0, true],
    [1, false],
    [2, false],
  ])
})

test('a task is a checkbox that reports its number when it is ticked', async () => {
  const onTick = vi.fn()
  render(<Markdown text={'- [ ] Deploy\n- [x] Build'} onTick={onTick} />)

  await userEvent.click(screen.getByRole('checkbox', { name: 'Deploy' }))

  expect(screen.getByRole('checkbox', { name: 'Build' })).toBeChecked()
  expect(onTick).toHaveBeenCalledWith(0, true)
})

test('without a way to save, tasks are shown but cannot be ticked', () => {
  render(<Markdown text="- [ ] Deploy" />)

  expect(screen.getByRole('checkbox', { name: 'Deploy' })).toBeDisabled()
})

test('a saved document named in the text is a link to its page, and any other # word stays text', () => {
  const planPage = '/doc?kind=plan&project=acme-api&id=2026-12-21-090000-gateway'

  render(
    <Markdown
      text={[
        '- [ ] Continue #plan:2026-12-21-090000-gateway at its first unticked step.',
        '',
        'Not saved: #plan:2026-12-21-090000-gateway-2 and #red:500. In code: `#plan:2026-12-21-090000-gateway`.',
      ].join('\n')}
      links={{ '#plan:2026-12-21-090000-gateway': planPage }}
    />,
  )

  expect(screen.getByRole('link', { name: '#plan:2026-12-21-090000-gateway' })).toHaveAttribute('href', planPage)
  expect(screen.getAllByRole('link')).toHaveLength(1)
  expect(screen.getByText(/Not saved: #plan:2026-12-21-090000-gateway-2 and #red:500\./)).toBeInTheDocument()
})

test('rich linkDetails render inline document chips with title and progress', () => {
  const planHref = '/doc?kind=plan&project=acme-api&id=2026-12-21-090000-gateway'
  const reviewHref = '/doc?kind=review&project=acme-api&id=2026-12-21-100000-auth-review'

  render(
    <Markdown
      text="See #plan:2026-12-21-090000-gateway and #review:2026-12-21-100000-auth-review."
      linkDetails={{
        '#plan:2026-12-21-090000-gateway': {
          href: planHref,
          kind: 'plan',
          label: 'Plan',
          tone: 'violet',
          title: 'Move sign-in to gateway',
          progress: { done: 2, total: 5 },
        },
        '#review:2026-12-21-100000-auth-review': {
          href: reviewHref,
          kind: 'review',
          label: 'Review',
          tone: 'blue',
          title: 'Auth hardening',
          progress: { done: 3, total: 3 },
        },
      }}
    />,
  )

  const planChip = screen.getByRole('link', { name: /Move sign-in to gateway/ })
  expect(planChip).toHaveAttribute('href', planHref)
  expect(planChip).toHaveAttribute('title', '#plan:2026-12-21-090000-gateway')
  expect(planChip).toHaveTextContent('2/5')

  const reviewChip = screen.getByRole('link', { name: /Auth hardening/ })
  expect(reviewChip).toHaveAttribute('href', reviewHref)
  expect(reviewChip).toHaveTextContent('All done')
})

test('clicking a link inside a checklist item does not toggle the checkbox', async () => {
  const onTick = vi.fn()
  const planHref = '/doc?kind=plan&project=acme-api&id=2026-12-21-090000-gateway'

  render(
    <Markdown
      text="- [ ] Continue #plan:2026-12-21-090000-gateway at its first step."
      linkDetails={{
        '#plan:2026-12-21-090000-gateway': {
          href: planHref,
          kind: 'plan',
          label: 'Plan',
          tone: 'violet',
          title: 'Move sign-in to gateway',
        },
      }}
      onTick={onTick}
    />,
  )

  await userEvent.click(screen.getByRole('link', { name: /Move sign-in to gateway/ }))
  expect(onTick).not.toHaveBeenCalled()
  expect(screen.getByRole('checkbox')).not.toBeChecked()

  await userEvent.click(screen.getByRole('checkbox'))
  expect(onTick).toHaveBeenCalledWith(0, true)
})

test('highlightNextStep marks the first incomplete top-level step, including one with open subtasks', () => {
  const { container, rerender } = render(
    <Markdown
      text={'- [x] Done\n  - [x] Nested done\n- [ ] Next top\n- [ ] Later top'}
      highlightNextStep
    />,
  )

  const highlighted = container.querySelectorAll('[data-next-up="true"]')
  expect(highlighted).toHaveLength(1)
  expect(highlighted[0]).toHaveTextContent('Next top')

  rerender(
    <Markdown
      text={'- [x] Done\n  - [ ] Nested under done\n- [ ] Next top\n- [ ] Later top'}
      highlightNextStep
    />,
  )

  const highlightedWithOpenSubtask = container.querySelectorAll('[data-next-up="true"]')
  expect(highlightedWithOpenSubtask).toHaveLength(1)
  expect(highlightedWithOpenSubtask[0]).toHaveTextContent('Done')
  expect(highlightedWithOpenSubtask[0]).toHaveTextContent('Nested under done')
})

test('the next step to do is the first one whose needed steps are all ticked', () => {
  const nextUpOf = (text: string) => {
    const { container, unmount } = render(
      <Markdown text={text} highlightNextStep stepDependencies={{ 1: [3] }} />,
    )
    const highlighted = [...container.querySelectorAll('[data-next-up="true"]')].map(item => item.textContent)
    unmount()

    return highlighted
  }

  expect(nextUpOf('- [ ] 1. Deploy\n- [ ] 2. Test\n  - [x] Subtask\n- [ ] 3. Get the key')).toEqual([
    expect.stringContaining('2. Test'),
  ])
  expect(nextUpOf('- [ ] 1. Deploy\n- [ ] 2. Test\n  - [x] Subtask\n- [x] 3. Get the key')).toEqual([
    expect.stringContaining('1. Deploy'),
  ])
})

test('hideCompleted hides checked top-level tasks while keeping exact original task numbers', async () => {
  const onTick = vi.fn()
  render(
    <Markdown
      text={'- [x] Done zero\n- [ ] Open one\n  - [x] Done nested\n- [x] Done three\n- [ ] Open four'}
      hideCompleted
      onTick={onTick}
    />,
  )

  expect(screen.queryByText('Done zero')).toBeNull()
  expect(screen.queryByText('Done three')).toBeNull()
  expect(screen.getByText('Done nested')).toBeInTheDocument()

  await userEvent.click(screen.getByRole('checkbox', { name: 'Open one' }))
  await userEvent.click(screen.getByRole('checkbox', { name: 'Open four' }))

  expect(onTick.mock.calls).toEqual([
    [1, true],
    [4, true],
  ])
})

test('hideCompleted keeps a ticked top-level task visible while it still has open subtasks', () => {
  render(
    <Markdown
      text={'- [x] Done with open child\n  - [ ] Still open\n- [x] Fully done'}
      hideCompleted
    />,
  )

  expect(screen.getByText('Done with open child')).toBeInTheDocument()
  expect(screen.getByText('Still open')).toBeInTheDocument()
  expect(screen.queryByText('Fully done')).toBeNull()
})

test('fenced code blocks render a copy button that copies the code text', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

  render(<Markdown text={'```ts\nconst answer = 42\n```'} />)

  await userEvent.click(screen.getByRole('button', { name: 'Copy code block' }))
  expect(writeText).toHaveBeenCalledWith('const answer = 42')
})

test('copying a code block inside a checklist item does not toggle the checkbox or strike through the code', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  const onTick = vi.fn()

  const { container } = render(
    <Markdown
      text={'- [x] Run the suite\n\n  ```sh\n  npm test\n  ```'}
      onTick={onTick}
    />,
  )

  await userEvent.click(screen.getByRole('button', { name: 'Copy code block' }))
  expect(writeText).toHaveBeenCalledWith('npm test')
  expect(onTick).not.toHaveBeenCalled()

  const pre = container.querySelector('pre')
  expect(pre).not.toBeNull()
  expect(pre?.closest('label')).toBeNull()
})

test('copy button falls back to execCommand when navigator.clipboard is unavailable', async () => {
  const originalClipboard = navigator.clipboard
  const execCommand = vi.fn().mockReturnValue(true)
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
  document.execCommand = execCommand

  try {
    render(<Markdown text={'```sh\necho fallback\n```'} />)
    await userEvent.click(screen.getByRole('button', { name: 'Copy code block' }))
    expect(execCommand).toHaveBeenCalledWith('copy')
    expect(screen.getByRole('button', { name: 'Copy code block' })).toHaveTextContent('Copied')
  } finally {
    Object.defineProperty(navigator, 'clipboard', { value: originalClipboard, configurable: true })
  }
})

test('a saved screenshot is drawn from its address and opens in full size', () => {
  render(
    <Markdown
      text={'![The login page](2026-12-22-101500-login/login.png)'}
      images={{ '2026-12-22-101500-login/login.png': '/api/doc/plan/acme/2026-12-22-101500-login/images/login.png' }}
    />,
  )

  const address = '/api/doc/plan/acme/2026-12-22-101500-login/images/login.png'
  expect(screen.getByRole('img', { name: 'The login page' })).toHaveAttribute('src', address)
  expect(screen.getByRole('link', { name: 'The login page' })).toHaveAttribute('href', address)
})

test('clicking a screenshot in a checklist item does not tick the item', async () => {
  const onTick = vi.fn()
  render(
    <Markdown text={'- [ ] Fix this ![The bug](a/bug.png)'} images={{ 'a/bug.png': '/api/bug.png' }} onTick={onTick} />,
  )

  await userEvent.click(screen.getByRole('img', { name: 'The bug' }))
  expect(onTick).not.toHaveBeenCalled()
})

test('clicking a screenshot opens it large on the page, and closing it does not tick the item it is in', async () => {
  const onTick = vi.fn()
  render(
    <Markdown text={'- [ ] Fix this ![The bug](a/bug.png)'} images={{ 'a/bug.png': '/api/bug.png' }} onTick={onTick} />,
  )

  await userEvent.click(screen.getByRole('img', { name: 'The bug' }))

  const viewer = screen.getByRole('dialog', { name: 'The bug' })
  expect(within(viewer).getByRole('img', { name: 'The bug' })).toHaveAttribute('src', '/api/bug.png')
  expect(within(viewer).getByRole('link', { name: 'Open in a new tab' })).toHaveAttribute('href', '/api/bug.png')

  await userEvent.click(within(viewer).getByRole('img', { name: 'The bug' }))
  await userEvent.click(within(viewer).getByRole('button', { name: 'Close' }))

  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(onTick).not.toHaveBeenCalled()
})

test('a tall screenshot is never shrunk to fit a height, which made it too small to read', () => {
  render(<Markdown text={'![The whole page](a/page.png)'} images={{ 'a/page.png': '/api/page.png' }} />)

  expect(screen.getByRole('img', { name: 'The whole page' }).className).not.toMatch(/max-h-/)
})

test('every cell of a table knows its column, so a narrow page can show each row as a list', () => {
  render(<Markdown text={'| Risk | Do **this** |\n| --- | --- |\n| Old queue | Check `length` |'} />)

  expect(screen.getByRole('cell', { name: 'Old queue' })).toHaveAttribute('data-label', 'Risk')
  expect(screen.getByRole('cell', { name: 'Check length' })).toHaveAttribute('data-label', 'Do this')
})

test('a step named in the text links to that step, but not in code, in a link, or when there is no such step', () => {
  render(
    <Markdown
      text={'Bites in Step 2 and steps 1, not step 9. `Step 1` and [Step 2 of the guide](https://example.com).'}
      stepAnchors={{ 1: 'section-5-step-1', 2: 'section-5-step-2' }}
    />,
  )

  expect(screen.getAllByRole('link').map(link => [link.textContent, link.getAttribute('href')])).toEqual([
    ['Step 2', '#section-5-step-2'],
    ['Step 2 of the guide', 'https://example.com'],
  ])
})

test('checklist labels bind htmlFor to their checkbox and ignore clicks when text is selected', async () => {
  const onTick = vi.fn()
  const { container } = render(<Markdown text="- [ ] Deploy service" onTick={onTick} />)

  const checkbox = screen.getByRole('checkbox', { name: 'Deploy service' })
  const label = container.querySelector('label')
  expect(label).not.toBeNull()
  expect(label).toHaveAttribute('for', checkbox.id)

  const getSelectionSpy = vi.spyOn(window, 'getSelection').mockReturnValue({
    toString: () => 'Deploy',
  } as Selection)

  await userEvent.click(label!)
  expect(onTick).not.toHaveBeenCalled()

  getSelectionSpy.mockReturnValue({ toString: () => '   ' } as Selection)
  await userEvent.click(label!)
  expect(onTick).toHaveBeenCalledTimes(1)
  expect(onTick).toHaveBeenCalledWith(0, true)

  getSelectionSpy.mockRestore()
})

test('DocumentChip renders inline backticked code in detail.title as code elements', () => {
  const planHref = '/doc?kind=plan&project=acme-api&id=2026-12-21-090000-gateway'

  render(
    <Markdown
      text="See #plan:2026-12-21-090000-gateway."
      linkDetails={{
        '#plan:2026-12-21-090000-gateway': {
          href: planHref,
          kind: 'plan',
          label: 'Plan',
          tone: 'violet',
          title: 'Migrate `acme-api` gateway',
        },
      }}
    />,
  )

  const chip = screen.getByRole('link', { name: /Migrate acme-api gateway/ })
  expect(chip.textContent).not.toContain('`')
  expect(chip.querySelector('code')).toHaveTextContent('acme-api')
})
