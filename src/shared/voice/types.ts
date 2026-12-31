import { z } from 'zod'
import { isoDateSchema, titleSchema } from '../schemas/common'
import { createMoneyEntryInputSchema } from '../schemas/activity'
import { createTodoInputSchema } from '../schemas/todo'

const minute = z.iso.datetime({ local: true, precision: -1 }).refine((s) => s.length === 16)
const entry = createMoneyEntryInputSchema
  .omit({ kind: true })
  .extend({ type: z.enum(['expense', 'income']) })
const todo = createTodoInputSchema
  .omit({ linkedMilestoneId: true })
  .extend({ type: z.literal('todo') })
  .strict()
const event = z.strictObject({
  type: z.literal('event'),
  title: titleSchema,
  start: minute,
  end: minute
})
const reminder = z.strictObject({ type: z.literal('reminder'), title: titleSchema, at: minute })
const summary = z.strictObject({
  type: z.literal('summary'),
  period: z.enum(['day', 'week', 'month'])
})
const plan = z.strictObject({ type: z.literal('plan'), date: isoDateSchema })
export const writeSchema = z.discriminatedUnion('type', [entry, todo, event, reminder])
const actionSchema = z.discriminatedUnion('type', [writeSchema, summary, plan])
const standalone = (actions: VoiceAction[]): boolean =>
  actions.length === 1 ||
  actions.every((action) => !['reminder', 'summary', 'plan'].includes(action.type))
export const writesSchema = z.array(writeSchema).min(1).max(12).refine(standalone)
export const actionsSchema = z.array(actionSchema).min(1).max(12).refine(standalone)
export type VoiceAction = z.infer<typeof actionSchema>
export type VoiceWrite = z.infer<typeof writeSchema>
export type VoiceLocale = 'zh-CN' | 'en-US'

export interface AssistantStatus {
  connected: boolean
  estimate: number
  budget: number
}
