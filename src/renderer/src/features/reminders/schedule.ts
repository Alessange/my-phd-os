import {
  addDays,
  instantToWallTime,
  todayInZone,
  wallTimeToInstant,
  type ZoneInput
} from '@shared/dates'
import type { Formatters } from '@renderer/hooks/useFormat'
import type { ReminderTarget } from '@shared/ipc/channels/reminders'

const HOUR = 3_600_000

export interface Suggestion {
  label: string
  at: string
}

/** Timed deadlines are absolute. A to-do's date is a day on the user's calendar. */
export function suggestions(
  kind: ReminderTarget['kind'],
  source: string | undefined,
  now: string,
  zone: ZoneInput
): Suggestion[] {
  const ms = Date.parse(now)
  if (kind !== 'todo') {
    if (!source) return []
    const end = Date.parse(source)
    return [24, 1, 0]
      .filter((hours) => end - hours * HOUR > ms)
      .map((hours) => ({
        label: hours === 0 ? 'At deadline' : `${hours} h before`,
        at: new Date(end - hours * HOUR).toISOString()
      }))
  }
  const today = todayInZone(zone, now)
  const morning = (day: string): string => wallTimeToInstant(day + 'T09:00', zone)
  const choices = [
    ...(source && source >= today ? [{ label: 'Due day · 09:00', at: morning(source) }] : []),
    { label: 'In an hour', at: new Date(Math.ceil(ms / 60000) * 60000 + HOUR).toISOString() },
    { label: 'Tomorrow · 09:00', at: morning(addDays(today, 1)) }
  ]
  return choices.filter(
    ({ at }, i) => Date.parse(at) > ms && choices.findIndex((c) => c.at === at) === i
  )
}

export const localMinute = (iso: string, zone: ZoneInput): string =>
  instantToWallTime(iso, zone).localIso.slice(0, 16)

/** Keep the exact instant for a preset, including an offset transition or deadline seconds. */
export function readSchedule(
  local: string,
  selected: string | undefined,
  zone: ZoneInput,
  now: string,
  deadline?: string
): { at: string } | { error: string } {
  if (!local) return { error: 'Choose a date and time.' }
  try {
    const at =
      selected && localMinute(selected, zone) === local ? selected : wallTimeToInstant(local, zone)
    if (localMinute(at, zone) !== local)
      return { error: 'This time does not exist in the selected timezone.' }
    if (Date.parse(at) <= Date.parse(now)) return { error: 'Choose a future time.' }
    if (deadline && Date.parse(at) > Date.parse(deadline))
      return { error: 'Choose a time at or before the deadline.' }
    return { at }
  } catch {
    return { error: 'Choose a valid date and time.' }
  }
}

/** Show seconds when a preset carries one, and always for the two-minute device test. */
export function alertTime(format: Formatters, at: string, exact = false): string {
  if (!exact && new Date(at).getUTCSeconds() === 0) return format.formatDateTimeWithZone(at)
  return format.formatDate(at) + ' · ' + format.formatClock(at) + ' ' + format.formatZoneLabel(at)
}
