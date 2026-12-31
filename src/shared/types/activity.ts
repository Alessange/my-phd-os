import type { IsoDate, IsoInstant } from './common'

export const MONEY_CURRENCIES = ['USD', 'CAD', 'EUR', 'GBP', 'CNY'] as const

export interface MoneyEntry {
  id: string
  kind: 'income' | 'expense'
  /** Always a positive integer, with direction determined by kind. */
  amountCents: number
  currency: string
  date: IsoDate
  note: string
  createdAt: IsoInstant
}

export interface FocusSession {
  id: string
  todoId?: string
  /** Snapshot at start, retained even if the task is renamed or deleted. */
  title: string
  startedAt: IsoInstant
  endedAt?: IsoInstant
}
