import * as activity from '../../database/repositories/activity'
import type { Handlers } from '../registry'
import { OK } from './shared'

export const activityHandlers = {
  'money:list': (_, ctx) => activity.listMoneyEntries(ctx.db),
  'money:create': (input, ctx) => activity.createMoneyEntry(ctx.db, input),
  'money:delete': ({ id }, ctx) => {
    activity.deleteMoneyEntry(ctx.db, id)
    return OK
  },
  'focus:list': (_, ctx) => activity.listFocusSessions(ctx.db),
  'focus:start': ({ todoId }, ctx) => activity.startFocus(ctx.db, todoId, ctx.now()),
  'focus:stop': ({ id }, ctx) => activity.stopFocus(ctx.db, id, ctx.now()),
  'focus:delete': ({ id }, ctx) => {
    activity.deleteFocusSession(ctx.db, id)
    return OK
  }
} satisfies Partial<Handlers>
