import { flushSync } from 'react-dom'

import { applyLook, type Look } from '@/lib/look'

const SPREAD_MS = 650

export const changeLook = async (look: Partial<Look>, from: Element) => {
  const isStill = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  if (isStill || document.startViewTransition === undefined) {
    applyLook(look)
    return
  }

  const root = document.documentElement
  const box = from.getBoundingClientRect()
  const x = box.left + box.width / 2
  const y = box.top + box.height / 2
  const reach = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))

  root.setAttribute('data-is-changing-look', '')
  const transition = document.startViewTransition(() => flushSync(() => applyLook(look)))
  try {
    await transition.ready
    root.animate(
      { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${reach}px at ${x}px ${y}px)`] },
      { duration: SPREAD_MS, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', pseudoElement: '::view-transition-new(root)' },
    )
  } catch {
    return
  } finally {
    await transition.finished.catch(() => undefined)
    root.removeAttribute('data-is-changing-look')
  }
}
