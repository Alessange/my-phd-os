import type { CalendarEvent } from '@shared/types/calendar'

export function sourceName(event: CalendarEvent): string {
  return event.sourceLabel || (event.importedUid ? 'Imported' : 'My PhD OS')
}

// The label remains visible independently of color, including in dark mode.
export function sourceHue(name: string): string {
  let hash = 1
  for (const ch of name.split(' + ')[0]) hash = (hash * 47 + ch.charCodeAt(0)) | 0
  return ['teal', 'blue', 'plum', 'amber', 'sage', 'slate', 'berry'][Math.abs(hash) % 7]
}
