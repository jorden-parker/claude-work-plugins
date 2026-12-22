import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

const TONE_CLASSES: Record<string, string> = {
  amber: 'bg-ds-amber-100 text-ds-amber-900',
  blue: 'bg-ds-blue-100 text-ds-blue-900',
  violet: 'bg-ds-purple-100 text-ds-purple-900',
  red: 'bg-ds-red-100 text-ds-red-900',
}

const TONE_DOT_CLASSES: Record<string, string> = {
  amber: 'bg-ds-amber-700',
  blue: 'bg-ds-blue-700',
  violet: 'bg-ds-purple-700',
  red: 'bg-ds-red-700',
}

export const ToneDot = ({ tone, className }: { tone?: string; className?: string }) => (
  <span
    aria-hidden
    className={cn('size-1.5 shrink-0 rounded-full', (tone !== undefined && TONE_DOT_CLASSES[tone]) || 'bg-muted-foreground', className)}
  />
)

export const KindBadge = ({ tone, label }: { tone?: string; label: string }) => (
  <Badge variant="secondary" className={tone === undefined ? undefined : TONE_CLASSES[tone]}>
    {label}
  </Badge>
)
