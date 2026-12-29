import { render } from '@testing-library/react'

import { InlineTitle } from '@/lib/inline-title'
import { plainTitleOf } from '@/lib/plain-title'

test('plainTitleOf strips inline backtick delimiters', () => {
  expect(plainTitleOf('Move sign-in to the gateway')).toBe('Move sign-in to the gateway')
  expect(plainTitleOf('Migrate `project-name` to v2')).toBe('Migrate project-name to v2')
  expect(plainTitleOf('Sync `acme-api` and `checkout-web`')).toBe('Sync acme-api and checkout-web')
  expect(plainTitleOf('Unmatched `backtick stays')).toBe('Unmatched `backtick stays')
})

test('InlineTitle renders backticked spans as code elements without literal backticks', () => {
  const { container, rerender } = render(<InlineTitle text="Migrate `project-name` to v2" />)
  const codes = container.querySelectorAll('code')

  expect(codes).toHaveLength(1)
  expect(codes[0]).toHaveTextContent('project-name')
  expect(container).toHaveTextContent('Migrate project-name to v2')
  expect(container.textContent).not.toContain('`')

  rerender(<InlineTitle text="Sync `acme-api` and `checkout-web`" />)
  const multiCodes = container.querySelectorAll('code')
  expect(multiCodes).toHaveLength(2)
  expect(multiCodes[0]).toHaveTextContent('acme-api')
  expect(multiCodes[1]).toHaveTextContent('checkout-web')

  rerender(<InlineTitle text="Plain title" />)
  expect(container.querySelectorAll('code')).toHaveLength(0)
  expect(container).toHaveTextContent('Plain title')

  rerender(<InlineTitle text="Unmatched `backtick stays" />)
  expect(container.querySelectorAll('code')).toHaveLength(0)
  expect(container).toHaveTextContent('Unmatched `backtick stays')
})
