import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { addDays, startOfDayInZone, startOfWeek } from '@shared/dates'
import type { Milestone } from '@shared/types/milestone'
import type { Todo } from '@shared/types/todo'
import { dispatchCommand } from '@renderer/app/commandBus'
import { navigate } from '@renderer/app/navigation'
import { EmptyState } from '@renderer/components/common/EmptyState'
import { ErrorState } from '@renderer/components/common/ErrorState'
import { LoadingState } from '@renderer/components/common/LoadingState'
import { Button } from '@renderer/components/ui/button'
import { FocusHistory } from '@renderer/features/focus/FocusHistory'
import { useMilestones } from '@renderer/features/timeline/api'
import { useFormat } from '@renderer/hooks/useFormat'

interface Group {
  milestone?: Milestone
  done: { id: string; title: string; at: string }[]
  next?: Todo
}

function reviewGroups(
  items: Todo[],
  milestones: Milestone[],
  start: number,
  end: number,
  current: boolean
): Group[] {
  const groups = new Map<string, Group>()
  for (const milestone of milestones) groups.set(milestone.id, { milestone, done: [] })
  const other: Group = { done: [] }

  for (const item of items) {
    const group = item.linkedMilestoneId ? groups.get(item.linkedMilestoneId) : undefined
    if (item.completedAt) {
      const at = Date.parse(item.completedAt)
      if (at >= start && at < end) {
        const target = group ?? other
        target.done.push({ id: item.id, title: item.title, at: item.completedAt })
      }
    } else if (current && group) {
      const next = group.next
      if (!next || (item.dueDate && (!next.dueDate || item.dueDate < next.dueDate))) {
        group.next = item
      }
    }
  }
  const visible = [...groups.values()].filter(
    (group) => group.done.length || (current && group.milestone?.status !== 'completed')
  )
  if (other.done.length) visible.push(other)
  return visible
}

export function WeeklyReview({
  items,
  today
}: {
  items: Todo[]
  today: string
}): React.JSX.Element {
  const [offset, setOffset] = useState(0)
  const format = useFormat()
  const milestones = useMilestones()
  if (milestones.isPending) return <LoadingState label="Loading milestones…" />
  if (milestones.isError) {
    return <ErrorState error={milestones.error} onRetry={() => void milestones.refetch()} />
  }

  const start = addDays(startOfWeek(today, format.settings.weekStartsOn), offset * 7)
  const end = addDays(start, 7)
  const current = offset === 0
  // Local midnights can be more or less than 168 hours apart across a clock change.
  const groups = reviewGroups(
    items,
    milestones.data,
    Date.parse(startOfDayInZone(start, format.zone)),
    Date.parse(startOfDayInZone(end, format.zone)),
    current
  )
  const showNext = current && milestones.data.some((m) => m.status !== 'completed')

  return (
    <section aria-label="Weekly review" className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="tabular text-lead" aria-live="polite">
          {format.formatDateRange(start, end)}
        </h2>
        <div className="flex items-center">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Previous week"
            onClick={() => setOffset(offset - 1)}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setOffset(0)}>
            This week
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Next week"
            disabled={current}
            onClick={() => setOffset(offset + 1)}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      </div>
      {groups.length > 0 ? (
        <table
          aria-label="Weekly progress"
          className="w-full table-fixed border-collapse text-left text-body [overflow-wrap:anywhere]"
        >
          <thead>
            <tr className="border-b border-ink text-meta text-ink-3 [&>th]:pb-2 [&>th]:font-normal">
              <th scope="col" className="w-[26%]">
                Milestone
              </th>
              <th scope="col">Completed</th>
              {showNext && (
                <th scope="col" className="w-[30%]">
                  Next step
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {groups.map(({ milestone, done, next }) => (
              <tr key={milestone ? 'goal:' + milestone.id : 'other'} className="align-baseline">
                <th scope="row" className="py-4 pr-5 text-lead font-normal">
                  {milestone ? (
                    <button
                      type="button"
                      className="text-left hover:underline hover:underline-offset-4"
                      onClick={() => navigate('timeline', { milestoneId: milestone.id })}
                    >
                      {milestone.title}
                    </button>
                  ) : (
                    'Other to-dos'
                  )}
                </th>
                <td className="py-4 pr-5">
                  {done.length ? (
                    <ul className="space-y-1.5">
                      {done.map(({ id, title, at }) => (
                        <li key={id} className="flex items-baseline gap-2">
                          <time
                            dateTime={at}
                            title={format.formatDateTimeWithZone(at)}
                            className="w-9 shrink-0 text-meta text-ink-3"
                          >
                            {format.formatWeekday(at, 'short')}
                          </time>
                          <span>{title}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="text-sm text-ink-3">None yet</span>
                  )}
                </td>
                {showNext && (
                  <td className="py-4">
                    {milestone &&
                      milestone.status !== 'completed' &&
                      (next ? (
                        <button
                          type="button"
                          className="link-quiet text-left"
                          onClick={() => navigate('todos', { id: next.id, view: 'week' })}
                        >
                          {next.title}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="link-quiet"
                          onClick={() =>
                            dispatchCommand('todos:create', {
                              linkedMilestoneId: milestone.id,
                              date: today
                            })
                          }
                        >
                          Add next step
                        </button>
                      ))}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        !current && <EmptyState variant="compact" title="No to-dos completed that week." />
      )}
      {current && !showNext && (
        <EmptyState
          variant="compact"
          title="No active milestones."
          actions={[
            { label: 'Add milestone', onClick: () => navigate('timeline', { create: 'true' }) }
          ]}
        />
      )}
      <FocusHistory key={start} date={start} days={7} />
    </section>
  )
}
