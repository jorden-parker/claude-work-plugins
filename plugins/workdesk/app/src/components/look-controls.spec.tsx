import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { DeskLamp } from '@/components/desk'
import { LookControls } from '@/components/look-controls'
import { APPLY_SAVED_LOOK_SCRIPT, THEMES } from '@/lib/look'

const root = document.documentElement

const systemIs = (scheme: 'light' | 'dark') =>
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === `(prefers-color-scheme: ${scheme})` }))

beforeEach(() => systemIs('light'))

afterEach(() => {
  localStorage.clear()
  root.removeAttribute('data-theme')
  root.removeAttribute('data-mode')
  vi.unstubAllGlobals()
})

test('a theme is put on the page and remembered', async () => {
  render(<LookControls />)
  expect(screen.getByRole('radio', { name: /Studio/, hidden: true })).toBeChecked()

  await userEvent.click(screen.getByRole('radio', { name: /Blueprint/, hidden: true }))

  expect(screen.getByRole('radio', { name: /Blueprint/, hidden: true })).toBeChecked()
  expect(root).toHaveAttribute('data-theme', 'blueprint')
  expect(localStorage.getItem('workdesk-theme')).toBe('blueprint')
})

test('every theme can be picked', () => {
  render(<LookControls />)

  for (const { label } of Object.values(THEMES)) {
    expect(screen.getByRole('radio', { name: new RegExp(label), hidden: true })).toBeInTheDocument()
  }
})

test('the look popover has dialog semantics, heading, and an accessible close button', () => {
  render(<LookControls />)

  const dialog = screen.getByRole('dialog', { hidden: true })
  expect(dialog).toHaveAttribute('aria-label', 'Desk look and theme')
  expect(dialog).toHaveAttribute('popover', 'auto')
  expect(screen.getByRole('heading', { level: 2, name: 'Look', hidden: true })).toBeInTheDocument()

  const close = screen.getByRole('button', { name: 'Close', hidden: true })
  expect(close).toHaveAttribute('popovertarget', 'look')
  expect(close).toHaveAttribute('popovertargetaction', 'hide')
})

test('light, dark and system can be picked, and system leaves the choice to the computer', async () => {
  render(<LookControls />)

  await userEvent.click(screen.getByRole('radio', { name: 'Dark', hidden: true }))
  expect(root).toHaveAttribute('data-mode', 'dark')

  await userEvent.click(screen.getByRole('radio', { name: 'System', hidden: true }))
  expect(root).toHaveAttribute('data-mode', 'system')
})

test('the desk lamp turns on for dark mode and off for light mode, starting from what the system uses', async () => {
  systemIs('dark')
  render(<DeskLamp />)
  const lamp = screen.getByRole('button', { name: 'Desk lamp: switch between light and dark' })

  await userEvent.click(lamp)
  expect(root).toHaveAttribute('data-mode', 'light')

  await userEvent.click(lamp)
  expect(root).toHaveAttribute('data-mode', 'dark')
  expect(localStorage.getItem('workdesk-mode')).toBe('dark')
})

test('the saved look is applied before the page is drawn, and an unknown one is ignored', () => {
  localStorage.setItem('workdesk-theme', 'arcade')
  localStorage.setItem('workdesk-mode', 'dark')
  new Function(APPLY_SAVED_LOOK_SCRIPT)()
  expect(root).toHaveAttribute('data-theme', 'arcade')
  expect(root).toHaveAttribute('data-mode', 'dark')

  localStorage.setItem('workdesk-theme', 'gone')
  localStorage.setItem('workdesk-mode', 'gone')
  new Function(APPLY_SAVED_LOOK_SCRIPT)()
  expect(root).toHaveAttribute('data-theme', 'studio')
  expect(root).toHaveAttribute('data-mode', 'system')
})
