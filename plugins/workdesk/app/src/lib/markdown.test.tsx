import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { Markdown } from '@/lib/markdown'
import { parseBlocks } from '@/lib/parse-markdown'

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
  expect(container.querySelector('pre code')?.textContent).toBe('const tag = "<b>"')
  expect(screen.getByRole('columnheader', { name: 'Option' })).toBeInTheDocument()
  expect(screen.getByRole('cell', { name: 'Low' })).toBeInTheDocument()
  expect(container.querySelector('blockquote')?.textContent).toBe('A quote')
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

test('tasks are numbered in order, nested ones included and code left out', () => {
  const blocks = parseBlocks('- [ ] One\n  - [x] Two\n- Plain\n\n```\n- [ ] not a task\n```\n\n1. [X] Three')
  const tasks = blocks.flatMap(block => (block.type === 'list' ? block.items : [])).flatMap(item => item.task ?? [])

  expect(tasks).toEqual([
    { isDone: false, number: 0 },
    { isDone: true, number: 1 },
    { isDone: true, number: 2 },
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
