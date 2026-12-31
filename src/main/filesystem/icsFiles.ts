import { basename, join } from 'node:path'
import { app, type BrowserWindow } from 'electron'
import { AppError } from '@shared/errors'
import type { DialogResult } from '@shared/types/common'
import type { IcsFileInput, IcsPickResult } from '@shared/types/calendar'
import { pickFiles, pickSavePath } from './dialogs'
import { readImport, writePrivateExport } from './privateFile'

const ICS_FILTERS = [{ name: 'iCalendar', extensions: ['ics', 'ical', 'icalendar', 'ifb'] }]
/** Matches `icsFileInputSchema`; a bigger file is refused before it is parsed. */
const MAX_ICS_BYTES = 50 * 1024 * 1024

/** Reads one `.ics` file chosen through the native dialog; only its name and text cross the bridge. */
export const readIcsFile = (path: string): IcsFileInput => {
  try {
    return { name: basename(path), text: readImport(path, MAX_ICS_BYTES).toString('utf8') }
  } catch (error) {
    if (error instanceof AppError) throw error
    throw new AppError('IO', 'Could not read the selected calendar file.')
  }
}

/** Native multi-select open dialog for `.ics` files. Cancel is a value, never an error. */
export const pickIcsFiles = async (window: BrowserWindow | null): Promise<IcsPickResult> => {
  const picked = await pickFiles(window, {
    title: 'Import .ics files',
    filters: ICS_FILTERS,
    multiple: true
  })
  if (picked.canceled) return { canceled: true }
  return { canceled: false, files: picked.paths.map(readIcsFile) }
}

/** Native save dialog + atomic write (temp file, then rename). */
export const saveIcsFile = async (
  window: BrowserWindow | null,
  suggestedName: string,
  text: string
): Promise<DialogResult<{ path: string }>> => {
  const picked = await pickSavePath(window, {
    title: 'Export calendar (.ics)',
    filters: ICS_FILTERS,
    defaultPath: join(app.getPath('documents'), suggestedName)
  })
  if (picked.canceled) return { canceled: true }
  writePrivateExport(picked.path, text)
  return { canceled: false, path: picked.path }
}
