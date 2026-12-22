'use client'

import { Dialog } from 'radix-ui'
import { useState } from 'react'

import { Button } from '@/components/ui/button'

export const Screenshot = ({ address, description }: { address: string; description: string }) => {
  const [isOpen, setIsOpen] = useState(false)

  return (
    <>
      <a
        href={address}
        target="_blank"
        rel="noreferrer"
        title="Click to see it larger"
        className="inline-block max-h-[80vh] max-w-full cursor-zoom-in overflow-y-auto rounded-md border align-top"
        onClick={event => {
          event.stopPropagation()
          if (!event.metaKey && !event.ctrlKey && !event.shiftKey) {
            event.preventDefault()
            setIsOpen(true)
          }
        }}
      >
        <img className="block h-auto max-w-full" src={address} alt={description} />
      </a>
      <Dialog.Root open={isOpen} onOpenChange={setIsOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70" onClick={event => event.stopPropagation()} />
          <Dialog.Content
            aria-describedby={undefined}
            className="fixed inset-2 z-50 flex flex-col overflow-hidden rounded-lg border bg-background outline-none sm:inset-4"
            onClick={event => event.stopPropagation()}
          >
            <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
              <Dialog.Title className="min-w-0 flex-1 text-sm font-medium">{description || 'Screenshot'}</Dialog.Title>
              <Button asChild variant="ghost">
                <a href={address} target="_blank" rel="noreferrer">
                  Open in a new tab
                </a>
              </Button>
              <Dialog.Close asChild>
                <Button variant="outline">Close</Button>
              </Dialog.Close>
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              <img className="mx-auto block h-auto max-w-full" src={address} alt={description} />
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
}
