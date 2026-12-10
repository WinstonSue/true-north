/** Bare Vite must fail before it can present a bootless shell as a working GUI. */

import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { execa } from 'execa'
import { describe, expect, it } from 'vitest'

const WEB_ROOT = fileURLToPath(new URL('..', import.meta.url))

describe('Desktop renderer entry', () => {
  it('rejects the standalone Vite server with the full-host correction', async () => {
    const probeRoot = mkdtempSync(join(tmpdir(), 'dsh-vite-listen-probe-'))
    const marker = join(probeRoot, 'listen-called')
    try {
      const probeModule = fileURLToPath(new URL('./support/listen-probe.mjs', import.meta.url))
      const result = await execa(join(WEB_ROOT, 'node_modules/.bin/vite'), ['--host', '127.0.0.1', '--port', '0'], {
        cwd: WEB_ROOT,
        reject: false,
        timeout: 10_000,
        env: {
          ...process.env,
          DSH_LISTEN_PROBE_MARKER: marker,
          NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import ${pathToFileURL(probeModule).href}`.trim(),
        },
      })
      expect(result.timedOut).toBe(false)
      expect(result.exitCode).not.toBe(0)
      expect(result.stderr).toContain('The desktop renderer requires Electron')
      expect(result.stderr).toContain('pnpm dev')
      expect(existsSync(marker), 'Vite called Server.listen before rejecting standalone serve mode').toBe(false)
    } finally {
      rmSync(probeRoot, { recursive: true, force: true })
    }
  })
})
