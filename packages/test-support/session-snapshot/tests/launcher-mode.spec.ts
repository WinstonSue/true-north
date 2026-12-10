/** Compiled benchmark workers must select the plain-Node application independently of the caller's mode. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { PROTOCOL_VERSION } from '@agentclientprotocol/sdk'
import { launchAcpTestAgent } from '../src/launcher.ts'

it('boots an explicit built entry when the source entry cannot be loaded', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'acp-built-entry-'))
  const fixture = join(cwd, 'session.jsonl')
  await writeFile(join(cwd, 'behavior.json'), '{}\n')
  const built = fileURLToPath(new URL('./fixtures/fake-acp-agent.ts', import.meta.url))
  const agent = launchAcpTestAgent({
    mode: 'lib', cwd,
    agent: {
      binScript: join(cwd, 'missing-source.ts'), libBinScript: built,
      configPath: fixture, tsconfigPath: join(cwd, 'missing-tsconfig.json'),
    },
    env: { DSH_SNAPSHOT_FILE: fixture },
  })
  try {
    const initialized = await agent.client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} })
    expect(initialized.protocolVersion).toBe(PROTOCOL_VERSION)
    expect(agent.child.spawnargs).not.toContain('--import')
    expect(agent.child.spawnargs[1]).toBe(built)
  } finally {
    try { await agent.close() }
    finally { await rm(cwd, { recursive: true, force: true }) }
  }
})
