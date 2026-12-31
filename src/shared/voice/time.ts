import { DateTime } from 'luxon'
import { resolveZone, type ZoneInput } from '../dates'
import type { VoiceAction } from './types'

/** A spoken wall time has no offset to disambiguate the repeated hour at a DST change. */
function minuteIssue(minute: string, zone: ZoneInput): string | undefined {
  const local = DateTime.fromISO(minute, { zone: resolveZone(zone).luxonZone })
  if (!local.isValid || local.toFormat("yyyy-MM-dd'T'HH:mm") !== minute) {
    return 'That local time does not exist. Choose another time.'
  }
  if (local.getPossibleOffsets().length !== 1) {
    return 'That hour occurs twice when the clocks change. Choose a different hour.'
  }
  return undefined
}

/** Shared by the visible preview and the main process immediately before a write. */
export function timingIssue(actions: readonly VoiceAction[], zone: ZoneInput): string | undefined {
  for (const action of actions) {
    if (action.type === 'reminder') {
      const error = minuteIssue(action.at, zone)
      if (error) return error
    }
    if (action.type === 'event') {
      const error = minuteIssue(action.start, zone) ?? minuteIssue(action.end, zone)
      if (error) return error
      if (action.start >= action.end) return 'Say an end time after the start.'
    }
  }
  return undefined
}
