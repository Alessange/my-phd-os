import { useCommandPalette } from '@renderer/app/commands'
import { useNavigation } from '@renderer/app/navigation'
import {
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandShortcut
} from '@renderer/components/ui/command'
import { useFollowedConferences } from '@renderer/features/conference-deadlines/api'
import { usePersonalDeadlines } from '@renderer/features/personal-deadlines/api'
import { useTodos } from '@renderer/features/todos/queries'
import { useFormat } from '@renderer/hooks/useFormat'

const LIMIT_PER_GROUP = 5

interface ResultGroupProps<T extends { id: string; title: string }> {
  heading: string
  search: string
  items?: T[]
  aliases?: (item: T) => (string | number | undefined)[]
  archived: (item: T) => boolean
  details: (item: T) => string | undefined
  onSelect: (item: T) => void
}

/** Match only user-facing text. A short query must not return every UUID containing those letters. */
function ResultGroup<T extends { id: string; title: string }>({
  heading,
  search,
  items,
  aliases,
  archived,
  details,
  onSelect
}: ResultGroupProps<T>): React.JSX.Element | null {
  const needle = search.toLowerCase()
  const words = needle.split(/\s+/)
  const hits = items?.flatMap((item) => {
    const title = item.title.toLowerCase()
    const fields = [title, ...(aliases?.(item) ?? [])].join(' ').toLowerCase()
    if (!words.every((word) => fields.includes(word))) return []
    const rank =
      title === needle ? 0 : title.startsWith(needle) ? 1 : title.includes(needle) ? 2 : 3
    return [{ item, rank: rank + (archived(item) ? 4 : 0) }]
  })
  if (!hits?.length) return null

  return (
    <CommandGroup heading={heading}>
      {hits
        .sort((a, b) => a.rank - b.rank)
        .slice(0, LIMIT_PER_GROUP)
        .map(({ item }) => {
          const detail = details(item)
          return (
            <CommandItem
              key={item.id}
              // Prefix the unique value with the matched query so cmdk's command filter
              // preserves our order and accepts multi-word matches across fields.
              value={`${search} ${heading}:${item.id}`}
              onSelect={() => onSelect(item)}
            >
              <span className="truncate" title={item.title}>
                {item.title}
              </span>
              {detail && <CommandShortcut className="tabular shrink-0">{detail}</CommandShortcut>}
            </CommandItem>
          )
        })}
    </CommandGroup>
  )
}

export function CommandPaletteResults({ search }: { search: string }): React.JSX.Element {
  const conferences = useFollowedConferences()
  const personal = usePersonalDeadlines({ includeCompleted: true })
  const todos = useTodos()
  const format = useFormat()
  const navigate = useNavigation((state) => state.navigate)
  const setOpen = useCommandPalette((state) => state.setOpen)
  const pending = conferences.isPending || personal.isPending || todos.isPending
  const failed = conferences.isError || personal.isError || todos.isError

  return (
    <>
      <CommandEmpty>
        {pending ? 'Searching…' : failed ? 'Some records could not be searched.' : 'No matches.'}
      </CommandEmpty>
      <ResultGroup
        heading="Followed conferences"
        search={search}
        items={conferences.data}
        aliases={(item) => [item.conferenceName, item.conferenceYear, item.fullName]}
        archived={(item) => item.status === 'passed'}
        details={(item) =>
          item.deadlineAt ? format.formatDateTimeWithZone(item.deadlineAt) : 'TBD'
        }
        onSelect={({ id }) => {
          setOpen(false)
          navigate('deadlines', { tab: 'conference', id })
        }}
      />
      <ResultGroup
        heading="Personal deadlines"
        search={search}
        items={personal.data}
        aliases={(item) => item.tags ?? []}
        archived={(item) => item.status === 'completed'}
        details={(item) =>
          item.status === 'completed' ? 'Completed' : format.formatDateTimeWithZone(item.deadlineAt)
        }
        onSelect={({ id }) => {
          setOpen(false)
          navigate('deadlines', { tab: 'personal', id })
        }}
      />
      <ResultGroup
        heading="To-dos"
        search={search}
        items={todos.data}
        archived={(item) => Boolean(item.completedAt)}
        details={(item) =>
          item.completedAt ? 'Completed' : item.dueDate && format.formatDate(item.dueDate)
        }
        onSelect={({ id }) => {
          setOpen(false)
          navigate('todos', { id })
        }}
      />
    </>
  )
}
