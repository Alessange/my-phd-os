import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { addDays, isAllDayDate, startOfWeek } from '@shared/dates'
import type { Todo } from '@shared/types/todo'
import { dispatchCommand } from '@renderer/app/commandBus'
import { navigate } from '@renderer/app/navigation'
import { EmptyState } from '@renderer/components/common/EmptyState'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover'
import { FocusHistory } from '@renderer/features/focus/FocusHistory'
import { useFormat } from '@renderer/hooks/useFormat'
import { cn } from '@renderer/lib/utils'
import { TodoList } from './TodoList'

const jump = (date?: string): void =>
  navigate('todos', date ? { view: 'day', date } : { view: 'day' })
const valid = (day: string): boolean =>
  isAllDayDate(day) && day >= '0002-01-01' && day <= '9998-12-31'

function ChooseDay({ day }: { day: string }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(day)
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setDraft(day)
        setOpen(next)
      }}
    >
      <PopoverTrigger asChild>
        <Button size="icon" variant="ghost" aria-label="Choose a date">
          <CalendarDays aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end">
        <form
          className="flex items-center gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (valid(draft)) {
              jump(draft)
              setOpen(false)
            }
          }}
        >
          <Input
            aria-label="Plan date"
            type="date"
            min="0002-01-01"
            max="9998-12-31"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <Button type="submit" size="sm" disabled={!valid(draft)}>
            Go
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}

export function DayPlan({
  items,
  today,
  date
}: {
  items: Todo[]
  today: string
  date?: string
}): React.JSX.Element {
  const format = useFormat()
  const day = date && valid(date) ? date : today
  const first = startOfWeek(day, format.settings.weekStartsOn)
  const week = Array.from({ length: 7 }, (_, i) => addDays(first, i))
  const tasks = items.filter((item) => item.dueDate === day)
  const counts = new Map<string, number>()
  for (const item of items) {
    if (item.dueDate && !item.completedAt)
      counts.set(item.dueDate, (counts.get(item.dueDate) ?? 0) + 1)
  }
  const add = (): void => {
    dispatchCommand('todos:create', { date: day })
  }
  return (
    <section aria-label="Day plan" className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="tabular text-title" aria-live="polite">
          {format.formatWeekday(day)}, {format.formatDate(day)}
        </h2>
        <div className="flex items-center">
          <Button
            aria-label="Previous day"
            variant="ghost"
            size="icon"
            disabled={!valid(addDays(day, -1))}
            onClick={() => jump(addDays(day, -1))}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="sm" onClick={() => jump()}>
            Today
          </Button>
          <Button
            aria-label="Next day"
            variant="ghost"
            size="icon"
            disabled={!valid(addDays(day, 1))}
            onClick={() => jump(addDays(day, 1))}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
          <ChooseDay day={day} />
        </div>
      </div>
      <div
        className="grid grid-cols-7 border-y border-line"
        role="group"
        aria-label="Days of the week"
      >
        {week.map((key) => {
          const open = counts.get(key) ?? 0
          const label = `${format.formatWeekday(key)}, ${format.formatDate(key)} · ${open} open`
          return (
            <button
              key={key}
              type="button"
              aria-label={label}
              title={label}
              aria-pressed={day === key}
              aria-current={key === today ? 'date' : undefined}
              disabled={!valid(key)}
              onClick={() => jump(key)}
              className={cn(
                'relative flex flex-col items-center gap-1 py-2.5 hover:bg-hover',
                key === day &&
                  'after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:bg-ink'
              )}
            >
              <span className="text-meta text-ink-3">{format.formatWeekday(key, 'short')}</span>
              <span
                className={cn(
                  'tabular flex size-8 items-center justify-center rounded-full text-lead',
                  key === day && 'bg-ink text-paper'
                )}
              >
                {Number(key.slice(-2))}
              </span>
              <span
                aria-hidden="true"
                className={cn('size-1 rounded-full', open > 0 && 'bg-ink-2')}
              />
            </button>
          )
        })}
      </div>
      {tasks.length ? (
        <div>
          <p className="mb-2 text-sm text-ink-3">
            {tasks.filter((task) => task.completedAt).length} of {tasks.length} done
          </p>
          <TodoList items={tasks} today={today} day={day} />
        </div>
      ) : (
        <EmptyState
          className="py-4"
          title="Nothing planned for this day."
          actions={[{ label: 'Add a task for this day', onClick: add }]}
        />
      )}
      <FocusHistory key={day} date={day} />
    </section>
  )
}
