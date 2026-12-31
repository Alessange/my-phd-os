import { shell } from 'electron'
import { OK } from './shared'
import type { DatabaseSync } from 'node:sqlite'
import { AppError } from '@shared/errors'
import { connectionSchema, type CalendarConnectionState } from '@shared/ipc/channels/appleCalendar'
import type { CalendarEvent } from '@shared/types/calendar'
import { readCalendars, readEvents } from '../../calendarReader'
import { changeBus } from '../../database/changeBus'
import { getMeta, setMeta } from '../../database/repositories/appMeta'
import { getSettings } from '../../database/repositories/settings'
import { resolveZone } from '@shared/dates'
import type { Handlers } from '../registry'

function connection(db: DatabaseSync): CalendarConnectionState {
  const stored = getMeta(db, 'connectedCalendars')
  if (stored) {
    try {
      return connectionSchema.parse(JSON.parse(stored))
    } catch {
      return { mode: 'off', ids: [] }
    }
  }
  return { mode: 'off', ids: [] }
}

export const appleCalendarHandlers = {
  'calendar:connection': (_, ctx) => connection(ctx.db),
  'calendar:openApple': async () => {
    if (
      process.platform !== 'darwin' ||
      (await shell.openPath('/System/Applications/Calendar.app'))
    )
      throw new AppError('IO', 'Open Calendar to respond to this invitation.')
    return OK
  },
  'calendar:accounts': () => readCalendars(true),
  'calendar:connect': async (input, ctx) => {
    if (input.mode !== 'off') {
      const available = await readCalendars()
      if (!available.length || input.ids.some((id) => !available.some((c) => c.id === id)))
        throw new AppError('NOT_FOUND', 'Choose an available calendar on this Mac.')
    }
    setMeta(ctx.db, 'connectedCalendars', JSON.stringify(input))
    changeBus.emit('calendarEvents')
    return input
  },
  // Live projection only. No imported records, writes to the source, or exported private calendar data.
  'calendar:external': async ({ start, end }, ctx): Promise<CalendarEvent[]> => {
    const state = connection(ctx.db)
    if (state.mode === 'off') return []
    const calendars = (await readCalendars()).filter(
      (item) => state.mode === 'all' || state.ids.includes(item.id)
    )
    if (!calendars.length)
      throw new AppError('NOT_FOUND', 'No connected calendars available. Check Settings.')
    const labels = new Map(
      calendars.map((c) => [c.id, state.labels?.[c.id] ?? c.account + ' · ' + c.title])
    )
    const rows = await readEvents(
      [...labels.keys()],
      new Date(start).toISOString(),
      new Date(end).toISOString()
    )
    if (JSON.stringify(connection(ctx.db)) !== JSON.stringify(state)) return []
    const setting = getSettings(ctx.db).timezone
    const timezone = resolveZone(setting).ianaName ?? setting
    return rows.map(({ calendarId, id, pending, ...item }) => ({
      ...item,
      id: 'apple:' + id,
      timezone,
      category: 'meeting',
      sourceManaged: true,
      sourceLabel: labels.get(calendarId) ?? 'Apple Calendar',
      appleInvite: pending ? 'pending' : 'synced',
      createdAt: item.startAt.length === 10 ? item.startAt + 'T00:00:00.000Z' : item.startAt,
      updatedAt: item.startAt.length === 10 ? item.startAt + 'T00:00:00.000Z' : item.startAt
    }))
  }
} satisfies Partial<Handlers>
