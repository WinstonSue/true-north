/** Render the Windows installer wordmarks from the unchanged product vector. */
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const source = await readFile(new URL('../resources/true-north/app.svg', import.meta.url), 'utf8')
const icon = source.slice(source.indexOf('>') + 1, source.lastIndexOf('</svg>'))
for (const [name, width, height, dark, scale] of [
  ['brand', 600, 196, false, 1],
  ['brand-2x', 600, 196, false, 2],
  ['brand-dark', 600, 196, true, 1],
  ['brand-dark-2x', 600, 196, true, 2],
  ['uninstaller-sidebar', 164, 314, false, 1],
]) {
  const sidebar = name === 'uninstaller-sidebar'
  const edge = sidebar ? 112 : 136
  const top = sidebar ? 64 : 0
  const baseline = sidebar ? 212 : 174
  const size = sidebar ? 19 : 26
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none"><svg x="${(width - edge) / 2}" y="${top}" width="${edge}" height="${edge}" viewBox="0 0 1024 1024">${icon}</svg><text x="${width / 2}" y="${baseline}" text-anchor="middle" font-family="Arial, sans-serif" font-size="${size}" font-weight="400" fill="${dark ? '#f0f0f2' : '#17191d'}">True North</text></svg>\n`
  const base = fileURLToPath(new URL(`../installer/assets/${name}`, import.meta.url))
  await writeFile(`${base}.svg`, svg)
  await sharp(Buffer.from(svg)).resize(width * scale, height * scale).png().toFile(`${base}.png`)
}
