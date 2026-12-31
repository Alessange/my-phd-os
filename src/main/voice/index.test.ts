import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stopVoice, transcribeVoice } from './index'

const { spawn, app } = vi.hoisted(() => ({
  spawn: vi.fn(),
  app: { isPackaged: true, getAppPath: () => '/project' }
}))

vi.mock('node:child_process', () => ({ spawn }))
vi.mock('electron', () => ({ app }))

const makeChild = (): EventEmitter & {
  stdin: PassThrough
  stdout: PassThrough
  kill: ReturnType<typeof vi.fn>
} =>
  Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kill: vi.fn()
  })

describe('on-device speech process', () => {
  let child: ReturnType<typeof makeChild>
  let controller: AbortController

  beforeEach(() => {
    vi.stubGlobal(
      'process',
      Object.create(process, {
        platform: { value: 'darwin' },
        resourcesPath: { value: '/My PhD OS.app/Contents/Resources' }
      })
    )
    app.isPackaged = true
    controller = new AbortController()
    child = makeChild()
    spawn.mockReset().mockReturnValue(child)
  })

  afterEach(() => {
    controller.abort()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('uses a fixed helper, announces readiness once and allows a graceful stop', async () => {
    const ready = vi.fn()
    const result = transcribeVoice('zh-CN', controller.signal, ready)
    expect(spawn).toHaveBeenCalledWith(
      join('/My PhD OS.app/Contents/Helpers', 'VoiceCapture'),
      ['--listen', 'zh-CN'],
      { stdio: ['pipe', 'pipe', 'ignore'] }
    )
    child.stdout.write('listen')
    expect(ready).not.toHaveBeenCalled()
    child.stdout.write('ing\n')
    expect(ready).toHaveBeenCalledTimes(1)
    await expect(transcribeVoice('en-US', controller.signal)).rejects.toMatchObject({
      code: 'CONFLICT'
    })
    stopVoice()
    expect(child.stdin.read().toString()).toBe('stop\n')
    child.stdout.write(JSON.stringify({ text: ' 喝咖啡花了十五元 ' }))
    child.emit('close', 0)
    await expect(result).resolves.toBe('喝咖啡花了十五元')
    expect(child.kill).not.toHaveBeenCalled()
  })

  it('never starts a canceled capture and discards in-flight data on cancel', async () => {
    await expect(transcribeVoice('en-US', AbortSignal.abort())).rejects.toMatchObject({
      code: 'CANCELED'
    })
    expect(spawn).not.toHaveBeenCalled()
    app.isPackaged = false
    const result = transcribeVoice('en-US', controller.signal)
    expect(spawn.mock.calls[0][0]).toBe(join('/project', 'out', 'voice', 'VoiceCapture'))
    child.stdout.write('listening\n{"text":"private"}')
    controller.abort()
    child.emit('close', 0)
    await expect(result).rejects.toMatchObject({ code: 'CANCELED' })
    expect(child.kill).toHaveBeenCalledWith('SIGKILL')
  })

  it.each([
    ['{"error":"microphone"}', 'PERMISSION'],
    ['{"error":"speech"}', 'PERMISSION'],
    ['{"error":"assets"}', 'IO'],
    ['{"error":"unsupported"}', 'NOT_IMPLEMENTED'],
    ['{"error":"silent"}', 'VALIDATION'],
    ['unexpected private diagnostic', 'IO'],
    ['{"error":"constructor"}', 'IO']
  ])('sanitizes response %s', async (data, code) => {
    const result = transcribeVoice('en-US', controller.signal)
    child.stdout.write(data)
    child.emit('close', 0)
    await expect(result).rejects.toMatchObject({
      code,
      message: expect.not.stringContaining('private')
    })
  })

  it('enforces a hard capture timeout even after a long first setup', async () => {
    vi.useFakeTimers()
    const result = transcribeVoice('en-US', controller.signal)
    vi.advanceTimersByTime(160_000)
    child.stdout.write('listening\n')
    vi.advanceTimersByTime(55_000)
    await expect(result).rejects.toMatchObject({ code: 'TIMEOUT' })
    expect(child.kill).toHaveBeenCalledOnce()
  })
})
