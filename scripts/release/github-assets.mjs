/** Stage only public, versioned release files. Never glob a private build directory. */
import { createHash } from 'node:crypto'
import { copyFile, lstat, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'

async function digest(file, algorithm) {
  const hash = createHash(algorithm)
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest(algorithm === 'sha512' ? 'base64' : 'hex')
}

/**
 * Build a fresh upload directory after signing all binaries.
 * @param {string} output New public directory.
 * @param {string[]} files Signed artifacts, with iOS staged separately on the signing Mac.
 * @param {string} version Stable product version.
 * @param {boolean} ios Whether this version is already staged on the private signing Mac.
 */
export async function stageRelease(output, files, version, ios = false) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a stable release')
  const names = ['mac-arm64.zip', 'mac-x64.zip', 'mac-arm64.dmg', 'mac-x64.dmg', 'win-x64.exe']
    .map(suffix => `true-north-${version}-${suffix}`)
  names.push('TrueNorth.apk')
  const sources = new Map(files.map(file => [basename(file), file]))
  if (files.length !== names.length || names.some(name => !sources.has(name))) {
    throw new Error('Expected exactly ' + names.join(', '))
  }
  for (const file of files) {
    const stat = await lstat(file)
    if (!stat.isFile() || !stat.size) throw new Error('Expected a nonempty release file: ' + file)
  }
  await mkdir(output)
  const assets = {}
  const feeds = { mac: [], win: [] }
  for (const name of names) {
    const file = join(output, name)
    await copyFile(sources.get(name), file)
    const sha256 = await digest(file, 'sha256')
    assets[name] = sha256
    if (name.endsWith('.zip') || name.endsWith('.exe')) {
      const platform = name.endsWith('.zip') ? 'mac' : 'win'
      feeds[platform].push({ url: name, sha512: await digest(file, 'sha512') })
    }
  }
  // JSON is a YAML subset. Electron selects the matching Mac ZIP by architecture.
  for (const [platform, files] of Object.entries(feeds)) {
    const name = platform === 'mac' ? 'stable-mac.yml' : 'stable.yml'
    await writeFile(join(output, name), JSON.stringify({ version, files }) + '\n')
  }
  await writeFile(join(output, 'latest.json'), JSON.stringify({ version, assets, ios }, null, 2) + '\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { version } = JSON.parse(await readFile(new URL('../../apps/desktop/package.json', import.meta.url)))
  const ios = process.argv[3] === '--ios-ready'
  await stageRelease(process.argv[2], process.argv.slice(ios ? 4 : 3), version, ios)
}
