import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { Button } from '@renderer/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { alertTime } from '@renderer/features/reminders/schedule'
import { useFormat } from '@renderer/hooks/useFormat'
import { usePlatform } from '@renderer/hooks/usePlatform'
import { api } from '@renderer/lib/api'
import { SettingRow } from './GeneralSection'

/** Even the read-only connection check is explicit, because macOS may request permission. */
export function NotificationSection(): React.JSX.Element | null {
  const { isMac } = usePlatform()
  const format = useFormat()
  const [listId, setListId] = useState('')
  const check = useMutation({
    mutationFn: async () => {
      const lists = await api('reminders:lists')
      return lists.filter((item) => item.account.trim().toLowerCase() === 'icloud')
    },
    onSuccess: (lists) => {
      const defaults = lists.filter((list) => list.isDefault)
      const preferred = lists.length === 1 ? lists[0] : defaults.length === 1 ? defaults[0] : null
      setListId(preferred?.id ?? '')
    },
    retry: false
  })
  const test = useMutation({
    mutationFn: (listId: string) => api('reminders:test', { listId }),
    retry: false
  })
  if (!isMac) return null

  const lists = check.data ?? []
  const error = check.error ?? test.error
  const detail = error ? (
    <p role="alert" className="text-signal">
      {error.message}
    </p>
  ) : check.isSuccess && !lists.length ? (
    <p role="status">
      No iCloud lists found. Enable Reminders in iCloud on this Mac and your iPhone, then check
      again.
    </p>
  ) : test.data ? (
    <p role="status">
      Verified in Apple Reminders on this Mac for{' '}
      <time className="tabular text-ink" dateTime={test.data.at}>
        {alertTime(format, test.data.at, true)}
      </time>
      . Wait until then to check your iPhone. If no alert arrives, check iCloud sync, Reminders
      notifications and Focus.
    </p>
  ) : null

  return (
    <SettingRow
      label="iPhone notifications"
      description={
        test.isSuccess
          ? 'Your test reminder is scheduled.'
          : lists.length && !test.isError
            ? 'Schedule one test alert for two minutes from now.'
            : 'Check Apple Reminders access on this Mac.'
      }
      detail={detail}
    >
      {!lists.length || test.isSuccess || test.isError ? (
        <Button
          variant="link"
          disabled={check.isPending}
          onClick={() => {
            test.reset()
            check.mutate()
          }}
        >
          {check.isPending ? 'Checking…' : check.isIdle ? 'Check connection' : 'Check again'}
        </Button>
      ) : (
        <div className="flex w-full min-w-0 items-center gap-4">
          <Select value={listId} onValueChange={setListId} disabled={test.isPending}>
            <SelectTrigger className="min-w-0 flex-1" aria-label="iCloud test list">
              <SelectValue placeholder="Choose an iCloud list" />
            </SelectTrigger>
            <SelectContent>
              {lists.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant="link"
            disabled={test.isPending || !lists.some((list) => list.id === listId)}
            onClick={() => test.mutate(listId)}
          >
            {test.isPending ? 'Verifying…' : 'Send test'}
          </Button>
        </div>
      )}
    </SettingRow>
  )
}
