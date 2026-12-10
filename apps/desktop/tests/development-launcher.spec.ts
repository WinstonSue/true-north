/** Development cancellation waits for the owned process close event. */
import { EventEmitter } from 'node:events'
import { spawn, type ChildProcess } from 'node:child_process'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { launchWithRendererWatcher, run } from '../scripts/dev.ts'

vi.mock('node:child_process', async original => ({
  ...await original<typeof import('node:child_process')>(),
  spawn: vi.fn(),
}))

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

it('starts Electron only after the watcher reports that its first builds finished', async () => {
  const watcher = new EventEmitter() as ChildProcess
  onTestFinished(() => { watcher.emit('close', 0, null) })
  vi.mocked(spawn).mockReturnValueOnce(watcher)
  const started = Promise.withResolvers<undefined>()
  const stopping = Promise.withResolvers<undefined>()
  const electron = Promise.withResolvers<undefined>()
  const launch = vi.fn((signal: AbortSignal) => {
    signal.addEventListener('abort', () => { stopping.resolve(undefined) }, { once: true })
    started.resolve(undefined)
    return electron.promise
  })
  const done = launchWithRendererWatcher(launch)
  watcher.emit('message', 'unrelated')
  await Promise.resolve()
  expect(launch).not.toHaveBeenCalled()

  watcher.emit('message', 'renderer-plugins-ready')
  await started.promise
  expect(launch).toHaveBeenCalledOnce()
  electron.resolve(undefined)
  await stopping.promise
  watcher.emit('close', 0, null)
  await done
})

it('reports an early watcher exit without starting Electron', async () => {
  const watcher = new EventEmitter() as ChildProcess
  vi.mocked(spawn).mockReturnValueOnce(watcher)
  const launch = vi.fn(async () => {})
  const done = launchWithRendererWatcher(launch)
  watcher.emit('close', 1, null)
  await expect(done).rejects.toThrow('renderer watcher exited with 1')
  expect(launch).not.toHaveBeenCalled()
})

it('cancels before readiness and waits for the watcher to close', async () => {
  const watcher = new EventEmitter() as ChildProcess
  onTestFinished(() => { watcher.emit('close', 0, null) })
  vi.mocked(spawn).mockReturnValueOnce(watcher)
  const launch = vi.fn(async () => {})
  let settled = false
  const done = launchWithRendererWatcher(launch).then(() => { settled = true })
  process.listeners('SIGINT').at(-1)!('SIGINT')
  watcher.emit('message', 'renderer-plugins-ready')
  await Promise.resolve()
  await Promise.resolve()
  expect(launch).not.toHaveBeenCalled()
  expect(settled).toBe(false)
  watcher.emit('close', 0, null)
  await done
})

it('keeps cancellation pending until Electron closes', async () => {
  const child = new EventEmitter() as ChildProcess
  onTestFinished(() => { child.emit('close', 0, null) })
  const kill = vi.fn(() => true)
  child.kill = kill
  vi.mocked(spawn).mockReturnValueOnce(child)
  const abort = new AbortController()
  const failure = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })
  let outcome = 'pending'
  const done = run('electron', ['app'], '/workspace', {}, abort.signal)
  void done.then(() => { outcome = 'resolved' }, () => { outcome = 'rejected' })
  abort.abort()
  child.emit('error', failure)
  await Promise.resolve()
  await Promise.resolve()
  expect(outcome).toBe('pending')
  child.emit('exit', 0, null)
  await Promise.resolve()
  expect(outcome).toBe('pending')
  child.emit('close', 0, null)
  await expect(done).rejects.toBe(failure)
})

it('preserves a spawn error and waits for its close event', async () => {
  const child = new EventEmitter() as ChildProcess
  onTestFinished(() => { child.emit('close', 0, null) })
  vi.mocked(spawn).mockReturnValueOnce(child)
  const failure = Object.assign(new Error('not found'), { code: 'ENOENT' })
  let settled = false
  const done = run('missing', [], '/workspace')
  void done.catch(() => { settled = true })
  child.emit('error', failure)
  await Promise.resolve()
  await Promise.resolve()
  expect(settled).toBe(false)
  child.emit('close', -2, null)
  await expect(done).rejects.toBe(failure)
})

it('escalates an unresponsive cancelled child and still waits for close', async () => {
  vi.useFakeTimers()
  const child = new EventEmitter() as ChildProcess
  onTestFinished(() => { child.emit('close', 0, null) })
  const kill = vi.fn(() => true)
  child.kill = kill
  vi.mocked(spawn).mockReturnValueOnce(child)
  const abort = new AbortController()
  const done = run('electron', ['app'], '/workspace', {}, abort.signal)
  void done.catch((_error: unknown) => { /* The assertion below owns the rejection. */ })
  abort.abort()
  await vi.advanceTimersByTimeAsync(25_000)
  expect(kill).toHaveBeenCalledExactlyOnceWith('SIGKILL')
  child.emit('close', null, 'SIGKILL')
  await expect(done).rejects.toThrow('exited with SIGKILL')
  expect(vi.getTimerCount()).toBe(0)
})
