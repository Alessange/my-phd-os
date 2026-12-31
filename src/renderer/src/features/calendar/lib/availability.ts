import {
  addDays,
  dateKeyInZone,
  instantToWallTime,
  startOfDayInZone,
  toZonedDateTime,
  wallTimeToInstant,
  type ZoneInput
} from '@shared/dates'
import { unifyOccurrences } from './conflicts'
import type { Occurrence } from './occurrences'

/** Keep the offset on each bound. SQLite compares floating dates using its local date prefix. */
export function dayWindow(
  first: string,
  last: string,
  zone: ZoneInput
): { start: string; end: string } {
  const midnight = (day: string): string =>
    toZonedDateTime(startOfDayInZone(day, zone), zone).toISO() as string
  return { start: midnight(first), end: midnight(addDays(last, 1)) }
}

interface Interval {
  startAt: string
  endAt: string
}

interface Availability {
  clashes: Occurrence[]
  suggestion?: Interval
}

/** Check the proposed interval and scan forward once for a gap of the same elapsed duration.
 * The caller supplies the entire day, including calendars hidden by the temporary board filters. */
export function checkAvailability(
  items: readonly Occurrence[],
  draft: Interval,
  zone: ZoneInput,
  editingId?: string
): Availability {
  const start = Date.parse(draft.startAt)
  const end = Date.parse(draft.endAt)
  const duration = end - start
  if (!(duration > 0)) return { clashes: [] }
  const busy = unifyOccurrences(items.filter((o) => o.event.id !== editingId))
    .filter((o) => !o.allDay && !o.event.free && o.event.status !== 'cancelled')
    .map((o) => ({ o, from: Date.parse(o.startAt), until: Date.parse(o.endAt) }))
    .filter((b) => b.from < b.until && b.until > start)
    .sort((a, b) => a.from - b.from)
  const clashes = busy.filter((b) => b.from < end).map((b) => b.o)
  const day = dateKeyInZone(draft.startAt, zone)
  if (!clashes.length || day !== dateKeyInZone(draft.endAt, zone)) return { clashes }
  let candidate = start
  for (const { from, until } of busy) {
    if (from >= candidate + duration) break
    candidate = Math.max(candidate, Math.ceil(until / 60000) * 60000)
  }
  const startAt = new Date(candidate).toISOString()
  const endAt = new Date(candidate + duration).toISOString()
  // The form accepts minute precision. Don't propose a different day or a repeated hour
  // which the wall-time inputs cannot round-trip to the same instants.
  const fits = [startAt, endAt].every((iso) => {
    const wall = instantToWallTime(iso, zone)
    return wall.date === day && wallTimeToInstant(day + 'T' + wall.time, zone) === iso
  })
  return fits ? { clashes, suggestion: { startAt, endAt } } : { clashes }
}
