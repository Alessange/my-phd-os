import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { app } from 'electron'
import { AppError, type AppErrorCode } from '@shared/errors'

type VoiceLanguage = 'zh-CN' | 'en-US'

const failures: Record<string, [AppErrorCode, string]> = {
  microphone: [
    'PERMISSION',
    'Allow microphone access in System Settings › Privacy & Security › Microphone.'
  ],
  speech: [
    'PERMISSION',
    'Allow access in System Settings › Privacy & Security › Speech Recognition.'
  ],
  device: ['IO', 'Check the input device in System Settings › Sound and try again.'],
  assets: ['IO', 'Could not install the Apple speech model. Check your connection and try again.'],
  unsupported: [
    'NOT_IMPLEMENTED',
    'On-device recognition is unavailable. Add this language under System Settings › Keyboard › Dictation, or choose another language.'
  ],
  silent: ['VALIDATION', 'No speech detected. Try again when the microphone is ready.'],
  canceled: ['CANCELED', 'Voice capture canceled.'],
  recognizer: ['IO', 'Could not recognize speech on this Mac. Try a shorter command.']
}

// Never pass native diagnostics, arguments or a malformed transcript through IPC/logging.
function failure(name: string): AppError {
  return Object.hasOwn(failures, name)
    ? new AppError(...failures[name])
    : new AppError('IO', 'Could not start voice capture. Reopen My PhD OS and try again.')
}

function decode(output: string): string {
  let result: { text?: unknown; error?: unknown }
  try {
    result = JSON.parse(output)
  } catch {
    throw failure('invalid')
  }
  if (typeof result?.error === 'string') throw failure(result.error)
  if (typeof result?.text !== 'string') throw failure('invalid')
  const transcript = result.text.trim()
  if (!transcript) throw failure('silent')
  if (transcript.length > 1200) throw new AppError('VALIDATION', 'Try a shorter voice command.')
  return transcript
}

let finish: (() => void) | undefined

/** Stop capturing but allow Apple's recognizer to finalize the last few words. */
export function stopVoice(): void {
  finish?.()
}

/** One user-initiated capture at a time. Aborting discards even a partially received result. */
export async function transcribeVoice(
  locale: VoiceLanguage,
  signal: AbortSignal,
  onListening?: () => void
): Promise<string> {
  if (signal.aborted) throw failure('canceled')
  if (process.platform !== 'darwin') {
    throw new AppError('NOT_IMPLEMENTED', 'Voice capture requires macOS.')
  }
  if (finish) throw new AppError('CONFLICT', 'Voice capture is already in progress.')
  const helper = app.isPackaged
    ? join(process.resourcesPath, '..', 'Helpers', 'VoiceCapture')
    : join(app.getAppPath(), 'out', 'voice', 'VoiceCapture')

  const output = await new Promise<string>((resolve, reject) => {
    const child = spawn(helper, ['--listen', locale], { stdio: ['pipe', 'pipe', 'ignore'] })
    let data = ''
    let ready = false
    let settled = false
    const done = (error?: AppError): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      finish = undefined
      if (error) {
        child.kill('SIGKILL')
        reject(error)
      } else resolve(data)
    }
    const abort = (): void => done(failure('canceled'))
    const timeout = (): void =>
      done(
        new AppError(
          'TIMEOUT',
          ready
            ? 'Voice capture timed out. Try a shorter command.'
            : 'On-device speech setup timed out. Check your connection and try again.'
        )
      )
    // The first capture may require a language model download and user permission.
    let timer = setTimeout(timeout, 180_000)
    signal.addEventListener('abort', abort, { once: true })
    child.once('error', () => done(failure('invalid')))
    child.once('close', (code) => done(code === 0 ? undefined : failure('invalid')))
    // A stop press can race with the helper finishing from silence.
    child.stdin.on('error', () => undefined)
    finish = () => {
      if (!ready) return abort()
      child.stdin.write('stop\n')
    }
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (settled) return
      data += chunk
      if (data.length > 16_384) return done(failure('invalid'))
      if (!ready && data.startsWith('listening\n')) {
        ready = true
        data = data.slice('listening\n'.length)
        clearTimeout(timer)
        timer = setTimeout(timeout, 55_000)
        onListening?.()
      }
    })
  })
  if (signal.aborted) throw failure('canceled')
  return decode(output)
}
