import { z } from 'zod'
import { defineChannel } from '../defineChannel'
import { emptyRequestSchema, idSchema, isoInstantSchema } from '../../schemas/common'
import type { OkResponse } from '../../types/common'
import type { CalendarEvent } from '../../types/calendar'

export const connectionSchema = z
  .strictObject({
    mode: z.enum(['off', 'all', 'selected']),
    ids: z.array(idSchema).max(1000),
    labels: z.record(idSchema, z.string().trim().min(1).max(32)).optional()
  })
  .refine(({ mode, ids }) => (mode === 'selected' ? ids.length > 0 : ids.length === 0))
export type CalendarConnectionState = z.infer<typeof connectionSchema>
export interface NativeCalendar {
  id: string
  title: string
  accountLabel?: string
  account: string
}
export type ExternalEvents = CalendarEvent[] | { events: CalendarEvent[]; missing: number }
const range = z.strictObject({ start: isoInstantSchema, end: isoInstantSchema })
export const appleCalendarChannels = {
  'calendar:connection': defineChannel<typeof emptyRequestSchema, CalendarConnectionState>(
    'calendar:connection',
    emptyRequestSchema
  ),
  'calendar:openApple': defineChannel<typeof emptyRequestSchema, OkResponse>(
    'calendar:openApple',
    emptyRequestSchema
  ),
  'calendar:accounts': defineChannel<typeof emptyRequestSchema, NativeCalendar[]>(
    'calendar:accounts',
    emptyRequestSchema
  ),
  'calendar:connect': defineChannel<typeof connectionSchema, CalendarConnectionState>(
    'calendar:connect',
    connectionSchema
  ),
  'calendar:external': defineChannel<typeof range, ExternalEvents>('calendar:external', range)
}
