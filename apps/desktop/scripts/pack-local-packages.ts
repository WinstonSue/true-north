/** Stage Desktop packages and its private product plugins without a publication record. */

import { globSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  readClientBuildRecord,
  repositoryClientBuildEnvironment,
  resolveClientBuildEnvironment,
} from '../../../scripts/client-build-environment.ts'
import { releaseFamily, type ReleaseMember } from '../../../scripts/release/families.ts'
import { packFamilyMembers, parsePackConcurrency } from '../../../scripts/release/pack.ts'

function privateProductMembers(root: string): ReleaseMember[] {
  return globSync('packages/true-north/*/package.json', { cwd: root }).sort().flatMap((path) => {
    const value: unknown = JSON.parse(readFileSync(resolve(root, path), 'utf8'))
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${path} is not a JSON object`)
    const manifest: Record<string, unknown> = Object.fromEntries(Object.entries(value))
    if (manifest.private !== true) return []
    if (typeof manifest.name !== 'string' || !manifest.name.startsWith('@deepseek-ai/dsh-true-north-') || typeof manifest.version !== 'string') {
      throw new Error(`${path} must declare a named and versioned private True North package`)
    }
    return [{ directory: path.slice(0, -'/package.json'.length), name: manifest.name, version: manifest.version, manifest }]
  })
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { out: { type: 'string' }, concurrency: { type: 'string' }, profile: { type: 'string' } },
    allowPositionals: false,
  })
  if (values.out === undefined) throw new Error('desktop local pack: --out must name the package staging directory')
  const concurrency = parsePackConcurrency(values.concurrency)
  const root = process.cwd()
  const profile = values.profile ?? 'local'
  if (profile !== 'local' && profile !== 'official') throw new Error('desktop pack: --profile must be local or official')
  const environment = resolveClientBuildEnvironment(repositoryClientBuildEnvironment(root), profile)
  readClientBuildRecord(root, environment)
  const destination = resolve(root, values.out)
  const packed = await packFamilyMembers(root, releaseFamily('dsh'), destination, concurrency, privateProductMembers(root))
  console.log(`desktop pack: ${String(packed.length)} tarball(s) with ${profile} client artifacts in ${destination}`)
}

await main()
