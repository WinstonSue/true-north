/**
 * Static, Vite-plugin, and built-artifact PC UI isolation gate for `apps/mobile`.
 * Asserts zero direct or transitive references to PC desktop UI packages, layout shells,
 * canvas libraries, or desktop renderer code.
 */
import { existsSync, globSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isForbiddenPcUiTarget, mobileUiIsolationPlugin } from '../vite.config.ts'

const MOBILE_ROOT = resolve(import.meta.dirname, '..')
const ALLOWED_MANIFEST_UI_PACKAGES = new Set([
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-theme',
])

function collectSpecifiers(source: string): string[] {
  const found: string[] = []
  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?[\s\S]*?\bfrom\s+['"]([^'"]+)['"]/gu,
    /\bimport\s+['"]([^'"]+)['"]/gu,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/gu,
  ]
  for (const regex of patterns) {
    for (const match of source.matchAll(regex)) {
      if (match[1]) found.push(match[1])
    }
  }
  return found
}

describe('apps/mobile UI isolation from PC desktop', () => {
  it('declares zero forbidden PC UI packages in apps/mobile/package.json', () => {
    const manifest = JSON.parse(readFileSync(resolve(MOBILE_ROOT, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
      peerDependencies?: Record<string, string>
    }
    const allDeps = [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.devDependencies ?? {}),
      ...Object.keys(manifest.peerDependencies ?? {}),
    ]
    const violations = allDeps.filter(
      dep => !ALLOWED_MANIFEST_UI_PACKAGES.has(dep) && isForbiddenPcUiTarget(dep),
    )
    expect(violations).toEqual([])
  })

  it('contains zero imports of PC UI packages or scripts across apps/mobile/src (allows pure ui-theme CSS tokens only)', () => {
    const files = globSync(['src/**/*.ts', 'src/**/*.tsx', 'src/**/*.css'], { cwd: MOBILE_ROOT }).sort()
    const violations: string[] = []
    for (const file of files) {
      const content = readFileSync(resolve(MOBILE_ROOT, file), 'utf8')
      for (const specifier of collectSpecifiers(content)) {
        if (isForbiddenPcUiTarget(specifier)) {
          violations.push(`${file} -> ${specifier}`)
        }
      }
      for (const match of content.matchAll(/@import\s+(?:url\()?['"]([^'"]+)['"]/gu)) {
        const ref = match[1]
        if (ref && isForbiddenPcUiTarget(ref)) {
          violations.push(`${file} -> @import ${ref}`)
        }
      }
    }
    expect(violations).toEqual([])
  })

  it('actively rejects forbidden PC UI specifiers and paths in mobileUiIsolationPlugin', () => {
    const plugin = mobileUiIsolationPlugin()
    const resolveId = typeof plugin.resolveId === 'function' ? plugin.resolveId : plugin.resolveId?.handler
    const load = typeof plugin.load === 'function' ? plugin.load : plugin.load?.handler
    expect(resolveId).toBeTypeOf('function')
    expect(load).toBeTypeOf('function')

    const forbiddenSpecifiers = [
      '@deepseek-ai/dsh-client-web',
      '@deepseek-ai/dsh-client-modules',
      '@deepseek-ai/dsh-client-ui-chat',
      '@deepseek-ai/dsh-client-ui-primitives',
      '@deepseek-ai/dsh-client-ui-theme',
      '@deepseek-ai/dsh-client-ui-theme/client',
      '@deepseek-ai/dsh-client-ui-theme/src/client/AppearanceRow.tsx',
      '@deepseek-ai/dsh-true-north-ui/client',
      '@deepseek-ai/dsh-true-north-growth-ui/client',
      '@sue/board-react',
    ]
    for (const specifier of forbiddenSpecifiers) {
      expect(() => resolveId?.call({} as never, specifier, 'apps/mobile/src/App.tsx', {} as never)).toThrow(
        /mobile UI isolation violation/u,
      )
    }

    // Shared UI-free client core, pure slot type contract, and pure CSS theme token sheets remain allowed.
    expect(resolveId?.call({} as never, '@deepseek-ai/dsh-true-north-client-core/pairing', 'apps/mobile/src/App.tsx', {} as never)).toBeNull()
    expect(resolveId?.call({} as never, '@deepseek-ai/dsh-client-ui-slots', 'apps/mobile/src/App.tsx', {} as never)).toBeNull()
    expect(
      resolveId?.call({} as never, '@deepseek-ai/dsh-client-ui-theme/src/styles/design-platform.css', 'apps/mobile/src/main.tsx', {} as never),
    ).toBeNull()
    expect(load?.call({} as never, '/repo/packages/client/ui-theme/src/styles/design-platform.css')).toBeNull()

    expect(() => load?.call({} as never, '/repo/packages/client/ui-theme/src/client/index.ts')).toThrow(
      /mobile UI isolation violation/u,
    )
    expect(() => load?.call({} as never, '/repo/packages/true-north/true-north-ui/src/client/index.tsx')).toThrow(
      /mobile UI isolation violation/u,
    )
    expect(() => load?.call({} as never, '/repo/apps/desktop-renderer/src/index.tsx')).toThrow(
      /mobile UI isolation violation/u,
    )
  })

  it('ships zero PC UI source map entries in built apps/mobile/dist when built', () => {
    const distDir = resolve(MOBILE_ROOT, 'dist/assets')
    if (!existsSync(distDir)) return
    const maps = globSync('*.js.map', { cwd: distDir })
    const violations: string[] = []
    for (const mapFile of maps) {
      const parsed = JSON.parse(readFileSync(resolve(distDir, mapFile), 'utf8')) as { sources?: string[] }
      for (const source of parsed.sources ?? []) {
        if (isForbiddenPcUiTarget(source)) {
          violations.push(`${mapFile} -> ${source}`)
        }
      }
    }
    expect(violations).toEqual([])
  })
})
