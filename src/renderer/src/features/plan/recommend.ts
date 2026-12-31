import { addDays, startOfDayInZone, todayInZone, type ZoneInput } from '@shared/dates'
import type { FocusSession } from '@shared/types/activity'
import type { Milestone } from '@shared/types/milestone'
import type { Todo } from '@shared/types/todo'
import type { Occurrence } from '../calendar/lib/occurrences'
import { focusedTime, sessionsInPeriod } from '../focus/time'
import { busyUntil, nextSlot } from './slots'

const MINUTE = 60_000

function remainingBlock(minutes: number, ms: number): number {
  const left = minutes - (Math.floor(ms / MINUTE) % minutes)
  return Math.max(15, Math.ceil(left / 5) * 5)
}

interface PlanInput {
  now: string
  zone: ZoneInput
  todos: Todo[]
  sessions: FocusSession[]
  minutes: number
  incomeOutstanding: boolean
  /** Partial coverage can flag known meetings but must never produce an opening. */
  incomplete?: boolean
  events?: readonly Occurrence[]
}

export interface DayRecommendation {
  task?: Todo
  running?: FocusSession
  focusedMs: number
  taskMs: number
  incomePriority: boolean
  slot?: ReturnType<typeof nextSlot>
  /** End of the original focus block, clipped at a busy meeting or local midnight. */
  wrapAt?: string
  busyThrough?: string
}

/** No scores inferred from a title. A floating due day is also a commitment to that day.
 * Never pull a future day's plan into an empty day. */
export function recommend({
  now,
  zone,
  todos,
  sessions,
  minutes,
  incomeOutstanding,
  incomplete,
  events
}: PlanInput): DayRecommendation {
  const today = todayInZone(zone, now)
  const midnight = startOfDayInZone(addDays(today, 1), zone)
  const at = Date.parse(now)
  const slices = sessionsInPeriod(sessions, today, 1, zone, now)
    .filter((s) => s.from <= at)
    .map((s) => ({ ...s, ms: Math.min(s.ms, at - s.from) }))
  const focusedMs = focusedTime(slices)
  const byTask = new Map<string, typeof slices>()
  for (const slice of slices) {
    const id = slice.session.todoId
    if (!id) continue
    const existing = byTask.get(id)
    if (existing) existing.push(slice)
    else byTask.set(id, [slice])
  }
  const running = sessions.find((s) => !s.endedAt)
  if (running) {
    const task = todos.find((t) => t.id === running.todoId && !t.completedAt)
    const start = Date.parse(running.startedAt)
    const firstDay = todayInZone(zone, running.startedAt)
    const stop = startOfDayInZone(addDays(firstDay, 1), zone)
    const before = focusedTime(
      sessionsInPeriod(
        sessions.filter((s) => s.id !== running.id && s.todoId === running.todoId),
        firstDay,
        1,
        zone,
        running.startedAt
      )
        .filter((slice) => slice.from < start)
        .map((slice) => ({ ...slice, ms: Math.min(slice.ms, start - slice.from) }))
    )
    const preferred = remainingBlock(minutes, before)
    const original = events && nextSlot(events, running.startedAt, stop, preferred)
    const length = original && Date.parse(original.start) === start ? original.minutes : preferred
    let until = Math.min(start + length * MINUTE, Date.parse(stop))
    // Do not extend a running timer's recommendation every time the clock ticks.
    const busyThrough = events && busyUntil(events, now)
    for (const item of events ?? []) {
      if (item.allDay || item.event.status === 'cancelled' || item.event.free) continue
      const from = Date.parse(item.startAt)
      if (from >= start && Date.parse(item.endAt) > from) until = Math.min(until, from)
    }
    return {
      task,
      running,
      focusedMs,
      taskMs: focusedTime(byTask.get(running.todoId ?? '') ?? []),
      incomePriority: false,
      wrapAt: new Date(until).toISOString(),
      busyThrough
    }
  }
  const choices = todos
    .filter((t) => !t.completedAt && (!t.dueDate || t.dueDate <= today))
    .map((task) => {
      const ms = focusedTime(byTask.get(task.id) ?? [])
      return {
        task,
        ms,
        urgency: !task.dueDate ? 2 : task.dueDate === today ? 1 : 0,
        blocks: Math.floor(ms / (minutes * MINUTE)),
        income: !!(incomeOutstanding && task.incomeRelated)
      }
    })
    .sort(
      (a, b) =>
        a.urgency - b.urgency ||
        a.blocks - b.blocks ||
        Number(b.income) - Number(a.income) ||
        (a.task.dueDate ?? '').localeCompare(b.task.dueDate ?? '') ||
        a.task.createdAt.localeCompare(b.task.createdAt) ||
        a.task.id.localeCompare(b.task.id)
    )
  const pick = choices[0]
  const taskMs = pick?.ms ?? 0
  // Resume a partial block without offering a fragment under fifteen minutes.
  const target = remainingBlock(minutes, taskMs)
  const slot = events && !incomplete ? nextSlot(events, now, midnight, target) : undefined
  return { task: pick?.task, focusedMs, taskMs, incomePriority: pick?.income ?? false, slot }
}

interface Draft {
  title: string
  linkedMilestoneId?: string
  due?: string
}

/** A draft only. Offer one concrete next step from the user's own commitments.
 * A completed task or a task scheduled for later must not be immediately re-created. */
export function suggestDraft(
  now: string,
  todos: Todo[],
  milestones: Milestone[],
  deadlines: { title: string; deadlineAt: string }[],
  proposedEnd?: string
): Draft | undefined {
  const time = Date.parse(now)
  const drafts: Draft[] = []
  const upcoming = deadlines
    .filter(
      (d) =>
        Date.parse(d.deadlineAt) > time &&
        (!proposedEnd || Date.parse(d.deadlineAt) >= Date.parse(proposedEnd))
    )
    .sort((a, b) => Date.parse(a.deadlineAt) - Date.parse(b.deadlineAt))
  const goals = milestones
    .filter(
      (m) =>
        m.status !== 'completed' &&
        m.progress < 100 &&
        Date.parse(m.startAt) <= time &&
        !todos.some((t) => t.linkedMilestoneId === m.id && !t.completedAt)
    )
    .sort((a, b) => Date.parse(a.targetAt) - Date.parse(b.targetAt))
  for (const d of upcoming) {
    if (Date.parse(d.deadlineAt) - time > 30 * 86_400_000) break
    drafts.push({ title: 'Review requirements for ' + d.title, due: d.deadlineAt })
  }
  for (const m of goals)
    drafts.push({ title: 'Define the next step for ' + m.title, linkedMilestoneId: m.id })
  const known = new Set(todos.map((t) => t.title))
  for (const d of drafts) {
    const title = d.title
      .slice(0, 500)
      .replace(/[\uD800-\uDBFF]$/, '')
      .trimEnd()
    if (!known.has(title)) return { ...d, title }
  }
  return undefined
}
