/** Removed application bundles fail before any saved profile configuration is changed. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { initProfile } from '@deepseek-ai/dsh-app-boot'
import { afterEach, expect, it, vi } from 'vitest'
import { prepareProfile } from '../src/profile-boot.ts'

afterEach(() => { vi.unstubAllEnvs() })

it.each([
  '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-headless', '@deepseek-ai/dsh-sdk-app', '@deepseek-ai/dsh-sdk-minimal',
].flatMap(bundle => ['installed', 'missing'].map(state => ({ bundle, state }))))(
  'rejects $state removed bundle $bundle without rewriting saved configuration', ({ bundle, state }) => {
    const home = mkdtempSync(join(tmpdir(), 'dsh-removed-browser-profile-'))
    vi.stubEnv('DSH_HOME', home)
    try {
      const dir = join(home, 'profiles', 'custom')
      initProfile(dir, ['@deepseek-ai/dsh-experimental-schedule-bundle', bundle])
      const root = join(dir, 'cordis.yml')
      writeFileSync(root, '# preserved profile root\n[]\n')
      if (state === 'installed') {
        const packageDirectory = join(dir, 'node_modules', ...bundle.split('/'))
        mkdirSync(packageDirectory, { recursive: true })
        writeFileSync(join(packageDirectory, 'package.json'), JSON.stringify({
          name: bundle, version: '0.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } },
        }))
        writeFileSync(join(packageDirectory, 'cordis.patch.yml'), '[]\n')
      }
      const patch = '- id: user-owned\n  disabled: true\n'
      writeFileSync(join(dir, 'cordis.patch.yml'), patch)
      writeFileSync(join(home, 'retained-user-data'), 'retained Session data\n')
      const manifest = readFileSync(join(dir, 'package.json'), 'utf8')
      const surface = bundle === '@deepseek-ai/dsh-web-app' ? 'browser' : 'application'
      for (const fromDefault of [undefined, 'acp']) {
        expect(() => prepareProfile('custom', true, fromDefault)).toThrow(`selects removed ${surface} bundle "${bundle}"`)
      }
      expect(readFileSync(join(dir, 'cordis.patch.yml'), 'utf8')).toBe(patch)
      expect(readFileSync(join(home, 'retained-user-data'), 'utf8')).toBe('retained Session data\n')
      expect(readFileSync(root, 'utf8')).toBe('# preserved profile root\n[]\n')
      expect(readFileSync(join(dir, 'package.json'), 'utf8')).toBe(manifest)
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  },
)
