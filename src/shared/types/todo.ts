import type { IsoDate, IsoInstant } from './common'

export interface Todo {
  id: string
  title: string
  /** A floating calendar day. Changing the display timezone never moves the due date. */
  dueDate?: IsoDate
  linkedMilestoneId?: string
  /** Only set when the user explicitly marks this task as supporting an income goal. */
  incomeRelated?: boolean
  completedAt?: IsoInstant
  createdAt: IsoInstant
  updatedAt: IsoInstant
}
