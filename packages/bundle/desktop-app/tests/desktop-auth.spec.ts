/** Desktop Host handshake through the shipped rows, real Loader, and local HTTP transport. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { loadOverlayPatches } from '@deepseek-ai/dsh-app-boot'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import LocalCredentials from '@deepseek-ai/dsh-credentials-local'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import { expect, it, onTestFinished } from 'vitest'
import * as DesktopAuth from '../src/index.ts'

async function boot(): Promise<Context> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-desktop-auth-'))
  const ctx = new Context()
  onTestFinished(async () => {
    try { await ctx.fiber.dispose() }
    finally { await rm(root, { recursive: true, force: true }) }
  })
  const names: Readonly<Record<string, string>> = {
    webserver: 'cordis:webserver', connection: 'cordis:connection', 'desktop-auth': 'cordis:desktopAuth',
  }
  const rows = loadOverlayPatches('desktop-auth', fileURLToPath(new URL('../cordis.patch.yml', import.meta.url)))
    .flatMap(patch => patch.insert ?? []).filter(row => Object.hasOwn(names, row.id))
    .map(row => ({ ...row, name: names[row.id] }))
  const config = join(root, 'cordis.yml')
  await writeFile(config, JSON.stringify([
    { name: 'cordis:credentials', config: { path: join(root, 'credentials.yaml'), watch: false } }, ...rows,
  ]))
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, credentials: LocalCredentials, webserver: WebServer,
    connection: Connection, desktopAuth: DesktopAuth })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  return ctx
}

it('exchanges the launch token while leaving the Host without browser pages', async () => {
  const ctx = await boot()
  const origin = ctx.webServer.getOrigin()
  expect((await fetch(origin)).status).toBe(401)
  expect((await fetch(new URL('/?token=wrong', origin))).status).toBe(401)
  const exchange = await fetch(ctx.connection.authenticatedUrl(origin), { redirect: 'manual' })
  expect(exchange.status).toBe(303)
  expect(await exchange.text()).toBe('')
  const cookie = exchange.headers.get('set-cookie')?.split(';')[0]
  expect(cookie).toBeDefined()
  const headers = { cookie: cookie! }
  const root = await fetch(origin, { headers })
  expect(root.status).toBe(204)
  expect(await root.text()).toBe('')
  for (const path of ['/index.html', '/preview.html', '/assets/index.js']) {
    expect((await fetch(new URL(path, origin), { headers })).status).toBe(404)
  }
  expect((await fetch(origin, { method: 'POST', headers })).status).toBe(405)
  expect((await fetch(origin, { method: 'HEAD', headers })).status).toBe(405)
  ctx.connection.fetch.register({ path: '/api/desktop-probe', methods: ['GET'], requestBody: 'buffered',
    fetch: async () => new Response('desktop RPC ready') })
  expect(await (await fetch(new URL('/api/desktop-probe', origin), { headers })).text()).toBe('desktop RPC ready')
  expect(ctx.webServer.collectIndexInjections(ctx.connection.browserPeer)).not.toHaveLength(0)
  const auth = [...ctx.loader.entries()].find(entry => entry.options.id === 'desktop-auth')!
  await auth.update({ disabled: true })
  await ctx.loader.await()
  expect((await fetch(origin, { headers })).status).toBe(404)
})

it.each(['192.0.2.1', '127.0.0.2', '::1', 'localhost'])('refuses a Host override the Electron carrier cannot reach: %s', async (host) => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  ctx.provide('webServer', { host } as Context['webServer'])
  expect(() => { DesktopAuth.apply(ctx) }).toThrow('the Desktop Host must listen on 127.0.0.1')
})
