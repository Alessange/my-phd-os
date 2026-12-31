import type { DatabaseSync } from 'node:sqlite'
import { compareInstants } from '@shared/dates'
import { AppError } from '@shared/errors'
import type { ReminderLink, ReminderTarget } from '@shared/ipc/channels/reminders'
import {
  clearReminderLink,
  findReminderRef,
  listReminderLinks,
  reserveReminder,
  saveReminderLink
} from '../../database/repositories/appleReminders'
import { getConferenceDeadlineView } from '../../database/repositories/conferenceDeadlines'
import { getPersonalDeadline } from '../../database/repositories/personalDeadlines'
import { toStoredInstant } from '../../database/repositories/shared'
import { getTodo } from '../../database/repositories/todos'
import {
  completeAppleReminder,
  listAppleLists,
  saveAppleReminder,
  testAppleReminder
} from '../../reminders/apple'
import type { Handlers } from '../registry'
import { OK } from './shared'

const busy = new Set<string>()

/** Prevent overlapping writes to one reminder without holding a database transaction open. */
const withLock = async <T>(target: ReminderTarget, write: () => Promise<T>): Promise<T> => {
  const key = `${target.kind}:${target.id}`
  if (busy.has(key)) throw new AppError('CONFLICT', 'This reminder is already being updated.')
  busy.add(key)
  try {
    return await write()
  } finally {
    busy.delete(key)
  }
}

/** Read only the title and date needed for the link. Never send notes, tags or descriptions. */
const activeSource = (
  db: DatabaseSync,
  { kind, id }: ReminderTarget,
  at: string
): { title: string; sourceDate?: string } => {
  if (kind === 'todo') {
    const todo = getTodo(db, id)
    if (todo.completedAt) throw new AppError('VALIDATION', 'This to-do is already complete.')
    return { title: todo.title, sourceDate: todo.dueDate }
  }

  const deadline =
    kind === 'personal' ? getPersonalDeadline(db, id) : getConferenceDeadlineView(db, id)
  const active =
    'subscriptionId' in deadline
      ? deadline.followed && deadline.status === 'upcoming'
      : deadline.status === 'not_started' || deadline.status === 'in_progress'
  if (!active || !deadline.deadlineAt) {
    throw new AppError('VALIDATION', 'Choose an active deadline with a known date.')
  }
  if (compareInstants(at, deadline.deadlineAt) > 0) {
    throw new AppError('VALIDATION', 'Choose a reminder time on or before the deadline.')
  }
  return { title: deadline.title, sourceDate: deadline.deadlineAt }
}

export const reminderHandlers = {
  'reminders:links': (_, ctx) => listReminderLinks(ctx.db),
  'reminders:lists': () => listAppleLists(),
  'reminders:test': ({ listId }, ctx) => testAppleReminder(listId, ctx.now()),
  'reminders:save': (input, ctx) =>
    withLock(input, async () => {
      const { kind, id, listId } = input
      const at = toStoredInstant(input.at)
      if (compareInstants(at, ctx.now()) <= 0) {
        throw new AppError('VALIDATION', 'Choose a reminder time in the future.')
      }
      const { title, sourceDate } = activeSource(ctx.db, input, at)
      const ref = reserveReminder(ctx.db, input)
      if (ref.listId && ref.listId !== listId) {
        throw new AppError('CONFLICT', 'Cancel the existing reminder before choosing another list.')
      }
      const appleId = await saveAppleReminder({
        listId,
        title,
        at,
        marker: ref.marker,
        existingId: ref.existingId
      })
      const link: ReminderLink = { kind, id, listId, at, sourceDate }
      saveReminderLink(ctx.db, link, ref.marker, appleId)
      // A system permission prompt can outlive a local edit or a feed refresh.
      // Retain the verified link for explicit cancellation, never silently re-send.
      let current
      try {
        current = activeSource(ctx.db, input, at)
      } catch {
        current = undefined
      }
      if (!current || current.title !== title || current.sourceDate !== sourceDate) {
        throw new AppError(
          'CONFLICT',
          'The reminder was saved, but the item changed. Review the alert in Apple Reminders.'
        )
      }
      return link
    }),
  'reminders:cancel': (target, ctx) =>
    withLock(target, async () => {
      // Stale, passed and completed items must still be cancellable.
      const ref = findReminderRef(ctx.db, target)
      if (ref?.existingId && ref.listId) {
        await completeAppleReminder({
          existingId: ref.existingId,
          marker: ref.marker,
          listId: ref.listId
        })
        clearReminderLink(ctx.db, ref.marker)
      }
      return OK
    })
} satisfies Partial<Handlers>
