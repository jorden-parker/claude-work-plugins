import { Badge } from '@/components/ui/badge'

const TONE_CLASSES: Record<string, string> = {
  amber: 'bg-ds-amber-100 text-ds-amber-900',
  blue: 'bg-ds-blue-100 text-ds-blue-900',
  violet: 'bg-ds-purple-100 text-ds-purple-900',
  red: 'bg-ds-red-100 text-ds-red-900',
}

export const KindBadge = ({ tone, label }: { tone?: string; label: string }) => (
  <Badge variant="secondary" className={tone === undefined ? undefined : TONE_CLASSES[tone]}>
    {label}
  </Badge>
)
