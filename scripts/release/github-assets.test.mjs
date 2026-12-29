/** Public release manifests must remain independent of the private signing machine. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { stageRelease } from './github-assets.mjs'

test('both Mac architectures, Windows and Android are public, iOS is metadata only', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'true-north-release-'))
  t.after(() => rm(dir, { recursive: true }))
  const out = join(dir, 'public')
  const names = ['mac-arm64.zip', 'mac-x64.zip', 'mac-arm64.dmg', 'mac-x64.dmg', 'win-x64.exe']
    .map(suffix => 'true-north-1.2.3-' + suffix).concat('TrueNorth.apk')
  const files = names.map(name => join(dir, name))
  for (const path of files) await writeFile(path, 'fixture')
  await assert.rejects(stageRelease(out, [...files, 'private.ipa'], '1.2.3'), /Expected exactly/)
  await assert.rejects(stageRelease(out, files.slice(1), '1.2.3'), /Expected exactly/)
  await stageRelease(out, files, '1.2.3', true)
  const read = async name => JSON.parse(await readFile(join(out, name), 'utf8'))
  const manifest = await read('latest.json')
  assert.equal(manifest.ios, true)
  assert.deepEqual(Object.keys(manifest.assets), names)
  assert.equal(manifest.assets['TrueNorth.apk'], createHash('sha256').update('fixture').digest('hex'))
  assert.deepEqual((await read('stable-mac.yml')).files.map(f => f.url), names.slice(0, 2))
  assert.equal((await read('stable.yml')).files[0].sha512, createHash('sha512').update('fixture').digest('base64'))
  assert.equal((await readdir(out)).length, 9)
})
