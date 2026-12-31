import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

const TONE_DOT_CLASSES: Record<string, string> = {
  amber: 'bg-ds-amber-700',
  blue: 'bg-ds-blue-700',
  violet: 'bg-ds-purple-700',
  red: 'bg-ds-red-700',
}

export const ToneDot = ({ tone, className }: { tone?: string; className?: string }) => (
  <span
    aria-hidden
    className={cn(
      'size-1.5 shrink-0 rounded-full',
      (tone !== undefined && TONE_DOT_CLASSES[tone]) || 'bg-muted-foreground',
      className,
    )}
  />
)

export const KindBadge = ({ tone, label }: { tone?: string; label: string }) => (
  <Badge variant="outline" className="bg-card font-mono text-[0.6875rem] font-medium tracking-tight text-foreground">
    <ToneDot tone={tone} />
    {label}
  </Badge>
)
