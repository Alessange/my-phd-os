import { z } from 'zod'
import { MONEY_CURRENCIES } from '../types/activity'
import { idSchema, isoDateSchema } from './common'

export const createMoneyEntryInputSchema = z.strictObject({
  kind: z.enum(['income', 'expense']),
  amountCents: z.int().positive(),
  currency: z
    .string()
    .refine((code) => MONEY_CURRENCIES.some((c) => c === code), 'Unsupported currency'),
  date: isoDateSchema,
  note: z.string().trim().max(200)
})

export type CreateMoneyEntryInput = z.infer<typeof createMoneyEntryInputSchema>

export const startFocusInputSchema = z.strictObject({ todoId: idSchema })
