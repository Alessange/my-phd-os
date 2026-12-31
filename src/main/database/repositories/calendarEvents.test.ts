import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { changeBus } from '../changeBus'
import { closeDatabase, openDatabase } from '../connection'
import { runMigrations } from '../migrate'
import { createEvent, getEvent, listEvents } from './calendarEvents'
import { createSource } from './calendarSources'

const base = {
  title: 'Seminar',
  timezone: 'Asia/Shanghai',
  allDay: false,
  category: 'meeting' as const,
  sourceManaged: false,
  startAt: '2028-06-15T09:00:00+08:00',
  endAt: '2028-06-15T10:00:00+08:00'
}
const weekLater = { rangeStart: '2028-06-22T09:00:00+08:00', rangeEnd: '2028-06-22T10:00:00+08:00' }
let db: DatabaseSync
beforeEach(() => {
  db = openDatabase(':memory:')
  runMigrations(db)
})
afterEach(() => {
  changeBus.flush()
  closeDatabase(db)
})

describe('calendar candidate windows', () => {
  it('returns a master with only explicit dates outside DTSTART, including a date before DTSTART', () => {
    const master = createEvent(db, {
      ...base,
      rdates: ['2028-06-08T01:00:00Z', weekLater.rangeStart]
    })
    expect(listEvents(db, weekLater)).toEqual([master])
    expect(listEvents(db, { rangeStart: '2028-06-08', rangeEnd: '2028-06-09' })).toEqual([master])
    expect(listEvents(db, { rangeStart: '2028-06-16', rangeEnd: '2028-06-17' })).toEqual([])
    expect(listEvents(db, { ...weekLater, categories: ['work'] })).toEqual([])
  })

  it('uses the duration of the occurrence when it spans the start, without counting adjacent slots', () => {
    const master = createEvent(db, { ...base, rdates: ['2028-06-22T08:30:00+08:00'] })
    expect(listEvents(db, weekLater)).toEqual([master])
    expect(listEvents(db, { ...weekLater, rangeStart: '2028-06-22T09:30:00+08:00' })).toEqual([])
    expect(listEvents(db, { rangeEnd: '2028-06-01T00:00:00Z' })).toEqual([])
  })

  it('returns the floating date for sub-day ranges, respects the local exclusive end and handles multi-day RDATE', () => {
    const master = createEvent(db, {
      ...base,
      allDay: true,
      startAt: '2028-06-14',
      endAt: '2028-06-16',
      rdates: ['2028-06-21']
    })
    expect(listEvents(db, weekLater)).toEqual([master])
    expect(listEvents(db, { rangeStart: base.startAt, rangeEnd: base.endAt })).toEqual([master])
    expect(listEvents(db, { rangeEnd: '2028-06-14T00:00:00+08:00' })).toEqual([])
    expect(listEvents(db, { rangeStart: '2028-06-23' })).toEqual([])
  })

  it('regards a bare date as midnight for timed rows, so a prior event ending exactly at it stays outside', () => {
    createEvent(db, { ...base, startAt: '2028-06-14T23:00:00Z', endAt: '2028-06-15T00:00:00Z' })
    expect(listEvents(db, { rangeStart: '2028-06-15' })).toEqual([])
  })

  it('suppresses an original slot moved outside the range without exposing the moved event or changing storage', () => {
    const exclusions = ['2028-06-29T01:00:00.000Z']
    const master = createEvent(db, { ...base, exdates: exclusions, recurrenceRule: 'FREQ=WEEKLY' })
    const moved = createEvent(db, {
      ...base,
      title: 'Changed location',
      recurrenceId: weekLater.rangeStart,
      recurrenceMasterId: master.id,
      startAt: '2028-06-23T01:00:00Z',
      endAt: '2028-06-23T02:00:00Z'
    })
    expect(listEvents(db, weekLater)).toEqual([
      { ...master, exdates: [...exclusions, weekLater.rangeStart] }
    ])
    expect(listEvents(db, { rangeStart: '2028-06-23', rangeEnd: '2028-06-24' })).toEqual([
      master,
      moved
    ])
    expect(getEvent(db, master.id)).toEqual(master)
    expect(listEvents(db)).toEqual([master, moved])
  })

  it('does not resurrect exceptions hidden by source or category filters', () => {
    const source = createSource(db, {
      type: 'imported',
      name: 'Private',
      color: '#ccc',
      visible: false
    })
    const master = createEvent(db, { ...base, rdates: [weekLater.rangeStart] })
    const moved = createEvent(db, {
      ...base,
      title: 'Private event',
      category: 'personal',
      recurrenceId: weekLater.rangeStart,
      recurrenceMasterId: master.id,
      startAt: weekLater.rangeStart,
      endAt: weekLater.rangeEnd,
      sourceCalendarId: source.id
    })
    expect(listEvents(db, weekLater)).toEqual([{ ...master, exdates: [weekLater.rangeStart] }])
    expect(listEvents(db)).toEqual([{ ...master, exdates: [weekLater.rangeStart] }])
    expect(
      listEvents(db, { ...weekLater, includeHiddenSources: true, categories: ['meeting'] })
    ).toEqual([{ ...master, exdates: [weekLater.rangeStart] }])
    expect(listEvents(db, { ...weekLater, includeHiddenSources: true })).toEqual([master, moved])
  })
})
