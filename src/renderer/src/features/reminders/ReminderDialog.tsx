import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, BellRing, CircleAlert } from 'lucide-react'
import { useState } from 'react'
import type { ReminderLink, ReminderTarget } from '@shared/ipc/channels/reminders'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { useFormat } from '@renderer/hooks/useFormat'
import { useNow } from '@renderer/hooks/useNow'
import { usePlatform } from '@renderer/hooks/usePlatform'
import { api } from '@renderer/lib/api'
import { queryKeys } from '@renderer/lib/queryKeys'
import { describeError, toastSuccess } from '@renderer/lib/toast'
import { cn } from '@renderer/lib/utils'
import { useReminderLinks } from './queries'
import { alertTime, localMinute, readSchedule, suggestions } from './schedule'

interface Source {
  target: ReminderTarget
  title: string
  sourceDate?: string
  inactive?: boolean
}

const findLink = (
  links: ReminderLink[] | undefined,
  target: ReminderTarget
): ReminderLink | undefined =>
  links?.find((link) => link.kind === target.kind && link.id === target.id)

export function ReminderButton({
  compact,
  ...source
}: Source & { compact?: boolean }): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const { isMac } = usePlatform()
  const links = useReminderLinks()
  const format = useFormat()
  const link = findLink(links.data, source.target)
  const now = useNow({ precision: 'minute' })
  if (!isMac || (!link && source.inactive)) return null
  const elapsed = link && Date.parse(link.at) <= Date.parse(now)
  const review = link && (source.inactive || elapsed || link.sourceDate !== source.sourceDate)
  const label = link
    ? review
      ? 'Review reminder'
      : alertTime(format, link.at)
    : 'Set Apple reminder'
  const Icon = link && !elapsed ? BellRing : Bell
  return (
    <>
      <button
        type="button"
        title={label}
        aria-label={
          compact
            ? `${link ? 'Review Apple reminder' : 'Set Apple reminder'} for ${source.title}`
            : undefined
        }
        onClick={() => setOpen(true)}
        className={cn(
          'inline-flex shrink-0 items-center gap-2 rounded-sm text-sm text-ink-2 hover:text-ink',
          compact
            ? 'size-8 justify-center hover:bg-hover'
            : 'hit-28 text-left hover:underline hover:underline-offset-4',
          compact && !link && 'text-ink-3'
        )}
      >
        <Icon aria-hidden="true" className="size-4 shrink-0" />
        {!compact && label}
      </button>
      {open && <ReminderDialog {...source} close={() => setOpen(false)} />}
    </>
  )
}

interface DialogProps extends Source {
  initialAt?: string
  close: () => void
}

/** This dialog is mounted only by an explicit action, never by loading or restoring data. */
export function ReminderDialog(props: DialogProps): React.JSX.Element {
  const links = useReminderLinks()
  if (!links.data) {
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) props.close()
        }}
      >
        <DialogContent>
          <DialogTitle>Apple Reminders</DialogTitle>
          <DialogDescription>
            {links.isError ? 'Could not read saved reminders.' : 'Checking saved reminders…'}
          </DialogDescription>
          <DialogFooter>
            <Button variant="ghost" onClick={props.close}>
              Close
            </Button>
            {links.isError && <Button onClick={() => void links.refetch()}>Retry</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }
  return <ScheduleForm {...props} link={findLink(links.data, props.target)} />
}

function ScheduleForm({
  target,
  title,
  sourceDate,
  inactive,
  link,
  initialAt,
  close
}: DialogProps & { link?: ReminderLink }): React.JSX.Element {
  const format = useFormat()
  const now = useNow()
  const client = useQueryClient()
  const deadline = target.kind === 'todo' ? undefined : sourceDate
  const canSchedule =
    !inactive &&
    (target.kind === 'todo' || Boolean(deadline && Date.parse(deadline) > Date.parse(now)))
  const options = suggestions(target.kind, sourceDate, now, format.zone)
  const [selected, setSelected] = useState<string | undefined>(
    () => link?.at ?? initialAt ?? options[0]?.at
  )
  const [local, setLocal] = useState(() => (selected ? localMinute(selected, format.zone) : ''))
  const [choice, setChoice] = useState('')
  const lists = useQuery({
    queryKey: queryKeys.reminders.lists(),
    queryFn: () => api('reminders:lists'),
    retry: false,
    gcTime: 0,
    enabled: canSchedule
  })
  const available = lists.data ?? []
  const defaults = available.filter(
    (item) => item.isDefault && item.account.trim().toLowerCase() === 'icloud'
  )
  const preferred = defaults.length === 1 ? defaults[0] : undefined
  const listId = link?.listId ?? (choice || preferred?.id || '')
  const validList = !lists.isError && available.some((item) => item.id === listId)
  const elapsed = link && Date.parse(link.at) <= Date.parse(now)
  const schedule = readSchedule(local, selected, format.zone, now, deadline)
  const save = useMutation({
    mutationFn: async (at: string | null) => {
      if (at) await api('reminders:save', { ...target, at, listId })
      else await api('reminders:cancel', target)
    },
    retry: false,
    onSettled: () => {
      // A successful Apple write can outlive a local edit. Reload the verified
      // link even when the handler asks the user to review a concurrent change.
      void client.invalidateQueries({ queryKey: queryKeys.reminders.links() })
    },
    onSuccess: (_, at) => {
      toastSuccess(
        at ? 'Saved to Apple Reminders on this Mac' : 'Apple reminder turned off',
        at ? alertTime(format, at) : undefined
      )
      close()
    }
  })
  const pending = save.isPending
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close()
      }}
    >
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Apple Reminders</DialogTitle>
          <DialogDescription className="line-clamp-2 [overflow-wrap:anywhere]" title={title}>
            {title}
          </DialogDescription>
        </DialogHeader>
        {link && (
          <p className="text-sm text-ink-2">
            Last set for {alertTime(format, link.at)}.
            {elapsed
              ? ' This alert time has passed.'
              : !canSchedule
                ? ' Closing this item here leaves its Apple reminder active.'
                : link.sourceDate !== sourceDate
                  ? ' The due date has changed. Review the time before updating.'
                  : ''}{' '}
            Turning it off marks the Apple reminder complete.
          </p>
        )}
        {canSchedule && (
          <>
            <div className="flex flex-col gap-1">
              <Label htmlFor="reminder-at">Remind me · {format.zoneName}</Label>
              <Input
                type="datetime-local"
                id="reminder-at"
                value={local}
                max="9999-12-31T23:59"
                className="tabular text-lead"
                disabled={pending}
                onChange={(e) => {
                  setSelected(undefined)
                  setLocal(e.target.value)
                }}
              />
              <div className="flex flex-wrap gap-x-5">
                {options.map((option) => (
                  <button
                    key={option.label}
                    type="button"
                    disabled={pending}
                    aria-pressed={selected === option.at}
                    className="hit-28 text-sm text-ink-3 hover:text-ink aria-pressed:text-ink aria-pressed:underline aria-pressed:underline-offset-4"
                    onClick={() => {
                      setSelected(option.at)
                      setLocal(localMinute(option.at, format.zone))
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              {'error' in schedule ? (
                <p role="alert" className="text-meta text-ink-2">
                  {schedule.error}
                </p>
              ) : (
                <p className="text-meta text-ink-3">
                  {alertTime(format, schedule.at)}
                  {deadline && ` · Due ${alertTime(format, deadline)}`}
                </p>
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <Label htmlFor="reminder-list">Reminders list</Label>
              {lists.isPending ? (
                <p role="status" className="text-sm text-ink-2">
                  Waiting for Apple Reminders…
                </p>
              ) : lists.error || !available.length || (link && !validList) ? (
                <div role="alert" className="text-sm">
                  {lists.error
                    ? describeError(lists.error).message
                    : 'List unavailable. Check Apple Reminders on this Mac.'}
                  <button type="button" className="link ml-2" onClick={() => void lists.refetch()}>
                    Retry
                  </button>
                </div>
              ) : (
                <Select
                  value={listId}
                  onValueChange={setChoice}
                  disabled={pending || Boolean(link)}
                >
                  <SelectTrigger id="reminder-list" className="w-full">
                    <SelectValue placeholder="Choose an iCloud list for iPhone" />
                  </SelectTrigger>
                  <SelectContent className="w-(--radix-select-trigger-width)">
                    {available.map((item) => (
                      <SelectItem key={item.id} value={item.id} className="*:last:min-w-0">
                        <span className="truncate">
                          {item.account} · {item.name}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <p className="mt-1 text-meta text-ink-3">
                Choose an iCloud list for iPhone alerts. Anyone sharing this list can see the title,
                time and link ID. Later edits, completion or deletion here won’t change this alert.
              </p>
            </div>
          </>
        )}
        {save.error && (
          <p role="alert" className="flex gap-2 text-sm text-signal">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {describeError(save.error).message}
          </p>
        )}
        <DialogFooter>
          {link && (
            <Button
              variant="ghost"
              className="mr-auto"
              disabled={pending}
              onClick={() => save.mutate(null)}
            >
              Turn off reminder
            </Button>
          )}
          <Button variant="ghost" onClick={close} disabled={pending}>
            Close
          </Button>
          {canSchedule && (
            <Button
              disabled={pending || !validList || 'error' in schedule}
              onClick={() => {
                if ('at' in schedule) save.mutate(schedule.at)
              }}
            >
              {pending ? 'Saving…' : link ? 'Update reminder' : 'Set reminder'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
