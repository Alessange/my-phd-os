import { GripVertical, Maximize2, Plus } from 'lucide-react'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { todayInZone } from '@shared/dates'
import { dispatchCommand } from '@renderer/app/commandBus'
import { inFullWindow } from '@renderer/app/miniMode'
import { Button } from '@renderer/components/ui/button'
import { useFormat } from '@renderer/hooks/useFormat'
import { useNow } from '@renderer/hooks/useNow'
import { api } from '@renderer/lib/api'
import { toastError } from '@renderer/lib/toast'
import { cn } from '@renderer/lib/utils'
import { useTodos } from './queries'
import { TodoList } from './TodoList'

type Anchor = { bottom: boolean; right: boolean }

/** Delay brief crossings and leave enough time to move from the tab into the list.
 * The native window grows away from the tab, keeping its controls under the pointer. */
export function MiniTodos(): React.JSX.Element {
  const format = useFormat()
  const today = todayInZone(format.zone, useNow())
  const todos = useTodos()
  const items = (todos.data ?? []).filter((task) => task.dueDate === today)
  const open = items.filter((task) => !task.completedAt).length
  const [anchor, setAnchor] = useState<Anchor | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const expanded = useRef(false)

  const resize = (enabled: boolean): void => {
    window.clearTimeout(timer.current)
    if (enabled === expanded.current) return
    expanded.current = enabled
    void api('app:miniList', { enabled, rows: Math.min(4, items.length) })
      .then((next) => {
        if (enabled === expanded.current) setAnchor(next)
      })
      .catch((error: unknown) => {
        expanded.current = !enabled
        inFullWindow(() => toastError(error, { title: 'Could not resize mini mode' }))
      })
  }
  const hover = useEffectEvent((inside: boolean): void => {
    window.clearTimeout(timer.current)
    if (inside === expanded.current) return
    timer.current = window.setTimeout(() => resize(inside), inside ? 140 : 300)
  })
  useEffect(() => {
    // Notifications (Undo, Retry) render outside this component but inside the same window.
    const root = document.documentElement
    const enter = (): void => hover(true)
    const leave = (): void => hover(false)
    root.addEventListener('pointerenter', enter)
    root.addEventListener('pointerleave', leave)
    return () => {
      window.clearTimeout(timer.current)
      root.removeEventListener('pointerenter', enter)
      root.removeEventListener('pointerleave', leave)
    }
  }, [])
  const count = todos.isPending
    ? '…'
    : todos.isError
      ? 'Unavailable'
      : open
        ? open + ' left'
        : items.length
          ? 'All done'
          : 'No tasks'
  return (
    <div
      className={cn(
        'flex h-full w-full flex-col overflow-hidden bg-paper text-ink select-none',
        anchor?.bottom && 'flex-col-reverse'
      )}
      data-mini-panel={anchor ? (anchor.bottom ? 'bottom' : 'top') : 'closed'}
    >
      <div
        className={cn(
          'flex h-[52px] shrink-0 items-center',
          anchor?.right && 'flex-row-reverse',
          anchor && 'bg-wash',
          anchor && (anchor.bottom ? 'border-t' : 'border-b')
        )}
      >
        <div className="flex h-full w-[216px] shrink-0 items-center pr-2">
          <span
            aria-hidden="true"
            className="app-drag grid h-full w-8 place-items-center text-ink-3"
          >
            <GripVertical className="size-4" />
          </span>
          <button
            autoFocus
            type="button"
            className="flex h-9 min-w-0 flex-1 items-center gap-3 rounded-sm pl-1 text-left"
            aria-label="Show today’s to-dos"
            aria-expanded={!!anchor}
            onClick={(event) => resize(event.detail > 0 || !expanded.current)}
          >
            <span className="text-[19px]">Today</span>
            <span aria-live="polite" className="tabular truncate text-sm text-ink-2">
              {count}
            </span>
          </button>
          <Button
            aria-label="Restore full window"
            title="Restore full window (Esc)"
            size="icon"
            variant="ghost"
            onClick={() => inFullWindow()}
          >
            <Maximize2 aria-hidden="true" />
          </Button>
        </div>
        {anchor && (
          <Button
            aria-label="Add to-do for today"
            variant="ghost"
            size="sm"
            className="mx-auto gap-1.5 px-2"
            onClick={() => inFullWindow(() => dispatchCommand('todos:create', { date: today }))}
          >
            <Plus aria-hidden="true" />
            Add
          </Button>
        )}
      </div>
      {anchor && (
        <section aria-label="Today’s to-dos" className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <h2 className="mb-2 text-meta text-ink-2">
            {format.formatWeekday(today)}, {format.formatDate(today)}
          </h2>
          {todos.isPending ? (
            <p role="status" className="text-sm text-ink-2">
              Loading to-dos…
            </p>
          ) : todos.isError ? (
            <Button size="sm" variant="outline" onClick={() => void todos.refetch()}>
              Retry loading to-dos
            </Button>
          ) : items.length ? (
            <TodoList items={items} day={today} today={today} compact />
          ) : (
            <p className="mt-4 text-lead">Nothing planned for today.</p>
          )}
        </section>
      )}
    </div>
  )
}
