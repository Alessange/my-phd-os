import { describe, expect, it } from 'vitest'
import { localMinute, readSchedule, suggestions } from './schedule'

describe('one-off Apple reminder times', () => {
  const zone = 'America/New_York'
  const now = '2026-03-07T13:30:00.000Z'
  it('keeps a date-only task on the due morning across a clock change, without duplicate presets', () => {
    const options = suggestions('todo', '2026-03-08', now, zone)
    expect(options.map((option) => option.at)).toEqual([
      '2026-03-08T13:00:00.000Z',
      '2026-03-07T14:30:00.000Z'
    ])
  })
  it('offers only future times for an overdue or undated to-do', () => {
    expect(suggestions('todo', '2026-01-01', now, zone)).toEqual(
      suggestions('todo', undefined, now, zone)
    )
    expect(suggestions('todo', '2026-03-07', now, 'UTC').every((option) => option.at > now)).toBe(
      true
    )
  })
  it('uses elapsed hours before a deadline even when the local day is short', () => {
    const deadline = '2026-03-08T15:00:25.000Z'
    expect(suggestions('conference', deadline, now, zone).map((option) => option.at)).toEqual([
      '2026-03-07T15:00:25.000Z',
      '2026-03-08T14:00:25.000Z',
      deadline
    ])
    expect(suggestions('personal', deadline, '2026-03-08T14:15:00.000Z', zone)).toEqual([
      { label: 'At deadline', at: deadline }
    ])
    expect(suggestions('conference', undefined, now, zone)).toEqual([])
  })
  it('rejects a nonexistent local time, past times, and times after a deadline', () => {
    for (const local of [
      '2026-03-08T02:30',
      '2026-03-07T08:30',
      '2026-03-08T12:00',
      '',
      'invalid'
    ]) {
      expect(readSchedule(local, undefined, zone, now, '2026-03-08T15:00:00.000Z')).toHaveProperty(
        'error'
      )
    }
  })
  it('keeps a saved instant on the second occurrence of a repeated hour, including seconds', () => {
    const preset = '2026-11-01T06:30:35.000Z'
    const local = localMinute(preset, zone)
    expect(local).toBe('2026-11-01T01:30')
    expect(readSchedule(local, preset, zone, now)).toEqual({ at: preset })
    expect(readSchedule(local, undefined, zone, now)).toEqual({ at: '2026-11-01T05:30:00.000Z' })
  })
})
