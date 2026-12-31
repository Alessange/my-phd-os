import { dayWindow } from '../calendar/lib/availability'
import { findConflicts, unifyOccurrences } from '../calendar/lib/conflicts'
import { useMemo } from 'react'
import { nearestFollowedDeadline } from '@shared/conferences/views'
import { startOfDayInZone, todayInZone } from '@shared/dates'
import type { PageId } from '@shared/types/settings'
import { navigate } from '@renderer/app/navigation'
import { Button } from '@renderer/components/ui/button'
import { useCalendarEvents } from '@renderer/features/calendar/api'
import { expandOccurrences } from '@renderer/features/calendar/lib/occurrences'
import { useFollowedConferences } from '@renderer/features/conference-deadlines/api'
import { useSessionAction, useSessions } from '@renderer/features/focus/queries'
import { usePersonalDeadlines } from '@renderer/features/personal-deadlines/api'
import { useTodos } from '@renderer/features/todos/queries'
import { useFormat } from '@renderer/hooks/useFormat'
import { useNow } from '@renderer/hooks/useNow'

function BriefLink({
  label,
  title,
  open
}: {
  label: string
  title: string
  open: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className="group flex min-w-0 flex-1 flex-col gap-1 py-3 text-left"
      onClick={open}
    >
      <span className="tabular text-meta text-ink-3">{label}</span>
      <span title={title} className="line-clamp-2 [overflow-wrap:anywhere] group-hover:underline">
        {title}
      </span>
    </button>
  )
}

/** Derive the brief locally. No calendar, task or deadline content is passed to a model. */
export function DailyBrief({
  date,
  close
}: {
  date: string
  close: () => void
}): React.JSX.Element {
  const format = useFormat()
  const { zone } = format
  const now = useNow({ precision: 'minute' })
  const todayKey = todayInZone(zone, now)
  const today = date === todayKey
  const from = today ? now : startOfDayInZone(date, zone)
  const range = useMemo(() => dayWindow(date, date, zone), [date, zone])
  const events = useCalendarEvents({ rangeStart: range.start, rangeEnd: range.end })
  const todos = useTodos()
  const sessions = useSessions()
  const focus = useSessionAction()
  const personal = usePersonalDeadlines()
  const conferences = useFollowedConferences()
  const occurrences = useMemo(
    () =>
      unifyOccurrences(expandOccurrences(events.data ?? [], range, zone)).filter(
        (item) => item.event.status !== 'cancelled'
      ),
    [events.data, range, zone]
  )
  const queries = [events, todos, sessions, personal, conferences]
  if (events.externalPending || queries.some((query) => query.isPending))
    return <p role="status">Checking your day…</p>
  const open = (page: PageId, params: Record<string, string>) => (): void => {
    navigate(page, params)
    close()
  }
  const start = Date.parse(from)
  const event =
    occurrences.find((o) => !o.allDay && Date.parse(o.endAt) > start) ??
    occurrences.find((o) => o.allDay)
  const eventTime = event && !event.allDay ? Date.parse(event.startAt) : undefined
  const gap = eventTime === undefined ? 0 : Math.floor((eventTime - start) / 60_000)
  const conference = nearestFollowedDeadline(conferences.data ?? [], from)
  const deadline = [
    ...(personal.data ?? [])
      .filter((d) => d.status === 'not_started' || d.status === 'in_progress')
      .map(({ id, title, deadlineAt }) => ({ id, title, deadlineAt, tab: 'personal' })),
    ...(conference?.deadlineAt
      ? [{ ...conference, deadlineAt: conference.deadlineAt, tab: 'conference' }]
      : [])
  ]
    .filter((d) => Date.parse(d.deadlineAt) >= start)
    .sort((a, b) => Date.parse(a.deadlineAt) - Date.parse(b.deadlineAt))[0]

  const conflicts = findConflicts(occurrences).filter(
    (c) => Date.parse(c.end) > start && Date.parse(c.start) < Date.parse(range.end)
  )
  const conflict = conflicts[0]
  const running = sessions.data?.find((session) => !session.endedAt)
  const tasks = (todos.data ?? []).filter((task) => !task.completedAt)
  const dated = tasks
    .filter((task) => task.dueDate)
    .sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''))
  const active = today && running ? tasks.find((task) => task.id === running.todoId) : undefined
  const task =
    active ??
    (today ? undefined : dated.find((task) => task.dueDate === date)) ??
    dated.find((task) => task.dueDate && task.dueDate <= date) ??
    tasks.find((task) => !task.dueDate) ??
    dated[0]
  const hint = active
    ? 'In focus'
    : !task?.dueDate
      ? 'Suggested to-do'
      : task.dueDate === date
        ? today
          ? 'Due today'
          : 'Due on this day'
        : task.dueDate < todayKey
          ? 'Overdue'
          : 'Next to-do'
  const taskLabel =
    !active && task?.dueDate && task.dueDate !== date
      ? hint + ' · ' + format.formatDate(task.dueDate)
      : hint
  const calendarFailed = !!events.externalError || events.externalMissing > 0 || events.isError
  const failed = calendarFailed || queries.some((query) => query.isError)

  return (
    <div className="flex min-w-0 flex-col">
      <div className="flex items-baseline justify-between gap-4 pb-2 text-meta text-ink-3">
        <span>
          {format.formatWeekday(date, 'long')} · {format.formatDate(date)}
        </span>
        <Button variant="link" onClick={open('todos', { view: 'day', date })}>
          Day plan
        </Button>
      </div>
      {failed && (
        <p role="alert" className="text-sm text-signal">
          {calendarFailed
            ? 'Calendar check incomplete. Some events may be missing.'
            : 'Some items could not be loaded.'}
        </p>
      )}
      {!conflict && !calendarFailed && (
        <button
          type="button"
          className="border-t border-line py-2.5 text-left text-sm text-ink-2 hover:underline"
          onClick={open('calendar', { date, view: 'timeGridDay' })}
        >
          {today ? 'No remaining conflicts' : 'No conflicts'} · Open calendar
        </button>
      )}
      {conflict && (
        <button
          type="button"
          className="border-t border-line py-3 text-left text-sm text-signal [overflow-wrap:anywhere] hover:underline"
          onClick={open('calendar', { date, view: 'timeGridDay' })}
        >
          {conflicts.length === 1 ? 'Conflict' : conflicts.length + ' conflicts · Next'} ·{' '}
          {format.formatTime(conflict.start)} – {format.formatTime(conflict.end)} ·{' '}
          {conflict.items.map((o) => o.event.title).join(' / ')}
        </button>
      )}
      {task && (
        <div className="flex items-center gap-4 border-t border-line">
          <BriefLink label={taskLabel} title={task.title} open={open('todos', { id: task.id })} />
          {today && !running && sessions.isSuccess && (
            <Button
              size="sm"
              disabled={focus.isPending}
              onClick={() => focus.mutate({ start: task.id }, { onSuccess: close })}
            >
              Focus
            </Button>
          )}
        </div>
      )}
      {event && (
        <div className="flex border-t border-line">
          <BriefLink
            label={
              event.allDay
                ? 'All day'
                : eventTime !== undefined && eventTime <= start && today
                  ? 'In progress · Until ' + format.formatTime(event.endAt)
                  : 'Calendar · ' +
                    format.formatTime(event.startAt) +
                    (today && gap > 0 && gap <= 90 ? ' · In ' + gap + ' min' : '')
            }
            title={event.event.title}
            open={open('calendar', { date, eventId: event.event.id, key: event.key })}
          />
        </div>
      )}
      {deadline && (
        <div className="flex border-t border-line">
          <BriefLink
            label={'Next deadline · ' + format.formatDateTimeWithZone(deadline.deadlineAt)}
            title={deadline.title}
            open={open('deadlines', { id: deadline.id, tab: deadline.tab })}
          />
        </div>
      )}
      {!task && !deadline && !event && !failed && (
        <p className="py-3 text-sm">No open tasks, calendar events or upcoming deadlines.</p>
      )}
    </div>
  )
}
