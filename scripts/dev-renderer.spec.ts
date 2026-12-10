import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { writeClientBuildRecord } from './client-build-environment.ts'
import {
  devRendererBuildEnvironment,
  discoverLibraryDirs,
  discoverPluginDirs,
  parseDevRendererArguments,
  StageSupervisor,
  runRendererWatch,
  watchClientPlugins,
} from './dev-renderer.ts'
import type { ClientPluginWatch, StageHandle } from './dev-renderer.ts'

/** A stage double that exits only on the listed signals or an explicit exit code. */
function fakeStage(name: string, exitOn: readonly NodeJS.Signals[]): {
  handle: StageHandle
  signals: NodeJS.Signals[]
  exit: (code: number) => void
} {
  const exit = Promise.withResolvers<number | null>()
  const signals: NodeJS.Signals[] = []
  return {
    handle: {
      name,
      exited: exit.promise,
      kill(signal) {
        signals.push(signal)
        if (exitOn.includes(signal)) exit.resolve(null)
      },
    },
    signals,
    exit: (code) => { exit.resolve(code) },
  }
}

describe('StageSupervisor', () => {
  it('reports a stage that exits on its own', async () => {
    const stale: [string, number | null][] = []
    const supervisor = new StageSupervisor((name, code) => { stale.push([name, code]) })
    const tsc = fakeStage('tsc', ['SIGTERM'])
    supervisor.add(tsc.handle)
    tsc.exit(2)
    await tsc.handle.exited
    expect(stale).toEqual([['tsc', 2]])
  })

  it('forwards one signal, escalates survivors after the grace period, and reports none of them', async () => {
    const stale: string[] = []
    const supervisor = new StageSupervisor((name) => { stale.push(name) })
    const polite = fakeStage('vite', ['SIGTERM'])
    const stubborn = fakeStage('renderer', ['SIGKILL'])
    supervisor.add(polite.handle)
    supervisor.add(stubborn.handle)
    await supervisor.stop({ signal: 'SIGTERM', graceMs: 20 })
    expect(polite.signals).toEqual(['SIGTERM'])
    expect(stubborn.signals).toEqual(['SIGTERM', 'SIGKILL'])
    expect(stale).toEqual([])
  })

  it('waits for stages the terminal already interrupted before signaling survivors', async () => {
    const supervisor = new StageSupervisor(() => { throw new Error('unexpected stale report') })
    const interrupted = fakeStage('tsdown', [])
    const survivor = fakeStage('renderer', ['SIGTERM'])
    supervisor.add(interrupted.handle)
    supervisor.add(survivor.handle)
    const stopping = supervisor.stop({ graceMs: 20 })
    interrupted.exit(130)
    await stopping
    expect(interrupted.signals).toEqual([])
    expect(survivor.signals).toEqual(['SIGTERM'])
  })
})

describe('parseDevRendererArguments', () => {
  it('builds before watching with native file notifications by default', () => {
    expect(parseDevRendererArguments([])).toEqual({ skipBuild: false, pollInterval: undefined })
  })

  it('reads the polling interval with its 500ms default', () => {
    expect(parseDevRendererArguments(['--poll']).pollInterval).toBe(500)
    expect(parseDevRendererArguments(['--poll=250']).pollInterval).toBe(250)
    expect(parseDevRendererArguments(['--', '--skip-build'])).toEqual({ skipBuild: true, pollInterval: undefined })
  })

  it.each(['--poll=abc', '--poll=0', '--poll=-5', '--poll=1.5'])('rejects the polling interval %s', (flag) => {
    expect(() => parseDevRendererArguments([flag])).toThrow(`invalid --poll interval "${flag}"`)
  })

  it.each(['--no-open', '--port', '--no-serve'])('rejects removed browser/server flag %s', (flag) => {
    expect(() => parseDevRendererArguments([flag])).toThrow('this command only rebuilds renderer assets')
  })
})

it('samples one local environment at startup without validating watcher outputs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-dev-renderer-environment-'))
  try {
    await mkdir(join(root, 'apps/desktop-renderer/dist'), { recursive: true })
    await mkdir(join(root, 'packages/client/example/lib'), { recursive: true })
    await writeFile(join(root, 'package.json'), JSON.stringify({ version: '1.2.3' }))
    await writeFile(join(root, 'apps/desktop-renderer/dist/index.html'), '<main></main>')
    await writeFile(join(root, 'packages/client/example/lib/client.js'), 'module.exports = {}\n')
    writeClientBuildRecord(root, {
      DSH_CLIENT_BUILD_PROFILE: 'official',
      DSH_CLIENT_COMMIT_HASH: 'fffffff',
      DSH_CLIENT_TITLE: 'DeepSeek Harness',
      DSH_CLIENT_VERSION: '1.2.2',
    })
    await writeFile(join(root, 'packages/client/example/lib/client.js'), 'module.exports = { changed: true }\n')

    expect(devRendererBuildEnvironment(root, {
      PATH: '/bin',
      DSH_BUILD_CLIENT_PROFILE: 'official',
      DSH_CLIENT_COMMIT_HASH: 'abc1234',
      DSH_CLIENT_EXTRA: 'launch-value',
    })).toEqual({
      PATH: '/bin',
      DSH_CLIENT_COMMIT_HASH: 'abc1234',
      DSH_CLIENT_EXTRA: 'launch-value',
      DSH_CLIENT_VERSION: '1.2.3',
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('discovers dsh.client packages with sibling roles', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-dev-renderer-discovery-'))
  try {
    const current = join(root, 'packages', 'client', 'current')
    await mkdir(current, { recursive: true })
    await writeFile(join(current, 'package.json'), JSON.stringify({
      dsh: {
        bundle: { patch: './cordis.patch.yml' },
        client: { platform: 'web' },
        profile: { bundles: [] },
      },
    }))

    expect(discoverPluginDirs(root)).toEqual(['packages/client/current'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('discovers client-preset packages the shell links, excluding loader-delivered and test infrastructure', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-dev-renderer-library-'))
  try {
    const write = async (dir: string, manifest: unknown, config: string): Promise<void> => {
      await mkdir(join(root, dir), { recursive: true })
      await writeFile(join(root, dir, 'package.json'), JSON.stringify(manifest))
      await writeFile(join(root, dir, 'tsdown.config.ts'), config)
    }
    const clientPreset = "import { clientLibrary } from '../tsdown.client.ts'\nexport default clientLibrary(import.meta.dirname, [])\n"

    // Linked by the compile shell: client preset, no loader-delivered half.
    await write('packages/client/linked', {}, clientPreset)
    // Loader-delivered: discoverPluginDirs owns it, so it must not appear twice.
    await write('packages/client/delivered', { dsh: { client: { platform: 'web' } } }, clientPreset)
    // Test infrastructure builds through the preset but never enters the shell graph.
    await write('packages/test-support/harness', {}, clientPreset)
    // Host package with its own config: not a client-face build at all.
    await write('packages/host/server', {}, "import { defineConfig } from 'tsdown'\nexport default defineConfig({})\n")

    expect(discoverLibraryDirs(root)).toEqual(['packages/client/linked'])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('rebuilds a client-plugin bundle after its source changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-dev-renderer-watch-'))
  let watch: ClientPluginWatch | undefined
  try {
    await symlink(join(import.meta.dirname, '..', 'node_modules'), join(root, 'node_modules'), 'dir')
    await writeFile(join(root, 'package.json'), JSON.stringify({ name: '@dsh-test/dev-web-watch', private: true, type: 'module' }))
    await writeFile(join(root, 'tsdown.config.ts'), `
import { defineConfig } from 'tsdown'
export default defineConfig({
  entry: { client: 'src.ts' }, outDir: 'lib', format: 'cjs', platform: 'browser', dts: false, clean: false,
  outputOptions: { entryFileNames: 'client.js' },
  hooks: { 'build:done': async () => {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(new URL('./hook-complete', import.meta.url), 'ready')
  } },
})
`)
    const sourcePath = join(root, 'src.ts')
    const bundlePath = join(root, 'lib/client.js')
    await writeFile(sourcePath, 'export const version = "watch-v1"\n')
    watch = await watchClientPlugins(root, ['.'], 50)
    await watch.ready
    expect(await readFile(bundlePath, 'utf8')).toContain('watch-v1')
    expect(await readFile(join(root, 'hook-complete'), 'utf8')).toBe('ready')

    await new Promise(resolve => setTimeout(resolve, 1_000))
    await writeFile(sourcePath, `export const version = "watch-v2-${'x'.repeat(100)}"\n`)
    await expect.poll(async () => (await readFile(bundlePath, 'utf8')).includes('watch-v2-'), {
      timeout: 10_000,
    }).toBe(true)
  } finally {
    await watch?.[Symbol.asyncDispose]()
    await rm(root, { recursive: true, force: true })
  }
}, 20_000)

it('stops before the first plugin build succeeds and awaits acquisition, child exit, and watcher disposal', async () => {
  const acquisition = Promise.withResolvers<ClientPluginWatch>()
  const initialBuild = Promise.withResolvers<undefined>()
  const shutdown = Promise.withResolvers<number>()
  const childExit = Promise.withResolvers<number | null>()
  const childStopped = Promise.withResolvers<undefined>()
  const disposing = Promise.withResolvers<undefined>()
  const disposed = Promise.withResolvers<undefined>()
  const startRenderer = vi.fn()
  const supervisor = new StageSupervisor(() => { throw new Error('unexpected stage exit') })
  supervisor.add({
    name: 'tsc', exited: childExit.promise,
    kill(signal) { expect(signal).toBe('SIGTERM'); childStopped.resolve(undefined) },
  })
  let finished = false
  const running = runRendererWatch(acquisition.promise, shutdown.promise,
    () => supervisor.stop({ signal: 'SIGTERM', graceMs: 60_000 }), startRenderer)
    .finally(() => { finished = true })
  const watch: ClientPluginWatch = {
    ready: initialBuild.promise,
    async [Symbol.asyncDispose]() { disposing.resolve(undefined); await disposed.promise },
  }
  shutdown.resolve(0)
  try {
    await childStopped.promise
    expect(finished).toBe(false)
    acquisition.resolve(watch)
    childExit.resolve(0)
    await disposing.promise
    expect(finished).toBe(false)
    expect(startRenderer).not.toHaveBeenCalled()
  } finally {
    acquisition.resolve(watch)
    childExit.resolve(0)
    disposed.resolve(undefined)
    await expect(running).resolves.toBe(0)
  }
})

it('drains every acquired resource and retains both readiness and cleanup failures', async () => {
  const initialBuild = Promise.withResolvers<undefined>()
  const failure = new Error('initial build failed')
  const cleanupFailure = new Error('watcher cleanup failed')
  const stopStages = vi.fn(async () => {})
  const dispose = vi.fn(async () => { throw cleanupFailure })
  const startRenderer = vi.fn()
  const running = runRendererWatch(Promise.resolve({ ready: initialBuild.promise, [Symbol.asyncDispose]: dispose }),
    Promise.withResolvers<number>().promise, stopStages, startRenderer)
  const rejected = expect(running).rejects.toMatchObject({ errors: [failure, cleanupFailure] })
  initialBuild.reject(failure)
  await rejected
  expect(stopStages).toHaveBeenCalledOnce()
  expect(dispose).toHaveBeenCalledOnce()
  expect(startRenderer).not.toHaveBeenCalled()
})

it('stops already-started child stages after watcher acquisition rejects', async () => {
  const failure = new Error('watcher acquisition failed')
  const stopStages = vi.fn(async () => {})
  const startRenderer = vi.fn()
  await expect(runRendererWatch(Promise.reject(failure), Promise.withResolvers<number>().promise,
    stopStages, startRenderer)).rejects.toBe(failure)
  expect(stopStages).toHaveBeenCalledOnce()
  expect(startRenderer).not.toHaveBeenCalled()
})

it('starts the renderer after readiness and stops its stages before disposing plugin watchers', async () => {
  const shutdown = Promise.withResolvers<number>()
  const order: string[] = []
  const watch: ClientPluginWatch = {
    ready: Promise.resolve(),
    async [Symbol.asyncDispose]() { order.push('plugins disposed') },
  }
  await expect(runRendererWatch(Promise.resolve(watch), shutdown.promise,
    async () => { order.push('stages stopped') },
    () => { order.push('renderer started'); shutdown.resolve(0) })).resolves.toBe(0)
  expect(order).toEqual(['renderer started', 'stages stopped', 'plugins disposed'])
})

it('does not start a ready renderer after shutdown was requested during acquisition', async () => {
  const startRenderer = vi.fn()
  const dispose = vi.fn(async () => {})
  await expect(runRendererWatch(Promise.resolve({ ready: Promise.resolve(), [Symbol.asyncDispose]: dispose }),
    Promise.resolve(0), async () => {}, startRenderer)).resolves.toBe(0)
  expect(startRenderer).not.toHaveBeenCalled()
  expect(dispose).toHaveBeenCalledOnce()
})
