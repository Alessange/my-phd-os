import {
  fstatSync,
  fsyncSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pickSavePath } from '../../src/main/filesystem/dialogs'
import { readIcsFile, saveIcsFile } from '../../src/main/filesystem/icsFiles'
import { readBackupFile, writeBackupFile } from '../../src/main/filesystem/backup'
import { BACKUP_FORMAT, type BackupFile } from '../../src/shared/backup/format'

vi.mock('electron', () => ({ app: { getPath: () => '.' } }))
vi.mock('../../src/main/filesystem/dialogs', () => ({ pickSavePath: vi.fn() }))
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>()
  return { ...fs, fsyncSync: vi.fn(fs.fsyncSync), renameSync: vi.fn(fs.renameSync) }
})

let dir: string
const json: BackupFile = {
  format: BACKUP_FORMAT,
  formatVersion: 1,
  schemaVersion: 1,
  appVersion: '0.1.3',
  exportedAt: '2028-06-15T11:00:00.000Z',
  tables: { habits: [] }
}
const calendar = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n'

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'my-phd-os-exports-'))
  vi.clearAllMocks()
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('private exports', () => {
  it('writes only owner-readable bytes before replacing an existing JSON file', () => {
    const path = join(dir, 'backup.json')
    writeFileSync(path, 'old', { mode: 0o644 })
    const flush = vi.mocked(fsyncSync)
    flush.mockImplementationOnce((fd) => {
      if (process.platform !== 'win32') expect(fstatSync(fd).mode & 0o777).toBe(0o600)
      expect(readFileSync(path, 'utf8')).toBe('old')
    })
    writeBackupFile(path, json)
    expect(flush).toHaveBeenCalledTimes(1)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(json)
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(readdirSync(dir)).toEqual(['backup.json'])
  })

  it('applies the same privacy and flush guarantees to calendar exports', async () => {
    const path = join(dir, 'calendar.ics')
    vi.mocked(pickSavePath).mockResolvedValueOnce({ canceled: false, path })
    await expect(saveIcsFile(null, 'calendar.ics', calendar)).resolves.toEqual({
      canceled: false,
      path
    })
    expect(readIcsFile(path)).toEqual({ name: 'calendar.ics', text: calendar })
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(fsyncSync).toHaveBeenCalledTimes(1)
    expect(readdirSync(dir)).toEqual(['calendar.ics'])
  })

  it('keeps the previous JSON and removes the temp file after a failed flush', () => {
    const path = join(dir, 'backup.json')
    writeFileSync(path, 'previous')
    vi.mocked(fsyncSync).mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    expect(() => writeBackupFile(path, json)).toThrowError(expect.objectContaining({ code: 'IO' }))
    expect(readFileSync(path, 'utf8')).toBe('previous')
    expect(readdirSync(dir)).toEqual(['backup.json'])
  })

  it('keeps the previous ICS and removes the temp file after a failed rename', async () => {
    const path = join(dir, 'calendar.ics')
    writeFileSync(path, 'previous')
    vi.mocked(pickSavePath).mockResolvedValueOnce({ canceled: false, path })
    vi.mocked(renameSync).mockImplementationOnce(() => {
      throw new Error('read only')
    })
    await expect(saveIcsFile(null, 'calendar.ics', calendar)).rejects.toMatchObject({ code: 'IO' })
    expect(readFileSync(path, 'utf8')).toBe('previous')
    expect(readdirSync(dir)).toEqual(['calendar.ics'])
  })

  it.each([
    'my-phd-os.sqlite',
    'MY-PHD-OS.SQLITE-WAL',
    'my-phd-os.sqlite-shm',
    'my-phd-os.sqlite-journal',
    'bailian-key.bin'
  ])('never overwrites %s', async (name) => {
    const path = join(dir, name)
    writeFileSync(path, 'unchanged')
    expect(() => writeBackupFile(path, json)).toThrowError(expect.objectContaining({ code: 'IO' }))
    vi.mocked(pickSavePath).mockResolvedValueOnce({ canceled: false, path })
    await expect(saveIcsFile(null, 'calendar.ics', calendar)).rejects.toMatchObject({ code: 'IO' })
    expect(readFileSync(path, 'utf8')).toBe('unchanged')
    expect(fsyncSync).not.toHaveBeenCalled()
  })

  it.skipIf(process.platform === 'win32')(
    'rejects a symbolic link without replacing it or touching its destination',
    () => {
      const target = join(dir, 'target')
      const path = join(dir, 'shortcut.json')
      writeFileSync(target, 'unchanged')
      symlinkSync(target, path)
      expect(() => writeBackupFile(path, json)).toThrowError(
        expect.objectContaining({ code: 'IO' })
      )
      expect(readFileSync(path, 'utf8')).toBe('unchanged')
      expect(readFileSync(target, 'utf8')).toBe('unchanged')
    }
  )
})

describe('import file checks', () => {
  it('refuses an oversized ICS by bytes before decoding it', () => {
    const path = join(dir, 'large.ics')
    writeFileSync(path, '')
    truncateSync(path, 50 * 1024 * 1024 + 1)
    expect(() => readIcsFile(path)).toThrowError(/larger than 50 MB/)
    expect(() => readIcsFile(dir)).toThrowError(expect.objectContaining({ code: 'IO' }))
  })
  it('rejects invalid UTF-8 even if substituting a replacement character would produce valid JSON', () => {
    const path = join(dir, 'corrupt.json')
    const data = Buffer.from(JSON.stringify(json))
    data[data.indexOf(json.appVersion)] = 0xff
    writeFileSync(path, data)
    expect(readBackupFile(path, 1)).toMatchObject({ ok: false, code: 'INVALID_BACKUP' })
  })
})
