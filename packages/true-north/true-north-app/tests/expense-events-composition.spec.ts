/** Native ledger commits, durable delivery recovery and the admitted-but-unacknowledged restart window. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

it.each(['src', 'lib'] as const)(
  'recovers ledger-owner events without duplicating the plan after a %s process restart',
  async (mode) => {
    const root = await mkdtemp(join(tmpdir(), 'true-north-expense-events-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const entry = mode === 'src' ? 'src/index.ts' : 'lib/index.js',
      databasePath = join(root, 'expense.sqlite')
    const services = [
      {
        id: 'workflow',
        name: new URL(`../../true-north-workflow/${entry}`, import.meta.url).href,
        config: { databasePath: join(root, 'workflow.sqlite') },
      },
      {
        id: 'expense',
        name: new URL(`../../true-north-expense/${entry}`, import.meta.url).href,
        config: { databasePath },
      },
    ]
    const configPath = join(root, 'cordis.yml'),
      seedPath = join(root, 'seed.yml')
    await writeFile(seedPath, JSON.stringify(services))
    await writeFile(
      configPath,
      JSON.stringify([
        ...services,
        { id: 'adapter', name: new URL(`../../true-north-expense-workflow/${entry}`, import.meta.url).href },
      ]),
    )
    for (const stage of ['prepare', 'seed', 'deliver', 'replay'] as const) {
      const selected = stage === 'seed' ? seedPath : configPath
      const result = await runLoaderSmoke({
        label: `expense-events-${stage}`,
        cwd: root,
        binScript: fileURLToPath(new URL('./fixtures/expense-events.ts', import.meta.url)),
        libBinScript: fileURLToPath(new URL('./fixtures/expense-events.ts', import.meta.url)),
        configPath: selected,
        binArgs: [selected, databasePath, stage],
        tsconfigPath: fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url)),
        mode,
        sourceImport: 'tsx/esm',
      })
      const line = result.stdout.split('\n').find(value => value.startsWith('NATIVE_EXPENSE_EVENTS:'))
      expect(line).toBeDefined()
      const expected =
        stage === 'prepare'
          ? { stage, definitions: 1, sourceCount: 1, retained: 0 }
          : stage === 'seed'
            ? { stage, pending: 1, kind: 'transactionUpdated', revision: 2, retained: 1 }
            : stage === 'deliver'
              ? {
                stage,
                plans: 1,
                workspaces: 1,
                events: 2,
                eventIds: 2,
                status: 'awaiting_interaction',
                sourceCount: 1,
                problems: 0,
                retained: 0,
              }
              : {
                stage,
                plans: 1,
                workspaces: 1,
                events: 4,
                eventIds: 4,
                status: 'rolled_back',
                sourceCount: 1,
                problems: 0,
                lineage: 2,
                retained: 0,
              }
      expect(JSON.parse(line!.slice('NATIVE_EXPENSE_EVENTS:'.length))).toEqual(expected)
    }
  },
)
