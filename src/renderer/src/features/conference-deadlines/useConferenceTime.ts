import { useMemo } from 'react'
import type { ConferenceDeadlineView } from '@shared/types/conference'
import { useNow } from '@renderer/hooks/useNow'

/** Match the countdown at the cutoff without rerendering the board every second all day. */
export const useConferenceTime = (items: readonly ConferenceDeadlineView[]): string => {
  const minute = useNow({ precision: 'minute' })
  const imminent = useMemo(() => {
    const start = Date.parse(minute)
    return items.some((item) => {
      if (!item.deadlineAt || item.status === 'tbd') return false
      const cutoff = Date.parse(item.deadlineAt)
      return cutoff >= start && cutoff <= start + 61_000
    })
  }, [items, minute])
  return useNow({ precision: imminent ? 'second' : 'minute' })
}

/** The feed cache reconciles in the background. Keep the view current between refreshes. */
export const withCurrentStatus = (
  item: ConferenceDeadlineView,
  nowIso: string
): ConferenceDeadlineView => {
  if (item.status === 'tbd' || !item.deadlineAt) return item
  const status = Date.parse(item.deadlineAt) < Date.parse(nowIso) ? 'passed' : 'upcoming'
  return status === item.status ? item : { ...item, status }
}
