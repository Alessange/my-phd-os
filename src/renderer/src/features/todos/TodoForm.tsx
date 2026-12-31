import { useRef, useState } from 'react'
import { addDays, todayInZone } from '@shared/dates'
import type { Todo } from '@shared/types/todo'
import { useCommandListener } from '@renderer/app/commandBus'
import { useNavigation } from '@renderer/app/navigation'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@renderer/components/ui/alert-dialog'
import { Button } from '@renderer/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { useMilestones } from '@renderer/features/timeline/api'
import { useFormat } from '@renderer/hooks/useFormat'
import { useNow } from '@renderer/hooks/useNow'
import { usePlatform } from '@renderer/hooks/usePlatform'
import { toast } from '@renderer/lib/toast'
import { useCreateTodo, useDeleteTodo, useUpdateTodo } from './queries'
import { ReminderDialog } from '../reminders/ReminderDialog'
import { useReminderLinks } from '../reminders/queries'

interface TodoDraft {
  title?: string
  date?: string
  linkedMilestoneId?: string
  incomeRelated?: boolean
}

/** Quick capture belongs to the shell. It never navigates away from work in progress. */
export function QuickTodo(): React.JSX.Element | null {
  const [draft, setDraft] = useState<TodoDraft>()
  const format = useFormat()
  const today = todayInZone(format.zone, useNow())
  useCommandListener('todos:create', (args) => {
    const { page, params } = useNavigation.getState()
    const day = page === 'todos' && params.view === 'day' ? (params.date ?? today) : undefined
    setDraft({
      title: args.title,
      date: args.date ?? day,
      linkedMilestoneId: args.linkedMilestoneId,
      incomeRelated: args.incomeRelated === 'true'
    })
  })
  return draft ? <TodoForm initial={draft} close={() => setDraft(undefined)} /> : null
}

export function TodoForm({
  todo,
  initial,
  close
}: {
  todo?: Todo
  initial?: TodoDraft
  close: () => void
}): React.JSX.Element {
  const [title, setTitle] = useState(todo?.title ?? initial?.title ?? '')
  const [date, setDate] = useState(todo?.dueDate ?? initial?.date ?? '')
  const milestones = useMilestones()
  const [goal, setGoal] = useState(todo?.linkedMilestoneId ?? initial?.linkedMilestoneId ?? '')
  const [incomeRelated, setIncomeRelated] = useState(
    Boolean(todo ? todo.incomeRelated : initial?.incomeRelated)
  )
  const [confirm, setConfirm] = useState(false)
  const [remind, setRemind] = useState(false)
  const [saved, setSaved] = useState<Todo>()
  const { isMac } = usePlatform()
  const format = useFormat()
  const today = todayInZone(format.zone, useNow())
  const create = useCreateTodo()
  const submitting = useRef(false)
  const update = useUpdateTodo()
  const remove = useDeleteTodo()
  const linked = useReminderLinks().data?.some(
    (link) => link.kind === 'todo' && link.id === todo?.id
  )
  const busy = create.isPending || update.isPending || remove.isPending
  const value = title.trim()
  const valid = value.length > 0 && value.length <= 500
  const onSaved = (result: Todo): void => {
    if (remind) {
      setSaved(result)
      return
    }
    if (!todo && useNavigation.getState().page !== 'todos') {
      toast('To-do added', {
        action: { label: 'View', onClick: () => useNavigation.getState().navigate('todos') }
      })
    }
    close()
  }
  if (saved) {
    return (
      <ReminderDialog
        target={{ kind: 'todo', id: saved.id }}
        title={saved.title}
        sourceDate={saved.dueDate}
        close={close}
      />
    )
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{todo ? 'Edit to-do' : 'Add to-do'}</DialogTitle>
        <form
          className="flex flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault()
            if (submitting.current || busy || !valid) return
            submitting.current = true
            const callbacks = {
              onSuccess: onSaved,
              onError: () => {
                submitting.current = false
              }
            }
            if (todo)
              update.mutate(
                {
                  id: todo.id,
                  title: value,
                  dueDate: date || null,
                  linkedMilestoneId: goal || null,
                  ...(incomeRelated !== Boolean(todo.incomeRelated) && { incomeRelated })
                },
                callbacks
              )
            else
              create.mutate(
                {
                  title: value,
                  dueDate: date || undefined,
                  linkedMilestoneId: goal || undefined,
                  ...(incomeRelated && { incomeRelated })
                },
                callbacks
              )
          }}
        >
          <div className="flex flex-col gap-1">
            <Label htmlFor="todo-title">Task</Label>
            <Input
              id="todo-title"
              maxLength={500}
              required
              autoComplete="off"
              placeholder="Follow up on an application"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="text-lead"
            />
            {value.length > 500 && (
              <p role="alert" className="text-meta text-signal">
                Shorten the task to 500 characters.
              </p>
            )}
          </div>
          <div>
            <Label htmlFor="todo-date">Due date (optional)</Label>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Input
                id="todo-date"
                type="date"
                max="9999-12-31"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="tabular w-40"
              />
              <div className="flex gap-4">
                {[
                  [today, 'Today'],
                  [addDays(today, 1), 'Tomorrow'],
                  ['', 'No date']
                ].map(([day, label]) => (
                  <button
                    type="button"
                    key={label}
                    className="hit-28 text-sm text-ink-3 hover:text-ink aria-pressed:text-ink aria-pressed:underline aria-pressed:underline-offset-4"
                    aria-pressed={date === day}
                    onClick={() => setDate(day)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {Boolean(milestones.data?.length) && (
            <div className="flex min-w-0 flex-col gap-1">
              <Label htmlFor="todo-goal">Timeline milestone (optional)</Label>
              <Select
                value={goal || 'none'}
                onValueChange={(value) => setGoal(value === 'none' ? '' : value)}
              >
                <SelectTrigger id="todo-goal" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="w-(--radix-select-trigger-width)">
                  <SelectItem value="none">No milestone</SelectItem>
                  {milestones.data?.map((item) => (
                    <SelectItem key={item.id} value={item.id} className="*:last:min-w-0">
                      <span className="truncate">{item.title}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="flex flex-col gap-2.5">
            <label className="flex cursor-pointer items-center gap-2.5 text-sm text-ink-2">
              <input
                type="checkbox"
                checked={incomeRelated}
                onChange={(e) => setIncomeRelated(e.target.checked)}
                className="size-4 accent-ink"
              />
              Supports income goal
            </label>
            {isMac && !todo?.completedAt && (
              <label className="flex cursor-pointer items-center gap-2.5 text-sm text-ink-2">
                <input
                  type="checkbox"
                  checked={remind}
                  onChange={(e) => setRemind(e.target.checked)}
                  className="size-4 accent-ink"
                />
                {linked
                  ? 'Review Apple reminder after saving'
                  : 'Set an Apple reminder after saving'}
              </label>
            )}
            {linked && !remind && (
              <p className="text-meta text-ink-3">
                Your existing Apple reminder will stay unchanged.
              </p>
            )}
          </div>
          <DialogFooter>
            {todo && (
              <Button
                className="mr-auto"
                variant="destructive"
                disabled={busy}
                onClick={() => setConfirm(true)}
              >
                Delete
              </Button>
            )}
            <Button variant="ghost" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid || busy}>
              {remind ? 'Save and continue' : todo ? 'Save changes' : 'Add to-do'}
            </Button>
          </DialogFooter>
        </form>
        {todo && (
          <AlertDialog open={confirm} onOpenChange={setConfirm}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete “{todo.title}”?</AlertDialogTitle>
                <AlertDialogDescription>
                  This cannot be undone.{' '}
                  {linked &&
                    'The reminder stays in Apple Reminders. Cancel it there or turn it off here before deleting.'}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  disabled={busy}
                  onClick={(event) => {
                    event.preventDefault()
                    remove.mutate(todo.id, { onSuccess: close })
                  }}
                >
                  Delete to-do
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </DialogContent>
    </Dialog>
  )
}
