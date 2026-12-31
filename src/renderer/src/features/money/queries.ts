import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult
} from '@tanstack/react-query'
import type { RequestInputOf } from '@shared/ipc/contract'
import type { MoneyEntry } from '@shared/types/activity'
import type { OkResponse } from '@shared/types/common'
import { api } from '@renderer/lib/api'
import { queryKeys } from '@renderer/lib/queryKeys'
import { toastError } from '@renderer/lib/toast'

export const useMoney = (enabled = true): UseQueryResult<MoneyEntry[], unknown> =>
  useQuery({ enabled, queryKey: queryKeys.money.list(), queryFn: () => api('money:list') })

function useMoneyMutation<T, R>(
  mutationFn: (input: T) => Promise<R>
): UseMutationResult<R, unknown, T> {
  const client = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.money.all }),
    onError: (error: unknown) => toastError(error)
  })
}

export const useCreateEntry = (): UseMutationResult<
  MoneyEntry,
  unknown,
  RequestInputOf<'money:create'>
> => useMoneyMutation((input: RequestInputOf<'money:create'>) => api('money:create', input))

export const useDeleteEntry = (): UseMutationResult<OkResponse, unknown, string> =>
  useMoneyMutation((id: string) => api('money:delete', { id }))
