import { randomUUID } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { AppError } from '@shared/errors'

// The native dialog filter is a hint. Never let a manually entered name replace
// an application database, a live SQLite journal or the saved key.
const reserved = /(?:\.sqlite3?(?:-wal|-shm|-journal)?$)|^bailian-key\.bin(?:\.tmp)?$/i

/** Exclusive creation sets privacy before writing the first byte. The destination is
 * replaced only after a complete, flushed write on the same filesystem. */
export function writePrivateExport(path: string, text: string): void {
  if (
    reserved.test(
      basename(path)
        .normalize('NFKC')
        .replace(/[ .]+$/, '')
    )
  ) {
    throw new AppError('IO', 'Choose a different name. This filename is reserved for app data.')
  }
  const tmp = join(dirname(path), 'my-phd-os-export-' + randomUUID() + '.tmp')
  let created = false
  try {
    const destination = lstatSync(path, { throwIfNoEntry: false })
    if (destination && !destination.isFile())
      throw new AppError('IO', 'Choose a regular file for the export.')
    const fd = openSync(tmp, 'wx', 0o600)
    created = true
    try {
      writeFileSync(fd, text, 'utf8')
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(tmp, path)
  } catch (error) {
    // An exclusive open can fail on collision. Only remove files we actually opened.
    if (created) {
      try {
        unlinkSync(tmp)
      } catch (failure) {
        if ((failure as NodeJS.ErrnoException).code !== 'ENOENT')
          throw new AppError(
            'IO',
            'Export failed. Remove the temporary file named ' +
              basename(tmp) +
              ' from the selected folder.'
          )
      }
    }
    if (error instanceof AppError) throw error
    throw new AppError(
      'IO',
      'Could not save the export. Check the folder permissions and free space.'
    )
  }
}

/** Check the opened file itself before reading. Non-blocking open avoids hanging the
 * main process on a named pipe. A second byte count catches file growth after stat. */
export function readImport(path: string, maxBytes?: number): Buffer {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile()) throw new AppError('IO', 'Choose a regular file to import.')
    const checkSize = (size: number): void => {
      if (maxBytes !== undefined && size > maxBytes)
        throw new AppError(
          'IO',
          'The selected file is larger than ' + maxBytes / 1024 / 1024 + ' MB.'
        )
    }
    checkSize(stat.size)
    const bytes = readFileSync(fd)
    checkSize(bytes.byteLength)
    return bytes
  } finally {
    closeSync(fd)
  }
}
