import { ChevronLeft, ChevronRight, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { isAllDayDate, todayInZone } from '@shared/dates'
import type { MoneyEntry } from '@shared/types/activity'
import { useNavigation, navigate } from '@renderer/app/navigation'
import { useRegisterQuickCreate } from '@renderer/app/quickCreate'
import { EmptyState } from '@renderer/components/common/EmptyState'
import { ErrorState } from '@renderer/components/common/ErrorState'
import { LoadingState } from '@renderer/components/common/LoadingState'
import { Page } from '@renderer/components/common/Page'
import { PageHeader } from '@renderer/components/common/PageHeader'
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
import { Progress } from '@renderer/components/ui/progress'
import { SegmentedControl } from '@renderer/components/ui/segmented-control'
import { CurrencySelect, EntryForm } from '@renderer/features/money/EntryForm'
import { IncomeGoalDialog } from '@renderer/features/money/IncomeGoalDialog'
import {
  amount,
  incomeProgress,
  latestCurrency,
  ledger,
  periodRange,
  type Period
} from '@renderer/features/money/ledger'
import { useMoney, useDeleteEntry } from '@renderer/features/money/queries'
import { useFormat } from '@renderer/hooks/useFormat'
import { useNow } from '@renderer/hooks/useNow'
import { useSettings } from '@renderer/hooks/useSettings'

const addEntry = (): void =>
  navigate('money', { ...useNavigation.getState().params, create: 'true' })

export default function MoneyPage(): React.JSX.Element {
  useRegisterQuickCreate('money', addEntry)
  const { date, create, period } = useNavigation((state) => state.params)
  const entries = useMoney()
  if (!entries.data)
    return (
      <Page>
        <PageHeader title="Money" />
        {entries.isError ? (
          <ErrorState error={entries.error} onRetry={() => void entries.refetch()} />
        ) : (
          <LoadingState label="Loading entries…" />
        )}
      </Page>
    )
  const day = isAllDayDate(date) ? date : undefined
  const initialPeriod = period === 'month' ? 'month' : day && period !== 'week' ? 'day' : 'week'
  return (
    <MoneyView
      key={initialPeriod + day}
      initialPeriod={initialPeriod}
      entries={entries.data}
      day={day}
      creating={create === 'true'}
    />
  )
}

function MoneyView({
  entries,
  day,
  initialPeriod,
  creating
}: {
  entries: MoneyEntry[]
  day?: string
  initialPeriod: Period
  creating: boolean
}): React.JSX.Element {
  const format = useFormat()
  const today = todayInZone(format.zone, useNow())
  const [anchor, setAnchor] = useState(day)
  const [period, setPeriod] = useState<Period>(initialPeriod)
  const [currency, setCurrency] = useState(() => latestCurrency(entries))
  const [removing, setRemoving] = useState<MoneyEntry>()
  const remove = useDeleteEntry()
  const range = periodRange(anchor ?? today, period, format.settings.weekStartsOn)
  const { start, end } = range
  // Keep backdated entries in the period the user is reviewing.
  const entryDate = start <= today && today <= end ? today : (anchor ?? start)
  const { income, expenses, net, days } = useMemo(
    () => ledger(entries, currency, { start, end }),
    [entries, currency, start, end]
  )
  const summaries = [
    ['Income', income],
    ['Expenses', expenses],
    ['Net', net]
  ] as const
  const current = period === 'day' ? 'Today' : 'This ' + period
  const close = (entry?: MoneyEntry): void => {
    if (entry) {
      setCurrency(entry.currency)
      setAnchor(entry.date === today ? undefined : entry.date)
    }
    navigate('money', day ? { date: day, period: initialPeriod } : {})
  }
  return (
    <Page className="gap-9">
      <PageHeader
        title="Money"
        actions={
          <>
            <CurrencySelect bare value={currency} onChange={setCurrency} />
            <SegmentedControl
              aria-label="Period"
              value={period}
              onValueChange={setPeriod}
              options={[
                { value: 'day', label: 'Day' },
                { value: 'week', label: 'Week' },
                { value: 'month', label: 'Month' }
              ]}
            />
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="tabular text-lead text-ink-2" aria-live="polite">
            {range.label ?? format.formatDateRange(start, end, { endExclusive: false })}
          </span>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label={'Previous ' + period}
              disabled={!range.previous}
              onClick={() => setAnchor(range.previous)}
            >
              <ChevronLeft />
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setAnchor(undefined)}>
              {current}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={'Next ' + period}
              disabled={!range.next}
              onClick={() => setAnchor(range.next)}
            >
              <ChevronRight />
            </Button>
          </div>
        </div>
      </PageHeader>
      <div className="border-y border-line py-6">
        <dl aria-label={currency + ' totals'} className="flex flex-wrap gap-x-16 gap-y-4">
          {summaries.map(([name, total]) => (
            <div className="min-w-0 flex-1 basis-36" key={name}>
              <dt className="text-sm text-ink-3">{name}</dt>
              <dd className="tabular mt-1 text-title break-words text-ink">
                {amount(total, currency)}
              </dd>
            </div>
          ))}
        </dl>
        <IncomeGoal entries={entries} today={today} currency={currency} />
      </div>
      {days.size === 0 && (
        <EmptyState
          title={'No ' + currency + ' entries for this ' + period + '.'}
          description="Each currency has its own totals. Switch currencies above or add an entry."
          actions={[{ label: 'Add entry', onClick: addEntry }]}
          className="py-2"
        />
      )}
      {Array.from(days, ([date, items]) => (
        <section key={date} aria-label={format.formatDate(date)}>
          <h2 className="mb-2 text-lead">
            {format.formatWeekday(date)} · {format.formatDate(date)}
          </h2>
          <ul className="divide-y divide-line">
            {items.map((entry) => {
              const label = entry.kind === 'income' ? 'Income' : 'Expense'
              const value = amount(
                BigInt(entry.amountCents) * (entry.kind === 'income' ? 1n : -1n),
                currency,
                true
              )
              return (
                <li key={entry.id} className="group flex items-center gap-4 py-2">
                  <span className="min-w-0 flex-1 break-words text-body">
                    {entry.note || label}
                  </span>
                  <span className="text-sm text-ink-3">{entry.note && label}</span>
                  <span className="tabular min-w-28 text-right text-lead">{value}</span>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="text-ink-3 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:text-signal"
                    aria-label={'Delete ' + (entry.note || label) + ' ' + value}
                    onClick={() => setRemoving(entry)}
                  >
                    <Trash2 />
                  </Button>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
      {creating && <EntryForm today={entryDate} initialCurrency={currency} close={close} />}
      {removing && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open && !remove.isPending) setRemoving(undefined)
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete this {removing.kind}?</AlertDialogTitle>
              <AlertDialogDescription className="break-words">
                {amount(BigInt(removing.amountCents), currency)} on{' '}
                {format.formatDate(removing.date)}
                {removing.note && ' · ' + removing.note}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={remove.isPending}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={remove.isPending}
                onClick={(event) => {
                  event.preventDefault()
                  remove.mutate(removing.id, { onSuccess: () => setRemoving(undefined) })
                }}
              >
                Delete entry
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </Page>
  )
}

function IncomeGoal({
  entries,
  today,
  currency
}: {
  entries: MoneyEntry[]
  today: string
  currency: string
}): React.JSX.Element {
  const { settings, isLoaded } = useSettings()
  const [editing, setEditing] = useState(false)
  const goal = settings.incomeGoal
  const progress = useMemo(() => incomeProgress(entries, goal, today), [entries, goal, today])
  const amounts =
    goal && progress
      ? amount(progress.income, goal.currency) +
        ' of ' +
        amount(BigInt(goal.amountCents), goal.currency)
      : ''
  return (
    <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ink-2">
      {goal && progress && (
        <>
          <span>Income goal · This month</span>
          <Progress
            className="min-w-24 flex-1"
            aria-label="Monthly income goal"
            aria-valuetext={amounts}
            value={Math.min(100, Number((progress.income * 100n) / BigInt(goal.amountCents)))}
          />
          <span className="tabular break-words text-ink">
            {amounts}
            {progress.remaining === 0n && ' · Goal reached'}
          </span>
        </>
      )}
      <Button variant="link" disabled={!isLoaded} onClick={() => setEditing(true)}>
        {goal ? 'Edit goal' : 'Set monthly income goal'}
      </Button>
      {editing && <IncomeGoalDialog initialCurrency={currency} close={() => setEditing(false)} />}
    </div>
  )
}
