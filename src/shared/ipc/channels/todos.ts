import { emptyRequestSchema, idRequestSchema } from '../../schemas/common'
import { createTodoInputSchema, updateTodoInputSchema } from '../../schemas/todo'
import type { OkResponse } from '../../types/common'
import type { Todo } from '../../types/todo'
import { defineChannel } from '../defineChannel'

export const todoChannels = {
  'todos:list': defineChannel<typeof emptyRequestSchema, Todo[]>('todos:list', emptyRequestSchema),
  'todos:create': defineChannel<typeof createTodoInputSchema, Todo>(
    'todos:create',
    createTodoInputSchema
  ),
  'todos:update': defineChannel<typeof updateTodoInputSchema, Todo>(
    'todos:update',
    updateTodoInputSchema
  ),
  'todos:delete': defineChannel<typeof idRequestSchema, OkResponse>('todos:delete', idRequestSchema)
}
