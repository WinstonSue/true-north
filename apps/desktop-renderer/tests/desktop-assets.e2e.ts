/** Desktop assets exclude standalone browser installation and worker previews. */
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, join } from 'node:path'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { serveWebDocument } from '../../desktop/src/web-document.ts'
import { DIST_INDEX } from './support.ts'

it('ships a desktop document without browser installation or preview assets', async () => {
  const html = await readFile(DIST_INDEX, 'utf8')
  expect(html).toContain('name="viewport"')
  expect(html).not.toMatch(/manifest\.webmanifest|apple-touch-icon|mobile-web-app/u)
  for (const asset of ['manifest.webmanifest', 'preview.html', 'preview', 'icon-192.png', 'icon-512.png']) {
    expect(existsSync(join(DIST_INDEX, '..', asset)), asset).toBe(false)
  }
})

it('refuses to activate the built renderer without the Electron boot bridge', async () => {
  const server = createServer((request, response) => {
    void (async () => {
      const document = await serveWebDocument(new Request('http://renderer.invalid' + (request.url ?? '/')), dirname(DIST_INDEX))
      response.writeHead(document.status, Object.fromEntries(document.headers))
      response.end(Buffer.from(await document.arrayBuffer()))
    })().catch((error: unknown) => { response.destroy(error instanceof Error ? error : new Error(String(error))) })
  })
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
  const failures: unknown[] = []
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Renderer fixture listener has no address')
    browser = await chromium.launch()
    const page = await browser.newPage()
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`http://127.0.0.1:${String(address.port)}/`)
    await expect.poll(() => errors).toContain('Desktop boot bridge is unavailable')
    expect(await page.locator('[data-composer-input]').count()).toBe(0)
  } catch (error) {
    failures.push(error)
  } finally {
    await browser?.close().catch((error: unknown) => failures.push(error))
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error === undefined) resolve()
        else reject(error)
      })
      server.closeAllConnections()
    }).catch((error: unknown) => failures.push(error))
  }
  if (failures.length > 0) throw new AggregateError(failures, 'Standalone renderer rejection or cleanup failed')
})
