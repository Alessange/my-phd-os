import type { Todo } from '@shared/types/todo'
import type { OkResponse } from '@shared/types/common'
import {
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient
} from '@tanstack/react-query'
import type { CreateTodoInput, UpdateTodoInput } from '@shared/schemas/todo'
import { api } from '@renderer/lib/api'
import { queryKeys } from '@renderer/lib/queryKeys'
import { toastError } from '@renderer/lib/toast'

export const useTodos = (): UseQueryResult<Todo[], unknown> =>
  useQuery({ queryKey: queryKeys.todos.list(), queryFn: () => api('todos:list') })

const useTodoMutation = <T, R>(
  mutationFn: (input: T) => Promise<R>
): UseMutationResult<R, unknown, T> => {
  const client = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.todos.all }),
    onError: (error: unknown) => toastError(error)
  })
}

export const useCreateTodo = (): UseMutationResult<Todo, unknown, CreateTodoInput> =>
  useTodoMutation((input: CreateTodoInput) => api('todos:create', input))

export const useUpdateTodo = (): UseMutationResult<Todo, unknown, UpdateTodoInput> =>
  useTodoMutation((input: UpdateTodoInput) => api('todos:update', input))

export const useDeleteTodo = (): UseMutationResult<OkResponse, unknown, string> =>
  useTodoMutation((id: string) => api('todos:delete', { id }))
