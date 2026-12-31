import { setTimeout as delay } from 'node:timers/promises'
import { addDays, dateKeyInZone, startOfDayInZone } from '@shared/dates'
import { AppError } from '@shared/errors'
import { readEvents } from './index'

type Events = Awaited<ReturnType<typeof readEvents>>
interface Batch {
  start: number
  end: number
  started: boolean
  result?: Promise<Events>
}

const maxWindow = 1461 * 86_400_000
const iso = (time: number): string => new Date(time).toISOString()

/**
 * The board, Today panel and spoken commands can ask for overlapping dates in
 * the same paint. Share one in-flight read per window and discard it on completion.
 * Each reader belongs to exactly one account selection and display time zone.
 */
export class CalendarWindows {
  private readonly batches = new Set<Batch>()
  private readonly controller = new AbortController()
  constructor(
    private readonly selected: string[] | 'all',
    private readonly zone: string,
    private readonly host = 'system'
  ) {}

  close(): void {
    this.controller.abort()
  }

  async read(start: string, end: string): Promise<Events> {
    const from = Date.parse(start)
    const until = Date.parse(end)
    if (!(from < until) || until - from > maxWindow)
      throw new AppError('VALIDATION', 'Choose a date range of up to four years.')

    // EventKit uses the Mac's zone for floating dates. A day in UTC+14 can end
    // before that date even starts in UTC-12. Include both boundary days on the
    // Mac, then project each caller's exact timed and floating intervals.
    const lastInstant = iso(until - 1)
    const firstDay = dateKeyInZone(start, this.zone)
    const lastDay = dateKeyInZone(lastInstant, this.zone)
    const endDay = addDays(lastDay, 1)
    const left =
      dateKeyInZone(start, this.host) > firstDay
        ? Date.parse(startOfDayInZone(firstDay, this.host))
        : from
    const right =
      dateKeyInZone(lastInstant, this.host) < lastDay
        ? Date.parse(startOfDayInZone(endDay, this.host))
        : until
    const { events, missing } = await this.request(left, right)
    return {
      missing,
      events: events.filter((row) =>
        row.allDay
          ? row.startAt < endDay && row.endAt > firstDay
          : Date.parse(row.startAt) < until && Date.parse(row.endAt) > from
      )
    }
  }

  private request(start: number, end: number): Promise<Events> {
    for (const batch of this.batches) {
      if (batch.start <= start && batch.end >= end) return batch.result!
      if (
        !batch.started &&
        start <= batch.end &&
        end >= batch.start &&
        Math.max(end, batch.end) - Math.min(start, batch.start) <= maxWindow
      ) {
        batch.start = Math.min(start, batch.start)
        batch.end = Math.max(end, batch.end)
        return batch.result!
      }
    }
    const batch: Batch = { start, end, started: false }
    batch.result = this.load(batch).finally(() => this.batches.delete(batch))
    this.batches.add(batch)
    return batch.result
  }

  private async load(batch: Batch): Promise<Events> {
    const signal = this.controller.signal
    await delay(35, undefined, { signal })
    batch.started = true
    // The native four-year limit can be exceeded by zone padding at the edges.
    const firstEnd = Math.min(batch.end, batch.start + maxWindow)
    const first = await readEvents(this.selected, iso(batch.start), iso(firstEnd), signal)
    if (firstEnd === batch.end) return first
    const second = await readEvents(this.selected, iso(firstEnd), iso(batch.end), signal)
    return {
      events: [
        ...new Map([...first.events, ...second.events].map((event) => [event.id, event])).values()
      ],
      missing: Math.max(first.missing, second.missing)
    }
  }
}
