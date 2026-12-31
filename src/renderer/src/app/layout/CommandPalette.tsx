import { defaultFilter } from 'cmdk'
import { useState } from 'react'
import { groupCommands, useCommandPalette, useCommands, type Command } from '@renderer/app/commands'
import { useNavigation } from '@renderer/app/navigation'
import { KeyboardHint } from '@renderer/components/common/KeyboardHint'
import {
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut
} from '@renderer/components/ui/command'
import { logError } from '@renderer/lib/log'
import { toastError } from '@renderer/lib/toast'
import { CommandPaletteResults } from './CommandPaletteResults'

export function CommandPalette(): React.JSX.Element {
  const open = useCommandPalette((state) => state.open)
  const setOpen = useCommandPalette((state) => state.setOpen)
  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      description="Run a command or open a conference, personal deadline or to-do"
    >
      <PaletteContents />
    </CommandDialog>
  )
}

const keywords = (command: Command): string[] => [command.group, ...(command.keywords ?? [])]

function PaletteContents(): React.JSX.Element {
  const [search, setSearch] = useState('')
  const setOpen = useCommandPalette((state) => state.setOpen)
  // Discard weak fuzzy matches. Otherwise pasting "ICML" can select the unrelated
  // "Create…" command before the first local search has finished.
  const terms = search.trim().toLowerCase().split(/\s+/)
  const commands = useCommands().filter((command) => {
    if (!search || defaultFilter(command.title, search) >= 0.1) return true
    const text = [command.title, ...keywords(command)].join(' ').toLowerCase()
    return terms.every((term) => text.includes(term))
  })
  const page = useNavigation((state) => state.page)
  const navigate = useNavigation((state) => state.navigate)

  const run = async (command: Command): Promise<void> => {
    setOpen(false)
    try {
      await command.run({ page, navigate, close: () => setOpen(false) })
    } catch (error) {
      logError(`Command "${command.id}" failed`, error)
      toastError(error, { retry: () => run(command) })
    }
  }

  return (
    <>
      <CommandInput
        placeholder="Search commands, conferences, deadlines and to-dos…"
        aria-label="Search commands"
        value={search}
        onValueChange={(value) => setSearch(value.trimStart())}
      />
      <CommandList>
        {search.trim() && <CommandPaletteResults search={search.trim()} />}
        {groupCommands(commands).map(([group, items]) => (
          <CommandGroup key={group} heading={group}>
            {items.map((command) => (
              <CommandItem
                key={command.id}
                value={command.title}
                keywords={keywords(command)}
                onSelect={() => void run(command)}
              >
                <span className="truncate">{command.title}</span>
                {command.shortcut && (
                  <CommandShortcut>
                    <KeyboardHint shortcut={command.shortcut} />
                  </CommandShortcut>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </>
  )
}
