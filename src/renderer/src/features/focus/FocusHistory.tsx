import { ChevronDown } from 'lucide-react'
import { useState } from 'react'
import { navigate } from '@renderer/app/navigation'
import { ErrorState } from '@renderer/components/common/ErrorState'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
  AlertDialogCancel
} from '@renderer/components/ui/alert-dialog'
import { useFormat } from '@renderer/hooks/useFormat'
import { useNow } from '@renderer/hooks/useNow'
import { useSessions, useSessionAction } from './queries'
import { duration, focusedTime, sessionsInPeriod } from './time'

export function FocusHistory({
  date,
  days = 1
}: {
  date: string
  days?: number
}): React.JSX.Element {
  const sessions = useSessions()
  const format = useFormat()
  const now = useNow()
  const action = useSessionAction()
  const [remove, setRemove] = useState<string>()
  const log = sessionsInPeriod(sessions.data ?? [], date, days, format.zone, now)
  const total = focusedTime(log)
  const overlapping = total < log.reduce((sum, row) => sum + row.ms, 0)
  if (sessions.isError)
    return (
      <ErrorState
        variant="compact"
        error={sessions.error}
        onRetry={() => void sessions.refetch()}
      />
    )
  return (
    <div className="flex items-baseline justify-between gap-6 border-t border-line pt-4 text-sm text-ink-2">
      {log.length ? (
        <details className="group min-w-0 flex-1">
          <summary className="inline-flex cursor-pointer items-center gap-2 hover:text-ink">
            {duration(total)} focused · {log.length} {log.length === 1 ? 'session' : 'sessions'}
            <ChevronDown className="size-3.5 group-open:rotate-180" aria-hidden="true" />
          </summary>
          {overlapping && (
            <p className="mt-2 text-meta text-ink-3">Overlapping time is counted once.</p>
          )}
          <ul className="mt-3 divide-y divide-line">
            {log.map(({ session, ms, from, running }) => {
              const start = new Date(from).toISOString()
              return (
                <li key={session.id} className="flex items-baseline gap-4 py-2">
                  <time
                    dateTime={start}
                    title={'Started ' + format.formatDateTimeWithZone(session.startedAt)}
                    className="tabular shrink-0 text-meta text-ink-3"
                  >
                    {days > 1 && format.formatWeekday(start, 'short') + ' '}
                    {format.formatTime(start)}
                  </time>
                  <span className="min-w-0 flex-1 truncate" title={session.title}>
                    {session.title}
                  </span>
                  <span className="tabular shrink-0">{running ? 'In progress' : duration(ms)}</span>
                  {session.endedAt && (
                    <button
                      type="button"
                      className="link-quiet"
                      onClick={() => setRemove(session.id)}
                    >
                      Delete
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </details>
      ) : (
        <p className="text-ink-3">Start a timer beside a task to track focus time.</p>
      )}
      <button
        type="button"
        className="link-quiet shrink-0"
        onClick={() => navigate('money', days === 1 ? { date } : { date, period: 'week' })}
      >
        {days === 1 ? 'Money for this day' : 'Review money'}
      </button>
      <AlertDialog
        open={Boolean(remove)}
        onOpenChange={(open) => {
          if (!open) setRemove(undefined)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this focus session?</AlertDialogTitle>
            <AlertDialogDescription>
              The entire session will be removed from your time log. Your to-do stays in place.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={action.isPending}
              onClick={(event) => {
                event.preventDefault()
                if (remove) action.mutate({ remove }, { onSuccess: () => setRemove(undefined) })
              }}
            >
              Delete session
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
