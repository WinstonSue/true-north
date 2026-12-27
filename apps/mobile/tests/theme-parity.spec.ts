/**
 * Theme-token single-source-of-truth and iOS brand/icon parity gate for `apps/mobile`.
 * Ensures mobile stylesheets stay free of forked hex palettes, all iOS AppIcons are full-bleed
 * opaque RGB PNGs generated from True North `app.svg`, and UI icons follow the DSH 16x16 grid.
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

const MOBILE_ROOT = resolve(import.meta.dirname, '..')
const REPO_ROOT = resolve(MOBILE_ROOT, '../..')

describe('apps/mobile theme & icon parity with True North desktop', () => {
  it('contains zero hardcoded hex or rgb/rgba color literals in mobile stylesheets', () => {
    const sheets = ['src/styles/mobile-tokens.css', 'src/styles/mobile-app.css']
    const violations: string[] = []
    for (const rel of sheets) {
      const content = readFileSync(resolve(MOBILE_ROOT, rel), 'utf8')
      const stripped = content.replace(/\/\*[\s\S]*?\*\//gu, '')
      const hexMatches = stripped.match(/#[0-9a-fA-F]{3,8}\b/gu) ?? []
      const rgbMatches = stripped.match(/\brgba?\s*\(/gu) ?? []
      for (const hit of [...hexMatches, ...rgbMatches]) {
        violations.push(`${rel}: ${hit}`)
      }
    }
    expect(violations).toEqual([])
  })

  it('imports the 5 canonical ui-theme pure CSS stylesheets in main.tsx', () => {
    const mainSrc = readFileSync(resolve(MOBILE_ROOT, 'src/main.tsx'), 'utf8')
    const required = [
      '@deepseek-ai/dsh-client-ui-theme/src/styles/base.css',
      '@deepseek-ai/dsh-client-ui-theme/src/styles/corner-shape.css',
      '@deepseek-ai/dsh-client-ui-theme/src/styles/design-platform.css',
      '@deepseek-ai/dsh-client-ui-theme/src/styles/gradient-shadow-text.css',
      '@deepseek-ai/dsh-client-ui-theme/src/styles/focus.css',
    ]
    for (const sheet of required) {
      expect(mainSrc).toContain(sheet)
    }
  })

  it('ships full-bleed opaque RGB PNGs for every iOS AppIcon entry declared in Contents.json', async () => {
    const appIconDir = resolve(MOBILE_ROOT, 'src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset')
    const contents = JSON.parse(readFileSync(resolve(appIconDir, 'Contents.json'), 'utf8')) as {
      images?: { filename?: string; size?: string; scale?: string }[]
    }
    const images = contents.images ?? []
    expect(images.length).toBeGreaterThanOrEqual(18)

    for (const entry of images) {
      expect(entry.filename).toBeTruthy()
      const filePath = resolve(appIconDir, entry.filename!)
      expect(existsSync(filePath)).toBe(true)
      const basePt = Number.parseFloat(String(entry.size).split('x')[0]!)
      const scale = Number.parseFloat(String(entry.scale).replace('x', ''))
      const expectedPx = Math.round(basePt * scale)
      const meta = await sharp(filePath).metadata()
      expect(meta.width).toBe(expectedPx)
      expect(meta.height).toBe(expectedPx)
      expect(meta.hasAlpha).toBe(false)
    }

    // Verify marketing icon top-left corner is True North icy-blue (#e6f4ff–#ffffff range), not Tauri yellow/dark.
    const marketingPath = resolve(appIconDir, 'AppIcon-512@2x.png')
    const { data } = await sharp(marketingPath)
      .extract({ left: 0, top: 0, width: 1, height: 1 })
      .raw()
      .toBuffer({ resolveWithObject: true })
    const [r, g, b] = [data[0]!, data[1]!, data[2]!]
    expect(r).toBeGreaterThanOrEqual(220)
    expect(g).toBeGreaterThanOrEqual(235)
    expect(b).toBeGreaterThanOrEqual(245)
  })

  it('keeps in-app brand SVG synchronized with desktop app.svg folded compass paths', () => {
    const desktopSvg = readFileSync(resolve(REPO_ROOT, 'apps/desktop/resources/true-north/app.svg'), 'utf8')
    const mobileSvg = readFileSync(resolve(MOBILE_ROOT, 'src/assets/true-north-logo.svg'), 'utf8')
    expect(mobileSvg).toContain('M574 216L714 462L518 526L574 216Z')
    expect(desktopSvg).toContain('M574 216L714 462L518 526L574 216Z')
  })

  it('uses the DSH 16x16 geometric viewBox across apps/mobile/src/ui/Icons.tsx', () => {
    const iconsSrc = readFileSync(resolve(MOBILE_ROOT, 'src/ui/Icons.tsx'), 'utf8')
    expect(iconsSrc).toContain("viewBox = '0 0 16 16'")
    expect(iconsSrc).not.toContain('viewBox="0 0 24 24"')
    expect(iconsSrc).toContain('regular: 1')
    expect(iconsSrc).toContain('medium: 1.3')
  })
})
