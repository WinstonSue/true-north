/** The normal Electron carrier reads a retained personal Session through a real renderer npm tarball. */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { _electron, type ElectronApplication, type Page } from 'playwright'
import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { initProfile } from '@deepseek-ai/dsh-app-boot'
import type { WebBootGraph } from '@deepseek-ai/dsh-client-modules'
import { DESKTOP_PROFILE_BUNDLES } from '@deepseek-ai/dsh-official-bundles'
import { SESSION_FORMAT_VERSION, SessionId, type SessionHeader } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { parseSnapshotManifest } from '@deepseek-ai/dsh-session-snapshot'
import { prepareDevelopmentProject } from '../../desktop/scripts/development-project.ts'
import { developmentRuntimeDirectory, resolveDesktopBuildTarget } from '../../desktop/scripts/desktop-build-paths.mjs'
import { DESKTOP_HOST_PROTOCOL_VERSION } from '../../desktop/src/host-protocol.ts'
import { parseSeedFixture } from './scaffold.ts'
import { REPO_ROOT } from './support.ts'

const SCENARIO = fileURLToPath(new URL('../../../snapshots/desktop/retained-personal-session', import.meta.url))
const APP_ROOT = join(REPO_ROOT, 'apps/desktop')
const supportedPlatform = process.platform === 'darwin' || process.platform === 'win32'
const RELOAD_PLUGIN_ID = '@fixture/desktop-boot-reload'

function reloadPluginBundle(generation: string): string {
  return `window.__ModuleLoader__.load({ id: ${JSON.stringify(RELOAD_PLUGIN_ID)}, factory() {
    return { apply() { document.documentElement.dataset.bootReloadGeneration = ${JSON.stringify(generation)} } }
  } })\n`
}

async function bootPluginUrls(page: Page): Promise<{ entry: string; batch: string }> {
  return page.evaluate((id) => {
    const graph = Reflect.get(globalThis, '__DSH_BOOT__') as WebBootGraph
    const entry = graph.entries.find(row => row.id === id)?.url
    const batch = graph.batches.find(row => row.entries.includes(id))?.url
    if (entry === undefined || batch === undefined) throw new Error(`Boot graph did not include ${id}`)
    return { entry, batch }
  }, RELOAD_PLUGIN_ID)
}

async function pluginStatus(page: Page, path: string): Promise<number> {
  return page.evaluate(async (url) => {
    const response = await fetch(url, { method: 'HEAD' })
    return response.status
  }, path)
}

/**
 * Replace the development renderer link with the files npm actually ships.
 * @param project - Test-owned runtime whose dependency scope must resolve inside that runtime.
 * @param world - Temporary directory owning the tarball output.
 * @returns Installed renderer directory, with no link back to the workspace package.
 */
async function installPackedRenderer(project: string, world: string): Promise<string> {
  const packed = join(world, 'packed')
  await mkdir(packed)
  execFileSync(process.execPath, [
    join(APP_ROOT, 'node_modules/pnpm/bin/pnpm.cjs'),
    '--dir', join(REPO_ROOT, 'apps/desktop-renderer'), 'pack', '--pack-destination', packed,
  ], { cwd: world, encoding: 'utf8', timeout: 30_000 })
  const tarballs = (await readdir(packed)).filter(file => file.endsWith('.tgz'))
  expect(tarballs).toHaveLength(1)
  const scope = join(project, 'node_modules', '@deepseek-ai')
  if (await realpath(scope) !== join(await realpath(project), 'node_modules', '@deepseek-ai')) {
    throw new Error('Desktop renderer tarball scope resolves outside the temporary runtime')
  }
  const renderer = join(scope, 'dsh-desktop-renderer')
  if (!(await lstat(renderer)).isSymbolicLink()) throw new Error('Desktop development renderer must begin as a workspace link')
  await unlink(renderer)
  await mkdir(renderer)
  execFileSync('tar', ['-xzf', join(packed, tarballs[0]!), '-C', renderer, '--strip-components=1'], { timeout: 30_000 })
  expect((await lstat(renderer)).isDirectory()).toBe(true)
  expect(await realpath(renderer)).toBe(join(await realpath(project), 'node_modules', '@deepseek-ai', 'dsh-desktop-renderer'))
  return renderer
}

/** Issue one supported Remote request through Electron's authenticated application protocol. */
async function remote(page: Page, endpoint: string, args: object): Promise<unknown> {
  return page.evaluate(async ({ endpoint, args, rpcId }) => {
    const response = await fetch('/api/' + endpoint, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId, method: endpoint, payload: { args } }),
    })
    const body = await response.json() as { result: { ok: boolean; value?: unknown; error?: unknown } }
    if (!body.result.ok) throw new Error(endpoint + ': ' + JSON.stringify(body.result.error))
    return body.result.value
  }, { endpoint, args, rpcId: randomUUID() })
}

it.skipIf(!supportedPlatform || process.env.DSH_EXAMPLE_MODE !== 'lib')(
  'opens a retained personal Session through the normal Electron application', async () => {
    const world = await mkdtemp(join(tmpdir(), 'true-north-desktop-snapshot-'))
    let application: ElectronApplication | undefined
    const failures: unknown[] = []
    const home = join(world, 'home')
    const workspace = join(world, 'workspace')
    const persistence = join(home, 'sessions')
    const sessionId = SessionId('desktop-retained-personal-session')
    const seeder = new Context()
    let originalEvents: readonly object[] = []
    try {
      await mkdir(workspace)
      const manifest = parseSnapshotManifest(await readFile(join(SCENARIO, 'snapshot.yml'), 'utf8'))
      expect(manifest.profile).toBe('desktop')
      if (manifest.session === undefined) throw new Error('Desktop snapshot must reference its retained Session owner')
      const source = await readFile(resolve(SCENARIO, manifest.session.source), 'utf8')
      const decoded = parseSeedFixture(source.replaceAll('{{cwd}}', JSON.stringify(workspace).slice(1, -1))
        .replaceAll('{{session:1}}', sessionId))
      const header: SessionHeader = {
        version: SESSION_FORMAT_VERSION, id: sessionId, createdAt: 1_794_660_000_000,
        cwd: workspace, isSeeded: false, delegationDepth: 0, agentPreset: 'personal',
      }
      await seeder.plugin(JsonlSessionPersistence, { root: persistence, compression: 'none' })
      const stored = await seeder.sessionPersistence.create(header)
      await stored.append(decoded.events)
      await stored.close()
      const before = await seeder.sessionPersistence.open(sessionId, 'read')
      originalEvents = (await before.read()).events
      await before.close()

      const profile = join(home, 'profiles', 'desktop')
      initProfile(profile, DESKTOP_PROFILE_BUNDLES)
      const fixture = join(world, 'reload-plugin')
      const client = join(fixture, 'client.js')
      const hostEntry = join(fixture, 'index.js')
      await mkdir(fixture)
      await writeFile(join(fixture, 'package.json'), JSON.stringify({
        name: RELOAD_PLUGIN_ID, version: '0.0.1', private: true, type: 'module',
        exports: { '.': './index.js', './client': './client.js' }, dsh: { client: { platform: 'web' } },
      }))
      await writeFile(hostEntry, 'export function apply() {}\n')
      await writeFile(client, reloadPluginBundle('first'))
      await writeFile(join(profile, 'cordis.patch.yml'), `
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
- id: workspace-controller
  config:
    documentsDirectory: ${JSON.stringify(join(world, 'documents'))}
- insert:
    - id: desktop-boot-reload-fixture
      name: ${JSON.stringify(pathToFileURL(hostEntry).href)}
`)
      const desktopRequire = createRequire(join(APP_ROOT, 'package.json'))
      const electron = desktopRequire('electron') as string
      const primary = developmentRuntimeDirectory()
      if (!existsSync(join(primary, 'runtime.json'))) throw new Error('Desktop snapshot requires pnpm --filter @deepseek-ai/dsh-desktop run prepare:primary-runtime')
      const version = (JSON.parse(readFileSync(join(APP_ROOT, 'package.json'), 'utf8')) as { version: string }).version
      const pnpmVersion = (JSON.parse(readFileSync(join(APP_ROOT, 'node_modules/pnpm/package.json'), 'utf8')) as { version: string }).version
      const project = prepareDevelopmentProject({
        projectDir: join(world, 'runtime'), cliDir: join(REPO_ROOT, 'apps/cli'),
        hostDir: join(REPO_ROOT, 'apps/desktop-host'), dependencyDir: join(REPO_ROOT, 'node_modules/.pnpm/node_modules'),
        release: {
          schemaVersion: 1, version, hostProtocolVersion: DESKTOP_HOST_PROTOCOL_VERSION, pnpmVersion,
          nodeVersion: execFileSync(electron, ['-p', 'process.versions.node'], {
            encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
          }).trim(),
        },
        target: resolveDesktopBuildTarget(),
      })
      const renderer = await installPackedRenderer(project, world)
      const packedDocument = await readFile(join(renderer, 'dist', 'index.html'), 'utf8')
      const environment = Object.fromEntries(Object.entries(process.env).filter(([name, value]) => value !== undefined
        && name !== 'ELECTRON_RUN_AS_NODE' && !name.startsWith('DEEPSEEK_'))) as Record<string, string>
      application = await _electron.launch({ executablePath: electron, args: [APP_ROOT], cwd: world,
        timeout: 60_000, env: {
          ...environment, DSH_HOME: home, DSH_DESKTOP_USER_DATA_DIR: join(world, 'user-data'),
          DSH_DESKTOP_DSH_DIR: project, DSH_DESKTOP_PRIMARY_RUNTIME_DIR: primary,
          DSH_DESKTOP_OPEN_DEVTOOLS: '0', DSH_TELEMETRY_DISABLED: '1',
          DSH_AGENTS_HOME: join(world, 'agents'),
        } })
      const app = application
      const rendererErrors: Error[] = []
      app.on('window', (window) => { window.on('pageerror', (error) => { rendererErrors.push(error) }) })
      await expect.poll(async () => {
        for (const window of app.windows()) {
          if (await window.locator('#use-local').isVisible()) return true
        }
        return false
      }, { timeout: 60_000 }).toBe(true)
      const welcome = app.windows().find(window => window.url().includes('welcome'))
      if (welcome === undefined) throw new Error('The normal Desktop welcome window did not open')
      await welcome.locator('#use-local').click()
      await expect.poll(() => app.windows().some(window => window.url() === 'dsh-app://app/'), { timeout: 30_000 }).toBe(true)
      const page = app.windows().find(window => window.url() === 'dsh-app://app/')
      if (page === undefined) throw new Error('Desktop did not open its local application document')
      await page.locator('[data-composer-input]').first().waitFor({ timeout: 30_000 })
      const servedDocument = await page.evaluate(async () => (await fetch('/index.html')).text())
      const bootGate = '<script>globalThis.__DSH_BOOT_READY__ = Promise.withResolvers()</script>'
      expect(servedDocument).toContain(bootGate)
      expect(servedDocument.replace(bootGate, '')).toBe(packedDocument)
      const assets = await page.evaluate(async () => {
        const paths = [...document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[src], link[href]')]
          .map(element => new URL(element instanceof HTMLScriptElement ? element.src : element.href).pathname)
          .filter(path => path.startsWith('/assets/'))
        return Promise.all([...new Set([...paths, '/favicon.svg', '/favicon-dark.svg'])].map(async path => ({
          path, status: (await fetch(path)).status,
        })))
      })
      expect(assets.some(asset => asset.path.endsWith('.js'))).toBe(true)
      expect(assets.some(asset => asset.path.endsWith('.css'))).toBe(true)
      for (const asset of assets) expect(asset.status, asset.path).toBe(200)
      const host = await page.evaluate(() => {
        const transport = Reflect.get(globalThis, '__DSH_TRANSPORT__') as { ownsHost: boolean; streamBaseUrl: string }
        return transport
      })
      expect(host.ownsHost).toBe(true)
      expect(new URL(host.streamBaseUrl).hostname).toBe('127.0.0.1')
      const root = await fetch(host.streamBaseUrl)
      expect(root.status).toBe(401)
      expect(root.headers.get('content-type') ?? '').not.toContain('text/html')
      await root.body?.cancel()
      for (const path of ['/index.html', '/assets/index.js', '/manifest.webmanifest', '/preview.html']) {
        const response = await fetch(new URL(path, host.streamBaseUrl))
        expect(response.status, path).toBe(404)
        await response.body?.cancel()
      }
      await remote(page, 'workspace/create', { request: { path: workspace } })
      await page.evaluate((id) => { localStorage.setItem('dsh.sessions.current', JSON.stringify({ sessionId: id })) }, sessionId)
      const generation = page.locator('html')
      const initial = await bootPluginUrls(page)
      await expect.poll(() => generation.getAttribute('data-boot-reload-generation')).toBe('first')
      for (const revision of ['second build', 'third and final build']) {
        const pending = `${client}.next`
        await writeFile(pending, reloadPluginBundle(revision))
        await rename(pending, client)
        await expect.poll(() => generation.getAttribute('data-boot-reload-generation'), { timeout: 15_000 }).toBe(revision)
      }
      expect(await pluginStatus(page, initial.entry)).toBe(404)
      expect(await pluginStatus(page, initial.batch)).toBe(404)
      await page.reload()
      await page.getByText('There are no scheduled tasks. Office guidance is loaded; business changes require your review.', { exact: true })
        .waitFor({ timeout: 30_000 })
      await expect.poll(() => generation.getAttribute('data-boot-reload-generation')).toBe('third and final build')
      const current = await bootPluginUrls(page)
      expect(current.entry).not.toBe(initial.entry)
      expect(current.batch).not.toBe(initial.batch)
      expect(await pluginStatus(page, current.entry)).toBe(200)
      expect(await pluginStatus(page, current.batch)).toBe(200)
      expect(await page.evaluate(() => {
        const transport = Reflect.get(globalThis, '__DSH_TRANSPORT__') as { streamBaseUrl: string }
        return transport.streamBaseUrl
      })).toBe(host.streamBaseUrl)
      const artifacts = join(REPO_ROOT, '.artifacts')
      await mkdir(artifacts, { recursive: true })
      await page.screenshot({ path: join(artifacts, `desktop-only-carrier-${String(process.pid)}.png`) })
      expect(await page.evaluate(() => {
        const boot = Reflect.get(globalThis, 'dshDesktopBoot') as { ready?: unknown } | undefined
        return typeof boot?.ready
      })).toBe('function')
      const automation = page.getByRole('button', { name: /^(Automation|自动化)$/u })
      await automation.click()
      const navigation = page.getByRole('navigation', { name: /^(Automation|自动化)$/u })
      const rules = navigation.getByRole('button', { name: /^(Event rules|事件规则)$/u })
      await rules.click()
      await expect.poll(() => automation.getAttribute('aria-current')).toBe('page')
      await expect.poll(() => rules.getAttribute('aria-current')).toBe('page')
      await page.getByRole('button', { name: /^(New rule|新建规则)$/u }).waitFor()
      await page.screenshot({ path: join(artifacts, `desktop-automation-sidebar-${String(process.pid)}.png`) })
      expect(await readFile(resolve(SCENARIO, manifest.session.source), 'utf8')).toBe(source)
      expect(rendererErrors, rendererErrors.map(error => error.stack ?? error.message).join('\n')).toEqual([])
      await application.close()
      application = undefined
      const after = await seeder.sessionPersistence.open(sessionId, 'read')
      const restoredEvents = (await after.read()).events
      expect(restoredEvents.slice(0, originalEvents.length)).toEqual(originalEvents)
      expect(restoredEvents.slice(originalEvents.length)).toMatchObject([{ type: 'session/end-seed', data: {} }])
      await after.close()
    } catch (error) {
      failures.push(error)
      if (application !== undefined) {
        const artifacts = join(REPO_ROOT, '.artifacts')
        await mkdir(artifacts, { recursive: true })
        for (const [index, window] of application.windows().entries()) {
          await window.screenshot({ path: join(artifacts, `desktop-carrier-failure-${String(process.pid)}-${String(index)}.png`) })
            .catch((captureError: unknown) => failures.push(captureError))
          await writeFile(join(artifacts, `desktop-carrier-failure-${String(process.pid)}-${String(index)}.txt`), await window.locator('body').innerText())
            .catch((captureError: unknown) => failures.push(captureError))
        }
      }
    } finally {
      await application?.close().catch((error: unknown) => failures.push(error))
      await seeder.fiber.dispose().catch((error: unknown) => failures.push(error))
      await rm(world, { recursive: true, force: true }).catch((error: unknown) => failures.push(error))
    }
    if (failures.length > 0) throw new AggregateError(failures, 'Desktop recorded-session acceptance or cleanup failed')
  }, 120_000,
)
