import { describe, expect, it } from 'vitest'
import { duration, elapsed, sessionsInPeriod } from './time'

describe('focus time', () => {
  it('shows precise elapsed time while running and minute summaries afterward', () => {
    expect(elapsed(-10)).toBe('00:00')
    expect(elapsed(3_604_999)).toBe('1:00:04')
    expect(duration(45000)).toBe('< 1 min')
    expect(duration(3900000)).toBe('1 h 5 min')
  })

  const session = { id: 's', title: 'Draft', startedAt: '2026-03-08T04:30:00Z' }
  const now = '2026-03-09T05:00:00Z'
  const zone = 'America/New_York'

  it('splits a running session at local midnight over a spring clock change', () => {
    const hours = ['2026-03-07', '2026-03-08', '2026-03-09'].map(
      (day) => sessionsInPeriod([session], day, 1, zone, now)[0].ms / 3_600_000
    )
    expect(hours).toEqual([0.5, 23, 1])
  })

  it('counts the repeated hour once per occurrence and excludes the end boundary', () => {
    const fall = { ...session, startedAt: '2026-11-01T04:00:00Z', endedAt: '2026-11-02T05:00:00Z' }
    expect(sessionsInPeriod([fall], '2026-11-01', 1, zone, fall.endedAt)[0].ms).toBe(25 * 3_600_000)
    expect(sessionsInPeriod([fall], '2026-11-02', 1, zone, fall.endedAt)).toEqual([])
  })
})
