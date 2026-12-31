import { describe, expect, it } from 'vitest'
import type { Occurrence } from '@shared/calendar/occurrences'
import type { FocusSession } from '@shared/types/activity'
import type { CalendarEvent } from '@shared/types/calendar'
import type { Milestone } from '@shared/types/milestone'
import type { Todo } from '@shared/types/todo'
import { recommend, suggestDraft, type DayRecommendation } from './recommend'

const day = '2026-03-08'
const at = (time: string): string => day + 'T' + time + ':00.000Z'
const now = at('12:00')
const minute = 60_000

function todo(id: string, fields: Partial<Todo> = {}): Todo {
  return { id, title: id, createdAt: at('06:00'), updatedAt: at('06:00'), ...fields }
}

function session(todoId: string | undefined, start: string, end?: string): FocusSession {
  return { id: start, title: 'Snapshot', todoId, startedAt: at(start), endedAt: end && at(end) }
}

function meeting(start: string, end: string, fields: Partial<CalendarEvent> = {}): Occurrence {
  const startAt = at(start)
  const endAt = at(end)
  const event: CalendarEvent = {
    id: start,
    title: 'Meeting',
    category: 'meeting',
    startAt,
    endAt,
    allDay: false,
    timezone: 'UTC',
    sourceManaged: false,
    createdAt: now,
    updatedAt: now,
    ...fields
  }
  return { key: start, startAt, endAt, allDay: event.allDay, event, recurring: false }
}

function plan(input: Partial<Parameters<typeof recommend>[0]>): DayRecommendation {
  return recommend({
    zone: 'UTC',
    now,
    minutes: 45,
    incomeOutstanding: false,
    todos: [],
    sessions: [],
    events: [],
    ...input
  })
}

describe('daily task ranking', () => {
  it('never fills an empty day with completed or future work, including at local midnight', () => {
    const tomorrow = todo('a', { dueDate: day, incomeRelated: true })
    const todos = [tomorrow, todo('b', { dueDate: '2026-03-05', completedAt: at('07:00') })]
    const input = { todos, zone: 'America/Los_Angeles', incomeOutstanding: true }
    expect(plan({ ...input, now: at('07:59') }).task).toBeUndefined()
    expect(plan({ ...input, now: at('08:00') }).task).toEqual(tomorrow)
  })

  it('puts overdue before today and today before undated even after multiple blocks', () => {
    const overdue = todo('overdue', { dueDate: '2026-03-07' })
    const today = todo('today', { dueDate: day })
    const floating = todo('anytime', { incomeRelated: true })
    const sessions = [session(overdue.id, '06:00', '08:00'), session(today.id, '08:00', '08:45')]
    const input = { incomeOutstanding: true, sessions }
    expect(plan({ ...input, todos: [floating, today, overdue] }).task).toEqual(overdue)
    expect(plan({ ...input, todos: [floating, today] }).task).toEqual(today)
    expect(plan({ ...input, todos: [floating] }).task).toEqual(floating)
  })

  it('breaks ties by explicit income tag only while the goal is unmet, after whole blocks', () => {
    const tagged = todo('b', { incomeRelated: true })
    const other = todo('a', { title: 'Send invoice and get paid' })
    const todos = [tagged, other]
    const almost = { ...session('b', '08:00'), endedAt: day + 'T08:44:59Z' }
    expect(plan({ todos, sessions: [almost] })).toMatchObject({
      task: other,
      incomePriority: false
    })
    expect(plan({ todos, sessions: [almost], incomeOutstanding: true })).toMatchObject({
      task: tagged,
      incomePriority: true
    })
    const sessions = [session('b', '08:00', '08:45')]
    expect(plan({ todos, sessions, incomeOutstanding: true })).toMatchObject({
      task: other,
      incomePriority: false
    })
  })

  it('does not count minutes beyond now in an imported history', () => {
    const sessions = [session('a', '11:50', '15:00'), session('b', '14:00', '15:00')]
    expect(plan({ todos: [todo('a')], sessions })).toMatchObject({
      focusedMs: 10 * minute,
      taskMs: 10 * minute,
      slot: { minutes: 35 }
    })
  })

  it('uses oldest due date, then creation time and ID for stable ties', () => {
    const early = todo('a', { dueDate: '2026-03-05' })
    const todos = [
      todo('z', { dueDate: '2026-03-06', createdAt: at('01:00') }),
      todo('0', { dueDate: '2026-03-05', createdAt: at('06:01') }),
      todo('b', { dueDate: '2026-03-05' }),
      early
    ]
    expect(plan({ todos }).task).toEqual(early)
    expect(plan({ todos: [...todos].reverse() }).task).toEqual(early)
  })

  it('compares blocks at the selected length and resets them for a new day', () => {
    const todos = [todo('b'), todo('a')]
    const sessions = [session('a', '08:00', '08:25')]
    expect(plan({ todos, sessions, minutes: 25 }).task?.id).toBe('b')
    expect(plan({ todos, sessions, minutes: 60 }).task?.id).toBe('a')
    expect(plan({ todos, sessions, minutes: 25, now: '2026-03-09T00:00:00Z' })).toMatchObject({
      task: { id: 'a' },
      taskMs: 0,
      focusedMs: 0
    })
  })
})

describe('daily focus and calendar', () => {
  const task = todo('a')
  const todos = [task]

  it('deduplicates overlaps and counts only today across a local midnight and a skipped hour', () => {
    // New York starts the day at 05:00Z. The clocks jump forward at 07:00Z.
    const sessions = [
      session('a', '05:15', '05:45'),
      session(undefined, '07:00', '07:30'),
      session('a', '04:50', '07:10'),
      session('a', '04:00', '05:00')
    ]
    expect(plan({ todos, sessions, zone: 'America/New_York' })).toMatchObject({
      focusedMs: 150 * minute,
      taskMs: 130 * minute
    })
  })

  it.each([
    ['08:19', 30],
    ['08:20', 25],
    ['08:44', 15],
    ['08:45', 45]
  ] as const)(
    'resumes partial blocks, rounding up to a useful length after 08:00–%s',
    (end, minutes) => {
      expect(plan({ todos, sessions: [session('a', '08:00', end)] }).slot?.minutes).toBe(minutes)
    }
  )

  it('still ranks a task with incomplete coverage but only suggests a slot on a checked calendar', () => {
    const unknown = plan({ todos, events: undefined })
    expect(unknown.task).toEqual(task)
    expect(unknown.slot).toBeUndefined()
    expect(plan({ todos, events: [] }).slot).toEqual({ start: now, end: at('12:45'), minutes: 45 })
    const events = [meeting('11:50', '12:30', { appleInvite: 'pending' })]
    expect(plan({ todos, events }).slot).toMatchObject({
      start: at('12:30'),
      busyUntil: at('12:30')
    })
  })

  it('uses the actual end of a short DST day and refuses a sub-15-minute gap', () => {
    const zone = 'America/New_York'
    const last = '2026-03-09T03:45:00.000Z'
    expect(plan({ todos, zone, now: last }).slot).toEqual({
      start: last,
      end: '2026-03-09T04:00:00.000Z',
      minutes: 15
    })
    expect(plan({ todos, zone, now: '2026-03-09T03:45:00.001Z' }).slot).toBeUndefined()
  })

  it('rechecks the exact remaining gap when a click arrives after the displayed minute', () => {
    const events = [meeting('12:15', '13:00')]
    expect(plan({ todos, events }).slot).toMatchObject({ start: now, minutes: 15 })
    const clickedAt = '2026-03-08T12:00:20.000Z'
    expect(plan({ todos, events, now: clickedAt }).slot?.start).toBe(at('13:00'))
    // A timer started manually elsewhere still needs to wrap before the meeting.
    const sessions = [{ ...session(task.id, '12:00'), startedAt: clickedAt }]
    expect(plan({ todos, events, sessions, now: at('12:01') }).wrapAt).toBe(at('12:15'))
  })

  it('keeps a running session ahead of overdue work and anchors wrap time at the original start', () => {
    const running = session(task.id, '11:40')
    const input = {
      todos: [todo('overdue', { dueDate: '2026-03-01', incomeRelated: true }), task],
      incomeOutstanding: true,
      sessions: [running]
    }
    const active = plan(input)
    expect(active).toMatchObject({
      task,
      running,
      taskMs: 20 * minute,
      focusedMs: 20 * minute,
      incomePriority: false,
      wrapAt: at('12:25')
    })
    expect(active.slot).toBeUndefined()
    expect(plan({ ...input, now: at('12:30') }).wrapAt).toBe(at('12:25'))
  })

  it('keeps the planned partial block end unchanged when the timer starts', () => {
    const previous = session(task.id, '09:00', '09:20')
    const slot = plan({ todos, sessions: [previous] }).slot
    expect(slot?.end).toBe(at('12:25'))
    const sessions = [previous, session(task.id, '12:00')]
    expect(plan({ todos, sessions, now: at('12:10') })).toMatchObject({
      taskMs: 30 * minute,
      wrapAt: slot?.end
    })
  })

  it('preserves the original midnight cap while counting only the new day after rollover', () => {
    const input = { todos, sessions: [session(task.id, '15:45')], zone: 'Asia/Shanghai' }
    expect(plan({ ...input, now: at('15:59') }).wrapAt).toBe(at('16:00'))
    expect(plan({ ...input, now: at('16:05') })).toMatchObject({
      focusedMs: 5 * minute,
      taskMs: 5 * minute,
      wrapAt: at('16:00')
    })
  })

  it.each([at('12:00'), '2026-03-08T20:00:00+08:00', '2026-03-08T08:00:00-04:00'])(
    'preserves the same rounded calendar opening for a timer started at %s',
    (startedAt) => {
      const events = [meeting('12:24', '13:00')]
      const slot = plan({ todos, events }).slot
      expect(slot?.end).toBe(at('12:20'))
      const sessions = [{ ...session(task.id, '12:00'), startedAt }]
      expect(plan({ todos, events, sessions, now: at('12:10') })).toMatchObject({
        taskMs: 10 * minute,
        wrapAt: slot?.end
      })
    }
  )

  it('wraps at the first busy meeting and tracks back-to-back meetings in progress', () => {
    const events = [
      meeting('11:32', '12:45', { free: true }),
      meeting('11:35', '12:45', { status: 'cancelled' }),
      meeting('11:40', '12:45', { allDay: true }),
      meeting('12:10', '12:35'),
      meeting('11:50', '12:10', { appleInvite: 'pending' })
    ]
    expect(plan({ todos, sessions: [session('a', '11:30')], events })).toMatchObject({
      wrapAt: at('11:50'),
      busyThrough: at('12:35')
    })
  })

  it('keeps a running snapshot if the task disappeared and the calendar is unavailable', () => {
    const running = session('gone', '11:45')
    const active = plan({ todos, sessions: [running], events: undefined })
    expect(active).toMatchObject({ running, focusedMs: 15 * minute, wrapAt: at('12:30') })
    expect(active.task).toBeUndefined()
    expect(active.slot).toBeUndefined()
    expect(active.busyThrough).toBeUndefined()
  })
})

describe('draft suggestions', () => {
  const milestone: Milestone = {
    id: 'm',
    title: 'Prototype',
    startAt: now,
    targetAt: '2026-05-01T00:00:00Z',
    category: 'research',
    status: 'in_progress',
    progress: 30,
    createdAt: now,
    updatedAt: now
  }
  const deadline = { title: 'Conference', deadlineAt: '2026-04-07T12:00:00Z' }

  it('uses the nearest strictly future deadline within 30 days, otherwise a started goal', () => {
    const distant = { title: 'Later', deadlineAt: '2026-04-07T12:00:01Z' }
    const expired = { title: 'Closed', deadlineAt: now }
    expect(suggestDraft(now, [], [milestone], [distant, expired, deadline])).toEqual({
      title: 'Review requirements for Conference',
      due: deadline.deadlineAt
    })
    expect(suggestDraft(now, [], [milestone], [distant, expired])).toEqual({
      title: 'Define the next step for Prototype',
      linkedMilestoneId: milestone.id
    })
  })

  it('never revives an identical completed draft or a milestone already scheduled for later', () => {
    const todos = [
      todo('closed', { title: 'Review requirements for Conference', completedAt: now }),
      todo('later', { linkedMilestoneId: milestone.id, dueDate: '2026-04-07' })
    ]
    expect(suggestDraft(now, todos, [milestone], [deadline])).toBeUndefined()
  })

  it('skips a deadline that would have passed before the available block ends', () => {
    const soon = { title: 'Seminar', deadlineAt: at('12:40') }
    expect(suggestDraft(now, [], [milestone], [soon], at('12:45'))?.linkedMilestoneId).toBe('m')
    expect(suggestDraft(now, [], [], [soon], at('12:40'))?.due).toBe(soon.deadlineAt)
  })

  it('tries the next available deadline or milestone after a duplicate', () => {
    const earlier = { title: 'Workshop', deadlineAt: at('12:45') }
    const goal = { ...milestone, id: 'm2', title: 'Paper', targetAt: '2026-06-01T00:00:00Z' }
    const todos = [
      todo('draft', { title: 'Review requirements for Workshop' }),
      todo('done', { title: 'Define the next step for Prototype', completedAt: now })
    ]
    expect(suggestDraft(now, todos, [milestone], [deadline, earlier])?.due).toBe(
      deadline.deadlineAt
    )
    expect(suggestDraft(now, todos, [goal, milestone], [])?.linkedMilestoneId).toBe(goal.id)
  })

  it('compares exactly the title that can be saved at the task size limit', () => {
    const long = { ...deadline, title: 'a'.repeat(500) }
    const title = ('Review requirements for ' + long.title).slice(0, 500)
    expect(suggestDraft(now, [], [], [long])?.title).toBe(title)
    expect(suggestDraft(now, [todo('existing', { title })], [], [long])).toBeUndefined()
  })

  it('preserves complete Unicode characters at the title boundary', () => {
    const prefix = 'Review requirements for '
    const body = '会'.repeat(499 - prefix.length)
    const item = { ...deadline, title: body + '📚' }
    expect(suggestDraft(now, [], [], [item])?.title).toBe(prefix + body)
  })

  it('skips unstarted and completed milestones', () => {
    const goals: Milestone[] = [
      { ...milestone, startAt: at('12:01') },
      { ...milestone, status: 'completed' },
      { ...milestone, progress: 100 }
    ]
    expect(suggestDraft(now, [], goals, [])).toBeUndefined()
  })
})
