import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { TextSizeControls } from '@/components/text-size-controls'

afterEach(() => {
  localStorage.clear()
  document.documentElement.style.fontSize = ''
})

test('text can be made larger and smaller, is kept for the next visit, and resets', async () => {
  const user = userEvent.setup()
  const { unmount } = render(<TextSizeControls />)
  const reset = screen.getByRole('button', { name: 'Reset text size to 100%' })

  expect(reset).toBeDisabled()
  await user.click(screen.getByRole('button', { name: 'Larger text' }))
  await user.click(screen.getByRole('button', { name: 'Larger text' }))
  expect(document.documentElement.style.fontSize).toBe('120%')
  expect(screen.getByText('120%')).toBeInTheDocument()

  unmount()
  document.documentElement.style.fontSize = ''
  render(<TextSizeControls />)
  expect(document.documentElement.style.fontSize).toBe('120%')

  await user.click(screen.getByRole('button', { name: 'Smaller text' }))
  expect(document.documentElement.style.fontSize).toBe('110%')
  await user.click(screen.getByRole('button', { name: 'Reset text size to 100%' }))
  expect(document.documentElement.style.fontSize).toBe('100%')
  expect(localStorage.getItem('workdesk-text-size')).toBe('100')
})

test('text size stops at its smallest and largest', () => {
  localStorage.setItem('workdesk-text-size', '80')
  const { unmount } = render(<TextSizeControls />)

  expect(screen.getByRole('button', { name: 'Smaller text' })).toBeDisabled()
  unmount()
  localStorage.setItem('workdesk-text-size', '200')
  render(<TextSizeControls />)
  expect(screen.getByRole('button', { name: 'Larger text' })).toBeDisabled()
})

test('a saved size that is not a number is ignored', () => {
  localStorage.setItem('workdesk-text-size', 'nonsense')
  render(<TextSizeControls />)

  expect(document.documentElement.style.fontSize).toBe('100%')
})
