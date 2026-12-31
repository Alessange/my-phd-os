import type { FocusSession } from '@shared/types/activity'
import { addDays, startOfDayInZone, type ZoneInput } from '@shared/dates'

export function elapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(seconds / 3600)
  const two = (n: number): string => String(n).padStart(2, '0')
  return [hours || undefined, two(Math.floor(seconds / 60) % 60), two(seconds % 60)]
    .filter(Boolean)
    .join(':')
}

export const duration = (ms: number): string => {
  if (ms < 60_000) return ms === 0 ? '0 min' : '< 1 min'
  const mins = Math.floor(ms / 60_000)
  return mins >= 60
    ? `${Math.floor(mins / 60)} h${mins % 60 ? ' ' + (mins % 60) + ' min' : ''}`
    : `${mins} min`
}

/** Split the elapsed interval at real local midnights, including 23- and 25-hour days. */
export function sessionsInPeriod(
  sessions: FocusSession[],
  startDay: string,
  days: number,
  zone: ZoneInput,
  now: string
): { session: FocusSession; ms: number }[] {
  const start = Date.parse(startOfDayInZone(startDay, zone))
  const end = Date.parse(startOfDayInZone(addDays(startDay, days), zone))
  return sessions.flatMap((session) => {
    const a = Date.parse(session.startedAt)
    const b = Date.parse(session.endedAt ?? now)
    if (a >= end || b < start || (b === start && a < start)) return []
    return [{ session, ms: Math.max(0, Math.min(b, end) - Math.max(a, start)) }]
  })
}
