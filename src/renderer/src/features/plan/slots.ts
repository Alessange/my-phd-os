import type { Occurrence } from '@shared/calendar/occurrences'
import { unifyOccurrences } from '../calendar/lib/conflicts'

const minute = 60_000
const iso = (ms: number): string => new Date(ms).toISOString()

interface Interval {
  start: number
  end: number
}

export interface FocusSlot {
  start: string
  end: string
  minutes: number
  busyUntil?: string
}

/** The expanded occurrence carries the actual interval, which may differ from its series master. */
function busyBlocks(items: readonly Occurrence[], now: number): Interval[] {
  const spans = unifyOccurrences(items)
    .filter((item) => !item.allDay && !item.event.free && item.event.status !== 'cancelled')
    .map((item) => ({ start: Date.parse(item.startAt), end: Date.parse(item.endAt) }))
    .filter((span) => span.start < span.end && span.end > now)
    .sort((a, b) => a.start - b.start)

  const blocks: Interval[] = []
  for (const span of spans) {
    const last = blocks.at(-1)
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end)
    else blocks.push(span)
  }
  return blocks
}

/** An upcoming meeting does not block starting a timer now. */
export function busyUntil(items: readonly Occurrence[], now: string): string | undefined {
  const at = Date.parse(now)
  const current = busyBlocks(items, at)[0]
  return current && current.start <= at ? iso(current.end) : undefined
}

/** Find the first usable gap in [now, end), measuring real elapsed minutes across clock changes. */
export function nextSlot(
  items: readonly Occurrence[],
  now: string,
  end: string,
  preferredMinutes: number
): FocusSlot | undefined {
  const at = Date.parse(now)
  const limit = Date.parse(end)
  if (!(at < limit) || !Number.isFinite(preferredMinutes) || preferredMinutes < 15) return

  const blocks = busyBlocks(items, at)
  const current = blocks[0]
  let start = at
  let before = limit
  for (const block of blocks) {
    if (block.start >= limit) break
    if (block.start - start >= 15 * minute) {
      before = block.start
      break
    }
    start = Math.ceil(block.end / minute) * minute
    if (start >= limit) return
  }
  const available = (before - start) / minute
  const minutes = Math.floor(Math.min(available, preferredMinutes) / 5) * 5
  if (minutes < 15) return
  const slot: FocusSlot = { start: iso(start), end: iso(start + minutes * minute), minutes }
  if (current && current.start <= at) slot.busyUntil = iso(current.end)
  return slot
}
