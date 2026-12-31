import type { DatabaseSync } from 'node:sqlite'
import type { VoiceWrite } from '@shared/voice/types'
import type { Todo } from '@shared/types/todo'
import { instantToWallTime, resolveZone, wallTimeToInstant } from '@shared/dates'
import { AppError } from '@shared/errors'
import { transaction } from '../database/connection'
import { createTodo } from '../database/repositories/todos'
import { createEvent } from '../database/repositories/calendarEvents'
import { createMoneyEntry } from '../database/repositories/activity'
import { getSettings } from '../database/repositories/settings'

export function commitVoice(
  db: DatabaseSync,
  actions: VoiceWrite[],
  now: string
): { reminderTodo?: Todo } {
  const setting = getSettings(db).timezone
  const timezone = resolveZone(setting).ianaName ?? setting
  const instant = (minute: string): string => {
    const at = wallTimeToInstant(minute, timezone)
    if (instantToWallTime(at, timezone).localIso.slice(0, 16) !== minute)
      throw new AppError('VALIDATION', 'That local time does not exist.')
    return at
  }
  return transaction(db, () => {
    let reminderTodo: Todo | undefined
    for (const action of actions) {
      switch (action.type) {
        case 'expense':
        case 'income': {
          const { type, ...rest } = action
          createMoneyEntry(db, { ...rest, kind: type })
          break
        }
        case 'todo':
          createTodo(db, { title: action.title, dueDate: action.dueDate })
          break
        case 'event': {
          const startAt = instant(action.start)
          const endAt = instant(action.end)
          if (startAt >= endAt) throw new AppError('VALIDATION', 'Say an end time after the start.')
          createEvent(db, {
            title: action.title,
            startAt,
            endAt,
            timezone,
            category: 'personal',
            allDay: false,
            sourceManaged: false
          })
          break
        }
        case 'reminder':
          if (Date.parse(instant(action.at)) <= Date.parse(now))
            throw new AppError('VALIDATION', 'Choose a future time for the reminder.')
          reminderTodo = createTodo(db, { title: action.title, dueDate: action.at.slice(0, 10) })
          break
      }
    }
    return { reminderTodo }
  })
}
