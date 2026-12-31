import type { Handlers } from '../registry'
import { activityHandlers } from './activity'
import { appHandlers } from './app'
import { appleCalendarHandlers } from './appleCalendar'
import { calendarHandlers } from './calendar'
import { conferenceHandlers } from './conferences'
import { dataHandlers } from './data'
import { habitHandlers } from './habits'
import { milestoneHandlers } from './milestones'
import { personalDeadlineHandlers } from './personalDeadlines'
import { reminderHandlers } from './reminders'
import { settingsHandlers } from './settings'
import { voiceHandlers } from './voice'
import { todoHandlers } from './todos'

/** Every channel in the contract must appear here; TypeScript rejects a missing one. */
export const handlers: Handlers = {
  ...appHandlers,
  ...settingsHandlers,
  ...calendarHandlers,
  ...appleCalendarHandlers,
  ...personalDeadlineHandlers,
  ...conferenceHandlers,
  ...milestoneHandlers,
  ...habitHandlers,
  ...todoHandlers,
  ...voiceHandlers,
  ...activityHandlers,
  ...reminderHandlers,
  ...dataHandlers
}
