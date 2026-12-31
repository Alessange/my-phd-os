import { z } from 'zod'
import { idSchema, isoDateSchema, titleSchema } from './common'

export const createTodoInputSchema = z.object({
  title: titleSchema,
  dueDate: isoDateSchema.optional(),
  linkedMilestoneId: idSchema.optional(),
  incomeRelated: z.boolean().optional()
})

/** An omitted field is preserved. A null value clears a date or milestone link. */
export const updateTodoInputSchema = z
  .object({
    id: idSchema,
    title: titleSchema.optional(),
    dueDate: isoDateSchema.nullable().optional(),
    linkedMilestoneId: idSchema.nullable().optional(),
    incomeRelated: z.boolean().optional(),
    completed: z.boolean().optional()
  })
  .refine(
    (input) =>
      input.title !== undefined ||
      input.dueDate !== undefined ||
      input.linkedMilestoneId !== undefined ||
      input.incomeRelated !== undefined ||
      input.completed !== undefined,
    'Provide at least one change'
  )

export type CreateTodoInput = z.infer<typeof createTodoInputSchema>
export type UpdateTodoInput = z.infer<typeof updateTodoInputSchema>
