import { addDays } from '@shared/dates/allDay'
import { instantToWallTime, wallTimeToInstant } from '@shared/dates/instant'

export interface DefaultEventTimes {
  startDate: string
  startTime: string
  endDate: string
  endTime: string
}

/**
 * Default slot for a new event: the next full hour in `zone`, one hour long.
 *
 * Both ends can cross midnight and each needs its own date. Deriving the end date from the start
 * date is wrong for exactly one hour of the day — at 22:xx the start rolls to 23:00 and the end
 * wraps to 00:00, which on the start's date is twenty-three hours *earlier*, so the form refuses
 * to submit and a new event cannot be created at all.
 */
export const defaultEventTimes = (nowIso: string, zone: string): DefaultEventTimes => {
  const wall = instantToWallTime(nowIso, zone)
  const pad = (n: number): string => String(n).padStart(2, '0')
  const startHour = (Number(wall.time.slice(0, 2)) + 1) % 24
  const firstDay = startHour === 0 ? addDays(wall.date, 1) : wall.date
  // Cross a skipped spring hour using real instants. If the next hour repeats,
  // advance past it so the minute-only editor can represent both endpoints.
  const first = wallTimeToInstant(firstDay + 'T' + pad(startHour) + ':00', zone)
  let ms = Date.parse(first)
  for (let i = 0; i < 4; i++, ms += 3600000) {
    const start = instantToWallTime(new Date(ms).toISOString(), zone)
    const end = instantToWallTime(new Date(ms + 3600000).toISOString(), zone)
    if (
      Date.parse(wallTimeToInstant(start.localIso, zone)) === ms &&
      Date.parse(wallTimeToInstant(end.localIso, zone)) === ms + 3600000
    )
      return { startDate: start.date, startTime: start.time, endDate: end.date, endTime: end.time }
  }
  return { startDate: firstDay, startTime: '09:00', endDate: firstDay, endTime: '10:00' }
}
