import { shell } from 'electron'
import { OK } from './shared'
import type { DatabaseSync } from 'node:sqlite'
import { AppError } from '@shared/errors'
import {
  connectionSchema,
  type CalendarConnectionState,
  type ExternalEvents
} from '@shared/ipc/channels/appleCalendar'
import type { CalendarEvent } from '@shared/types/calendar'
import { readCalendars } from '../../calendarReader'
import { CalendarWindows } from '../../calendarReader/window'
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

interface Session {
  revision: number
  reader?: { key: string; windows: CalendarWindows }
}
const sessions = new WeakMap<DatabaseSync, Session>()
function sessionFor(db: DatabaseSync): Session {
  let session = sessions.get(db)
  if (!session) {
    session = { revision: 0 }
    sessions.set(db, session)
  }
  return session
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
    const session = sessionFor(ctx.db)
    const revision = ++session.revision
    if (input.mode !== 'off') {
      const available = new Set((await readCalendars()).map((c) => c.id))
      // A later switch (including Disconnect) always wins over a slow check.
      if (revision !== session.revision) return connection(ctx.db)
      if (!available.size || input.ids.some((id) => !available.has(id)))
        throw new AppError('NOT_FOUND', 'Choose an available calendar on this Mac.')
    }
    setMeta(ctx.db, 'connectedCalendars', JSON.stringify(input))
    session.reader?.windows.close()
    session.reader = undefined
    changeBus.emit('calendarEvents')
    return input
  },
  // Live projection only. No imported records, writes to the source, or exported private calendar data.
  'calendar:external': async ({ start, end }, ctx): Promise<ExternalEvents> => {
    const state = connection(ctx.db)
    if (state.mode === 'off') return []
    const session = sessionFor(ctx.db)
    const setting = getSettings(ctx.db).timezone
    const timezone = resolveZone(setting).ianaName ?? setting
    const key = JSON.stringify([state, timezone])
    if (session.reader?.key !== key) {
      session.reader?.windows.close()
      session.reader = {
        key,
        windows: new CalendarWindows(state.mode === 'all' ? 'all' : state.ids, timezone)
      }
    }
    const reader = session.reader
    let rows: Awaited<ReturnType<CalendarWindows['read']>>
    try {
      rows = await reader.windows.read(start, end)
    } catch (error) {
      if (session.reader !== reader) return []
      throw error
    }
    if (session.reader !== reader || JSON.stringify(connection(ctx.db)) !== JSON.stringify(state))
      return []
    const events = rows.events.map<CalendarEvent>(
      ({ calendarId, id, pending, sourceLabel, ...item }) => ({
        ...item,
        id: 'apple:' + id,
        timezone,
        category: 'meeting',
        sourceManaged: true,
        sourceLabel: state.labels?.[calendarId] ?? sourceLabel ?? 'Apple Calendar',
        appleInvite: pending ? 'pending' : 'synced',
        createdAt: item.startAt.length === 10 ? item.startAt + 'T00:00:00.000Z' : item.startAt,
        updatedAt: item.startAt.length === 10 ? item.startAt + 'T00:00:00.000Z' : item.startAt
      })
    )
    return rows.missing ? { events, missing: rows.missing } : events
  }
} satisfies Partial<Handlers>
