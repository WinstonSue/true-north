import { execFileSync } from 'node:child_process'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import { finishMacDiskImage } from '../scripts/package-target.ts'

vi.mock('node:child_process', async original => ({ ...await original<typeof import('node:child_process')>(), execFileSync: vi.fn() }))
vi.mock('node:fs', async original => ({ ...await original<typeof import('node:fs')>(), rmSync: vi.fn() }))
beforeEach(() => { vi.clearAllMocks() })

it.each([['arm64', 'mac-arm64'], ['x64', 'mac']] as const)('removes only the verified %s staging app', (arch, folder) => {
  finishMacDiskImage('out', arch, 'release.dmg')
  const app = join('out', folder, '知止.app')
  expect(execFileSync).toHaveBeenNthCalledWith(1, '/usr/bin/hdiutil', ['verify', 'release.dmg'])
  expect(execFileSync).toHaveBeenNthCalledWith(2, expect.stringMatching(/lsregister$/u), ['-u', app], { stdio: 'pipe' })
  expect(rmSync).toHaveBeenCalledExactlyOnceWith(app, { recursive: true })
})

it('preserves staging when verification fails', () => {
  vi.mocked(execFileSync).mockImplementationOnce(() => { throw new Error('invalid image') })
  expect(() => { finishMacDiskImage('out', 'arm64', 'bad.dmg') }).toThrow('invalid image')
  expect(execFileSync).toHaveBeenCalledTimes(1)
  expect(rmSync).not.toHaveBeenCalled()
})

it('cleans an unregistered app but retains it on other registry failures', () => {
  for (const code of [-10814, -1]) {
    vi.mocked(execFileSync).mockImplementationOnce(() => Buffer.alloc(0)).mockImplementationOnce(() => {
      throw Object.assign(new Error('registry'), { output: [null, Buffer.from(`failed: ${code}\n`)] })
    })
    const finish = () => { finishMacDiskImage('out', 'arm64', 'release.dmg') }
    if (code === -10814) finish()
    else expect(finish).toThrow('registry')
  }
  expect(rmSync).toHaveBeenCalledTimes(1)
})
