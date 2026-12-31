import { describe, expect, it } from 'vitest'
import type { CalendarEvent } from '@shared/types/calendar'
import type { Occurrence } from './occurrences'
import { findConflicts, unifyOccurrences } from './conflicts'

const utc = (time: string): string => '2028-06-15T' + time + ':00.000Z'
function meeting(
  key: string,
  start = '09:00',
  end = '10:00',
  fields: Partial<CalendarEvent> = {}
): Occurrence {
  const event: CalendarEvent = {
    id: key,
    title: 'Weekly review',
    startAt: utc(start),
    endAt: utc(end),
    timezone: 'UTC',
    allDay: false,
    category: 'meeting',
    sourceManaged: false,
    createdAt: utc('00:00'),
    updatedAt: utc('00:00'),
    ...fields
  }
  return {
    key,
    event,
    startAt: event.startAt,
    endAt: event.endAt,
    allDay: event.allDay,
    recurring: false
  }
}
const apple = {
  meetingKey: 'shared-id',
  sourceManaged: true,
  appleInvite: 'synced',
  sourceLabel: 'Work · Main'
} as const

describe('unifyOccurrences', () => {
  it('uses absolute times and keeps order, first key, distinct sources and outstanding RSVPs', () => {
    const first = meeting('work', '09:00', '10:00', apple)
    const personal = meeting('personal', '09:00', '10:00', {
      ...apple,
      title: 'Renamed on another calendar',
      appleInvite: 'pending',
      sourceLabel: 'Home · Main',
      startAt: '2028-06-15T17:00:00+08:00',
      endAt: '2028-06-15T18:00:00+08:00'
    })
    const unrelated = meeting('local')
    const items = [first, unrelated, personal, meeting('third', '09:00', '10:00', apple)]
    const before = structuredClone(items)
    const merged = unifyOccurrences(items)
    expect(merged).toMatchObject([
      {
        key: 'work',
        event: {
          id: 'work',
          title: first.event.title,
          appleInvite: 'pending',
          sourceLabel: 'Work · Main + Home · Main'
        }
      },
      unrelated
    ])
    expect(items).toEqual(before)
    expect(unifyOccurrences(merged)).toEqual(merged)
    expect(findConflicts([first, personal])).toEqual([])
  })

  it('never uses titles or series-level times to identify duplicates', () => {
    const original = meeting('one', '09:00', '10:00', apple)
    const moved = { ...original, key: 'moved', startAt: utc('09:01'), recurring: true }
    const extended = { ...original, key: 'extended', endAt: utc('10:01'), recurring: true }
    const other = meeting('two', '09:00', '10:00', { ...apple, meetingKey: 'another-id' })
    const noKey = meeting('three', '09:00', '10:00', { ...apple, meetingKey: undefined })
    const items = [original, moved, extended, other, noKey, { ...noKey, key: 'four' }]
    expect(unifyOccurrences(items)).toEqual(items)
    expect(findConflicts([original, other])).toEqual([
      { start: utc('09:00'), end: utc('10:00'), items: [original, other] }
    ])
  })

  it('matches imported copies to an Apple invitation only with the same meeting key', () => {
    const fields = { importedUid: 'example', sourceLabel: 'Imported', meetingKey: apple.meetingKey }
    const file = meeting('file', '09:00', '10:00', fields)
    const copy = meeting('copy', '09:00', '10:00', fields)
    expect(unifyOccurrences([file, copy])).toEqual([file, copy])
    const linked = meeting('live', '09:00', '10:00', { ...apple, appleInvite: 'pending' })
    const unlinked = meeting('unlinked', '09:00', '10:00', { importedUid: 'example' })
    expect(unifyOccurrences([file, linked, unlinked])).toMatchObject([
      {
        key: 'file',
        event: {
          sourceLabel: 'Imported + Work · Main',
          sourceManaged: true,
          appleInvite: 'pending'
        }
      },
      unlinked
    ])
  })

  it('shows current Apple details and availability over an old imported snapshot', () => {
    const imported = meeting('file', '09:00', '10:00', {
      meetingKey: apple.meetingKey,
      importedUid: 'ics-id',
      title: 'Old room',
      url: 'https://example.org/old',
      sourceLabel: 'Imported'
    })
    const live = meeting('apple', '09:00', '10:00', { ...apple, title: 'New room', free: true })
    const [merged] = unifyOccurrences([imported, live])
    expect(merged.key).toBe('file')
    expect(merged.event).toMatchObject({
      title: 'New room',
      free: true,
      sourceLabel: 'Imported + Work · Main'
    })
    expect(merged.event.url).toBeUndefined()
    expect(findConflicts([imported, live, meeting('other')])).toEqual([])
  })

  it('preserves cancellation and never uses an outdated cancelled meeting link', () => {
    const old = meeting('old', '09:00', '10:00', {
      ...apple,
      status: 'cancelled',
      title: 'Old title',
      url: 'https://example.org/stale'
    })
    const current = meeting('new', '09:00', '10:00', { ...apple, title: 'Updated meeting' })
    const [merged] = unifyOccurrences([old, current])
    expect(merged.event.title).toBe('Updated meeting')
    expect(merged.event.url).toBeUndefined()
    expect(unifyOccurrences([old, { ...old, key: 'copy' }])[0].event.status).toBe('cancelled')
  })

  it('separates floating dates from timed events, even with identical UTC boundaries', () => {
    const date = meeting('date', undefined, undefined, {
      ...apple,
      allDay: true,
      startAt: '2028-06-15',
      endAt: '2028-06-16'
    })
    const timed = meeting('timed', '00:00', '01:00', {
      ...apple,
      endAt: '2028-06-16T00:00:00.000Z'
    })
    expect(unifyOccurrences([date, timed])).toEqual([date, timed])
    expect(findConflicts([date, timed])).toEqual([])
  })

  it('ignores cancelled copies and keeps the block busy if any active copy is busy', () => {
    const cancelled = meeting('cancelled', '09:00', '10:00', { ...apple, status: 'cancelled' })
    const available = meeting('available', '09:00', '10:00', { ...apple, free: true })
    const busy = meeting('busy', '09:00', '10:00', apple)
    const local = meeting('local')
    expect(findConflicts([cancelled, available, local])).toEqual([])
    expect(findConflicts([cancelled, available, busy, local])).toMatchObject([
      { items: [{ key: 'cancelled', event: { free: false } }, local] }
    ])
  })
})

describe('findConflicts', () => {
  it('splits a triple overlap and a simultaneous handoff by actual membership', () => {
    const a = meeting('A', '09:00', '11:00')
    const b = meeting('B', '09:30', '10:00')
    const c = meeting('C', '09:45', '10:30')
    const d = meeting('D', '10:00', '10:30')
    expect(findConflicts([d, c, b, a])).toEqual([
      { start: utc('09:30'), end: utc('09:45'), items: [a, b] },
      { start: utc('09:45'), end: utc('10:00'), items: [a, b, c] },
      { start: utc('10:00'), end: utc('10:30'), items: [a, c, d] }
    ])
  })

  it('ignores unavailable timestamps, empty, reversed, adjacent, free and cancelled items', () => {
    expect(
      findConflicts([
        meeting('a', '09:00', '10:00'),
        meeting('b', '10:00', '11:00'),
        meeting('empty', '09:30', '09:30'),
        meeting('backwards', '10:15', '09:30'),
        meeting('invalid', 'invalid', '10:30'),
        meeting('free', '09:00', '11:00', { free: true }),
        meeting('cancelled', '09:30', '10:30', { status: 'cancelled' })
      ])
    ).toEqual([])
  })

  it('compares real instants during a repeated hour without rounding timestamps', () => {
    const first = meeting('first', undefined, undefined, {
      startAt: '2028-11-05T01:00:00-04:00',
      endAt: '2028-11-05T01:15:00.125-05:00'
    })
    const second = meeting('second', undefined, undefined, {
      startAt: '2028-11-05T01:14:59.875-05:00',
      endAt: '2028-11-05T01:50:00-05:00'
    })
    expect(findConflicts([first, second])).toEqual([
      {
        start: '2028-11-05T06:14:59.875Z',
        end: '2028-11-05T06:15:00.125Z',
        items: [first, second]
      }
    ])
  })
})
