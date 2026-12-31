import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseIcsFiles, type ParsedIcsEvent } from '@shared/ics/parse'
import { changeBus } from '../database/changeBus'
import { closeDatabase, openDatabase } from '../database/connection'
import { runMigrations } from '../database/migrate'
import { createEvent, getEvent } from '../database/repositories/calendarEvents'
import { createSource } from '../database/repositories/calendarSources'
import { patchSettings } from '../database/repositories/settings'
import { buildExport, collectExportEvents } from './icsImport'

let db: DatabaseSync
const stamp = '2028-06-01T00:00:00.000Z'
const base = {
  title: 'Seminar',
  startAt: '2028-06-14T16:00:00Z',
  endAt: '2028-06-14T17:00:00Z',
  timezone: 'Asia/Shanghai',
  allDay: false,
  category: 'meeting' as const,
  sourceManaged: false
}
const scope = { type: 'range' as const, start: '2028-06-15', end: '2028-06-16' }

function parse(text: string): ParsedIcsEvent[] {
  const decoded = parseIcsFiles([{ name: 'sample.ics', text }], { appZone: 'UTC' })
  expect(decoded.invalidFiles).toEqual([])
  expect(decoded.files[0].invalidEvents).toEqual([])
  return decoded.files[0].events
}

beforeEach(() => {
  db = openDatabase(':memory:')
  runMigrations(db)
  patchSettings(db, { timezone: 'Asia/Shanghai' })
})
afterEach(() => {
  changeBus.flush()
  closeDatabase(db)
})

describe('date-range calendar snapshots', () => {
  it('uses local midnight and excludes hidden, cancelled and nonoverlapping events without changing full exports', () => {
    const hidden = createSource(db, {
      name: 'Confidential',
      color: '#abc',
      type: 'imported',
      visible: false
    })
    createEvent(db, { ...base, title: 'Starts on the date' })
    createEvent(db, { ...base, title: 'Starts before the date', startAt: '2028-06-14T15:30:00Z' })
    createEvent(db, {
      ...base,
      title: 'Before',
      startAt: '2028-06-14T15:00:00Z',
      endAt: '2028-06-14T16:00:00Z'
    })
    createEvent(db, {
      ...base,
      title: 'After',
      startAt: '2028-06-15T16:00:00Z',
      endAt: '2028-06-15T17:00:00Z'
    })
    createEvent(db, { ...base, title: 'Cancelled', status: 'cancelled' })
    const privateEvent = createEvent(db, {
      ...base,
      title: 'Hidden',
      description: 'Private notes',
      sourceCalendarId: hidden.id
    })
    const { text, count } = buildExport(db, scope, stamp)
    expect(count).toBe(2)
    expect(parse(text).map((e) => e.title)).toEqual([
      'Starts before the date',
      'Starts on the date'
    ])
    expect(text).not.toMatch(/Private notes|Hidden|Cancelled/)
    expect(buildExport(db, { type: 'all' }, stamp).count).toBe(6)
    expect(buildExport(db, { type: 'source', sourceId: hidden.id }, stamp).text).toContain(
      'Private notes'
    )
    expect(buildExport(db, { type: 'events', ids: [privateEvent.id] }, stamp).text).toContain(
      'Private notes'
    )
  })

  it('exports only matching occurrences with stable unique UIDs and no series metadata', () => {
    const original = createEvent(db, {
      ...base,
      importedUid: 'remote-id',
      recurrenceRule: 'FREQ=DAILY;COUNT=8',
      exdates: ['2028-06-15T16:00:00Z']
    })
    const exception = { ...base, importedUid: 'remote-id', recurrenceMasterId: original.id }
    createEvent(db, {
      ...exception,
      title: 'Moved away',
      description: 'Private notes',
      recurrenceId: '2028-06-16T16:00:00Z',
      startAt: '2028-07-01T00:00:00Z',
      endAt: '2028-07-01T01:00:00Z'
    })
    createEvent(db, {
      ...exception,
      title: 'Moved in',
      recurrenceId: '2028-06-19T16:00:00Z',
      startAt: '2028-06-16T03:00:00Z',
      endAt: '2028-06-16T04:00:00Z'
    })
    createEvent(db, {
      ...base,
      title: 'Stopped series',
      description: 'Other secrets',
      recurrenceRule: 'FREQ=DAILY;COUNT=1'
    })
    const range = { ...scope, start: '2028-06-16', end: '2028-06-20' }
    const { text, count } = buildExport(db, range, stamp)
    expect(count).toBe(3)
    expect(text).not.toMatch(
      /RECURRENCE-ID|RRULE|EXDATE|RDATE|Moved away|Private notes|Other secrets|remote-id/
    )
    const parsed = parse(text)
    expect(parsed.map((row) => row.title)).toEqual(['Moved in', 'Seminar', 'Seminar'])
    expect(parsed.map((row) => row.startAt)).toEqual([
      '2028-06-16T03:00:00.000Z',
      '2028-06-17T16:00:00.000Z',
      '2028-06-18T16:00:00.000Z'
    ])
    const uids = parsed.map((row) => row.uid)
    expect(new Set(uids).size).toBe(3)
    expect(parse(buildExport(db, range, stamp).text).map((row) => row.uid)).toEqual(uids)
    expect(getEvent(db, original.id)).toEqual(original)
    expect(buildExport(db, { type: 'all' }, stamp).text).toContain('RECURRENCE-ID')
  })

  it('includes multi-day floating RDATEs by calendar day even for instant bounds with another offset', () => {
    createEvent(db, {
      ...base,
      allDay: true,
      startAt: '2028-05-10',
      endAt: '2028-05-12',
      rdates: ['2028-06-14', '2028-06-16']
    })
    const result = buildExport(
      db,
      { ...scope, start: '2028-06-14T16:00:00Z', end: '2028-06-14T17:00:00Z' },
      stamp
    )
    expect(parse(result.text)).toMatchObject([
      { allDay: true, startAt: '2028-06-14', endAt: '2028-06-16' }
    ])
    expect(result.text).not.toContain('RDATE')
  })

  it.each([
    ['2028-03-12', '2028-03-13', '2028-03-13T03:59:00Z', '2028-03-13T04:00:00Z'],
    ['2028-11-05', '2028-11-06', '2028-11-06T04:59:00Z', '2028-11-06T05:00:00Z']
  ])('uses the actual local end of the DST day on %s', (start, end, inside, boundary) => {
    patchSettings(db, { timezone: 'America/New_York' })
    createEvent(db, { ...base, title: 'Inside', startAt: inside, endAt: boundary })
    createEvent(db, {
      ...base,
      title: 'Outside',
      startAt: boundary,
      endAt: new Date(Date.parse(boundary) + 60_000).toISOString()
    })
    expect(collectExportEvents(db, { type: 'range', start, end }).map((row) => row.title)).toEqual([
      'Inside'
    ])
  })

  it('preserves the later occurrence of a repeated wall time on re-import', () => {
    patchSettings(db, { timezone: 'America/New_York' })
    const later = createEvent(db, {
      ...base,
      timezone: 'America/New_York',
      startAt: '2028-11-05T06:30:00Z',
      endAt: '2028-11-05T06:45:00Z'
    })
    const result = buildExport(db, { ...scope, start: '2028-11-05', end: '2028-11-06' }, stamp)
    expect(parse(result.text)).toMatchObject([{ startAt: later.startAt, endAt: later.endAt }])
  })

  it('does not silently fall back to the first instance of a malformed recurrence', () => {
    createEvent(db, { ...base, recurrenceRule: 'FREQ=UNKNOWN' })
    expect(() => buildExport(db, scope, stamp)).toThrowError(/invalid rule/)
  })

  it('rejects invalid, reversed or truncated snapshots rather than writing incomplete files', () => {
    expect(() => buildExport(db, { ...scope, end: scope.start }, stamp)).toThrowError(/end after/)
    createEvent(db, { ...base, recurrenceRule: 'FREQ=DAILY;COUNT=1100' })
    expect(() => buildExport(db, { ...scope, end: '2032-01-01' }, stamp)).toThrowError(/1,000/)
  })
})
