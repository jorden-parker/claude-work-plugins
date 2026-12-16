import { FileQuestionIcon } from 'lucide-react'

import { PageFrame } from '@/components/page-frame'
import { Card, CardContent } from '@/components/ui/card'

export const NotFoundPage = () => (
  <PageFrame>
    <Card className="mx-auto max-w-lg">
      <CardContent className="grid gap-3">
        <FileQuestionIcon className="size-5 text-muted-foreground" />
        <h1 className="text-lg font-semibold">Nothing is saved at this address</h1>
        <p className="text-sm text-muted-foreground">
          The document may have been moved or deleted.{' '}
          <a href="/" className="font-medium text-foreground underline underline-offset-4">
            See everything saved
          </a>
          .
        </p>
      </CardContent>
    </Card>
  </PageFrame>
)
