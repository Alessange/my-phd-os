import { useMemo } from 'react'
import { todayInZone } from '@shared/dates'
import { expandOccurrences, type Occurrence } from '@shared/calendar/occurrences'
import type { Todo } from '@shared/types/todo'
import type { AppSettings } from '@shared/types/settings'
import { useFormat } from '@renderer/hooks/useFormat'
import { useNow } from '@renderer/hooks/useNow'
import { useSettings } from '@renderer/hooks/useSettings'
import { toast } from '@renderer/lib/toast'
import { useCalendarEvents } from '../calendar/api'
import { dayWindow } from '../calendar/lib/availability'
import { unifyOccurrences } from '../calendar/lib/conflicts'
import { useSessions, useSessionAction } from '../focus/queries'
import { incomeProgress } from '../money/ledger'
import { useMoney } from '../money/queries'
import { useTodos } from '../todos/queries'
import { nextSlot } from './slots'
import { recommend, type DayRecommendation } from './recommend'

export interface Day {
  date: string
  today: boolean
  now: string
  range: ReturnType<typeof dayWindow>
  tasks: Todo[]
  events: Occurrence[]
  plan: DayRecommendation
  slotLabel?: string
  progress: ReturnType<typeof incomeProgress>
  goal: AppSettings['incomeGoal']
  minutes: number
  waiting: boolean
  connected: boolean
  calendarFailed: boolean
  moneyFailed: boolean
  taskFailed: boolean
  starting: boolean
  startFocus: (onSuccess?: () => void) => void
}

/** The launch strip and today's spoken brief share the same cache and ranking.
 * A one-day read includes all enabled sources, independent of presentation filters. */
export function useDay(requested?: string): Day {
  const { zone, formatTime, formatZoneLabel, formatDateTime } = useFormat()
  const { settings } = useSettings()
  const now = useNow({ precision: 'minute' })
  const key = todayInZone(zone, now)
  const date = requested ?? key
  const range = useMemo(() => dayWindow(date, date, zone), [date, zone])
  const calendar = useCalendarEvents({ rangeStart: range.start, rangeEnd: range.end })
  const tasks = useTodos()
  const sessions = useSessions()
  const focus = useSessionAction()
  const goal = settings.incomeGoal
  const money = useMoney(!!goal)
  const minutes = settings.focusBlockMinutes ?? 45
  const progress = useMemo(
    () => (!money.isSuccess ? undefined : incomeProgress(money.data, goal, key)),
    [money.isSuccess, money.data, goal, key]
  )
  const expansion = useMemo(() => {
    try {
      return unifyOccurrences(
        expandOccurrences(calendar.data ?? [], range, zone, { strict: true })
      ).filter((o) => o.event.status !== 'cancelled')
    } catch {
      // Never present a truncated or malformed recurrence series as free time.
      return undefined
    }
  }, [calendar.data, range, zone])
  const calendarFailed =
    calendar.isError || !!calendar.externalError || calendar.externalMissing > 0 || !expansion
  const taskFailed = tasks.isError || sessions.isError
  const waiting =
    tasks.isPending ||
    sessions.isPending ||
    calendar.isPending ||
    calendar.externalPending ||
    (!!goal && money.isPending)
  const plan = useMemo(
    () =>
      recommend({
        now,
        zone,
        todos: tasks.data ?? [],
        sessions: sessions.data ?? [],
        minutes,
        incomeOutstanding: !!progress && progress.remaining > 0n,
        events: date === key ? expansion : undefined,
        incomplete: calendarFailed || waiting
      }),
    [
      now,
      zone,
      tasks.data,
      sessions.data,
      minutes,
      progress,
      calendarFailed,
      waiting,
      date,
      key,
      expansion
    ]
  )
  let slotLabel: string | undefined
  if (plan.slot) {
    const { start, end } = plan.slot
    const a = formatZoneLabel(start)
    const b = formatZoneLabel(end)
    const until = todayInZone(zone, end) === date ? formatTime(end) : formatDateTime(end)
    slotLabel =
      a === b
        ? formatTime(start) + ' – ' + until
        : formatTime(start) + ' ' + a + ' – ' + until + ' ' + b
  }
  return {
    date,
    slotLabel,
    today: date === key,
    now,
    range,
    tasks: tasks.data ?? [],
    events: expansion ?? [],
    plan,
    progress,
    goal,
    minutes,
    waiting,
    connected: calendar.connected,
    starting: focus.isPending,
    startFocus: (onSuccess) => {
      // A minute ticker can be behind immediately after wake or just before a meeting.
      const instant = new Date().toISOString()
      if (!plan.task || !plan.slot || plan.running || taskFailed || !expansion || focus.isPending)
        return
      const current = nextSlot(expansion, instant, range.end, minutes)
      if (
        date !== todayInZone(zone, instant) ||
        current?.start !== instant ||
        Math.abs(Date.parse(instant) - Date.parse(now)) >= 60_000
      ) {
        toast('This opening has changed. Check today’s plan again.')
        return
      }
      focus.mutate({ start: plan.task.id }, { onSuccess })
    },
    calendarFailed,
    taskFailed,
    moneyFailed: !!goal && money.isError
  }
}
