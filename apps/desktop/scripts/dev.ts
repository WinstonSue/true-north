/** Build and launch the unpackaged Electron shell against the current workspace. */

import { spawn, execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { DESKTOP_HOST_PROTOCOL_VERSION } from '../src/host-protocol.ts'
import type { DesktopRelease } from '../src/release.ts'
import { developmentRuntimeDirectory, resolveDesktopBuildTarget } from './desktop-build-paths.mjs'
import { prepareDevelopmentProject } from './development-project.ts'
import { prepareDevelopmentApp } from './development-app.ts'
import { preparePrimaryRuntime } from './prepare-primary-runtime.ts'

const APP_ROOT = resolve(import.meta.dirname, '..')
const REPOSITORY_ROOT = resolve(APP_ROOT, '..', '..')
const BUILD_ROOT = join(APP_ROOT, '.desktop-build')
const DEVELOPMENT_ROOT = join(BUILD_ROOT, 'development')

interface PackageManifest {
  readonly version?: string
}

function packageVersion(path: string, subject: string): string {
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as PackageManifest
  if (typeof manifest.version !== 'string') throw new Error(`desktop development: ${subject} has no version`)
  return manifest.version
}

function debugPort(name: string, fallback: number): number {
  const value = process.env[name]
  if (value === undefined || value === '') return fallback
  const port = Number(value)
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`desktop development: ${name} must be an integer from 1 through 65535`)
  }
  return port
}

/**
 * Run a development child through process close, including cancellation teardown.
 * @param command - Executable to launch.
 * @param args - Literal child arguments.
 * @param cwd - Child working directory.
 * @param environment - Child environment.
 * @param signal - Cancellation that requests termination and waits for process close.
 * @returns Completion after the child closes, rejecting its launch or execution failure.
 */
export async function run(
  command: string,
  args: readonly string[],
  cwd: string,
  environment = process.env,
  signal?: AbortSignal,
): Promise<void> {
  await new Promise<void>((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd, env: environment, stdio: 'inherit', signal })
    let failure: Error | undefined
    let terminationTimer: ReturnType<typeof setTimeout> | undefined
    const failed = (error: Error): void => { failure ??= error }
    const cancelled = (): void => {
      // Electron's Host teardown has a 20-second escalation budget.
      terminationTimer = setTimeout(() => { child.kill('SIGKILL') }, 25_000)
    }
    child.on('error', failed)
    child.once('close', (code, exitSignal) => {
      clearTimeout(terminationTimer)
      signal?.removeEventListener('abort', cancelled)
      child.off('error', failed)
      if (failure !== undefined) reject(failure)
      else if (code === 0) resolvePromise()
      else reject(new Error(`desktop development: ${args.join(' ')} exited with ${String(code ?? exitSignal)}`))
    })
    if (signal?.aborted) cancelled()
    else signal?.addEventListener('abort', cancelled, { once: true })
  })
}

async function runPackageScript(script: string, cwd: string): Promise<void> {
  const packageManager = process.env.npm_execpath
  if (packageManager === undefined || packageManager === '') {
    throw new Error('desktop development: invoke this launcher through pnpm run dev:desktop or start:desktop')
  }
  await run(process.execPath, [packageManager, 'run', script], cwd)
}

async function launchElectron(signal?: AbortSignal): Promise<void> {
  const require = createRequire(import.meta.url)
  const electron: unknown = require('electron')
  if (typeof electron !== 'string') throw new Error('desktop development: electron executable is unavailable')
  const mainPort = debugPort('DSH_DESKTOP_MAIN_INSPECT_PORT', 9229)
  const rendererPort = debugPort('DSH_DESKTOP_RENDERER_DEBUG_PORT', 9222)
  const hostPort = debugPort('DSH_DESKTOP_HOST_INSPECT_PORT', 9230)
  const home = resolve(process.env.DSH_HOME ?? join(DEVELOPMENT_ROOT, 'home'))
  const userData = resolve(process.env.DSH_DESKTOP_USER_DATA_DIR ?? join(DEVELOPMENT_ROOT, 'electron-user-data'))
  const primaryRuntime = process.env.DSH_DESKTOP_PRIMARY_RUNTIME_DIR ?? developmentRuntimeDirectory()
  const environment: NodeJS.ProcessEnv = {
    ...process.env,
    DSH_HOME: home,
    DSH_DESKTOP_PRIMARY_RUNTIME_DIR: primaryRuntime,
    DSH_DESKTOP_HOST_INSPECT_PORT: String(hostPort),
    DSH_DESKTOP_OPEN_DEVTOOLS: process.env.DSH_DESKTOP_OPEN_DEVTOOLS ?? '1',
    ELECTRON_ENABLE_LOGGING: process.env.ELECTRON_ENABLE_LOGGING ?? '1',
  }
  console.log(`desktop development: DSH_HOME=${home}`)
  console.log(`desktop development: userData=${userData}`)
  console.log(`desktop development: inspectors main=${String(mainPort)}, renderer=${String(rendererPort)}, host=${String(hostPort)}`)
  if (process.platform === 'darwin') {
    const executable = prepareDevelopmentApp({ electron, appRoot: APP_ROOT, directory: DEVELOPMENT_ROOT, home, userData, primaryRuntime,
      mainPort, rendererPort, hostPort, openDevtools: environment.DSH_DESKTOP_OPEN_DEVTOOLS! })
    await run(executable, [], APP_ROOT, environment, signal)
    return
  }
  await run(electron, [
    `--inspect=127.0.0.1:${String(mainPort)}`,
    `--remote-debugging-port=${String(rendererPort)}`,
    `--user-data-dir=${userData}`,
    APP_ROOT,
  ], APP_ROOT, environment, signal)
}

/**
 * Start Electron after the watcher's initial client builds and own the watcher until Electron closes.
 * @param launch - Starts Electron and waits for its process to close on cancellation.
 * @returns Completion after Electron and the watcher have closed.
 */
export async function launchWithRendererWatcher(launch: (signal: AbortSignal) => Promise<void>): Promise<void> {
  const watcher = spawn(process.execPath, ['--import', 'tsx/esm', 'scripts/dev-renderer.ts', '--poll', '--skip-build'], {
    cwd: REPOSITORY_ROOT, stdio: ['inherit', 'inherit', 'inherit', 'ipc'], detached: process.platform !== 'win32',
  })
  const ready = Promise.withResolvers<void>()
  const onMessage = (message: unknown): void => {
    if (message === 'renderer-plugins-ready') ready.resolve()
  }
  watcher.on('message', onMessage)
  let stopping = false
  const exited = new Promise<void>((resolve, reject) => {
    let failure: Error | undefined
    const failed = (error: Error): void => { failure ??= error }
    watcher.on('error', failed)
    watcher.once('close', (code, signal) => {
      watcher.off('error', failed)
      if (stopping) resolve()
      else reject(failure ?? new Error(`desktop development: renderer watcher exited with ${String(code ?? signal)}`))
    })
  })
  const lifetime = new AbortController()
  const interrupted = Promise.withResolvers<void>()
  const interrupt = (): void => { lifetime.abort(); interrupted.resolve() }
  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)
  let electron: Promise<void> | undefined
  try {
    await Promise.race([ready.promise, exited, interrupted.promise])
    if (lifetime.signal.aborted) return
    electron = launch(lifetime.signal)
    await Promise.race([electron, exited])
  } catch (error) {
    if (!lifetime.signal.aborted) throw error
  } finally {
    stopping = true
    lifetime.abort()
    watcher.off('message', onMessage)
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', interrupt)
    try {
      if (watcher.pid !== undefined) {
        if (process.platform === 'win32') {
          if (watcher.exitCode === null && watcher.signalCode === null) {
            await run('taskkill', ['/pid', String(watcher.pid), '/T', '/F'], REPOSITORY_ROOT)
          }
        } else {
          try { process.kill(-watcher.pid, 'SIGTERM') } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
          }
        }
      }
    } finally {
      await Promise.allSettled([electron, exited])
    }
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { 'skip-build': { type: 'boolean', default: false } } })
  if (!values['skip-build']) {
    await runPackageScript('build:artifacts', REPOSITORY_ROOT)
    await runPackageScript('build', APP_ROOT)
  }
  for (const path of [
    join(APP_ROOT, 'lib', 'main.js'),
    join(REPOSITORY_ROOT, 'apps', 'desktop-host', 'lib', 'index.js'),
  ]) {
    if (!existsSync(path)) throw new Error(`desktop development: missing built artifact ${path}`)
  }
  const version = packageVersion(join(APP_ROOT, 'package.json'), 'desktop package')
  const pnpmVersion = packageVersion(join(APP_ROOT, 'node_modules', 'pnpm', 'package.json'), 'pnpm package')
  const release: DesktopRelease = {
    schemaVersion: 1,
    version,
    hostProtocolVersion: DESKTOP_HOST_PROTOCOL_VERSION,
    nodeVersion: execFileSync(createRequire(import.meta.url)('electron') as string, ['-p', 'process.versions.node'],
      { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).trim(),
    pnpmVersion,
  }
  prepareDevelopmentProject({
    projectDir: join(DEVELOPMENT_ROOT, 'project'),
    cliDir: join(REPOSITORY_ROOT, 'apps', 'cli'),
    hostDir: join(REPOSITORY_ROOT, 'apps', 'desktop-host'),
    dependencyDir: join(REPOSITORY_ROOT, 'node_modules', '.pnpm', 'node_modules'),
    release,
    target: resolveDesktopBuildTarget(),
  })
  await preparePrimaryRuntime()
  if (values['skip-build']) await launchElectron()
  else await launchWithRendererWatcher(launchElectron)
}

if (import.meta.main) await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
