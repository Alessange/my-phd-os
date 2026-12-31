import { CalendarDays, Check, ChevronUp, Clock3, Play, Plus, SlidersHorizontal } from 'lucide-react'
import { useState } from 'react'
import { todayInZone } from '@shared/dates'
import { dispatchCommand } from '@renderer/app/commandBus'
import { navigate, useNavigation } from '@renderer/app/navigation'
import { Button } from '@renderer/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { SegmentedControl } from '@renderer/components/ui/segmented-control'
import { useFormat } from '@renderer/hooks/useFormat'
import { useSettings } from '@renderer/hooks/useSettings'
import { toastUndo } from '@renderer/lib/toast'
import { cn } from '@renderer/lib/utils'
import { useFollowedConferences } from '../conference-deadlines/api'
import { useSessionAction } from '../focus/queries'
import { duration } from '../focus/time'
import { IncomeGoalDialog } from '../money/IncomeGoalDialog'
import { amount } from '../money/ledger'
import { usePersonalDeadlines } from '../personal-deadlines/api'
import { useReminderLinks } from '../reminders/queries'
import { useMilestones } from '../timeline/api'
import { useUpdateTodo } from '../todos/queries'
import { suggestDraft } from './recommend'
import { useDay, type Day } from './useDay'

function PlanOptions({ day }: { day: Day }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const { updateSettings } = useSettings()
  const { plan, minutes, progress, goal } = day
  const { task } = plan
  const { formatDate } = useFormat()
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Today's plan options"
            title="Focus length and income goal"
          >
            <SlidersHorizontal aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          aria-label="Today's plan options"
          className="flex max-h-[var(--radix-popover-content-available-height)] w-80 flex-col gap-4 overflow-y-auto p-5 text-sm"
        >
          <div className="space-y-1">
            <h2 className="text-lead">Today’s focus</h2>
            <p className="text-ink-2">
              {duration(plan.focusedMs)} focused today
              {plan.taskMs > 0 && task ? ' · ' + duration(plan.taskMs) + ' on this task' : ''}
            </p>
            {task && (
              <p className="line-clamp-3 text-ink-2 [overflow-wrap:anywhere]">
                {task.title}
                {task.dueDate ? ' · Due ' + formatDate(task.dueDate) : ''}
              </p>
            )}
            <p className="text-meta text-ink-3">
              {day.calendarFailed
                ? 'Some calendars could not be checked.'
                : day.connected
                  ? 'Checks local and connected calendars.'
                  : 'Checks your local calendar.'}{' '}
              Gaps under 15 minutes are skipped.
            </p>
          </div>
          <div className="border-t border-line pt-3">
            <div>Preferred focus length</div>
            <SegmentedControl
              size="sm"
              aria-label="Preferred focus length"
              value={String(minutes)}
              onValueChange={(value) =>
                void updateSettings({ focusBlockMinutes: Number(value) as 25 | 45 | 60 })
              }
              options={[25, 45, 60].map((n) => ({ value: String(n), label: n + ' min' }))}
            />
            <p className="text-meta text-ink-3">Timers keep running until you stop them.</p>
          </div>
          <div className="flex flex-col gap-1.5 border-t border-line pt-3">
            <div className="flex items-center justify-between">
              <span>Monthly income</span>
              <Button
                variant="link"
                size="sm"
                onClick={() => {
                  setOpen(false)
                  setEditing(true)
                }}
              >
                {goal ? 'Edit goal' : 'Set income goal'}
              </Button>
            </div>
            {day.moneyFailed && <p className="text-signal">Income unavailable.</p>}
            {goal && progress && (
              <p className="tabular break-words text-ink-2">
                {amount(progress.income, goal.currency)} of{' '}
                {amount(BigInt(goal.amountCents), goal.currency)} · {goal.currency}
              </p>
            )}
            <p className="text-meta text-ink-3">
              Until you reach your goal, tagged tasks break ties after due dates and focus time.
            </p>
            <button
              type="button"
              className="link-quiet mt-1 self-start"
              onClick={() => {
                setOpen(false)
                dispatchCommand('todos:create', { date: day.date, incomeRelated: 'true' })
              }}
            >
              Add an income to-do
            </button>
          </div>
        </PopoverContent>
      </Popover>
      {editing && <IncomeGoalDialog close={() => setEditing(false)} />}
    </>
  )
}

function Suggestion({ day }: { day: Day }): React.JSX.Element {
  const { date, now, plan, calendarFailed, taskFailed } = day
  const { task, slot, running } = plan
  const format = useFormat()
  const milestones = useMilestones()
  const personal = usePersonalDeadlines()
  const conferences = useFollowedConferences()
  const focus = useSessionAction()
  const update = useUpdateTodo()
  const links = useReminderLinks()
  const draft =
    !task && !running
      ? suggestDraft(
          now,
          day.tasks,
          milestones.data ?? [],
          [
            ...(personal.data ?? []).filter(
              (d) => d.status === 'not_started' || d.status === 'in_progress'
            ),
            ...(conferences.data ?? []).flatMap((d) =>
              d.followed && d.status === 'upcoming' && d.deadlineAt
                ? [{ title: d.title, deadlineAt: d.deadlineAt }]
                : []
            )
          ],
          slot?.end
        )
      : undefined
  const ready = slot && Date.parse(slot.start) <= Date.parse(now)
  const viewDay = (): void => navigate('calendar', { date, view: 'timeGridDay' })
  const add = (): void => {
    dispatchCommand('todos:create', {
      date,
      ...(draft ? { title: draft.title } : {}),
      ...(draft?.linkedMilestoneId ? { linkedMilestoneId: draft.linkedMilestoneId } : {})
    })
  }
  const edit = (): void => (task ? navigate('todos', { id: task.id }) : add())
  const stop = (): void => {
    if (running) focus.mutate({ stop: running.id })
  }
  const finish = (): void => {
    if (!task) return
    const linked = links.data?.some((link) => link.kind === 'todo' && link.id === task.id)
    update.mutate(
      { id: task.id, completed: true },
      {
        onSuccess: () =>
          toastUndo(
            linked
              ? 'To-do completed. Apple reminder unchanged.'
              : 'To-do completed. Timer stopped.',
            () => update.mutate({ id: task.id, completed: false })
          )
      }
    )
  }
  const entry = task?.title ?? running?.title ?? draft?.title ?? 'Choose one thing to finish today'
  const when = (iso: string): string =>
    todayInZone(format.zone, iso) === date ? format.formatTime(iso) : format.formatDateTime(iso)
  let headline = entry
  let label = 'Up next'
  let timing = day.slotLabel ?? 'Today'
  const reason = task
    ? task.dueDate
      ? task.dueDate < date
        ? 'Overdue'
        : 'Due today'
      : 'Open task'
    : draft?.due
      ? 'Deadline · ' + format.formatDate(draft.due)
      : draft
        ? 'From your timeline'
        : 'Add a to-do to get started'
  let detail = [
    reason,
    plan.incomePriority ? 'Income goal' : undefined,
    day.moneyFailed ? 'Income unavailable' : undefined,
    plan.focusedMs > 0 ? duration(plan.focusedMs) + ' focused today' : undefined
  ]
    .filter(Boolean)
    .join(' · ')
  let action: React.ReactNode
  let select: (() => void) | undefined = edit
  if (taskFailed) {
    label = 'Today’s plan'
    timing = 'Unavailable'
    headline = 'Could not load tasks or focus history'
    detail = 'Check your to-dos before starting a timer.'
    select = () => navigate('todos')
    action = (
      <Button size="sm" variant="outline" onClick={select}>
        View to-dos
      </Button>
    )
  } else if (running) {
    label = 'In focus'
    const elapsed = plan.wrapAt && Date.parse(plan.wrapAt) <= Date.parse(now)
    const wrap = elapsed || !!plan.busyThrough
    timing = wrap
      ? 'Time to pause'
      : calendarFailed
        ? 'Timer active'
        : 'Until ' + when(plan.wrapAt!)
    detail = plan.busyThrough
      ? 'Calendar busy until ' + when(plan.busyThrough)
      : calendarFailed
        ? 'Calendar check incomplete'
        : elapsed
          ? 'Block complete · Timer still running'
          : plan.focusedMs < 60000
            ? 'Session started'
            : duration(plan.focusedMs) + ' focused today'
    select = task ? edit : undefined
    action =
      wrap || !task ? (
        <Button size="sm" variant="outline" disabled={focus.isPending} onClick={stop}>
          End session
        </Button>
      ) : (
        <Button size="sm" variant="outline" disabled={update.isPending} onClick={finish}>
          <Check aria-hidden="true" />
          Mark done
        </Button>
      )
  } else if (calendarFailed) {
    label = 'Today’s plan'
    timing = 'Time unverified'
    detail = 'Calendar check incomplete · No time suggested'
    action = (
      <Button
        size="sm"
        variant="outline"
        onClick={() => navigate('settings', { section: 'general' })}
      >
        Review calendars
      </Button>
    )
  } else if (!slot) {
    label = 'Today’s plan'
    timing = 'No opening'
    detail = 'No 15-minute gap left today'
    action = (
      <Button size="sm" variant="outline" onClick={viewDay}>
        View day
      </Button>
    )
  } else {
    label = (ready ? 'Now' : 'Next opening') + ' · ' + slot.minutes + ' min'
    if (!task)
      action = (
        <Button size="sm" variant="outline" onClick={add}>
          <Plus aria-hidden="true" />
          {draft ? 'Plan task' : 'Plan today'}
        </Button>
      )
    else if (ready)
      action = (
        <Button
          size="sm"
          variant="outline"
          disabled={day.starting}
          onClick={() => day.startFocus()}
        >
          <Play className="size-3! fill-current" aria-hidden="true" />
          Start focus
        </Button>
      )
    else
      action = (
        <Button size="sm" variant="outline" onClick={viewDay}>
          <CalendarDays aria-hidden="true" />
          View day
        </Button>
      )
  }
  return (
    <>
      <button
        type="button"
        onClick={viewDay}
        title={'Open today in Calendar · ' + format.zoneName}
        className="group flex shrink-0 items-center gap-3 text-left"
      >
        <Clock3 aria-hidden="true" className="size-5 stroke-[1.4] text-ink-2 max-[1100px]:hidden" />
        <span>
          <span className="block text-meta text-ink-2">{label}</span>
          <span className="tabular block text-[17px] leading-6 group-hover:underline">
            {timing}
          </span>
        </span>
      </button>
      <div className="flex min-w-0 flex-1 items-center gap-4 border-l border-line-strong pl-5">
        <button
          type="button"
          disabled={!select}
          onClick={select}
          title={headline + ' · ' + detail}
          className="group min-w-0 flex-1 text-left"
        >
          <span className="block truncate text-[19px] leading-6 text-ink group-hover:underline group-hover:decoration-1 group-hover:underline-offset-4">
            {headline}
          </span>
          <span className="block truncate text-meta text-ink-2">{detail}</span>
        </button>
        {action}
      </div>
    </>
  )
}

/** Stays outside page navigation. Dismissal lasts only for this window session. */
export function TodayPlan({ collapse }: { collapse: () => void }): React.JSX.Element {
  const day = useDay()
  const page = useNavigation((s) => s.page)
  return (
    <section
      aria-label="Today's focus plan"
      className="h-[74px] shrink-0 border-y border-line bg-wash text-ink"
    >
      <div
        className={cn(
          'flex h-full items-center gap-5',
          page === 'calendar' ? 'pr-6 pl-10 min-[1180px]:pr-8' : 'page-column'
        )}
      >
        {day.waiting ? (
          <p role="status" className="flex-1 text-sm text-ink-2">
            Checking today’s schedule…
          </p>
        ) : (
          <Suggestion day={day} />
        )}
        <div className="flex shrink-0 items-center">
          <PlanOptions day={day} />
          <Button
            size="icon"
            variant="ghost"
            title="Hide today’s plan"
            aria-label="Hide today's plan"
            onClick={collapse}
          >
            <ChevronUp aria-hidden="true" />
          </Button>
        </div>
      </div>
    </section>
  )
}
