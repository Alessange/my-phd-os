import { DateTime } from 'luxon'
import { startOfWeek } from '@shared/dates'
import type { MoneyEntry } from '@shared/types/activity'
import type { AppSettings } from '@shared/types/settings'

export type Period = 'day' | 'week' | 'month'

/** Parse digits as cents directly. Multiplying a floating-point amount can lose a cent. */
export function parseCents(input: string): number | undefined {
  const match = /^(\d*)(?:[.,](\d{0,2}))?$/.exec(input.trim())
  if (!match) return undefined
  const cents = Number(match[1] + (match[2] ?? '').padEnd(2, '0'))
  return Number.isSafeInteger(cents) && cents > 0 ? cents : undefined
}

const symbols: Record<string, string> = { USD: '$', CAD: 'CA$', EUR: '€', GBP: '£', CNY: '¥' }

export function amount(cents: bigint, currency: string, signed = false): string {
  const sign = cents < 0n ? '−' : signed && cents > 0n ? '+' : ''
  const absolute = cents < 0n ? -cents : cents
  const whole = (absolute / 100n).toLocaleString('en-US')
  return sign + symbols[currency] + whole + '.' + String(absolute % 100n).padStart(2, '0')
}

export function latestCurrency(entries: MoneyEntry[]): string {
  return (
    entries.reduce<MoneyEntry | undefined>(
      (last, item) => (!last || item.createdAt > last.createdAt ? item : last),
      undefined
    )?.currency ?? 'USD'
  )
}

/** Count only gross income recorded so far this calendar month in the goal currency. */
export function incomeProgress(
  entries: MoneyEntry[],
  goal: AppSettings['incomeGoal'],
  today: string
): { income: bigint; remaining: bigint } | undefined {
  if (!goal) return undefined
  const start = today.slice(0, 8) + '01'
  let income = 0n
  for (const entry of entries) {
    if (
      entry.kind === 'income' &&
      entry.currency === goal.currency &&
      entry.date >= start &&
      entry.date <= today
    ) {
      income += BigInt(entry.amountCents)
    }
  }
  const target = BigInt(goal.amountCents)
  return { income, remaining: income < target ? target - income : 0n }
}

interface Range {
  start: string
  end: string
  previous?: string
  next?: string
  label?: string
}

export function periodRange(anchor: string, period: Period, weekStartsOn: 0 | 1): Range {
  const date = DateTime.fromISO(anchor, { zone: 'utc' })
  const start =
    period === 'month'
      ? date.startOf('month')
      : period === 'week'
        ? DateTime.fromISO(startOfWeek(anchor, weekStartsOn), { zone: 'utc' })
        : date
  const end =
    period === 'month' ? date.endOf('month') : period === 'week' ? start.plus({ days: 6 }) : date
  const previous = start.minus({ days: 1 })
  const next = end.plus({ days: 1 })
  return {
    start: start.toISODate()!,
    end: end.year > 9999 ? '9999-12-31' : end.toISODate()!,
    previous: previous.year < 1 ? undefined : previous.toISODate()!,
    next: next.year > 9999 ? undefined : next.toISODate()!,
    label: period === 'month' ? start.setLocale('en').toFormat('LLLL yyyy') : undefined
  }
}

export function ledger(
  entries: MoneyEntry[],
  currency: string,
  range: Pick<Range, 'start' | 'end'>
): {
  income: bigint
  expenses: bigint
  net: bigint
  days: Map<string, MoneyEntry[]>
} {
  const items = entries
    .filter((e) => e.currency === currency && e.date >= range.start && e.date <= range.end)
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
  // The sum of individually safe amounts may exceed Number.MAX_SAFE_INTEGER.
  let income = 0n
  let expenses = 0n
  const days = new Map<string, MoneyEntry[]>()
  for (const item of items) {
    if (item.kind === 'income') income += BigInt(item.amountCents)
    else expenses += BigInt(item.amountCents)
    const group = days.get(item.date)
    if (group) group.push(item)
    else days.set(item.date, [item])
  }
  return { income, expenses, net: income - expenses, days }
}
