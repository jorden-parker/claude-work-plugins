import { render, screen } from '@testing-library/react'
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
