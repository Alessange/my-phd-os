import { useMemo } from 'react'
import { CircleAlert } from 'lucide-react'
import { diffDays, instantToWallTime } from '@shared/dates'
import { useFormat } from '@renderer/hooks/useFormat'
import { useCalendarEvents } from '../api'
import { checkAvailability, dayWindow } from '../lib/availability'
import { expandOccurrences } from '../lib/occurrences'
import { sourceName } from '../lib/source'

interface Props {
  startAt: string
  endAt: string
  timezone: string
  editingId?: string
  repeating: boolean
  move: (times: { startTime: string; endTime: string }) => void
}

export function AvailabilityNote({
  startAt,
  endAt,
  timezone,
  editingId,
  repeating,
  move
}: Props): React.JSX.Element | null {
  const format = useFormat()
  const first = instantToWallTime(startAt, timezone).date
  const last = instantToWallTime(endAt, timezone).date
  const range = useMemo(() => dayWindow(first, last, timezone), [first, last, timezone])
  const enabled = diffDays(first, last) <= 366
  const events = useCalendarEvents({ rangeStart: range.start, rangeEnd: range.end }, { enabled })
  const occurrences = useMemo(
    () => (enabled ? expandOccurrences(events.data ?? [], range, timezone) : []),
    [enabled, events.data, range, timezone]
  )
  if (!enabled)
    return (
      <p className="text-meta text-ink-2">
        Conflict check unavailable for events over a year long.
      </p>
    )
  if (events.isPending || events.externalPending)
    return (
      <p role="status" className="text-meta text-ink-3">
        Checking calendars…
      </p>
    )
  const incomplete = events.isError || events.externalError || events.externalMissing
  const { clashes, suggestion } = checkAvailability(
    occurrences,
    { startAt, endAt },
    timezone,
    editingId
  )
  if (!clashes.length && !incomplete)
    return repeating ? (
      <p className="py-1 text-meta text-ink-2">Only the first date is checked for conflicts.</p>
    ) : null
  return (
    <div role="status" className="my-1 flex flex-col gap-1 rounded-sm bg-hover px-3 py-2.5 text-sm">
      {clashes.length > 0 && (
        <>
          <p className="flex items-center gap-1.5 text-signal">
            <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />
            {repeating ? 'First date · ' : ''}
            {clashes.length === 1 ? 'Schedule conflict' : clashes.length + ' schedule conflicts'}
          </p>
          {clashes.slice(0, 2).map((o) => (
            <div key={o.key} className="flex items-baseline justify-between gap-2">
              <span className="truncate" title={o.event.title + ' · ' + sourceName(o.event)}>
                {o.event.title} <span className="text-ink-2">· {sourceName(o.event)}</span>
              </span>
              {first === last && (
                <span className="tabular shrink-0 text-meta text-ink-2">
                  {format.formatTime(o.startAt, timezone)} – {format.formatTime(o.endAt, timezone)}
                </span>
              )}
            </div>
          ))}
          {clashes.length > 2 && <p className="text-ink-2">+ {clashes.length - 2} more</p>}
          {suggestion && !incomplete && !repeating && (
            <button
              type="button"
              className="mt-1 self-start text-left text-ink underline underline-offset-4"
              onClick={() =>
                move({
                  startTime: instantToWallTime(suggestion.startAt, timezone).time,
                  endTime: instantToWallTime(suggestion.endAt, timezone).time
                })
              }
            >
              Use next opening · {format.formatTime(suggestion.startAt, timezone)} –{' '}
              {format.formatTime(suggestion.endAt, timezone)}{' '}
              {format.formatZoneLabel(suggestion.startAt, timezone)}
            </button>
          )}
        </>
      )}
      {!!incomplete && <p className="text-ink-2">Some calendars could not be checked.</p>}
    </div>
  )
}
