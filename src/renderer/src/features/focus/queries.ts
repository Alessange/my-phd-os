import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult
} from '@tanstack/react-query'
import type { FocusSession } from '@shared/types/activity'
import { api } from '@renderer/lib/api'
import { queryKeys } from '@renderer/lib/queryKeys'
import { toastError } from '@renderer/lib/toast'

export const useSessions = (): UseQueryResult<FocusSession[], unknown> =>
  useQuery({
    queryKey: queryKeys.focus.list(),
    queryFn: () => api('focus:list')
  })

type Action = { start: string } | { stop: string } | { remove: string }

export const useSessionAction = (): UseMutationResult<void, unknown, Action> => {
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (action: Action) => {
      if ('start' in action) await api('focus:start', { todoId: action.start })
      else if ('stop' in action) await api('focus:stop', { id: action.stop })
      else await api('focus:delete', { id: action.remove })
    },
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.focus.all }),
    onError: (error: unknown) => toastError(error)
  })
}
