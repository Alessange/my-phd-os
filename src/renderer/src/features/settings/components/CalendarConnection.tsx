import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { ResponseOf } from '@shared/ipc/contract'
import { Button } from '@renderer/components/ui/button'
import { Checkbox } from '@renderer/components/ui/checkbox'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { SegmentedControl } from '@renderer/components/ui/segmented-control'
import { usePlatform } from '@renderer/hooks/usePlatform'
import { api } from '@renderer/lib/api'
import { queryKeys } from '@renderer/lib/queryKeys'
import { SettingRow } from './GeneralSection'

const connectionKey = ['apple-calendar-connection'] as const
const externalKey = [...queryKeys.calendar.all, 'apple'] as const
type Connection = ResponseOf<'calendar:connection'>
type Calendars = ResponseOf<'calendar:accounts'>

function Picker({
  connection,
  calendars,
  busy,
  apply,
  cancel
}: {
  connection: Connection
  calendars: Calendars
  busy: boolean
  apply: (next: Connection) => void
  cancel: () => void
}): React.JSX.Element {
  const [mode, setMode] = useState<'selected' | 'all'>(
    connection.mode === 'all' ? 'all' : 'selected'
  )
  const [selected, setSelected] = useState(() =>
    connection.ids.filter((id) => calendars.some((c) => c.id === id))
  )
  const [editing, setEditing] = useState(false)
  const [labels, setLabels] = useState(() => new Map(Object.entries(connection.labels ?? {})))
  const submit = (): void => {
    // Only intentional labels travel back to the main process. Account names and
    // addresses are for picking the right source, never a fallback label.
    const custom = Object.fromEntries(
      calendars
        .filter((item) => mode === 'all' || selected.includes(item.id))
        .map(({ id }) => [id, labels.get(id)?.trim() || ''])
        .filter(([, value]) => value)
    )
    apply({
      mode,
      ids: mode === 'all' ? [] : selected,
      ...(Object.keys(custom).length ? { labels: custom } : {})
    })
  }
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          aria-label="Calendars to show"
          value={mode}
          onValueChange={setMode}
          disabled={busy}
          options={[
            { value: 'selected', label: 'Selected only' },
            { value: 'all', label: 'All calendars' }
          ]}
        />
        {!!calendars.length && (
          <Button
            variant="link"
            disabled={busy}
            aria-expanded={editing}
            onClick={() => setEditing(!editing)}
          >
            {editing ? 'Hide labels' : 'Edit labels'}
          </Button>
        )}
      </div>
      {mode === 'all' && (
        <p>Include every calendar on this Mac, including accounts you add later.</p>
      )}
      {editing && (
        <p>Give your calendars short names in My PhD OS. Apple Calendar stays unchanged.</p>
      )}
      {!calendars.length ? (
        <p>No calendars found. Add an account, then try again.</p>
      ) : (
        (mode === 'selected' || editing) && (
          <div
            className={
              'grid max-h-52 gap-1 overflow-y-auto p-1 ' +
              (editing ? '' : 'sm:grid-cols-2 sm:gap-x-6')
            }
          >
            {calendars.map((item) => {
              const account = item.accountLabel?.trim() || item.account
              const label = labels.get(item.id) ?? ''
              const checked = mode === 'all' || selected.includes(item.id)
              return (
                <div key={item.id} className="flex min-w-0 flex-wrap items-center gap-x-4">
                  <Label variant="inline" className="min-h-8 min-w-0 flex-1 basis-44 gap-3">
                    {mode === 'selected' && (
                      <Checkbox
                        disabled={busy}
                        checked={checked}
                        onCheckedChange={(value) =>
                          setSelected((ids) =>
                            value === true ? [...ids, item.id] : ids.filter((id) => id !== item.id)
                          )
                        }
                      />
                    )}
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {item.title} <span className="text-meta text-ink-3">· {account}</span>
                      {!editing && checked && label.trim() && <span> · {label.trim()}</span>}
                    </span>
                  </Label>
                  {editing && (
                    <Input
                      aria-label={'Label for ' + item.title + ' · ' + account}
                      className="basis-44"
                      value={label}
                      placeholder={checked ? 'Optional label' : 'Select first'}
                      disabled={busy || !checked}
                      maxLength={32}
                      autoComplete="off"
                      onChange={(event) => {
                        const value = event.currentTarget.value
                        setLabels((previous) => new Map(previous).set(item.id, value))
                      }}
                    />
                  )}
                </div>
              )
            })}
          </div>
        )
      )}
      <p>
        For work, Outlook or iCloud, add the account in System Settings › Internet Accounts and
        enable Calendars.
      </p>
      <div className="flex items-center justify-end gap-2">
        <Button variant="ghost" size="sm" disabled={busy} onClick={cancel}>
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={busy || !calendars.length || (mode === 'selected' && !selected.length)}
          onClick={submit}
        >
          {busy ? 'Saving…' : connection.mode === 'off' ? 'Connect' : 'Save changes'}
        </Button>
      </div>
    </div>
  )
}

/** The connection query reads local preferences only. A click is required to ask macOS for access. */
export function CalendarConnection(): React.JSX.Element | null {
  const { isMac } = usePlatform()
  const client = useQueryClient()
  const connection = useQuery({
    queryKey: connectionKey,
    queryFn: () => api('calendar:connection'),
    enabled: isMac,
    retry: false
  })
  const lists = useMutation({ mutationFn: () => api('calendar:accounts'), gcTime: 0 })
  const invalidate = async (): Promise<void> => {
    await Promise.all([
      client.invalidateQueries({ queryKey: connectionKey }),
      client.invalidateQueries({ queryKey: queryKeys.calendar.all })
    ])
  }
  const save = useMutation({
    mutationFn: (next: Connection) => api('calendar:connect', next),
    onSuccess: async (next) => {
      lists.reset()
      client.setQueryData(connectionKey, next)
      // Don't show outdated events from a disconnected account while navigating back.
      client.removeQueries({ queryKey: externalKey, type: 'inactive' })
      await invalidate()
    }
  })
  const refresh = useMutation({
    mutationFn: async () => {
      await invalidate()
      // Settings usually replaces Calendar. Refetch the last visible range without
      // reloading every month the user visited. Other ranges refresh when opened.
      const latest = client
        .getQueryCache()
        .findAll({ queryKey: externalKey, type: 'inactive' })
        .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)[0]
      if (latest)
        await client.refetchQueries(
          { queryKey: latest.queryKey, exact: true },
          { throwOnError: true }
        )
      return Boolean(latest)
    }
  })
  if (!isMac) return null
  const current = connection.data
  const connected = current && current.mode !== 'off'
  const busy = lists.isPending || save.isPending || refresh.isPending
  const error = lists.error ?? save.error ?? refresh.error ?? connection.error
  const edit = (): void => {
    save.reset()
    refresh.reset()
    lists.mutate()
  }
  const apply = (next: Connection): void => {
    refresh.reset()
    save.mutate(next)
  }
  const detail = (
    <>
      {error && (
        <p role="alert" className="text-signal">
          {error.message}
        </p>
      )}
      {refresh.isSuccess && !error && (
        <p role="status">
          {refresh.data ? 'Calendar refreshed.' : 'Calendar will refresh when opened.'}
        </p>
      )}
      {lists.data && current && (
        <Picker
          connection={current}
          calendars={lists.data}
          busy={busy}
          apply={apply}
          cancel={() => {
            lists.reset()
            save.reset()
          }}
        />
      )}
    </>
  )
  return (
    <SettingRow
      label="Apple Calendar"
      description={
        !connected
          ? 'Show events from this Mac. Read-only.'
          : current.mode === 'all'
            ? 'Read-only · All current and future calendars'
            : 'Read-only · ' + current.ids.length + ' selected'
      }
      detail={error || refresh.isSuccess || lists.data ? detail : undefined}
    >
      {connection.isPending ? (
        <span className="text-meta text-ink-3">Checking…</span>
      ) : !current ? (
        <Button
          variant="link"
          disabled={connection.isFetching}
          onClick={() => void connection.refetch()}
        >
          Retry
        </Button>
      ) : lists.data ? (
        <span className="text-meta text-ink-3">Choose calendars below</span>
      ) : (
        <>
          <Button variant="link" disabled={busy} onClick={edit}>
            {lists.isPending
              ? 'Loading calendars…'
              : connected
                ? 'Manage'
                : 'Connect Apple Calendar'}
          </Button>
          {connected && (
            <>
              <Button
                variant="link"
                disabled={busy}
                onClick={() => {
                  lists.reset()
                  save.reset()
                  refresh.mutate()
                }}
              >
                {refresh.isPending ? 'Refreshing…' : 'Refresh'}
              </Button>
              <Button
                variant="link"
                disabled={busy}
                onClick={() => {
                  lists.reset()
                  apply({ mode: 'off', ids: [] })
                }}
              >
                Disconnect
              </Button>
            </>
          )}
        </>
      )}
    </SettingRow>
  )
}
