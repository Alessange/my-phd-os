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

interface FocusSlice {
  session: FocusSession
  from: number
  ms: number
  running: boolean
}

/** Split the elapsed interval at real local midnights, including 23- and 25-hour days. */
export function sessionsInPeriod(
  sessions: FocusSession[],
  startDay: string,
  days: number,
  zone: ZoneInput,
  now: string
): FocusSlice[] {
  const start = Date.parse(startOfDayInZone(startDay, zone))
  const end = Date.parse(startOfDayInZone(addDays(startDay, days), zone))
  return sessions.flatMap((session) => {
    const a = Date.parse(session.startedAt)
    const b = Date.parse(session.endedAt ?? now)
    if (a >= end || b < start || (b === start && a < start)) return []
    const from = Math.max(a, start)
    return [
      {
        session,
        from,
        ms: Math.max(0, Math.min(b, end) - from),
        running: !session.endedAt && b < end
      }
    ]
  })
}

/** Two merged backup histories can cover the same minutes. Keep every entry in
 * the log but count the time only once, even with nested or unsorted sessions. */
export function focusedTime(slices: FocusSlice[]): number {
  let total = 0
  let until = -Infinity
  for (const { from, ms } of [...slices].sort((a, b) => a.from - b.from)) {
    const end = from + ms
    total += Math.max(0, end - Math.max(from, until))
    until = Math.max(until, end)
  }
  return total
}
