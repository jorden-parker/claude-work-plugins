import { FileQuestionIcon } from 'lucide-react'
import Link from 'next/link'

import { Card, CardContent } from '@/components/ui/card'
import { NAV_BACK } from '@/lib/transitions'

export const NotFoundPage = () => (
  <Card className="reveal mx-auto max-w-lg">
      <CardContent className="grid gap-3">
        <FileQuestionIcon className="size-5 text-muted-foreground" />
        <h1 className="text-lg font-semibold">Nothing is saved at this address</h1>
        <p className="text-sm text-muted-foreground">
          The document may have been moved or deleted.{' '}
          <Link href="/" transitionTypes={NAV_BACK} className="font-medium text-foreground underline underline-offset-4">
            See everything saved
          </Link>
          .
        </p>
      </CardContent>
  </Card>
)
