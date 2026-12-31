import type { ReminderLink } from '@shared/ipc/channels/reminders'
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { usePlatform } from '@renderer/hooks/usePlatform'
import { api } from '@renderer/lib/api'
import { queryKeys } from '@renderer/lib/queryKeys'

/** Only the local SQLite links. Opening a page must never trigger Apple Events. */
export const useReminderLinks = (): UseQueryResult<ReminderLink[], unknown> => {
  const { isMac } = usePlatform()
  return useQuery({
    queryKey: queryKeys.reminders.links(),
    queryFn: () => api('reminders:links'),
    enabled: isMac
  })
}
