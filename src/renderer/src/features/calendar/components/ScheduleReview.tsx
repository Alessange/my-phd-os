import { useState } from 'react'
import { ChevronRight, Mail, CalendarClock, AlertCircle } from 'lucide-react'
import { useFormat } from '@renderer/hooks/useFormat'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@renderer/components/ui/dialog'
import type { Occurrence } from '../lib/occurrences'
import type { findConflicts } from '../lib/conflicts'
import { sourceName, sourceHue } from '../lib/source'
import { cn } from '@renderer/lib/utils'

function Meeting({ o, open }: { o: Occurrence; open: (o: Occurrence) => void }): React.JSX.Element {
  const format = useFormat()
  const source = sourceName(o.event)
  return (
    <button
      type="button"
      className="group flex w-full items-center gap-3 rounded-sm py-2.5 text-left hover:bg-hover"
      onClick={() => open(o)}
    >
      <span
        aria-hidden="true"
        className={
          'ml-1 w-[3px] shrink-0 self-stretch rounded-full calendar-tone-' + sourceHue(source)
        }
        style={{ background: 'var(--source-hue)' }}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm text-ink-2 [overflow-wrap:anywhere]">
          {source}
          {o.event.appleInvite === 'pending' ? ' · Awaiting reply' : ''}
        </span>
        <span className="text-[17px] text-ink [overflow-wrap:anywhere] group-hover:underline">
          {o.event.title}
        </span>
      </span>
      <span className="tabular text-sm">
        {o.allDay ? 'All day' : format.formatTime(o.startAt) + ' – ' + format.formatTime(o.endAt)}
      </span>
      <ChevronRight aria-hidden="true" className="mr-1 size-4 text-ink-3" />
    </button>
  )
}

export function ScheduleReview({
  conflicts,
  invites,
  open,
  labels,
  selected,
  select,
  connected
}: {
  conflicts: ReturnType<typeof findConflicts>
  invites: Occurrence[]
  open: (o: Occurrence) => void
  labels: string[]
  selected?: string
  select: (label?: string) => void
  connected: boolean
}): React.JSX.Element | null {
  const [view, setView] = useState<'conflicts' | 'invites'>()
  const format = useFormat()
  if (!connected && !conflicts.length && !invites.length) return null
  const choose = (o: Occurrence): void => {
    setView(undefined)
    open(o)
  }
  const day = (o: Occurrence): string =>
    format.formatWeekday(o.startAt) + ' · ' + format.formatDate(o.startAt)
  return (
    <>
      <div className="mb-2 flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
        <div className="flex min-w-0 flex-1 items-center gap-4 overflow-x-auto pb-1">
          {!labels.length ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 text-ink-3">
              <CalendarClock className="size-4" aria-hidden="true" />
              {connected ? 'Apple Calendar' : 'All calendars'}
            </span>
          ) : (
            <>
              <button
                type="button"
                className={cn(
                  'shrink-0 hover:underline',
                  selected ? 'text-ink-3' : 'text-ink underline decoration-1 underline-offset-4'
                )}
                onClick={() => select()}
                aria-pressed={!selected}
              >
                All
              </button>
              {labels.map((label) => (
                <button
                  type="button"
                  key={label}
                  className={cn(
                    'inline-flex max-w-44 shrink-0 items-center gap-1.5 hover:underline',
                    selected === label
                      ? 'text-ink underline decoration-1 underline-offset-4'
                      : 'text-ink-2'
                  )}
                  title={label}
                  onClick={() => select(selected === label ? undefined : label)}
                  aria-pressed={selected === label}
                >
                  <span
                    aria-hidden="true"
                    className={'size-2 shrink-0 rounded-full calendar-tone-' + sourceHue(label)}
                    style={{ background: 'var(--source-hue)' }}
                  />
                  <span className="truncate">{label}</span>
                </button>
              ))}
            </>
          )}
        </div>
        <div className="flex items-center gap-4 pb-1">
          {!!invites.length && (
            <button
              type="button"
              className="inline-flex items-center gap-1.5 text-ink-2 hover:underline"
              onClick={() => setView('invites')}
            >
              <Mail aria-hidden="true" className="size-4" />
              {invites.length} {invites.length === 1 ? 'invite' : 'invites'}
            </button>
          )}
          {!!conflicts.length && (
            <button
              type="button"
              className="inline-flex items-center gap-1.5 text-signal hover:underline"
              onClick={() => setView('conflicts')}
            >
              <AlertCircle aria-hidden="true" className="size-4" />
              {conflicts.length} {conflicts.length === 1 ? 'conflict' : 'conflicts'}
            </button>
          )}
        </div>
      </div>
      {view && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) setView(undefined)
          }}
        >
          <DialogContent size="xl">
            <div className="flex flex-col gap-1">
              <DialogTitle>
                {view === 'conflicts' ? 'Schedule conflicts' : 'Invitations'}
              </DialogTitle>
              <DialogDescription>
                {view === 'conflicts'
                  ? 'Overlapping busy time across all calendars in this view.'
                  : 'Awaiting your reply in Apple Calendar. Includes the next 14 days and the visible dates.'}
              </DialogDescription>
            </div>
            {view === 'conflicts'
              ? conflicts.map(({ items, start, end }) => {
                  const minutes = Math.ceil((Date.parse(end) - Date.parse(start)) / 60000)
                  return (
                    <section key={start} className="border-t border-line pt-4">
                      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="text-lg">
                          {format.formatWeekday(start)} · {format.formatDate(start)}
                        </h3>
                        <span className="tabular text-sm text-signal">
                          {format.formatTime(start)} – {format.formatTime(end)} · {minutes} min
                          overlap
                        </span>
                      </div>
                      {items.map((o) => (
                        <Meeting key={o.key} o={o} open={choose} />
                      ))}
                    </section>
                  )
                })
              : invites.map((o) => (
                  <section key={o.key} className="border-t border-line pt-3">
                    <h3 className="text-lg">{day(o)}</h3>
                    <Meeting o={o} open={choose} />
                  </section>
                ))}
            <DialogFooter>
              <Button onClick={() => setView(undefined)}>Done</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
