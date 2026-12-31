import { z } from 'zod'
import { emptyRequestSchema } from '../../schemas/common'
import type { OkResponse } from '../../types/common'
import type { Todo } from '../../types/todo'
import { writesSchema, type AssistantStatus, type VoiceAction } from '../../voice/types'
import { defineChannel } from '../defineChannel'

const capture = z.strictObject({ locale: z.enum(['zh-CN', 'en-US']) })
const key = z.strictObject({
  key: z
    .string()
    .trim()
    .regex(/^sk-[a-zA-Z0-9_-]{8,240}$/)
    .nullable()
})
const interpret = z.strictObject({
  text: z.string().trim().min(1).max(1200),
  currency: z.enum(['USD', 'CAD', 'GBP', 'EUR', 'CNY'])
})
export const voiceChannels = {
  'voice:listen': defineChannel<typeof capture, string>('voice:listen', capture),
  'voice:stop': defineChannel<typeof emptyRequestSchema, OkResponse>(
    'voice:stop',
    emptyRequestSchema
  ),
  'voice:cancel': defineChannel<typeof emptyRequestSchema, OkResponse>(
    'voice:cancel',
    emptyRequestSchema
  ),
  'voice:status': defineChannel<typeof emptyRequestSchema, AssistantStatus>(
    'voice:status',
    emptyRequestSchema
  ),
  'voice:key': defineChannel<typeof key, AssistantStatus>('voice:key', key),
  'voice:interpret': defineChannel<typeof interpret, VoiceAction[]>('voice:interpret', interpret),
  'voice:commit': defineChannel<typeof writesSchema, { reminderTodo?: Todo }>(
    'voice:commit',
    writesSchema
  )
}
