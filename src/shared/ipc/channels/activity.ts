import { createMoneyEntryInputSchema, startFocusInputSchema } from '../../schemas/activity'
import { emptyRequestSchema, idRequestSchema } from '../../schemas/common'
import type { FocusSession, MoneyEntry } from '../../types/activity'
import type { OkResponse } from '../../types/common'
import { defineChannel } from '../defineChannel'

export const activityChannels = {
  'money:list': defineChannel<typeof emptyRequestSchema, MoneyEntry[]>(
    'money:list',
    emptyRequestSchema
  ),
  'money:create': defineChannel<typeof createMoneyEntryInputSchema, MoneyEntry>(
    'money:create',
    createMoneyEntryInputSchema
  ),
  'money:delete': defineChannel<typeof idRequestSchema, OkResponse>(
    'money:delete',
    idRequestSchema
  ),
  'focus:list': defineChannel<typeof emptyRequestSchema, FocusSession[]>(
    'focus:list',
    emptyRequestSchema
  ),
  'focus:start': defineChannel<typeof startFocusInputSchema, FocusSession>(
    'focus:start',
    startFocusInputSchema
  ),
  'focus:stop': defineChannel<typeof idRequestSchema, FocusSession>('focus:stop', idRequestSchema),
  'focus:delete': defineChannel<typeof idRequestSchema, OkResponse>('focus:delete', idRequestSchema)
}
