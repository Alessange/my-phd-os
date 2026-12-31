import { DateTime } from 'luxon'
import { rrulestr } from 'rrule'
import { AppError } from '@shared/errors'
import { addDays, isAllDayDate } from '@shared/dates/allDay'
import { parseInstant, wallTimeToInstant, type ZoneInput } from '@shared/dates/instant'
import { resolveZone } from '@shared/dates/zones'
import type { CalendarEvent } from '@shared/types/calendar'

/**
 * Expands stored events into concrete occurrences for a range. Recurrence is evaluated in the
 * event's own zone as wall-clock time (a 10:00 weekly seminar stays at 10:00 across a DST change),
 * then converted to instants; EXDATE / RDATE / modified instances (`recurrenceMasterId`) are
 * honoured. FullCalendar and the Today panel both consume this, so they can never disagree.
 */

export interface Occurrence {
  /** `${event.id}` for single events, `${event.id}@${startAt}` for occurrences of a series. */
  key: string
  event: CalendarEvent
  /** Instant, or `YYYY-MM-DD` when `allDay`. */
  startAt: string
  /** Instant, or exclusive `YYYY-MM-DD` when `allDay`. */
  endAt: string
  allDay: boolean
  /** True for a generated occurrence of a series (not for the master's own row or an override). */
  recurring: boolean
}

export interface OccurrenceRange {
  /** Instants (any offset); all-day occurrences are compared by their dates in `zone`. */
  start: string
  end: string
}

const MAX_OCCURRENCES = 1000
const WALL = "yyyy-MM-dd'T'HH:mm:ss"

/** Wall-clock components of an instant in `zone`, as a floating (UTC-tagged) JS Date for rrule. */
const toWall = (instantIso: string, zone: ZoneInput): Date =>
  DateTime.fromISO(parseInstant(instantIso).setZone(resolveZone(zone).luxonZone).toFormat(WALL), {
    zone: 'utc'
  }).toJSDate()

/** Back from a floating rrule date (wall clock in `zone`) to a canonical instant. */
const fromWall = (wall: Date, zone: ZoneInput): string =>
  wallTimeToInstant(DateTime.fromJSDate(wall, { zone: 'utc' }).toFormat(WALL), zone)

const digits = (value: string): string => value.replace(/[-:]/g, '')

/**
 * Makes the rule's UNTIL floating in the event's zone so it compares against the floating DTSTART
 * rrule sees (a `Z` UNTIL against a floating start is the classic off-by-a-few-hours bug).
 */
const normalizeRule = (rule: string, zone: ZoneInput, allDay: boolean): string =>
  rule.replace(/UNTIL=(\d{8}T\d{6})Z/, (_m, stamp: string) => {
    if (allDay) return `UNTIL=${stamp.slice(0, 8)}`
    const iso = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(9, 11)}:${stamp.slice(11, 13)}:${stamp.slice(13, 15)}Z`
    const wall = DateTime.fromISO(iso, { zone: 'utc' })
      .setZone(resolveZone(zone).luxonZone)
      .toFormat(WALL)
    return `UNTIL=${digits(wall)}`
  })

const durationMs = (event: CalendarEvent): number =>
  event.allDay
    ? 0
    : Math.max(0, parseInstant(event.endAt).toMillis() - parseInstant(event.startAt).toMillis())

const seriesOccurrences = (
  master: CalendarEvent,
  range: OccurrenceRange,
  displayZone: ZoneInput,
  excluded: ReadonlySet<string>,
  strict: boolean
): Occurrence[] => {
  const zone = master.allDay ? displayZone : master.timezone
  const out: Occurrence[] = []
  const wallStart = master.allDay
    ? DateTime.fromISO(master.startAt, { zone: 'utc' }).toJSDate()
    : toWall(master.startAt, zone)
  // An all-day DTSTART is written as a midnight date-time, not `VALUE=DATE`: rrule fails to parse
  // the date-only form and silently anchors the whole series on the current moment instead, which
  // slides every occurrence onto the wrong day (and hides itself whenever "today" happens to be
  // the series start). Midnight in the same floating frame parses and keeps the dates exact.
  const dtstart = master.allDay
    ? `DTSTART:${digits(master.startAt)}T000000`
    : `DTSTART:${digits(DateTime.fromJSDate(wallStart, { zone: 'utc' }).toFormat(WALL))}`
  const lines = [dtstart]
  if (master.recurrenceRule) {
    lines.push(`RRULE:${normalizeRule(master.recurrenceRule, zone, master.allDay)}`)
  } else {
    // Without an RRULE, rrule does not count DTSTART as an occurrence: add it as an RDATE.
    lines.push(dtstart.replace(/^DTSTART/, 'RDATE'))
  }
  for (const rdate of master.rdates ?? []) {
    lines.push(
      master.allDay || isAllDayDate(rdate)
        ? `RDATE:${digits(rdate.slice(0, 10))}T000000`
        : `RDATE:${digits(DateTime.fromJSDate(toWall(rdate, zone), { zone: 'utc' }).toFormat(WALL))}`
    )
  }
  const length = durationMs(master)
  const dayCount = master.allDay
    ? Math.max(1, Math.round((Date.parse(master.endAt) - Date.parse(master.startAt)) / 86_400_000))
    : 0
  const offset = master.allDay ? dayCount * 86_400_000 : length + 86_400_000
  const windowStart = new Date(toWall(range.start, zone).getTime() - offset)
  const windowEnd = toWall(range.end, zone)
  let dates: Date[]
  try {
    const set = rrulestr(lines.join('\n'), { forceset: true })
    // Export needs one lookahead item to distinguish a complete window from truncation.
    const limit = strict ? MAX_OCCURRENCES + 1 : MAX_OCCURRENCES
    dates = set.between(windowStart, windowEnd, true, (_, count) => count < limit)
  } catch {
    if (strict)
      throw new AppError(
        'VALIDATION',
        'A repeating event has an invalid rule. Check its recurrence before exporting.'
      )
    // A malformed imported rule should leave its known first appointment visible.
    dates = [wallStart]
  }
  if (strict && dates.length > MAX_OCCURRENCES) {
    throw new AppError(
      'VALIDATION',
      'A repeating event exceeds the export limit of 1,000 occurrences. Choose a shorter date range.'
    )
  }
  for (const date of dates.slice(0, MAX_OCCURRENCES)) {
    if (master.allDay) {
      const day = DateTime.fromJSDate(date, { zone: 'utc' }).toISODate() as string
      if (excluded.has(day)) continue
      out.push({
        key: `${master.id}@${day}`,
        event: master,
        startAt: day,
        endAt: addDays(day, dayCount),
        allDay: true,
        recurring: true
      })
      continue
    }
    const startAt =
      date.getTime() === wallStart.getTime()
        ? (parseInstant(master.startAt).toUTC().toISO() as string)
        : fromWall(date, zone)
    if (excluded.has(startAt)) continue
    const endAt = DateTime.fromISO(startAt).plus({ milliseconds: length }).toUTC().toISO() as string
    out.push({
      key: `${master.id}@${startAt}`,
      event: master,
      startAt,
      endAt,
      allDay: false,
      recurring: true
    })
  }
  return out
}

// Test against actual instants and floating dates separately. An afternoon-only
// query must include that day, but midnight at the end belongs to the next day.
const inWindow = (range: OccurrenceRange, zone: ZoneInput): ((item: Occurrence) => boolean) => {
  const start = parseInstant(range.start).setZone(resolveZone(zone).luxonZone)
  const end = parseInstant(range.end).setZone(resolveZone(zone).luxonZone)
  const first = start.toISODate() as string
  const last = end.minus({ milliseconds: 1 }).toISODate() as string
  return (o) =>
    o.allDay
      ? o.startAt <= last && o.endAt > first
      : Date.parse(o.startAt) < end.toMillis() && Date.parse(o.endAt) > start.toMillis()
}

/** Normalises an exclusion (instant or date) to the frame occurrences are compared in. */
const exclusionKey = (value: string, allDay: boolean): string =>
  allDay || isAllDayDate(value)
    ? value.slice(0, 10)
    : (parseInstant(value).toUTC().toISO() as string)

export const expandOccurrences = (
  events: readonly CalendarEvent[],
  range: OccurrenceRange,
  zone: ZoneInput,
  options: { strict?: boolean } = {}
): Occurrence[] => {
  if (Date.parse(range.start) >= Date.parse(range.end)) return []
  const visible = inWindow(range, zone)
  const overridesByMaster = new Map<string, CalendarEvent[]>()
  for (const event of events) {
    if (event.recurrenceMasterId) {
      overridesByMaster.set(event.recurrenceMasterId, [
        ...(overridesByMaster.get(event.recurrenceMasterId) ?? []),
        event
      ])
    }
  }
  const out: Occurrence[] = []
  for (const event of events) {
    const isSeries = event.recurrenceRule !== undefined || (event.rdates?.length ?? 0) > 0
    if (isSeries && !event.recurrenceMasterId) {
      const excluded = new Set<string>([
        ...(event.exdates ?? []).map((d) => exclusionKey(d, event.allDay)),
        ...(overridesByMaster.get(event.id) ?? [])
          .map((o) => o.recurrenceId)
          .filter((r): r is string => r !== undefined)
          .map((r) => exclusionKey(r, event.allDay))
      ])
      out.push(
        ...seriesOccurrences(event, range, zone, excluded, options.strict === true).filter(visible)
      )
      continue
    }
    const single: Occurrence = {
      key: event.id,
      event,
      startAt: event.startAt,
      endAt: event.endAt,
      allDay: event.allDay,
      recurring: false
    }
    if (visible(single)) out.push(single)
  }
  // Mixed all-day / timed values sort by their real start instant in the display zone.
  const starts = new Map(out.map((o) => [o, Date.parse(occurrenceStartInstant(o, zone))]))
  return out.sort(
    (a, b) => starts.get(a)! - starts.get(b)! || a.event.title.localeCompare(b.event.title)
  )
}

/** Instant at which an occurrence begins (all-day: start of its first day in `zone`). */
export const occurrenceStartInstant = (
  occurrence: Pick<Occurrence, 'startAt' | 'allDay'>,
  zone: ZoneInput
): string =>
  occurrence.allDay
    ? (DateTime.fromISO(occurrence.startAt, { zone: resolveZone(zone).luxonZone })
        .toUTC()
        .toISO() as string)
    : occurrence.startAt

/** Instant at which an occurrence ends (all-day: start of the day after its last day in `zone`). */
export const occurrenceEndInstant = (
  occurrence: Pick<Occurrence, 'endAt' | 'allDay'>,
  zone: ZoneInput
): string =>
  occurrence.allDay
    ? (DateTime.fromISO(occurrence.endAt, { zone: resolveZone(zone).luxonZone })
        .toUTC()
        .toISO() as string)
    : occurrence.endAt
