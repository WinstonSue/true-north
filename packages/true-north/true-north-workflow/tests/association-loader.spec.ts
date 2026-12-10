/** Process loss between an association commit and native attempt settlement preserves exact effect ownership. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, onTestFinished } from 'vitest'
import { runLoaderSmoke, LOADER_SMOKE_TEST_TIMEOUT_MS } from '@deepseek-ai/dsh-loader-smoke'
import { z } from 'zod'

const stages = ['forward-crash', 'recover', 'inverse-crash', 'replay'] as const
const fixtureTimeoutMs = LOADER_SMOKE_TEST_TIMEOUT_MS * stages.length

it.each(['src', 'lib'] as const)(
  'recovers association forward and inverse commits through the %s owned-association Loader',
  async (mode) => {
    const root = await mkdtemp(join(tmpdir(), 'workflow-association-loader-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }), fixtureTimeoutMs)
    const config = join(root, 'cordis.yml'),
      databasePath = join(root, 'workflow.sqlite'),
      face = mode === 'src' ? 'src/index.ts' : 'lib/index.js'
    await writeFile(
      config,
      JSON.stringify([{ name: new URL(`../${face}`, import.meta.url).href, config: { databasePath } }]),
    )
    for (const stage of stages) {
      const result = await runLoaderSmoke({
        label: `association-${mode}-${stage}`,
        cwd: root,
        configPath: config,
        binScript: fileURLToPath(new URL('./fixtures/association-process.ts', import.meta.url)),
        libBinScript: fileURLToPath(new URL('./fixtures/association-process.ts', import.meta.url)),
        binArgs: [config, stage],
        mode,
        sourceImport: 'tsx/esm',
        expectedExitCode: stage === 'forward-crash' ? 42 : stage === 'inverse-crash' ? 43 : 0,
        tsconfigPath: fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url)),
      })
      const database = new DatabaseSync(databasePath, { readOnly: true })
      try {
        const records = database.prepare('SELECT value FROM workflow_association_receipt').all()
        const attempts = database
          .prepare('SELECT value FROM workflow_attempt')
          .all()
          .map(row => z.object({ status: z.string() }).parse(JSON.parse(z.string().parse(row.value))))
        if (stage === 'forward-crash' || stage === 'inverse-crash') {
          expect(records).toHaveLength(stage === 'forward-crash' ? 1 : 2)
          expect(attempts.filter(row => row.status === 'running')).toHaveLength(1)
        } else {
          const line = result.stdout.split('\n').find(value => value.startsWith('OWNED_ASSOCIATION:'))
          expect(line).toBeDefined()
          expect(JSON.parse(line!.slice('OWNED_ASSOCIATION:'.length))).toEqual({
            stage,
            revision: stage === 'recover' ? 1 : 3,
            enabled: true,
            status: stage === 'recover' ? 'completed' : 'rolled_back',
          })
          expect(attempts.every(row => row.status !== 'running')).toBe(true)
        }
      } finally {
        database.close()
      }
    }
  },
  fixtureTimeoutMs,
)
