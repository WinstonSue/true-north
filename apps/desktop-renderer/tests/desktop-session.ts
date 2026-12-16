/** Normal Electron application fixture for recorded command and interaction acceptance. */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron, type ElectronApplication, type Page } from 'playwright'
import { expect } from 'vitest'
import { initProfile } from '@deepseek-ai/dsh-app-boot'
import { DESKTOP_PROFILE_BUNDLES } from '@deepseek-ai/dsh-official-bundles'
import { latestPersistedSessionPaths, materializeProfilePatch } from '@deepseek-ai/dsh-session-snapshot'
import { prepareDevelopmentProject } from '../../desktop/scripts/development-project.ts'
import { developmentRuntimeDirectory, resolveDesktopBuildTarget } from '../../desktop/scripts/desktop-build-paths.mjs'
import { DESKTOP_HOST_PROTOCOL_VERSION } from '../../desktop/src/host-protocol.ts'
import { REPO_ROOT } from './support.ts'

const APP_ROOT = join(REPO_ROOT, 'apps/desktop')

/**
 * Wait for the workspace to open directly in an isolated desktop profile without credentials.
 * @param app - The normal Electron application under test.
 * @returns The visible workspace with its composer ready for input.
 */
export async function waitForDesktopWorkspace(app: ElectronApplication): Promise<Page> {
  await expect.poll(() => app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().some(window => window.isVisible() && window.webContents.getURL() === 'dsh-app://app/'),
  ), { timeout: 60_000 }).toBe(true)
  const page = app.windows().find(window => window.url() === 'dsh-app://app/')
  if (page === undefined) throw new Error('Desktop did not open its local application document')
  await page.locator('[data-composer-input]').first().waitFor({ timeout: 30_000 })
  expect(app.windows().some(window => window.url().includes('welcome'))).toBe(false)
  return page
}

/**
 * Issue an existing Remote operation through the authenticated Desktop document.
 * @param page - Normal dsh-app application page.
 * @param method - Registered Remote service and method.
 * @param args - Named arguments expected by that operation.
 * @returns Its public response value; rejects with the reported failure on an error response.
 */
export async function desktopRemote(page: Page, method: string, args: object): Promise<unknown> {
  return page.evaluate(async ({ method, args, rpcId }) => {
    const response = await fetch(`/api/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId, method, payload: { args } }) })
    const result = await response.json() as { result: { ok: boolean; value?: unknown; error?: unknown } }
    if (!result.result.ok) throw new Error(`${method}: ${JSON.stringify(result.result.error)}`)
    return result.result.value
  }, { method, args, rpcId: randomUUID() })
}

/** Isolated normal Desktop instance and durable Session reads; no test-only process entrypoint. */
export interface DesktopSessionFixture {
  readonly application: ElectronApplication
  readonly page: Page
  readonly home: string
  readonly workspace: string
  /** Read the current writer output.
   * @param id - Selected Session identity.
   * @returns The latest checkpoint, or undefined before its first persistence.
   */
  readSession(id: string): Promise<string | undefined>
  /** Stop the normal application and flush its Sessions.
   * @returns When Electron has exited; the private home remains available for verification.
   */
  stop(): Promise<void>
  /** Close Electron and remove only this fixture's private directories.
   * @returns When process teardown and owned-path cleanup have both settled.
   */
  close(): Promise<void>
}

/**
 * Launch Desktop normally with an isolated profile and recorded model configuration.
 * @param patches - Ordered authored fixture patches materialized into the private Desktop profile.
 * @param environment - Replay inputs supplied only to this Electron process and its Host.
 * @param prepareWorkspace - Seed private external fixtures before the normal Host loads its configured providers.
 * @returns The connected application and its independently readable persistence.
 */
export async function launchDesktopSession(
  patches: readonly string[], environment: Readonly<Record<string, string>>,
  prepareWorkspace?: (workspace: string) => Promise<void>,
): Promise<DesktopSessionFixture> {
  const world = await mkdtemp(join(tmpdir(), 'true-north-native-session-'))
  const workspace = join(world, 'workspace')
  const home = join(workspace, '.dsh')
  const persistence = join(home, 'sessions')
  let application: ElectronApplication | undefined
  try {
    await mkdir(workspace)
    await prepareWorkspace?.(workspace)
    const profile = join(home, 'profiles', 'desktop')
    initProfile(profile, DESKTOP_PROFILE_BUNDLES)
    const materialized = patches.map((patch, index) => materializeProfilePatch(patch, workspace, 'desktop', world, index))
    const authored = await Promise.all(materialized.map(file => readFile(file, 'utf8')))
    await writeFile(join(profile, 'cordis.patch.yml'), [...authored, `
- id: session-persistence-jsonl
  config:
    root: ${JSON.stringify(persistence)}
    compression: none
- id: session-title-llm
  disabled: true
- id: llm-deepseek
  disabled: true
- id: session-telemetry-otel
  disabled: true
- id: locale
  config:
    preference: en
- id: workspace-controller
  config:
    documentsDirectory: ${JSON.stringify(join(world, 'documents'))}
`].join('\n'))
    const desktopRequire = createRequire(join(APP_ROOT, 'package.json'))
    const electron = desktopRequire('electron') as string
    const primary = developmentRuntimeDirectory()
    if (!existsSync(join(primary, 'runtime.json'))) throw new Error('Desktop acceptance requires the prepared primary runtime')
    const version = (JSON.parse(readFileSync(join(APP_ROOT, 'package.json'), 'utf8')) as { version: string }).version
    const pnpmVersion = (JSON.parse(readFileSync(join(APP_ROOT, 'node_modules/pnpm/package.json'), 'utf8')) as { version: string }).version
    const project = prepareDevelopmentProject({
      projectDir: join(world, 'runtime'), cliDir: join(REPO_ROOT, 'apps/cli'),
      hostDir: join(REPO_ROOT, 'apps/desktop-host'), dependencyDir: join(REPO_ROOT, 'node_modules/.pnpm/node_modules'),
      release: { schemaVersion: 1, version, hostProtocolVersion: DESKTOP_HOST_PROTOCOL_VERSION, pnpmVersion,
        nodeVersion: execFileSync(electron, ['-p', 'process.versions.node'], {
          encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        }).trim() },
      target: resolveDesktopBuildTarget(),
    })
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([name, value]) => value !== undefined
      && name !== 'ELECTRON_RUN_AS_NODE' && !name.startsWith('DEEPSEEK_'))) as Record<string, string>
    application = await _electron.launch({ executablePath: electron, args: [APP_ROOT], cwd: workspace,
      timeout: 60_000, env: { ...inherited, ...environment,
        DSH_HOME: home, DSH_DESKTOP_USER_DATA_DIR: join(world, 'user-data'),
        DSH_DESKTOP_DSH_DIR: project, DSH_DESKTOP_PRIMARY_RUNTIME_DIR: primary,
        DSH_DESKTOP_OPEN_DEVTOOLS: '0', DSH_TELEMETRY_DISABLED: '1', DSH_AGENTS_HOME: join(world, 'agents'),
      } })
    const app = application
    const page = await waitForDesktopWorkspace(app)
    let stopped = false
    const stop = async (): Promise<void> => {
      if (stopped) return
      await app.close()
      stopped = true
    }
    return {
      application: app, page, home, workspace, stop,
      async readSession(id) {
        const files = await readdir(persistence, { recursive: true }).catch((error: unknown) => {
          if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
          throw error
        })
        for (const file of latestPersistedSessionPaths(files)) {
          const content = await readFile(join(persistence, file), 'utf8')
          const header = JSON.parse(content.slice(0, content.indexOf('\n'))) as { id: string }
          if (header.id === id) return content
        }
        return undefined
      },
      async close() {
        const cleanup = await Promise.allSettled([stop()])
        cleanup.push(...await Promise.allSettled([rm(world, { recursive: true, force: true })]))
        const failures = cleanup.flatMap((result) => {
          const failure: unknown = result.status === 'rejected' ? result.reason : undefined
          return result.status === 'rejected' ? [failure] : []
        })
        if (failures.length > 0) throw new AggregateError(failures, 'Desktop acceptance cleanup failed')
      },
    }
  } catch (error) {
    const cleanup = await Promise.allSettled([application?.close()])
    cleanup.push(...await Promise.allSettled([rm(world, { recursive: true, force: true })]))
    const failures = cleanup.flatMap((result) => {
      const failure: unknown = result.status === 'rejected' ? result.reason : undefined
      return result.status === 'rejected' ? [failure] : []
    })
    throw new AggregateError([error, ...failures],
      'Desktop acceptance startup failed')
  }
}
