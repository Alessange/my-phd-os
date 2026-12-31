import { z } from 'zod'
import { emptyRequestSchema, idSchema, isoInstantSchema } from '../../schemas/common'
import type { IsoInstant, OkResponse } from '../../types/common'
import { defineChannel } from '../defineChannel'

const targetSchema = z.strictObject({
  kind: z.enum(['todo', 'conference', 'personal']),
  id: idSchema
})

const saveSchema = targetSchema.extend({
  at: isoInstantSchema,
  listId: z
    .string()
    .min(1)
    .max(1024)
    .refine((value) => value.trim().length > 0 && !value.includes('\0'))
})

const testSchema = saveSchema.pick({ listId: true })

export type ReminderTarget = z.infer<typeof targetSchema>

/** The local view deliberately excludes the Apple reminder ID and ownership marker. */
export interface ReminderLink extends ReminderTarget {
  at: IsoInstant
  listId: string
  /** The due date or deadline at the last successful save. */
  sourceDate?: string
}

export interface AppleList {
  id: string
  name: string
  account: string
  isDefault: boolean
}

export const reminderChannels = {
  'reminders:links': defineChannel<typeof emptyRequestSchema, ReminderLink[]>(
    'reminders:links',
    emptyRequestSchema
  ),
  'reminders:lists': defineChannel<typeof emptyRequestSchema, AppleList[]>(
    'reminders:lists',
    emptyRequestSchema
  ),
  'reminders:test': defineChannel<typeof testSchema, { at: IsoInstant }>(
    'reminders:test',
    testSchema
  ),
  'reminders:save': defineChannel<typeof saveSchema, ReminderLink>('reminders:save', saveSchema),
  'reminders:cancel': defineChannel<typeof targetSchema, OkResponse>(
    'reminders:cancel',
    targetSchema
  )
}
