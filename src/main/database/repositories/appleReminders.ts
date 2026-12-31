import type { DatabaseSync } from 'node:sqlite'
import { AppError } from '@shared/errors'
import type { ReminderLink, ReminderTarget } from '@shared/ipc/channels/reminders'
import { changeBus } from '../changeBus'
import { newId, optStr, orNull, prepared, str } from './shared'

interface ReminderRef {
  marker: string
  existingId?: string
  listId?: string
}

/** Local reads never open Apple Reminders. Ownership keys stay in the main process. */
export const listReminderLinks = (db: DatabaseSync): ReminderLink[] =>
  prepared(
    db,
    `SELECT kind, source_id, remind_at, list_id, source_date FROM apple_reminders
     WHERE remind_at IS NOT NULL ORDER BY remind_at`
  )
    .all()
    .map((row) => ({
      kind: str(row.kind) as ReminderTarget['kind'],
      id: str(row.source_id),
      at: str(row.remind_at),
      listId: str(row.list_id),
      sourceDate: optStr(row.source_date)
    }))

export const findReminderRef = (
  db: DatabaseSync,
  target: ReminderTarget
): ReminderRef | undefined => {
  const row = prepared(
    db,
    'SELECT marker, apple_id, list_id FROM apple_reminders WHERE kind = ? AND source_id = ?'
  ).get(target.kind, target.id)
  return row
    ? { marker: str(row.marker), existingId: optStr(row.apple_id), listId: optStr(row.list_id) }
    : undefined
}

/**
 * Persist the marker BEFORE a potentially slow Apple event. A timeout may have actually
 * created the reminder. Retrying with the same marker lets the bridge recover its ID.
 */
export const reserveReminder = (db: DatabaseSync, target: ReminderTarget): ReminderRef => {
  const existing = findReminderRef(db, target)
  if (existing) return existing
  const marker = `My PhD OS · ${newId()}`
  prepared(db, 'INSERT INTO apple_reminders (kind, source_id, marker) VALUES (?, ?, ?)').run(
    target.kind,
    target.id,
    marker
  )
  return { marker }
}

export const saveReminderLink = (
  db: DatabaseSync,
  link: ReminderLink,
  marker: string,
  appleId: string
): void => {
  // Never resurrect a link after a concurrent delete, clear, or replace import.
  const row = prepared(
    db,
    `UPDATE apple_reminders SET apple_id = ?, list_id = ?, remind_at = ?, source_date = ?
     WHERE marker = ?`
  ).run(appleId, link.listId, link.at, orNull(link.sourceDate), marker)
  if (!row.changes) {
    throw new AppError(
      'CONFLICT',
      'The local item was removed during the save. Check Apple Reminders for the reminder.'
    )
  }
  changeBus.emit('reminderLinks')
}

export const clearReminderLink = (db: DatabaseSync, marker: string): void => {
  // Keep the item's opaque marker for a future explicit reactivation.
  prepared(
    db,
    `UPDATE apple_reminders SET apple_id = NULL, list_id = NULL, remind_at = NULL, source_date = NULL
     WHERE marker = ?`
  ).run(marker)
  changeBus.emit('reminderLinks')
}
