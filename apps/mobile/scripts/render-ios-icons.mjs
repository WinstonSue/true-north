/**
 * Generate full-bleed opaque iOS AppIcons, LaunchScreen logo assets, Tauri icons,
 * and web/brand SVG assets from the single True North desktop brand icon (`app.svg`).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const MOBILE_ROOT = resolve(SCRIPT_DIR, '..')
const REPO_ROOT = resolve(MOBILE_ROOT, '../..')

const SOURCE_SVG_PATH = resolve(REPO_ROOT, 'apps/desktop/resources/true-north/app.svg')
const APPICON_DIR = resolve(MOBILE_ROOT, 'src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset')
const LAUNCH_LOGO_DIR = resolve(MOBILE_ROOT, 'src-tauri/gen/apple/Assets.xcassets/LaunchLogo.imageset')
const TAURI_ICONS_DIR = resolve(MOBILE_ROOT, 'src-tauri/icons')
const PUBLIC_DIR = resolve(MOBILE_ROOT, 'public')
const SRC_ASSETS_DIR = resolve(MOBILE_ROOT, 'src/assets')

/**
 * Extract the `<defs>` and compass `<g>` body from the canonical True North `app.svg`
 * so any brand icon update in desktop resources propagates identically to iOS.
 */
function parseCanonicalSvg(rawSvg) {
  const defsMatch = rawSvg.match(/<defs>[\s\S]*?<\/defs>/u)
  const compassMatch = rawSvg.match(/<g filter="url\(#tn-icon-float\)">[\s\S]*?<\/g>/u)
  if (!defsMatch || !compassMatch) {
    throw new Error(`Unexpected True North app.svg structure at ${SOURCE_SVG_PATH}`)
  }
  return { defs: defsMatch[0], compassGroup: compassMatch[0] }
}

/**
 * Build a full-bleed 1024x1024 opaque iOS AppIcon SVG without macOS transparent inset or pre-baked rounded corners.
 * Scales the folded compass by 1024/896 (~1.1428) around (512, 512) to preserve exact optical weight.
 */
function buildFullBleedIosSvg({ defs, compassGroup }) {
  const scale = (1024 / 896).toFixed(4)
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024" fill="none">',
    '<title>True North — iOS App Icon</title>',
    defs,
    '<rect x="0" y="0" width="1024" height="1024" fill="url(#tn-icon-tile)"/>',
    '<rect x="0" y="0" width="1024" height="1024" fill="url(#tn-icon-light)"/>',
    '<rect x="0" y="0" width="1024" height="1024" fill="url(#tn-icon-blueglow)"/>',
    `<g transform="translate(512 512) scale(${scale}) translate(-512 -512)">${compassGroup}</g>`,
    '</svg>',
    '',
  ].join('\n')
}

/**
 * Build a tight-cropped rounded tile SVG (`viewBox="64 64 896 896"`) for LaunchScreen and in-app BrandMark.
 */
function buildTileSvg(rawSvg) {
  return rawSvg.replace(
    'width="1024" height="1024" viewBox="0 0 1024 1024"',
    'width="896" height="896" viewBox="64 64 896 896"',
  )
}

async function renderOpaquePng(svgBuffer, size, outPath) {
  await sharp(svgBuffer, { density: 300 })
    .resize(size, size, { fit: 'cover' })
    .flatten({ background: '#e6f4ff' })
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toFile(outPath)
}

async function renderOpaqueRgbaPng(svgBuffer, size, outPath) {
  await sharp(svgBuffer, { density: 300 })
    .resize(size, size, { fit: 'cover' })
    .flatten({ background: '#e6f4ff' })
    .ensureAlpha()
    .png({ compressionLevel: 9 })
    .toFile(outPath)
}

async function renderTransparentPng(svgBuffer, size, outPath) {
  await sharp(svgBuffer, { density: 300 })
    .resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toFile(outPath)
}

async function main() {
  const rawSvg = readFileSync(SOURCE_SVG_PATH, 'utf8')
  const parts = parseCanonicalSvg(rawSvg)
  const fullBleedSvg = buildFullBleedIosSvg(parts)
  const tileSvg = buildTileSvg(rawSvg)

  const fullBleedBuf = Buffer.from(fullBleedSvg, 'utf8')
  const tileBuf = Buffer.from(tileSvg, 'utf8')

  // 1. iOS AppIcon.appiconset (all sizes declared in Contents.json, full-bleed opaque RGB)
  const contentsPath = resolve(APPICON_DIR, 'Contents.json')
  const contents = JSON.parse(readFileSync(contentsPath, 'utf8'))
  const renderedAppIcons = new Set()
  for (const image of contents.images ?? []) {
    if (!image.filename || !image.size || !image.scale) continue
    const basePt = Number.parseFloat(String(image.size).split('x')[0])
    const scale = Number.parseFloat(String(image.scale).replace('x', ''))
    const px = Math.round(basePt * scale)
    const outPath = resolve(APPICON_DIR, image.filename)
    await renderOpaquePng(fullBleedBuf, px, outPath)
    renderedAppIcons.add(`${image.filename} (${px}x${px})`)
  }

  // 2. Tauri bundle icons (full-bleed opaque RGBA required by `tauri::generate_context!()`)
  mkdirSync(TAURI_ICONS_DIR, { recursive: true })
  await renderOpaqueRgbaPng(fullBleedBuf, 1024, resolve(TAURI_ICONS_DIR, 'icon.png'))
  await renderOpaqueRgbaPng(fullBleedBuf, 128, resolve(TAURI_ICONS_DIR, '128x128.png'))
  await renderOpaqueRgbaPng(fullBleedBuf, 32, resolve(TAURI_ICONS_DIR, '32x32.png'))

  // 3. LaunchScreen logo imageset (@1x 80px, @2x 160px, @3x 240px rounded tile with alpha)
  mkdirSync(LAUNCH_LOGO_DIR, { recursive: true })
  await renderTransparentPng(tileBuf, 80, resolve(LAUNCH_LOGO_DIR, 'LaunchLogo@1x.png'))
  await renderTransparentPng(tileBuf, 160, resolve(LAUNCH_LOGO_DIR, 'LaunchLogo@2x.png'))
  await renderTransparentPng(tileBuf, 240, resolve(LAUNCH_LOGO_DIR, 'LaunchLogo@3x.png'))
  const launchContents = {
    images: [
      { idiom: 'universal', filename: 'LaunchLogo@1x.png', scale: '1x' },
      { idiom: 'universal', filename: 'LaunchLogo@2x.png', scale: '2x' },
      { idiom: 'universal', filename: 'LaunchLogo@3x.png', scale: '3x' },
    ],
    info: { author: 'xcode', version: 1 },
  }
  writeFileSync(resolve(LAUNCH_LOGO_DIR, 'Contents.json'), `${JSON.stringify(launchContents, null, 2)}\n`, 'utf8')

  // 4. Web / PWA assets and canonical in-app BrandMark SVG
  mkdirSync(PUBLIC_DIR, { recursive: true })
  mkdirSync(SRC_ASSETS_DIR, { recursive: true })
  for (const size of [192, 512]) await renderOpaquePng(fullBleedBuf, size, resolve(PUBLIC_DIR, `app-${size}.png`))
  await renderOpaquePng(fullBleedBuf, 180, resolve(PUBLIC_DIR, 'apple-touch-icon.png'))
  writeFileSync(resolve(PUBLIC_DIR, 'favicon.svg'), tileSvg.endsWith('\n') ? tileSvg : `${tileSvg}\n`, 'utf8')
  writeFileSync(resolve(SRC_ASSETS_DIR, 'true-north-logo.svg'), tileSvg.endsWith('\n') ? tileSvg : `${tileSvg}\n`, 'utf8')

  console.log(`Rendered ${renderedAppIcons.size} iOS AppIcons, 3 Tauri icons, 3 LaunchLogo assets, and web brand SVGs.`)
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
