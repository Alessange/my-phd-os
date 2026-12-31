import { useMemo } from 'react'
import { useCalendarEvents } from '../calendar/api'
import { unifyOccurrences } from '../calendar/lib/conflicts'
import { expandOccurrences } from '../calendar/lib/occurrences'
import { sourceName } from '../calendar/lib/source'
import type { VoiceAction } from '@shared/voice/types'
import { useFormat } from '@renderer/hooks/useFormat'
import { useMoney } from '../money/queries'
import { amount, periodRange, ledger, type Period } from '../money/ledger'
import { DailyBrief } from './DailyBrief'
import { wallTimeToInstant } from '@shared/dates'

function Summary({ period, today }: { period: Period; today: string }): React.JSX.Element {
  const money = useMoney()
  const format = useFormat()
  const range = periodRange(today, period, format.settings.weekStartsOn)
  if (!money.data) return <p>{money.isError ? 'Could not read entries.' : 'Checking…'}</p>
  const codes = [
    ...new Set(
      money.data
        .filter((item) => item.date >= range.start && item.date <= range.end)
        .map((item) => item.currency)
    )
  ]
  return (
    <div className="flex flex-col gap-3">
      <p className="text-meta text-ink-3">
        {period === 'day' ? 'Today' : 'This ' + period} · Money
      </p>
      {!codes.length && <p>No entries in this period.</p>}
      {codes.map((code) => {
        const totals = ledger(money.data, code, range)
        return (
          <dl key={code} className="grid grid-cols-3 gap-3 border-t border-line pt-3 text-sm">
            {(['expenses', 'income', 'net'] as const).map((key) => (
              <div key={key}>
                <dt className="capitalize text-ink-3">{key}</dt>
                <dd className="tabular text-lg break-all">{amount(totals[key], code)}</dd>
              </div>
            ))}
          </dl>
        )
      })}
    </div>
  )
}

function shortened(text: string, limit: number): string {
  const chars = Array.from(text)
  return chars.length <= limit ? text : chars.slice(0, limit - 1).join('') + '…'
}

function EventCheck({
  event
}: {
  event: Extract<VoiceAction, { type: 'event' }>
}): React.JSX.Element | null {
  const { zone, formatTime } = useFormat()
  const start = wallTimeToInstant(event.start, zone)
  const end = wallTimeToInstant(event.end, zone)
  const events = useCalendarEvents({ rangeStart: start, rangeEnd: end }, { enabled: start < end })
  // The native reader drops declined invitations. Expand before filtering so
  // cancelled exceptions still suppress the original occurrence.
  const conflicts = useMemo(
    () =>
      unifyOccurrences(expandOccurrences(events.data ?? [], { start, end }, zone)).filter(
        (item) =>
          !item.allDay &&
          !item.event.free &&
          item.event.status !== 'cancelled' &&
          Date.parse(item.startAt) < Date.parse(item.endAt)
      ),
    [events.data, start, end, zone]
  )
  if (start >= end)
    return (
      <p role="alert" className="text-meta text-signal">
        Choose an end time after the start.
      </p>
    )
  const first = conflicts[0]
  const waiting = events.isPending || events.externalPending
  const incomplete = events.isError || events.externalError || events.externalMissing > 0
  if (!first && !waiting && !incomplete) return null
  return (
    <div className="mt-1 text-meta" aria-live="polite">
      {first && (
        <p
          role="alert"
          className="text-signal [overflow-wrap:anywhere]"
          title={first.event.title + ' · ' + sourceName(first.event)}
        >
          Overlaps {shortened(first.event.title, 50)} · {shortened(sourceName(first.event), 32)} ·{' '}
          {formatTime(first.startAt)} – {formatTime(first.endAt)}
          {conflicts.length > 1 ? ' and ' + (conflicts.length - 1) + ' more' : ''}
        </p>
      )}
      {incomplete ? (
        <p role="alert" className="text-signal">
          Some calendars could not be checked.
        </p>
      ) : (
        waiting && <p className="text-ink-3">Checking for conflicts…</p>
      )}
    </div>
  )
}

function Row({
  action: a,
  previous
}: {
  action: VoiceAction
  previous: VoiceAction[]
}): React.JSX.Element | null {
  const format = useFormat()
  const timed = (value: string): string =>
    format.formatDateTimeWithZone(wallTimeToInstant(value, format.zone))
  // A second proposed meeting is not in the calendar query until this batch is saved.
  const overlap =
    a.type === 'event'
      ? previous.find(
          (other) => other.type === 'event' && other.start < a.end && other.end > a.start
        )
      : undefined
  let title: string
  let meta: string
  let value: string | undefined
  switch (a.type) {
    case 'expense':
    case 'income':
      title = a.note || (a.type === 'expense' ? 'Expense' : 'Income')
      meta = (a.type === 'expense' ? 'Expense' : 'Income') + ' · ' + format.formatDate(a.date)
      value = amount(BigInt(a.amountCents) * (a.type === 'expense' ? -1n : 1n), a.currency, true)
      break
    case 'todo':
      title = a.title
      meta = 'To-do' + (a.dueDate ? ' · ' + format.formatDate(a.dueDate) : '')
      break
    case 'event':
      title = a.title
      meta = 'Local calendar only · ' + timed(a.start) + ' – ' + timed(a.end)
      break
    case 'reminder':
      title = a.title
      meta = 'To-do · ' + timed(a.at) + ' · Confirm in Apple Reminders next'
      break
    default:
      return null
  }
  return (
    <div className="flex items-center justify-between gap-4 border-t border-line py-3">
      <div className="min-w-0">
        <p className="[overflow-wrap:anywhere]">{title}</p>
        <p className="text-meta text-ink-3">{meta}</p>
        {overlap?.type === 'event' && (
          <p role="alert" className="text-meta text-signal [overflow-wrap:anywhere]">
            Overlaps {shortened(overlap.title, 50)} in this command.
          </p>
        )}
        {a.type === 'event' && <EventCheck event={a} />}
      </div>
      {value && <span className="tabular text-lg break-all">{value}</span>}
    </div>
  )
}

export function Preview({
  actions,
  today,
  close
}: {
  actions: VoiceAction[]
  today: string
  close: () => void
}): React.JSX.Element {
  const first = actions[0]
  if (first.type === 'summary') return <Summary period={first.period} today={today} />
  if (first.type === 'plan') return <DailyBrief date={first.date} close={close} />
  return (
    <div>
      {actions.map((a, i) => (
        <Row key={i} action={a} previous={actions.slice(0, i)} />
      ))}
    </div>
  )
}
