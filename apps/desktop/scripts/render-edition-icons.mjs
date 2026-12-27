/** Render the desktop edition badges on macOS from the production compass and font-independent paths. */
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { packIco } from './render-tray-icon.ts'

const root = fileURLToPath(new URL('../resources/true-north/', import.meta.url))
const base = await readFile(join(root, 'app.png'))
const lettering = {
  test: 'M665 824v59q0 21 22 21h14m-48-56h46 M777 876h-52v-6q0-22 26-22t26 22v6m-52 0v4q0 24 27 24h23 M850 848h-28q-21 0-21 14t21 14h9q21 0 21 14t-21 14h-29 M890 824v59q0 21 22 21h14m-48-56h46',
  dev: 'M736 824v80m0-28q0-28-27-28t-27 28 27 28 27-28 M821 876h-52v-6q0-22 26-22t26 22v6m-52 0v4q0 24 27 24h23 M849 849l25 55 25-55',
}
for (const [edition, letters] of Object.entries(lettering)) {
  const badge = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">
    <rect x="614" y="778" width="364" height="174" rx="44" fill="#FAAD14" stroke="#fffef5" stroke-width="12"/>
    <path d="${letters}" fill="none" stroke="#243438" stroke-width="18" stroke-linejoin="round" stroke-linecap="square"/>
  </svg>`)
  const output = join(root, `app-${edition}`)
  const png = await sharp(base).composite([{ input: badge }]).png().toBuffer()
  await writeFile(`${output}.png`, png)
  const entries = await Promise.all([16, 20, 24, 32, 40, 48, 64, 128, 256].map(async size =>
    ({ size, png: await sharp(png).resize(size).png().toBuffer() })))
  await writeFile(`${output}.ico`, packIco(entries))
  const temp = await mkdtemp(join(tmpdir(), 'true-north-icons-'))
  try {
    const set = join(temp, 'app.iconset')
    await mkdir(set)
    for (const size of [16, 32, 128, 256, 512]) {
      for (const scale of [1, 2]) {
        await sharp(png).resize(size * scale).png().toFile(join(set, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`))
      }
    }
    execFileSync('iconutil', ['-c', 'icns', set, '-o', `${output}.icns`])
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
