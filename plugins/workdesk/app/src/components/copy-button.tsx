'use client'

import { CheckIcon, CopyIcon, XIcon } from 'lucide-react'
import { useEffect, useRef, useState, type MouseEvent } from 'react'

import { Button } from '@/components/ui/button'

const OUTCOME_SHOWN_MS = 1600
const OUTCOME_LABELS = { copied: 'Copied', failed: 'Not copied' }

const copyViaTextarea = (text: string) => {
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.readOnly = true
  textarea.style.position = 'fixed'
  textarea.style.left = '-9999px'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.select()
  try {
    return document.execCommand('copy')
  } finally {
    document.body.removeChild(textarea)
  }
}

type CopyButtonProps = {
  text: string
  label?: string
  spokenLabel?: string
  variant?: 'default' | 'outline' | 'secondary' | 'ghost'
  className?: string
}

export const CopyButton = ({
  text,
  label = 'Copy',
  spokenLabel = label,
  variant = 'outline',
  className,
}: CopyButtonProps) => {
  const [outcome, setOutcome] = useState<'copied' | 'failed'>()
  const restoreTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(restoreTimer.current), [])

  const copy = async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    try {
      if (navigator.clipboard?.writeText !== undefined) {
        await navigator.clipboard.writeText(text)
        setOutcome('copied')
      } else {
        setOutcome(copyViaTextarea(text) ? 'copied' : 'failed')
      }
    } catch {
      try {
        setOutcome(copyViaTextarea(text) ? 'copied' : 'failed')
      } catch {
        setOutcome('failed')
      }
    }
    clearTimeout(restoreTimer.current)
    restoreTimer.current = setTimeout(() => setOutcome(undefined), OUTCOME_SHOWN_MS)
  }

  const Icon = outcome === 'copied' ? CheckIcon : outcome === 'failed' ? XIcon : CopyIcon

  return (
    <>
      <Button type="button" variant={variant} size="sm" className={className} onClick={copy} aria-label={spokenLabel}>
        <Icon key={outcome ?? 'idle'} data-icon="inline-start" className={outcome === undefined ? undefined : 'pop-in'} />
        {outcome === undefined ? label : OUTCOME_LABELS[outcome]}
      </Button>
      <span role="status" className="sr-only">
        {outcome === 'copied' ? spokenLabel.replace(/^Copy/, 'Copied') : outcome === 'failed' ? `${spokenLabel} did not work` : ''}
      </span>
    </>
  )
}
