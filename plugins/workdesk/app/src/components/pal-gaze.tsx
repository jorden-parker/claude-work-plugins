'use client'

import { useEffect } from 'react'

const FULL_LOOK_DISTANCE = 160

export const PalGaze = () => {
  useEffect(() => {
    let frame = 0
    const lookAt = ({ clientX, clientY }: PointerEvent) => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const watching = [...document.querySelectorAll<SVGElement>('[data-gaze], .pal-perch:hover .pal')].map(pal => ({ pal, box: pal.getBoundingClientRect() }))
        for (const { pal, box } of watching) {
          const x = clientX - (box.left + box.width / 2)
          const y = clientY - (box.top + box.height / 2)
          const reach = Math.max(FULL_LOOK_DISTANCE, Math.hypot(x, y))
          pal.style.setProperty('--gaze-x', (x / reach).toFixed(2))
          pal.style.setProperty('--gaze-y', (y / reach).toFixed(2))
        }
      })
    }

    window.addEventListener('pointermove', lookAt, { passive: true })

    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', lookAt)
    }
  }, [])

  return null
}
