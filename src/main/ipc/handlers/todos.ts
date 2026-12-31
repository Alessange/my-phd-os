import * as todos from '../../database/repositories/todos'
import type { Handlers } from '../registry'
import { OK } from './shared'

export const todoHandlers = {
  'todos:list': (_, ctx) => todos.listTodos(ctx.db),
  'todos:create': (input, ctx) => todos.createTodo(ctx.db, input),
  'todos:update': (input, ctx) => todos.updateTodo(ctx.db, input),
  'todos:delete': ({ id }, ctx) => {
    todos.deleteTodo(ctx.db, id)
    return OK
  }
} satisfies Partial<Handlers>
