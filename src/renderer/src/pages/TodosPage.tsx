import { todayInZone } from '@shared/dates'
import { navigate, useNavigation } from '@renderer/app/navigation'
import { useRegisterQuickCreate } from '@renderer/app/quickCreate'
import { EmptyState } from '@renderer/components/common/EmptyState'
import { ErrorState } from '@renderer/components/common/ErrorState'
import { KeyboardHint } from '@renderer/components/common/KeyboardHint'
import { LoadingState } from '@renderer/components/common/LoadingState'
import { Page } from '@renderer/components/common/Page'
import { PageHeader } from '@renderer/components/common/PageHeader'
import { SegmentedControl } from '@renderer/components/ui/segmented-control'
import { dispatchCommand } from '@renderer/app/commandBus'
import { DayPlan } from '@renderer/features/todos/DayPlan'
import { WeeklyReview } from '@renderer/features/todos/WeeklyReview'
import { TodoForm } from '@renderer/features/todos/TodoForm'
import { TodoGroups, TodoList } from '@renderer/features/todos/TodoList'
import { useTodos } from '@renderer/features/todos/queries'
import { useFormat } from '@renderer/hooks/useFormat'
import { useNow } from '@renderer/hooks/useNow'

const addTodo = (): void => {
  dispatchCommand('todos:create')
}

export default function TodosPage(): React.JSX.Element {
  useRegisterQuickCreate('todos', addTodo)
  const { id, view = 'open', date } = useNavigation((s) => s.params)
  const todos = useTodos()
  const format = useFormat()
  const today = todayInZone(format.zone, useNow())
  const items = todos.data ?? []
  const open = items.filter((item) => !item.completedAt)
  const completed = items.filter((item) => item.completedAt)
  const editing = items.find((item) => item.id === id)
  return (
    <Page className="gap-9">
      <PageHeader
        title="To-dos"
        actions={
          <SegmentedControl
            aria-label="To-do view"
            value={view}
            onValueChange={(next) => navigate('todos', { view: next })}
            options={[
              { value: 'open', label: `Open · ${open.length}` },
              { value: 'day', label: 'Day' },
              { value: 'week', label: 'Week' },
              { value: 'completed', label: `Completed · ${completed.length}` }
            ]}
          />
        }
      />
      {todos.isPending ? (
        <LoadingState label="Loading to-dos…" />
      ) : todos.isError ? (
        <ErrorState error={todos.error} onRetry={() => void todos.refetch()} />
      ) : view === 'day' ? (
        <DayPlan items={items} date={date} today={today} />
      ) : view === 'week' ? (
        <WeeklyReview items={items} today={today} />
      ) : view === 'completed' ? (
        completed.length ? (
          <TodoList items={completed} today={today} />
        ) : (
          <EmptyState
            title="No completed to-dos yet."
            description="Check off an open task to move it here."
          />
        )
      ) : open.length ? (
        <TodoGroups items={open} today={today} />
      ) : (
        <EmptyState
          title={completed.length ? 'All caught up.' : 'No to-dos yet.'}
          description={
            <>
              Press <KeyboardHint shortcut="mod+T" className="text-sm text-ink" /> on any page to
              capture a task without leaving your work.
            </>
          }
          actions={[{ label: 'Add to-do', onClick: addTodo }]}
        />
      )}
      {editing && (
        <TodoForm
          key={editing.id}
          todo={editing}
          close={() => navigate('todos', date ? { view, date } : { view })}
        />
      )}
    </Page>
  )
}
