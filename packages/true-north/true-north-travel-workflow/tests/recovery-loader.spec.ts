/** Source and built Loader processes recover two lost native acknowledgements and retain explicit compensation review. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

it.each(['src', 'lib'] as const)('recovers receipt-owned dispatch and completion through %s after hard exits before attempt settlement', async (mode) => {
  const root = await mkdtemp(join(tmpdir(), 'true-north-travel-loader-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const config = join(root, 'cordis.yml'), face = mode === 'src' ? 'src/index.ts' : 'lib/index.js'
  await writeFile(config, JSON.stringify(['travel', 'growth', 'expense', 'workflow', 'growth-workflow', 'expense-workflow', 'travel-workflow']
    .map(name => ({ id: name, name: new URL(`../../true-north-${name}/${face}`, import.meta.url).href,
      config: ['travel', 'growth', 'expense', 'workflow'].includes(name)
        ? { databasePath: join(root, `${name}.sqlite`), ...(name === 'growth' ? { maintenanceIntervalMs: 0 } : {}) }
        : name === 'expense-workflow' ? { retryDelayMs: 10, eventBatchSize: 100 } : { retryDelayMs: 10, timeZone: 'Asia/Shanghai' },
    }))))
  for (const stage of ['dispatch', 'complete', 'rollback'] as const) {
    const result = await runLoaderSmoke({ label: `travel-recovery-${mode}-${stage}`, cwd: root, configPath: config,
      binScript: fileURLToPath(new URL('./fixtures/recovery-process.ts', import.meta.url)),
      libBinScript: fileURLToPath(new URL('./fixtures/recovery-process.ts', import.meta.url)), binArgs: [config, stage],
      tsconfigPath: fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url)), mode, sourceImport: 'tsx/esm',
      processTimeoutMs: 30000,
    })
    const line = result.stdout.split('\n').find(value => value.startsWith('TRAVEL_RECOVERY:'))
    if (!line) throw new Error(`Missing native recovery checkpoint: ${result.stdout}`)
    expect(JSON.parse(line.slice('TRAVEL_RECOVERY:'.length))).toEqual({ stage,
      checkpoint: stage === 'dispatch' ? 'association-committed-attempt-running'
        : stage === 'complete' ? 'travel-completion-committed-attempt-running' : 'reviewed-compensation-finished',
      todos: stage === 'rollback' ? 0 : 1, ledger: stage === 'rollback' ? 0 : 1,
      dispatch: stage === 'dispatch' ? 'running' : stage === 'complete' ? 'completed' : 'rolled_back',
      completion: stage === 'dispatch' ? null : stage === 'complete' ? 'running' : 'rolled_back',
      action: stage === 'complete' ? 'done' : 'pending', activity: stage === 'complete' ? 'done' : 'planned',
      linked: stage !== 'rollback', routing: stage !== 'rollback', requests: 2, frozen: true,
    })
  }
}, 120000)
