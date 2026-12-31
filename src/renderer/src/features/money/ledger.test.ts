import { describe, expect, it } from 'vitest'
import type { MoneyEntry } from '@shared/types/activity'
import { amount, ledger, parseCents, periodRange } from './ledger'

describe('money amounts', () => {
  it('converts decimal digits directly into safe, positive cents', () => {
    expect(parseCents('19.99')).toBe(1999)
    expect(parseCents(' 0,29 ')).toBe(29)
    expect(parseCents('.5')).toBe(50)
    expect(parseCents('90071992547409.91')).toBe(Number.MAX_SAFE_INTEGER)
    for (const invalid of ['', '.', '0', '-1', '0.009', '4e2', '1,234', '90071992547409.92']) {
      expect(parseCents(invalid)).toBeUndefined()
    }
  })

  it('keeps currencies and dates separate, including totals larger than a safe integer', () => {
    const row: MoneyEntry = {
      id: '1',
      date: '2028-01-02',
      kind: 'expense',
      currency: 'CAD',
      amountCents: Number.MAX_SAFE_INTEGER,
      note: '',
      createdAt: '2028-01-02T09:00:00Z'
    }
    const results = ledger(
      [
        row,
        { ...row, id: '2', date: '2028-01-04', amountCents: 2 },
        { ...row, id: '3', kind: 'income', amountCents: 1 },
        { ...row, id: '4', currency: 'USD' },
        { ...row, id: '5', date: '2028-01-01' }
      ],
      'CAD',
      { start: '2028-01-02', end: '2028-01-04' }
    )
    expect(results.income).toBe(1n)
    expect(results.expenses).toBe(9007199254740993n)
    expect(amount(results.net, 'CAD')).toBe('−CA$90,071,992,547,409.92')
    expect([...results.days.keys()]).toEqual(['2028-01-04', '2028-01-02'])
  })
})

describe('money calendar periods', () => {
  it('respects the week start across New Year and leap-day month boundaries', () => {
    expect(periodRange('2028-01-02', 'week', 1)).toMatchObject({
      start: '2027-12-27',
      end: '2028-01-02'
    })
    expect(periodRange('2028-01-02', 'week', 0)).toMatchObject({
      start: '2028-01-02',
      end: '2028-01-08'
    })
    expect(periodRange('2028-02-15', 'month', 1)).toMatchObject({
      start: '2028-02-01',
      end: '2028-02-29',
      previous: '2028-01-31',
      next: '2028-03-01'
    })
  })
})
