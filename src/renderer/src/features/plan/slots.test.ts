import { describe, expect, it } from 'vitest'
import type { Occurrence } from '@shared/calendar/occurrences'
import type { CalendarEvent } from '@shared/types/calendar'
import { busyUntil, nextSlot } from './slots'

const utc = (time: string): string => '2028-04-06T' + time + ':00.000Z'
const now = utc('09:00')
const until = utc('12:00')

function meeting(startAt: string, endAt: string, fields: Partial<CalendarEvent> = {}): Occurrence {
  const event: CalendarEvent = {
    id: startAt,
    title: 'Seminar',
    category: 'meeting',
    allDay: false,
    timezone: 'UTC',
    sourceManaged: false,
    createdAt: now,
    updatedAt: now,
    startAt,
    endAt,
    ...fields
  }
  return { key: event.id, startAt, endAt, allDay: event.allDay, event, recurring: false }
}

describe('nextSlot', () => {
  it('starts now, caps at the requested duration and respects the exclusive end', () => {
    expect(nextSlot([], now, until, 43)).toEqual({ start: now, end: utc('09:40'), minutes: 40 })
    expect(nextSlot([], now, utc('09:15'), 25)).toEqual({
      start: now,
      end: utc('09:15'),
      minutes: 15
    })
    expect(nextSlot([], now, utc('09:14'), 40)).toBeUndefined()
    expect(nextSlot([], '2028-04-06T09:00:38.500Z', utc('09:16'), 20)).toEqual({
      start: '2028-04-06T09:00:38.500Z',
      end: '2028-04-06T09:15:38.500Z',
      minutes: 15
    })
  })

  it('prefers a short early opening to a full-length slot later', () => {
    const events = [meeting(utc('09:19'), utc('10:00'), { appleInvite: 'pending' })]
    expect(nextSlot(events, now, until, 50)).toEqual({ start: now, end: utc('09:15'), minutes: 15 })
    expect(busyUntil(events, now)).toBeUndefined()
  })

  it('skips short gaps without marking the user as busy early', () => {
    const items = [meeting(utc('09:14'), utc('10:00'))]
    expect(nextSlot(items, now, until, 30)).toEqual({
      start: utc('10:00'),
      end: utc('10:30'),
      minutes: 30
    })
    expect(busyUntil(items, now)).toBeUndefined()
  })

  it('handles nested, overlapping and touching meetings, preserving the exact current block', () => {
    const items = [
      meeting(utc('09:25'), utc('09:40')),
      meeting(utc('09:45'), utc('10:00')),
      meeting(utc('08:50'), utc('09:30')),
      meeting(utc('09:40'), utc('09:42')),
      meeting(utc('09:05'), utc('09:10'))
    ]
    const before = structuredClone(items)
    expect(nextSlot(items, now, until, 25)).toEqual({
      start: utc('10:00'),
      end: utc('10:25'),
      minutes: 25,
      busyUntil: utc('09:42')
    })
    expect(busyUntil(items, now)).toBe(utc('09:42'))
    expect(busyUntil(items, utc('09:42'))).toBeUndefined()
    expect(items).toEqual(before)
  })

  it('never rounds into a meeting and uses the occurrence interval, not the original series time', () => {
    const end = '2028-04-06T09:04:00.001Z'
    const item = {
      ...meeting(now, end, { startAt: utc('15:00'), endAt: utc('16:00') }),
      recurring: true
    }
    expect(nextSlot([item], now, until, 20)).toEqual({
      start: utc('09:05'),
      end: utc('09:25'),
      minutes: 20,
      busyUntil: end
    })
    expect(busyUntil([item], now)).toBe(end)
  })

  it('ignores all-day, cancelled, free, invalid, empty and reversed intervals', () => {
    const items = [
      meeting('2028-04-06', '2028-04-07', { allDay: true }),
      meeting(now, until, { status: 'cancelled' }),
      meeting(now, until, { free: true }),
      meeting('bad', until),
      meeting(now, ''),
      meeting(now, now),
      meeting(until, now),
      meeting(utc('08:00'), now),
      meeting(until, utc('13:00'))
    ]
    expect(nextSlot(items, now, until, 30)).toEqual({ start: now, end: utc('09:30'), minutes: 30 })
    expect(busyUntil(items, now)).toBeUndefined()
  })

  it('uses live availability when an imported invitation is a duplicate', () => {
    const stale = meeting(now, until, { meetingKey: 'shared' })
    const live = meeting(now, until, { meetingKey: 'shared', appleInvite: 'synced', free: true })
    const pending = meeting(now, until, { meetingKey: 'shared', appleInvite: 'pending' })
    expect(nextSlot([stale, live], now, until, 25)?.start).toBe(now)
    expect(nextSlot([stale, live, pending], now, until, 25)).toBeUndefined()
    expect(busyUntil([stale, live, pending], now)).toBe(until)
  })

  it('handles overnight meetings and exposes a busy end even beyond the search window', () => {
    const items = [meeting('2028-04-05T23:30:00Z', utc('09:25'))]
    expect(nextSlot(items, now, utc('09:20'), 25)).toBeUndefined()
    expect(busyUntil(items, now)).toBe(utc('09:25'))
  })

  it.each([
    [
      '2028-03-12T01:50:00-05:00',
      '2028-03-12T03:10:00-04:00',
      '2028-03-12T06:50:00.000Z',
      '2028-03-12T07:10:00.000Z'
    ],
    [
      '2028-11-05T01:50:00-04:00',
      '2028-11-05T01:10:00-05:00',
      '2028-11-05T05:50:00.000Z',
      '2028-11-05T06:10:00.000Z'
    ]
  ])('uses elapsed time across a DST transition starting %s', (from, to, start, end) => {
    expect(nextSlot([], from, to, 45)).toEqual({ start, end, minutes: 20 })
    expect(busyUntil([meeting(from, to)], from)).toBe(end)
  })

  it('does not guess a slot for a missing or impossible range or budget', () => {
    for (const duration of [0, 14, -1, NaN, Infinity])
      expect(nextSlot([], now, until, duration)).toBeUndefined()
    expect(nextSlot([], '', until, 30)).toBeUndefined()
    expect(nextSlot([], now, '', 30)).toBeUndefined()
    expect(nextSlot([], until, now, 30)).toBeUndefined()
    expect(nextSlot([], now, now, 30)).toBeUndefined()
    expect(busyUntil([meeting(now, until)], '')).toBeUndefined()
  })
})
