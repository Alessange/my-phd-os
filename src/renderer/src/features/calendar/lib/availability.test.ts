import { describe, expect, it } from 'vitest'
import type { CalendarEvent } from '@shared/types/calendar'
import type { Occurrence } from './occurrences'
import { checkAvailability, dayWindow } from './availability'

const full = (value: string): string => '2028-04-12T' + value + ':00.000Z'
const slot = (a: string, b: string): { startAt: string; endAt: string } => ({
  startAt: full(a),
  endAt: full(b)
})
const meeting = (
  id: string,
  a: string,
  b: string,
  extra: Partial<CalendarEvent> = {}
): Occurrence => {
  const event: CalendarEvent = {
    id,
    title: id,
    ...slot(a, b),
    allDay: false,
    timezone: 'UTC',
    sourceManaged: false,
    category: 'meeting',
    createdAt: full('00:00'),
    updatedAt: full('00:00'),
    ...extra
  }
  return {
    key: id,
    event,
    allDay: event.allDay,
    recurring: false,
    startAt: event.startAt,
    endAt: event.endAt
  }
}

describe('proposed busy time', () => {
  it('skips nested meetings and short gaps, permits touching endpoints, and keeps the duration', () => {
    const events = [
      meeting('b', '11:00', '11:20'),
      meeting('a', '10:00', '12:00'),
      meeting('c', '12:30', '13:00'),
      meeting('d', '14:00', '15:00')
    ]
    const answer = checkAvailability(events, slot('10:45', '11:45'), 'UTC')
    expect(answer.clashes.map((o) => o.key)).toEqual(['a', 'b'])
    expect(answer.suggestion).toEqual(slot('13:00', '14:00'))
    expect(events.map((o) => o.key)).toEqual(['b', 'a', 'c', 'd'])
  })
  it('excludes the event being edited, free/cancelled/all-day/zero-duration events and adjacent meetings', () => {
    const items = [
      meeting('edit', '10:30', '12:30'),
      meeting('free', '10:00', '12:00', { free: true }),
      meeting('all-day', '10:00', '12:00', { allDay: true }),
      meeting('cancelled', '10:00', '12:00', { status: 'cancelled' }),
      meeting('before', '09:30', '10:30'),
      meeting('after', '11:30', '12:30'),
      meeting('point', '11:00', '11:00')
    ]
    expect(checkAvailability(items, slot('10:30', '11:30'), 'UTC', 'edit')).toEqual({ clashes: [] })
  })
  it('coalesces a shared invitation and rounds up its end to the next editable minute', () => {
    const shared = {
      meetingKey: 'shared',
      appleInvite: 'synced' as const,
      endAt: '2028-04-12T12:00:01Z'
    }
    const answer = checkAvailability(
      [meeting('1', '11:00', '12:00', shared), meeting('2', '11:00', '12:00', shared)],
      slot('11:00', '11:20'),
      'UTC'
    )
    expect(answer.clashes).toHaveLength(1)
    expect(answer.suggestion).toEqual(slot('12:01', '12:21'))
  })
  it('never jumps to another local day, even when UTC is still in the afternoon', () => {
    expect(
      checkAvailability(
        [meeting('late', '14:00', '15:45')],
        slot('14:45', '15:15'),
        'Asia/Shanghai'
      ).suggestion
    ).toBeUndefined()
    expect(
      checkAvailability(
        [meeting('long', '14:00', '15:45')],
        slot('15:45', '16:15'),
        'Asia/Shanghai'
      ).clashes
    ).toEqual([])
  })
  it('keeps each local date prefix and actual offset through a daylight-saving transition', () => {
    expect(dayWindow('2026-03-08', '2026-03-08', 'America/New_York')).toEqual({
      start: '2026-03-08T00:00:00.000-05:00',
      end: '2026-03-09T00:00:00.000-04:00'
    })
    expect(dayWindow('2026-10-01', '2026-10-01', 'Asia/Shanghai').start).toBe(
      '2026-10-01T00:00:00.000+08:00'
    )
  })
  it('does not offer the ambiguous second occurrence of an hour after the clocks go back', () => {
    const item = meeting('fall', '00:00', '01:00', {
      startAt: '2026-11-01T05:45:00Z',
      endAt: '2026-11-01T06:15:00Z'
    })
    const result = checkAvailability(
      [item],
      { startAt: '2026-11-01T05:45:00Z', endAt: '2026-11-01T06:00:00Z' },
      'America/New_York'
    )
    expect(result.clashes).toHaveLength(1)
    expect(result.suggestion).toBeUndefined()
  })
})
