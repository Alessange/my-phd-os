import { CalendarArrowUp, CircleAlert, Play, TrendingUp } from 'lucide-react'
import { addDays } from '@shared/dates'
import type { Todo } from '@shared/types/todo'
import { navigate } from '@renderer/app/navigation'
import { inFullWindow } from '@renderer/app/miniMode'
import { Button } from '@renderer/components/ui/button'
import { Checkbox } from '@renderer/components/ui/checkbox'
import { useMilestones } from '@renderer/features/timeline/api'
import { useSessionAction, useSessions } from '@renderer/features/focus/queries'
import { useFormat } from '@renderer/hooks/useFormat'
import { toastUndo } from '@renderer/lib/toast'
import { cn } from '@renderer/lib/utils'
import { ReminderButton } from '../reminders/ReminderDialog'
import { useReminderLinks } from '../reminders/queries'
import { useUpdateTodo } from './queries'

interface ListProps {
  items: Todo[]
  today: string
  compact?: boolean
  day?: string
}

/** The Calendar shares the same actions and ordering, with less secondary text. */
export function TodoList({ items, today, day, compact = false }: ListProps): React.JSX.Element {
  const format = useFormat()
  const links = useReminderLinks()
  const update = useUpdateTodo()
  const milestones = useMilestones()
  const session = useSessions().data?.find((item) => !item.endedAt)
  const timer = useSessionAction()
  const moveDate = addDays(day ?? today, 1)
  const moveLabel = day && day !== today ? 'next day' : 'tomorrow'
  const tomorrow = addDays(today, 1)
  return (
    <ul className={cn(!compact && 'divide-y divide-line')}>
      {items.map((todo) => {
        const { id, title, dueDate, completedAt } = todo
        const overdue = dueDate && dueDate < today && !completedAt
        const goal =
          todo.linkedMilestoneId && milestones.data?.find((m) => m.id === todo.linkedMilestoneId)
        const date = completedAt
          ? format.formatDate(completedAt)
          : !dueDate
            ? undefined
            : dueDate === today
              ? undefined
              : dueDate === tomorrow
                ? 'Tomorrow'
                : format.formatDate(dueDate)
        const busy = update.isPending && update.variables.id === id
        const reminder = links.data?.find((link) => link.kind === 'todo' && link.id === id)
        return (
          <li
            key={id}
            className={cn('group flex items-center', compact ? 'gap-2.5 py-1' : 'gap-4 py-2')}
          >
            <Checkbox
              aria-label={title}
              className="rounded-full"
              checked={Boolean(completedAt)}
              disabled={busy}
              onCheckedChange={(checked) => {
                const completed = checked === true
                update.mutate(
                  { id, completed },
                  {
                    onSuccess: () => {
                      // In the mini day list, completed rows stay visible and can be unchecked.
                      if (completed && (!(compact && day) || reminder))
                        toastUndo(
                          reminder
                            ? 'To-do completed. Apple reminder unchanged.'
                            : 'To-do completed',
                          () => update.mutate({ id, completed: false })
                        )
                    }
                  }
                )
              }}
            />
            <button
              type="button"
              onClick={() =>
                inFullWindow(() =>
                  navigate(
                    'todos',
                    day
                      ? { id, view: 'day', date: day }
                      : completedAt
                        ? { id, view: 'completed' }
                        : { id }
                  )
                )
              }
              title={title}
              className={cn(
                'min-w-0 flex-1 text-left hover:underline hover:underline-offset-4',
                compact ? 'py-1 text-sm' : 'py-1.5 text-lead',
                completedAt && 'text-ink-3 line-through'
              )}
            >
              <span className="line-clamp-2 [overflow-wrap:anywhere]">
                {todo.incomeRelated && (
                  <span role="img" aria-label="Supports income goal" title="Supports income goal">
                    <TrendingUp
                      aria-hidden="true"
                      className="mr-1.5 inline-block size-3.5 text-ink-3"
                    />
                  </span>
                )}
                {title}
              </span>
              {!compact && goal && (
                <span className="block truncate text-meta text-ink-3">{goal.title}</span>
              )}
            </button>
            {compact ? (
              overdue && (
                <span className="text-meta flex items-center gap-1 text-signal">
                  <CircleAlert aria-hidden="true" className="size-3.5" />
                  Overdue
                </span>
              )
            ) : (
              <>
                {!completedAt && !session && (
                  <Button
                    variant="ghost"
                    size={day ? 'sm' : 'icon'}
                    aria-label={`Start focus on ${title}`}
                    title="Start focus timer"
                    disabled={timer.isPending}
                    onClick={() => timer.mutate({ start: id })}
                    className={
                      day ? '' : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100'
                    }
                  >
                    <Play aria-hidden="true" />
                    {day && 'Focus'}
                  </Button>
                )}
                {session?.todoId === id && <span className="text-meta text-ink-2">In focus</span>}
                {!completedAt && (day || !dueDate || dueDate <= today) && (
                  <Button
                    size="icon"
                    variant="ghost"
                    disabled={busy}
                    title={`Move to ${moveLabel}`}
                    aria-label={`Move “${title}” to ${moveLabel}`}
                    className="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
                    onClick={() =>
                      update.mutate(
                        { id, dueDate: moveDate },
                        {
                          onSuccess: () =>
                            toastUndo(
                              `Moved to ${format.formatDate(moveDate)}.${reminder ? ' Apple reminder unchanged.' : ''}`,
                              () => update.mutate({ id, dueDate: dueDate ?? null })
                            )
                        }
                      )
                    }
                  >
                    <CalendarArrowUp aria-hidden="true" />
                  </Button>
                )}
                <ReminderButton
                  target={{ kind: 'todo', id }}
                  title={title}
                  sourceDate={dueDate}
                  inactive={Boolean(completedAt)}
                  compact
                />
                {!day && (
                  <span className="tabular w-32 shrink-0 text-right text-sm text-ink-3">
                    {date && <time dateTime={completedAt ?? dueDate}>{date}</time>}
                  </span>
                )}
              </>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export function TodoGroups({ items, today }: ListProps): React.JSX.Element {
  const overdue: Todo[] = [],
    due: Todo[] = [],
    upcoming: Todo[] = [],
    undated: Todo[] = []
  for (const todo of items) {
    if (!todo.dueDate) undated.push(todo)
    else if (todo.dueDate < today) overdue.push(todo)
    else if (todo.dueDate === today) due.push(todo)
    else upcoming.push(todo)
  }
  const groups = [
    ['Overdue', overdue],
    ['Today', due],
    ['Upcoming', upcoming],
    ['No date', undated]
  ] as const
  return (
    <div className="flex flex-col gap-7">
      {groups.map(
        ([label, todos]) =>
          todos.length > 0 && (
            <section
              key={label}
              aria-label={label}
              className="grid grid-cols-[minmax(112px,18%)_minmax(0,1fr)] items-start gap-4 border-t border-line-strong"
            >
              <h2
                className={cn(
                  'flex items-center gap-2 pt-3.5 text-lead text-ink-2',
                  label === 'Overdue' && 'text-signal'
                )}
              >
                {label === 'Overdue' && <CircleAlert aria-hidden="true" className="size-4" />}
                {label}
              </h2>
              <TodoList items={todos} today={today} />
            </section>
          )
      )}
    </div>
  )
}
