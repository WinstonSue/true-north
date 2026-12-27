/** Cold-start launcher preserves workspace paths without evaluating shell syntax. */
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { developmentLauncher, prepareDevelopmentApp, type DevelopmentAppOptions } from '../scripts/development-app.ts'

const commands = vi.hoisted(() => ({ execFileSync: vi.fn<(command: string, args: readonly string[]) => Buffer>() }))
vi.mock('node:child_process', () => ({ execFileSync: commands.execFileSync }))
const { execFileSync: runFixtureShell } = await vi.importActual<typeof import('node:child_process')>('node:child_process')

beforeEach(() => {
  commands.execFileSync.mockReset()
  commands.execFileSync.mockImplementation((command) => { throw new Error(`Unexpected system command: ${command}`) })
})

function bundleFixture() {
  const root = mkdtempSync(join(tmpdir(), 'true-north-development-app-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const source = join(root, 'Electron.app')
  const electron = join(source, 'Contents', 'MacOS', 'Electron')
  mkdirSync(join(source, 'Contents', 'MacOS'), { recursive: true })
  mkdirSync(join(source, 'Contents', 'Resources'), { recursive: true })
  writeFileSync(electron, 'fake Electron executable')
  writeFileSync(join(source, 'Contents', 'Info.plist'), JSON.stringify({
    CFBundleName: 'Electron', CFBundleURLTypes: [{ CFBundleURLSchemes: ['dsh'] }],
  }))
  const options: DevelopmentAppOptions = {
    electron, appRoot: join(root, 'workspace'), directory: join(root, 'development'),
    home: join(root, 'original Harness home'), userData: join(root, 'browser data'),
    primaryRuntime: join(root, 'primary runtime override'),
    mainPort: 9229, rendererPort: 9222, hostPort: 9230, openDevtools: '0',
  }
  mkdirSync(options.home)
  writeFileSync(join(options.home, 'retained'), 'keep original data')
  const bundle = join(options.directory, '知止开发版.app')
  commands.execFileSync.mockImplementation((command, args) => {
    if (command === '/usr/bin/ditto') {
      const [from, to] = args
      if (!from || !to) throw new Error('Fake copy requires source and destination')
      cpSync(from, to, { recursive: true })
    } else if (command === '/usr/bin/plutil') {
      const [operation, key, format, value, path] = args
      if (operation !== '-replace' || !key || format !== '-json' || !value || !path)
        throw new Error('Unexpected fake property-list operation')
      const contents = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
      contents[key] = JSON.parse(value)
      writeFileSync(path, JSON.stringify(contents))
    } else if (command !== '/usr/bin/codesign'
      && command !== '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister') {
      throw new Error(`Unexpected system command: ${command}`)
    }
    return Buffer.alloc(0)
  })
  return { root, source, options, bundle, stamp: join(bundle, 'Contents', 'Resources', 'dsh-development.json') }
}

it('prepares a product-owned development bundle without inheriting URL handlers or changing original data', () => {
  const f = bundleFixture()
  const icons = join(f.options.appRoot, 'resources', 'true-north')
  mkdirSync(icons, { recursive: true })
  writeFileSync(join(icons, 'app-dev.icns'), 'dev')
  writeFileSync(join(icons, 'app.icns'), 'production')
  const previousBundle = join(f.options.directory, 'Harness Dev.app')
  mkdirSync(previousBundle, { recursive: true })
  writeFileSync(join(previousBundle, 'retained'), 'keep previous bundle')
  const sourcePlist = readFileSync(join(f.source, 'Contents', 'Info.plist'), 'utf8')
  const executable = prepareDevelopmentApp(f.options)
  expect(executable).toBe(join(f.bundle, 'Contents', 'MacOS', 'true-north-desktop-dev'))
  expect(JSON.parse(readFileSync(join(f.bundle, 'Contents', 'Info.plist'), 'utf8'))).toEqual({
    CFBundleIdentifier: `app.truenorth.desktop.dev.${createHash('sha256').update(f.options.appRoot).digest('hex').slice(0, 12)}`,
    CFBundleName: '知止开发版', CFBundleDisplayName: '知止开发版', CFBundleExecutable: 'true-north-desktop-dev',
    CFBundleURLTypes: [], CFBundleIconFile: 'app.icns',
  })
  expect(readFileSync(join(f.bundle, 'Contents', 'Resources', 'app.icns'), 'utf8')).toBe('dev')
  expect(readFileSync(executable, 'utf8')).toBe(developmentLauncher(f.options, f.bundle))
  if (process.platform !== 'win32') expect(statSync(executable).mode & 0o777).toBe(0o755)
  expect(readFileSync(join(f.options.home, 'retained'), 'utf8')).toBe('keep original data')
  expect(readFileSync(join(previousBundle, 'retained'), 'utf8')).toBe('keep previous bundle')
  expect(readFileSync(join(f.source, 'Contents', 'Info.plist'), 'utf8')).toBe(sourcePlist)
  expect(commands.execFileSync.mock.calls.at(-2)).toEqual(['/usr/bin/codesign', ['--force', '--deep', '--sign', '-', f.bundle], { stdio: 'pipe' }])
  expect(commands.execFileSync.mock.calls.at(-1)).toEqual([
    '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-f', f.bundle],
  ])
})

it('reuses matching prepared files and rebuilds only its own bundle when cold-start settings change', () => {
  const f = bundleFixture()
  prepareDevelopmentApp(f.options)
  const saved = JSON.parse(readFileSync(f.stamp, 'utf8')) as { values: { CFBundleURLTypes: unknown[] } }
  expect(saved.values.CFBundleURLTypes).toEqual([])
  commands.execFileSync.mockClear()
  prepareDevelopmentApp(f.options)
  expect(commands.execFileSync.mock.calls).toEqual([[
    '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-f', f.bundle],
  ]])
  commands.execFileSync.mockClear()
  const changed = { ...f.options, userData: join(f.root, 'other browser data') }
  const executable = prepareDevelopmentApp(changed)
  expect(commands.execFileSync.mock.calls[0]).toEqual(['/usr/bin/ditto', [f.source, f.bundle]])
  expect(readFileSync(executable, 'utf8')).toBe(developmentLauncher(changed, f.bundle))
  expect(readFileSync(join(f.options.home, 'retained'), 'utf8')).toBe('keep original data')
})

it('keeps workspace identities separate and never registers an app after preparation fails', () => {
  const f = bundleFixture()
  prepareDevelopmentApp(f.options)
  const initial = JSON.parse(readFileSync(f.stamp, 'utf8')) as { values: { CFBundleIdentifier: string } }
  prepareDevelopmentApp({ ...f.options, appRoot: join(f.root, 'another workspace') })
  const changed = JSON.parse(readFileSync(f.stamp, 'utf8')) as typeof initial
  expect(changed.values.CFBundleIdentifier).not.toBe(initial.values.CFBundleIdentifier)
  commands.execFileSync.mockClear()
  commands.execFileSync.mockImplementation(() => { throw new Error('copy failed') })
  expect(() => prepareDevelopmentApp(f.options)).toThrow('copy failed')
  expect(commands.execFileSync).toHaveBeenCalledExactlyOnceWith('/usr/bin/ditto', [f.source, f.bundle])
})

it.skipIf(process.platform === 'win32')('passes literal workspace paths and cold-start settings to Electron', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-development-app-'))
  onTestFinished(() => { rmSync(root, { recursive: true, force: true }) })
  const bundle = join(root, "Harness ' $(false).app")
  const binary = join(bundle, 'Contents', 'MacOS', 'Electron')
  mkdirSync(join(bundle, 'Contents', 'MacOS'), { recursive: true })
  writeFileSync(binary, '#!/bin/sh\nprintf "%s\\n" "$DSH_HOME" "$DSH_DESKTOP_DEV_APP" "$DSH_DESKTOP_OPEN_DEVTOOLS" "$DSH_DESKTOP_PRIMARY_RUNTIME_DIR" "$@"\n', { mode: 0o755 })
  const launcher = join(root, 'launcher')
  const home = join(root, "home ' $(false)")
  const primaryRuntime = join(root, "runtime override ' $(false)")
  writeFileSync(launcher, developmentLauncher({ electron: binary, appRoot: root, directory: root,
    home, primaryRuntime, userData: join(root, 'browser data'), mainPort: 9229, rendererPort: 9222, hostPort: 9230, openDevtools: '0' }, bundle))
  const result = runFixtureShell('/bin/sh', [launcher, '--test-launch-argument'], { encoding: 'utf8', env: {} })
  expect(result.trimEnd().split('\n')).toEqual([home, '1', '0', primaryRuntime, '--inspect=127.0.0.1:9229',
    '--remote-debugging-port=9222', `--user-data-dir=${join(root, 'browser data')}`, root, '--test-launch-argument'])
})
