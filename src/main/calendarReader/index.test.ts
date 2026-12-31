import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readCalendars, readEvents } from './index'

const { execFile, app } = vi.hoisted(() => ({
  execFile: vi.fn(),
  app: { isPackaged: true, getAppPath: () => '/project' }
}))
vi.mock('node:child_process', () => ({ execFile }))
vi.mock('electron', () => ({ app }))

const start = '2027-02-10T09:00:00.000Z'
const end = '2027-02-10T10:00:00.000Z'
const calendar = { id: 'one', title: 'Research', account: 'iCloud' }
const event = {
  id: 'a'.repeat(64),
  calendarId: 'one',
  title: 'Group meeting',
  startAt: start,
  endAt: end,
  allDay: false,
  pending: true
}

function response(data: unknown, error?: Error): ReturnType<typeof vi.fn> {
  const send = vi.fn()
  execFile.mockImplementationOnce((_helper, _args, _opts, done) => {
    const value =
      _args[0] === '--events' && Array.isArray(data) ? { events: data, missing: 0 } : data
    done(error, JSON.stringify(value))
    return { stdin: { on: vi.fn(), end: send } }
  })
  return send
}

describe('Apple Calendar bridge', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'process',
      Object.create(process, {
        platform: { value: 'darwin' },
        resourcesPath: { value: '/My PhD OS.app/Contents/Resources' }
      })
    )
    app.isPackaged = true
    execFile.mockReset()
  })
  afterEach(() => vi.unstubAllGlobals())

  it('only permits a permission request on explicit connect', async () => {
    response([calendar])
    await expect(readCalendars(true)).resolves.toEqual([calendar])
    expect(execFile.mock.calls[0].slice(0, 2)).toEqual([
      join('/My PhD OS.app/Contents/Helpers', 'CalendarReader'),
      ['--connect']
    ])
    app.isPackaged = false
    response({ error: 'permission' })
    await expect(readCalendars()).rejects.toMatchObject({ code: 'PERMISSION' })
    expect(execFile.mock.calls[1].slice(0, 2)).toEqual([
      join('/project', 'out', 'calendarReader', 'CalendarReader'),
      ['--calendars']
    ])
    response({ error: 'permission' })
    await expect(readEvents(['one'], start, end)).rejects.toMatchObject({ code: 'PERMISSION' })
    expect(execFile.mock.calls[2][1]).toEqual(['--events'])
    expect(execFile).toHaveBeenCalledTimes(3)
  })

  it('sends unique selected IDs and canonical bounds privately and returns day and invitation data', async () => {
    const allDay = {
      ...event,
      id: 'b'.repeat(64),
      allDay: true,
      pending: false,
      startAt: '2027-02-10',
      endAt: '2027-02-11'
    }
    const meeting = { ...event, location: 'Lab', url: 'https://example.org/join' }
    const send = response([allDay, meeting])
    await expect(readEvents(['one', 'one'], '2027-02-10T17:00:00+08:00', end)).resolves.toEqual({
      events: [allDay, meeting],
      missing: 0
    })
    expect(send).toHaveBeenCalledWith(JSON.stringify({ calendarIds: ['one'], start, end }))
    expect(execFile.mock.calls[0][1]).toEqual(['--events'])
  })

  it('limits local account labels to the explicit calendar picker', async () => {
    const exchange = { ...calendar, account: 'Exchange' }
    response([
      { ...exchange, accountLabel: ' Project A ' },
      { ...exchange, id: 'two', accountLabel: 'Project B' }
    ])
    const accounts = await readCalendars(true)
    expect(accounts.map((item) => item.accountLabel)).toEqual(['Project A', 'Project B'])
    response([{ ...exchange, accountLabel: 'private' }])
    await expect(readCalendars()).rejects.toMatchObject({
      code: 'IO',
      message: expect.not.stringContaining('private')
    })
    response([{ ...exchange, accountLabel: 'a'.repeat(101) }])
    await expect(readCalendars(true)).rejects.toMatchObject({ code: 'IO' })
  })

  it('accepts only opaque meeting keys and explicit free flags', async () => {
    const meetingKey = 'c'.repeat(64)
    const one = { ...event, free: true, meetingKey }
    const two = { ...event, calendarId: 'two', id: 'b'.repeat(64), free: false, meetingKey }
    response([one, two])
    await expect(readEvents(['one', 'two'], start, end)).resolves.toEqual({
      events: [one, two],
      missing: 0
    })
    response([{ ...event, meetingKey: 'private@example.invalid' }])
    await expect(readEvents(['one'], start, end)).rejects.toMatchObject({
      code: 'IO',
      message: expect.not.stringContaining('private')
    })
    response([{ ...event, free: 'yes' }])
    await expect(readEvents(['one'], start, end)).rejects.toMatchObject({ code: 'IO' })
  })

  it('uses only an explicit all request for newly connected calendars and reports partial account loss', async () => {
    const incoming = { ...event, sourceLabel: 'Exchange · Research' }
    const send = response([incoming])
    await expect(readEvents('all', start, end)).resolves.toEqual({ events: [incoming], missing: 0 })
    expect(send).toHaveBeenCalledWith(JSON.stringify({ all: true, calendarIds: [], start, end }))
    response({ events: [incoming], missing: 1 })
    await expect(readEvents(['one', 'two'], start, end)).resolves.toEqual({
      events: [incoming],
      missing: 1
    })
    response({ events: [incoming], missing: 1 })
    await expect(readEvents('all', start, end)).rejects.toMatchObject({ code: 'IO' })
  })

  it('never falls back to all calendars or a silently truncated date range', async () => {
    await expect(readEvents([], start, end)).resolves.toEqual({ events: [], missing: 0 })
    await expect(readEvents(['one'], end, start)).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(readEvents(['one'], start, '2032-01-01T00:00:00Z')).rejects.toMatchObject({
      code: 'VALIDATION'
    })
    expect(execFile).not.toHaveBeenCalled()
    response({ error: 'missing' })
    await expect(readEvents(['one'], start, end)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it.each([
    'http://example.org/',
    'javascript:alert(1)',
    'invalid',
    'https://user:secret@example.org/'
  ])('omits unsafe links for %s', async (url) => {
    response([{ ...event, url }])
    const {
      events: [row]
    } = await readEvents(['one'], start, end)
    expect(row.url).toBeUndefined()
  })

  it('rejects calendar leaks, malformed events and native error details', async () => {
    for (const row of [
      { ...event, attendees: ['private'] },
      { ...event, calendarId: 'other' },
      { ...event, allDay: true }
    ]) {
      response([row])
      await expect(readEvents(['one'], start, end)).rejects.toMatchObject({
        code: 'IO',
        message: expect.not.stringContaining('private')
      })
    }
    response([], new Error('private'))
    await expect(readCalendars()).rejects.toMatchObject({
      code: 'IO',
      message: expect.not.stringContaining('private')
    })
  })
})
