/** Independent mobile Vite build with strict build-time PC UI isolation enforcement. */
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const here = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url))
const repo = (rel: string): string => fileURLToPath(new URL(`../../${rel}`, import.meta.url))

/**
 * Pure CSS token stylesheets shared from `@deepseek-ai/dsh-client-ui-theme` so mobile and desktop
 * stay on one single source of truth for palette, elevation, radius, and domain accents.
 * All JS/TSX/Cordis entries of `ui-theme` remain strictly forbidden.
 */
export const ALLOWED_SHARED_THEME_STYLES: readonly RegExp[] = [
  /^@deepseek-ai\/dsh-client-ui-theme\/src\/styles\/(?:base|corner-shape|design-platform|gradient-shadow-text|focus)\.css$/u,
  /(?:^|\/)packages\/client\/ui-theme\/src\/styles\/(?:base|corner-shape|design-platform|gradient-shadow-text|focus)\.css(?:\?.*)?$/u,
]

/**
 * PC-only UI packages and desktop surfaces that MUST NEVER enter the mobile module graph.
 * Enforced both in static tests (`tests/ui-isolation.spec.ts`) and at Vite resolve/bundle time.
 */
export const FORBIDDEN_PC_UI_PATTERNS: readonly RegExp[] = [
  /^@deepseek-ai\/dsh-client-web(?:\/|$)/u,
  /^@deepseek-ai\/dsh-client-modules(?:\/|$)/u,
  /^@deepseek-ai\/dsh-client-ui-(?!slots(?:\/|$))[a-z0-9-]+(?:\/|$)/u,
  /^@deepseek-ai\/dsh-true-north-(?:[a-z0-9-]+-)?ui(?:\/|$)/u,
  /^@deepseek-ai\/dsh-desktop(?:-renderer|-host|-app)?(?:\/|$)/u,
  /^@sue\/board-/u,
  /(?:^|\/)packages\/client\/ui-(?!slots(?:\/|$))[a-z0-9-]+\//u,
  /(?:^|\/)packages\/true-north\/true-north-(?:[a-z0-9-]+-)?ui\//u,
  /(?:^|\/)apps\/desktop(?:-renderer|-host)?\//u,
]

/**
 * Return whether a specifier or resolved file path is forbidden in `apps/mobile`.
 * Allows the pure CSS token stylesheets from `dsh-client-ui-theme` while rejecting all PC UI code.
 * @param target Import specifier or normalized file path.
 * @returns `true` when the target violates mobile PC-UI isolation.
 */
export function isForbiddenPcUiTarget(target: string): boolean {
  const normalized = target.replaceAll('\\', '/')
  if (ALLOWED_SHARED_THEME_STYLES.some(pattern => pattern.test(normalized))) return false
  return FORBIDDEN_PC_UI_PATTERNS.some(pattern => pattern.test(normalized))
}

/**
 * Reject any import or resolved file belonging to PC desktop UI packages.
 * @returns Vite plugin that fails immediately if any PC UI code is imported into `apps/mobile`.
 */
export function mobileUiIsolationPlugin(): Plugin {
  return {
    name: 'true-north-mobile-ui-isolation',
    enforce: 'pre',
    resolveId(source, importer) {
      if (isForbiddenPcUiTarget(source)) {
        throw new Error(
          `mobile UI isolation violation: ${importer ?? '<entry>'} imported forbidden PC UI module "${source}"`,
        )
      }
      return null
    },
    load(id) {
      const normalized = id.replaceAll('\\', '/')
      if (isForbiddenPcUiTarget(normalized)) {
        throw new Error(`mobile UI isolation violation: forbidden PC UI file entered mobile graph: "${normalized}"`)
      }
      return null
    },
  }
}

export default defineConfig({
  base: './',
  clearScreen: false,
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
    fs: {
      allow: [repo('.')],
    },
  },
  plugins: [mobileUiIsolationPlugin(), react()],
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: [
      { find: /^@deepseek-ai\/dsh-true-north-client-core$/, replacement: repo('packages/true-north/true-north-client-core/src/index.ts') },
      { find: /^@deepseek-ai\/dsh-true-north-client-core\/pairing$/, replacement: repo('packages/true-north/true-north-client-core/src/pairing.ts') },
      { find: /^@deepseek-ai\/dsh-true-north-client-core\/navigation$/, replacement: repo('packages/true-north/true-north-client-core/src/navigation.ts') },
      { find: /^@deepseek-ai\/dsh-true-north-client-core\/([a-z-]+)$/, replacement: repo('packages/true-north/true-north-client-core/src/$1/index.ts') },
      { find: /^@deepseek-ai\/dsh-client-connection\/client$/, replacement: repo('packages/client/connection/src/client/index.ts') },
      { find: /^@deepseek-ai\/dsh-client-file-upload\/client$/, replacement: repo('packages/client/file-upload/src/client/index.ts') },
      { find: /^@deepseek-ai\/dsh-client-file-upload\/src\/(.+)$/, replacement: repo('packages/client/file-upload/src/$1') },
      { find: /^@deepseek-ai\/dsh-client-resources\/client$/, replacement: repo('packages/client/resources/src/client/index.ts') },
      { find: /^@deepseek-ai\/dsh-client-resources\/src\/(.+)$/, replacement: repo('packages/client/resources/src/$1') },
      { find: /^@deepseek-ai\/dsh-client-store$/, replacement: repo('packages/client/store/src/index.ts') },
      { find: /^@deepseek-ai\/dsh-client-ui-slots$/, replacement: repo('packages/client/ui-slots/src/index.ts') },
      { find: /^@deepseek-ai\/dsh-client-ui-theme\/src\/styles\/(.+\.css)$/, replacement: repo('packages/client/ui-theme/src/styles/$1') },
      { find: /^@deepseek-ai\/dsh-api-gateway\/client$/, replacement: repo('packages/api/gateway/src/client/index.ts') },
      { find: /^@deepseek-ai\/dsh-api-remote-access\/client$/, replacement: repo('packages/api/remote-access/src/client/index.ts') },
      { find: /^@deepseek-ai\/dsh-api-remote-access\/src\/(.+)$/, replacement: repo('packages/api/remote-access/src/$1') },
      { find: /^@deepseek-ai\/dsh-api-session-controller\/client$/, replacement: repo('packages/api/session-controller/src/client/index.ts') },
      { find: /^@deepseek-ai\/dsh-api-workspace-controller\/client$/, replacement: repo('packages/api/workspace-controller/src/client/index.ts') },
      { find: /^@deepseek-ai\/dsh-typert-registry$/, replacement: repo('packages/typert/registry/src/index.ts') },
      { find: /^@deepseek-ai\/dsh-typert-protocol$/, replacement: repo('packages/typert/protocol/src/index.ts') },
      { find: /^@deepseek-ai\/dsh-brand$/, replacement: repo('packages/util/brand/src/index.ts') },
      { find: /^@deepseek-ai\/dsh-util-crypto$/, replacement: repo('packages/util/crypto/src/index.ts') },
      { find: /^@deepseek-ai\/dsh-util-values$/, replacement: repo('packages/util/values/src/index.ts') },
      { find: /^@deepseek-ai\/dsh-true-north-growth\/recurrence$/, replacement: repo('packages/true-north/true-north-growth/src/recurrence/entry.ts') },
      { find: /^@deepseek-ai\/dsh-session\/types$/, replacement: repo('packages/core/session/src/types.ts') },
      { find: /^@deepseek-ai\/dsh-llm$/, replacement: repo('packages/llm/llm/src/index.ts') },
      { find: /^@deepseek-ai\/dsh-attachment$/, replacement: repo('packages/attachment/attachment/src/index.ts') },
    ],
  },
  build: {
    outDir: here('./dist'),
    emptyOutDir: true,
    target: 'es2020',
    sourcemap: true,
  },
})
