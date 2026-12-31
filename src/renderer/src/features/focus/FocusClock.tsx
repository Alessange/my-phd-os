import { Square } from 'lucide-react'
import type { FocusSession } from '@shared/types/activity'
import { navigate } from '@renderer/app/navigation'
import { Button } from '@renderer/components/ui/button'
import { useNow } from '@renderer/hooks/useNow'
import { useSessions, useSessionAction } from './queries'
import { elapsed } from './time'

function Running({
  session,
  showTitle
}: {
  session: FocusSession
  showTitle: boolean
}): React.JSX.Element {
  const now = useNow({ precision: 'second' })
  const action = useSessionAction()
  return (
    <div className="app-no-drag flex min-w-0 items-center gap-2 text-sm">
      {showTitle && (
        <button
          type="button"
          className="min-w-0 truncate text-ink-2 hover:underline hover:underline-offset-4"
          title={session.title}
          onClick={() =>
            navigate('todos', session.todoId ? { id: session.todoId } : { view: 'day' })
          }
        >
          {session.title}
        </button>
      )}
      <span role="timer" aria-label="Focus time" className="tabular shrink-0">
        {elapsed(Date.parse(now) - Date.parse(session.startedAt))}
      </span>
      <Button
        size="sm"
        variant="ghost"
        disabled={action.isPending}
        aria-label="Stop focus"
        onClick={() => action.mutate({ stop: session.id })}
      >
        <Square aria-hidden="true" className="size-3! fill-current" /> Stop
      </Button>
    </div>
  )
}

export function FocusClock({
  showTitle = true
}: {
  showTitle?: boolean
}): React.JSX.Element | null {
  const session = useSessions().data?.find((item) => !item.endedAt)
  return session ? <Running session={session} showTitle={showTitle} /> : null
}
