import Link from 'next/link'

import { Desk, DeskLamp } from '@/components/desk'
import { PaperPal } from '@/components/paper-pal'
import { Button } from '@/components/ui/button'
import { NAV_BACK } from '@/lib/transitions'

export const NotFoundPage = () => (
  <div className="reveal grid grid-cols-1 gap-8">
    <Desk className="flex items-end justify-center pt-20">
      <PaperPal seed="lost" mood="lost" className="relative z-1 h-28" />
      <DeskLamp className="h-40" />
    </Desk>
    <div className="mx-auto grid max-w-lg justify-items-center gap-4 text-center">
      <h1 className="font-display text-3xl font-semibold tracking-(--title-tracking) text-balance sm:text-4xl">
        Nothing is saved at this address
      </h1>
      <p className="text-sm text-muted-foreground">The document may have been moved or deleted.</p>
      <Button asChild size="lg">
        <Link href="/" transitionTypes={NAV_BACK}>
          See everything saved
        </Link>
      </Button>
    </div>
  </div>
)
