import type { Occurrence } from './occurrences'

/**
 * Only the provider's shared UID can identify a meeting across calendars. Compare the
 * expanded occurrence's interval, since instances of a series share the same UID.
 * Keep all-day date keys distinct from timed instants at UTC midnight.
 */
function identity(item: Occurrence): string | undefined {
  const key = item.event.meetingKey
  if (!key?.trim()) return
  const start = Date.parse(item.startAt)
  const end = Date.parse(item.endAt)
  if (!(start < end)) return
  return JSON.stringify([key, item.allDay, start, end])
}

/**
 * Coalesce copies from connected accounts and matching imports without mutating the query
 * cache or changing the first occurrence's position/key. Two standalone imports may have
 * been explicitly kept by the user, so leave those alone unless there is an Apple copy.
 */
export function unifyOccurrences(items: readonly Occurrence[]): Occurrence[] {
  const groups = new Map<string, number[]>()
  items.forEach((item, index) => {
    const key = identity(item)
    if (!key) return
    const group = groups.get(key)
    if (group) group.push(index)
    else groups.set(key, [index])
  })

  const result: (Occurrence | undefined)[] = items.slice()
  for (const indexes of groups.values()) {
    if (indexes.length < 2) continue
    const copies = indexes.map((i) => items[i].event)
    const live = copies.filter((event) => event.appleInvite)
    if (!live.length) continue
    // A local import is a historical snapshot. Prefer the current invitation's
    // title, join link and availability even when the imported copy sorted first.
    const active = live.filter((event) => event.status !== 'cancelled')
    const current = active[0] ?? live[0]
    const labels = new Set(
      copies
        .filter((event) => !active.length || event.status !== 'cancelled')
        .map((event) => event.sourceLabel?.trim())
        .filter(Boolean)
    )
    const first = items[indexes[0]]
    result[indexes[0]] = {
      ...first,
      event: {
        ...current,
        sourceManaged: true,
        sourceLabel: labels.size ? [...labels].join(' + ') : undefined,
        appleInvite: active.some((event) => event.appleInvite === 'pending') ? 'pending' : 'synced',
        free: active.every((event) => event.free === true)
      }
    }
    for (let i = 1; i < indexes.length; i++) result[indexes[i]] = undefined
  }
  return result.filter((item): item is Occurrence => item !== undefined)
}

interface Conflict {
  start: string
  end: string
  items: Occurrence[]
}

/**
 * Report each interval [start, end) during which the same meetings overlap. For example,
 * A+B, then A+B+C, then A+C yield three spans. A boundary shared by starts and ends never
 * produces a zero-length span. Sorting costs O(n log n), plus the size of the output.
 */
export function findConflicts(items: readonly Occurrence[]): Conflict[] {
  const edges: { at: number; item: Occurrence; starts: boolean }[] = []
  for (const item of unifyOccurrences(items)) {
    if (item.allDay || item.event.free || item.event.status === 'cancelled') continue
    const start = Date.parse(item.startAt)
    const end = Date.parse(item.endAt)
    if (!(start < end)) continue
    edges.push({ at: start, item, starts: true }, { at: end, item, starts: false })
  }
  edges.sort((a, b) => a.at - b.at)

  const conflicts: Conflict[] = []
  const active = new Set<Occurrence>()
  let previous = 0
  for (const { at, item, starts } of edges) {
    if (at > previous && active.size > 1) {
      conflicts.push({
        start: new Date(previous).toISOString(),
        end: new Date(at).toISOString(),
        items: [...active]
      })
    }
    if (starts) active.add(item)
    else active.delete(item)
    previous = at
  }
  return conflicts
}
