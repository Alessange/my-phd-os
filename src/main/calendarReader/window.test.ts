import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeBus } from '../database/changeBus'
import { closeDatabase, openDatabase } from '../database/connection'
import { runMigrations } from '../database/migrate'
import { patchSettings } from '../database/repositories/settings'
import { appleCalendarHandlers as handlers } from '../ipc/handlers/appleCalendar'
import type { HandlerContext } from '../ipc/registry'
import { CalendarWindows } from './window'
import { readCalendars, readEvents } from './index'

vi.mock('electron', () => ({ shell: {} }))
vi.mock('./index', () => ({ readCalendars: vi.fn(), readEvents: vi.fn() }))

const calendars = vi.mocked(readCalendars)
const events = vi.mocked(readEvents)
const selected = { mode: 'selected', ids: ['work'], labels: { work: 'Studio' } } as const
const off = { mode: 'off' as const, ids: [] }
const range = { start: '2028-06-15T01:00:00.000Z', end: '2028-06-15T02:00:00.000Z' }
const meeting = {
  id: 'a'.repeat(64),
  calendarId: 'work',
  title: 'Research seminar',
  allDay: false,
  startAt: range.start,
  endAt: range.end,
  pending: true,
  sourceLabel: 'Exchange · Research'
}
const account = { id: 'work', title: 'Research', account: 'Exchange' as const }
const day = (startAt: string, endAt: string): typeof meeting => ({
  ...meeting,
  startAt,
  endAt,
  allDay: true
})
const result = { events: [meeting], missing: 0 }

beforeEach(() => {
  calendars.mockReset().mockResolvedValue([account])
  events.mockReset().mockResolvedValue(result)
})

describe('EventKit request windows', () => {
  it('shares a single native call and filters half-open intervals per consumer without caching completed requests', async () => {
    const reader = new CalendarWindows(['work'], 'Asia/Shanghai', 'Asia/Shanghai')
    const extra = {
      ...meeting,
      id: 'b'.repeat(64),
      startAt: range.end,
      endAt: '2028-06-15T03:00:00.000Z'
    }
    events.mockResolvedValueOnce({ events: [meeting, extra], missing: 0 })
    const [one, two] = await Promise.all([
      reader.read(range.start, range.end),
      reader.read(extra.startAt, extra.endAt)
    ])
    expect(one.events).toEqual([meeting])
    expect(two.events).toEqual([extra])
    expect(events).toHaveBeenCalledTimes(1)
    expect(events.mock.calls[0].slice(0, 3)).toEqual([['work'], range.start, extra.endAt])
    events.mockResolvedValueOnce({ events: [], missing: 0 })
    expect((await reader.read(range.start, range.end)).events).toEqual([])
    expect(events).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['2028-03-12', '2028-03-13', '2028-03-12T05:00:00.000Z', '2028-03-13T04:00:00.000Z'],
    ['2028-11-05', '2028-11-06', '2028-11-05T04:00:00.000Z', '2028-11-06T05:00:00.000Z']
  ])(
    'respects calendar dates across DST on %s while the Mac is in UTC+8',
    async (first, last, start, end) => {
      const reader = new CalendarWindows('all', 'America/New_York', 'Asia/Shanghai')
      const expected = day(first, last)
      events.mockResolvedValueOnce({ events: [expected, day(last, '2028-12-01')], missing: 0 })
      expect((await reader.read(start, end)).events).toEqual([expected])
      expect(events.mock.calls[0].slice(0, 3)).toEqual(['all', start, end])
    }
  )

  it('covers the floating day across the international date line without leaking surrounding times', async () => {
    const expected = day('2028-06-15', '2028-06-16')
    const reader = new CalendarWindows('all', 'UTC+14', 'AoE')
    events.mockResolvedValueOnce({
      events: [
        expected,
        day('2028-06-14', '2028-06-15'),
        { ...meeting, startAt: '2028-06-15T13:00:00.000Z', endAt: '2028-06-15T14:00:00.000Z' }
      ],
      missing: 0
    })
    expect(
      (await reader.read('2028-06-14T10:00:00.000Z', '2028-06-15T10:00:00.000Z')).events
    ).toEqual([expected])
    expect(events.mock.calls[0][2]).toEqual('2028-06-16T12:00:00.000Z')
  })

  it('includes a UTC+8 display date for an hour that is still yesterday on the Mac', async () => {
    const reader = new CalendarWindows('all', 'UTC+08', 'America/Los_Angeles')
    const expected = day('2028-06-15', '2028-06-16')
    events.mockResolvedValueOnce({
      events: [expected, day('2028-06-16', '2028-06-17')],
      missing: 0
    })
    expect((await reader.read(range.start, range.end)).events).toEqual([expected])
    expect(events.mock.calls[0][2]).toEqual('2028-06-16T07:00:00.000Z')
  })
})

describe('Apple Calendar selection lifecycle', () => {
  let ctx: HandlerContext
  beforeEach(() => {
    const db = openDatabase(':memory:')
    runMigrations(db)
    patchSettings(db, { timezone: 'Asia/Shanghai' })
    ctx = { db } as HandlerContext
  })
  afterEach(() => {
    changeBus.flush()
    closeDatabase(ctx.db)
  })
  const connect = (): ReturnType<(typeof handlers)['calendar:connect']> =>
    handlers['calendar:connect']({ ...selected, ids: ['work'] }, ctx)
  const read = (): ReturnType<(typeof handlers)['calendar:external']> =>
    handlers['calendar:external'](range, ctx)

  it('does not resurrect a selection after a disconnect races a slow validation', async () => {
    const deferred = Promise.withResolvers<(typeof account)[]>()
    calendars.mockReturnValueOnce(deferred.promise)
    const stale = connect()
    await handlers['calendar:connect'](off, ctx)
    deferred.resolve([account])
    expect(await stale).toEqual(off)
    expect(await read()).toEqual([])
    expect(events).not.toHaveBeenCalled()
  })

  it('aborts a pending read and rejects stale results even when the same account is reconnected', async () => {
    await connect()
    const deferred = Promise.withResolvers<typeof result>()
    const started = Promise.withResolvers<void>()
    events.mockImplementationOnce(() => {
      started.resolve()
      return deferred.promise
    })
    const stale = read()
    await started.promise
    await handlers['calendar:connect'](off, ctx)
    expect(events.mock.calls[0][3]?.aborted).toBe(true)
    await connect()
    deferred.resolve(result)
    expect(await stale).toEqual([])
    expect(await read()).toMatchObject([
      { title: meeting.title, sourceLabel: 'Studio', appleInvite: 'pending' }
    ])
  })

  it('does not launch a queued native read after disconnection', async () => {
    await connect()
    const stale = read()
    await handlers['calendar:connect'](off, ctx)
    expect(await stale).toEqual([])
    expect(events).not.toHaveBeenCalled()
  })

  it('keeps healthy events while surfacing unavailable selected calendars', async () => {
    calendars.mockResolvedValueOnce([account, { ...account, id: 'other' }])
    await handlers['calendar:connect']({ mode: 'selected', ids: ['work', 'other'] }, ctx)
    events.mockResolvedValueOnce({ events: [meeting], missing: 1 })
    expect(await read()).toMatchObject({
      missing: 1,
      events: [{ title: meeting.title, sourceLabel: meeting.sourceLabel }]
    })
    expect(calendars).toHaveBeenCalledTimes(1)
  })
})
