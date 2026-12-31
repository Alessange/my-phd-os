import { addDays, compareDateKeys, startOfWeek, weekdayOfDate } from '../dates/allDay'
import { MS_PER_DAY } from '../dates/countdown'
import type { Habit, HabitCompletion, HabitFrequency } from '../types/habit'

/**
 * Pure habit statistics (spec §16, §21: "Keep business calculations independent from UI
 * components"). A "due day" is a day the habit is scheduled: every day for `daily`/`weekly`, or the
 * configured weekdays for `specific_days`. Streaks count consecutive *scheduled* days, so a
 * `specific_days` habit does not break its streak on non-scheduled days.
 */

export interface HabitStats {
  /** Consecutive completed due days (or met weeks) ending today — today is "pending" if due but not yet done. */
  current: number
  /** Longest such run over all recorded completions. */
  longest: number
  dueToday: boolean
  completedToday: boolean
  /** Completed scheduled days this week (capped at target). */
  weekDone: number
  /** Scheduled days this week (daily=7, specific_days=its weekdays, weekly=targetCount). */
  weekTarget: number
}

export interface CompletionCell {
  dateKey: string
  completed: boolean
  future: boolean
}

export interface CompletionWeek {
  startKey: string
  days: CompletionCell[]
}

export const toCompletedSet = (completions: readonly HabitCompletion[]): Set<string> => {
  const set = new Set<string>()
  for (const c of completions) if (c.completed) set.add(c.date)
  return set
}

/** Is the habit scheduled on this local date? `weekly` and `daily` are due every day. */
export const isDueOn = (frequency: HabitFrequency, dateKey: string): boolean => {
  if (frequency.type === 'daily' || frequency.type === 'weekly') return true
  return frequency.days.includes(weekdayOfDate(dateKey))
}

/** Scheduled days per full week: 7 (daily), the weekday count (specific_days), or targetCount (weekly). */
export const weeklyTarget = (frequency: HabitFrequency): number =>
  frequency.type === 'weekly'
    ? frequency.targetCount
    : frequency.type === 'daily'
      ? 7
      : frequency.days.length

/** Completed scheduled days in the week starting `weekStartKey`, capped at the weekly target. */
export const weeklyCompletion = (
  frequency: HabitFrequency,
  completedSet: Set<string>,
  weekStartKey: string
): { done: number; target: number } => {
  const target = weeklyTarget(frequency)
  let done = 0
  for (let offset = 0; offset < 7 && done < target; offset++) {
    const day = addDays(weekStartKey, offset)
    if (completedSet.has(day) && isDueOn(frequency, day)) done++
  }
  return { done, target }
}

// Date keys already represent local calendar days. Interpret them at UTC midnight for
// consecutive integer indices, so DST cannot shorten or lengthen a day.
const dayIndex = (key: string): number => Date.parse(key) / MS_PER_DAY

/** Only visit recorded days, even for a habit with years between two completions. */
const streaks = (
  frequency: HabitFrequency,
  completedSet: Set<string>,
  todayKey: string,
  weekStartsOn: 0 | 1
): Pick<HabitStats, 'current' | 'longest'> => {
  const periods: number[] = []
  let today = dayIndex(todayKey)
  if (frequency.type === 'weekly') {
    // This week is zero. Each earlier week is one smaller, regardless of week start.
    const start = dayIndex(startOfWeek(todayKey, weekStartsOn))
    const counts = new Map<number, number>()
    for (const key of completedSet) {
      if (key > todayKey) continue
      const week = Math.floor((dayIndex(key) - start) / 7)
      const count = (counts.get(week) ?? 0) + 1
      counts.set(week, count)
      if (count === frequency.targetCount) periods.push(week)
    }
    today = 0
  } else {
    for (const key of completedSet) {
      if (key <= todayKey && isDueOn(frequency, key)) periods.push(dayIndex(key))
    }
  }

  const previous = (period: number): number => {
    if (frequency.type !== 'specific_days') return period - 1
    // Non-scheduled weekdays never break a streak.
    for (let delta = 1; delta <= 7; delta++) {
      const weekday = new Date((period - delta) * MS_PER_DAY).getUTCDay() || 7
      if (frequency.days.includes(weekday)) return period - delta
    }
    return Number.NaN
  }

  let last: number | undefined
  let run = 0
  let longest = 0
  for (const period of periods.sort((a, b) => a - b)) {
    run = last === previous(period) ? run + 1 : 1
    longest = Math.max(longest, run)
    last = period
  }
  // An unfinished today (or this week) is still pending.
  const current = last === today || last === previous(today) ? run : 0
  return { current, longest }
}

export const calculateHabitStreak = (
  frequency: HabitFrequency,
  completedSet: Set<string>,
  todayKey: string,
  weekStartsOn: 0 | 1
): number => streaks(frequency, completedSet, todayKey, weekStartsOn).current

export const calculateLongestStreak = (
  frequency: HabitFrequency,
  completedSet: Set<string>,
  todayKey: string,
  weekStartsOn: 0 | 1
): number => streaks(frequency, completedSet, todayKey, weekStartsOn).longest

export const calculateHabitStats = (
  habit: Habit,
  completions: readonly HabitCompletion[],
  todayKey: string,
  weekStartsOn: 0 | 1
): HabitStats => {
  const set = toCompletedSet(completions)
  const weekStart = startOfWeek(todayKey, weekStartsOn)
  const { done, target } = weeklyCompletion(habit.frequency, set, weekStart)
  return {
    ...streaks(habit.frequency, set, todayKey, weekStartsOn),
    dueToday: isDueOn(habit.frequency, todayKey),
    completedToday: isDueOn(habit.frequency, todayKey) && set.has(todayKey),
    weekDone: done,
    weekTarget: target
  }
}

/**
 * Last `weeks` weeks (oldest first) as a 7-day grid ordered by `weekStartsOn`. Each cell knows whether
 * it was completed and whether it lies in the future (unscored). Used for the calendar-style heatmap.
 */
export const buildCompletionGrid = (
  completedSet: Set<string>,
  todayKey: string,
  weeks: number,
  weekStartsOn: 0 | 1
): CompletionWeek[] => {
  const grid: CompletionWeek[] = []
  let w = addDays(startOfWeek(todayKey, weekStartsOn), -(weeks - 1) * 7)
  for (let i = 0; i < weeks; i++) {
    const days: CompletionCell[] = []
    for (let di = 0; di < 7; di++) {
      const dateKey = addDays(w, di)
      days.push({
        dateKey,
        completed: completedSet.has(dateKey),
        future: compareDateKeys(todayKey, dateKey) < 0
      })
    }
    grid.push({ startKey: w, days })
    w = addDays(w, 7)
  }
  return grid
}
