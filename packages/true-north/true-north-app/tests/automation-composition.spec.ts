/** Real Loader compositions preserve business confirmation and exclusive CodeNote project submission. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { runLoaderSmoke, LOADER_SMOKE_TEST_TIMEOUT_MS } from '@deepseek-ai/dsh-loader-smoke'

it.each(['src', 'lib'] as const)(
  'runs authorized workflows and blocks unpublished project protocols through the %s Loader composition',
  async (mode) => {
    const root = await mkdtemp(join(tmpdir(), 'true-north-automation-composition-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const configPath = join(root, 'cordis.yml')
    await writeFile(
      configPath,
      JSON.stringify([
        {
          id: 'session-projection',
          name: new URL(
            `../../../session/session-projection/${mode === 'src' ? 'src/index.ts' : 'lib/index.js'}`,
            import.meta.url,
          ).href,
        },
        ...['true-north-workflow', 'true-north-expense', 'true-north-automation'].map(id => ({
          id,
          name: new URL(`../../${id}/${mode === 'src' ? 'src/index.ts' : 'lib/index.js'}`, import.meta.url).href,
          config: {
            databasePath: join(root, `${id}.sqlite`),
            ...(id === 'true-north-automation' ? { pollIntervalMs: 20 } : {}),
          },
        })),
        {
          id: 'true-north-codenote',
          name: new URL(
            `../../true-north-codenote/${mode === 'src' ? 'src/index.ts' : 'lib/index.js'}`,
            import.meta.url,
          ).href,
        },
      ]),
    )
    const result = await runLoaderSmoke({
      label: `true-north-automation-${mode}`,
      cwd: root,
      binScript: fileURLToPath(new URL('./fixtures/automation.ts', import.meta.url)),
      libBinScript: fileURLToPath(new URL('./fixtures/automation.ts', import.meta.url)),
      configPath,
      binArgs: [configPath],
      tsconfigPath: fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url)),
      mode,
      sourceImport: 'tsx/esm',
    })
    const line = result.stdout.split('\n').find(value => value.startsWith('TRUE_NORTH_AUTOMATION:'))
    expect(line).toBeDefined()
    expect(JSON.parse(line!.slice('TRUE_NORTH_AUTOMATION:'.length))).toEqual({
      beforeConfirmation: 0,
      afterConfirmation: 1,
      workflowStatus: 'completed',
      workflowPlans: 1,
      projectBeforeAdapter: 'blocked',
      executionBeforeAdapter: null,
      projectSubmissions: 1,
      projectAfterAdapter: 'completed',
      requestIdentityPreserved: true,
      projectOutput: { delivered: true },
    })
  },
  LOADER_SMOKE_TEST_TIMEOUT_MS,
)
