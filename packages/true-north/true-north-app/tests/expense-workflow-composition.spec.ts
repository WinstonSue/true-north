/** Production ledger contributions retain their domain identity across an interrupted workflow receipt. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

it.each(['src', 'lib'] as const)(
  'replays the actual expense workflow contribution after a %s process restart',
  async (mode) => {
    const root = await mkdtemp(join(tmpdir(), 'true-north-expense-workflow-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const configPath = join(root, 'cordis.yml'),
      databasePath = join(root, 'workflow.sqlite')
    const entry = mode === 'src' ? 'src/index.ts' : 'lib/index.js'
    await writeFile(
      configPath,
      JSON.stringify([
        {
          id: 'workflow',
          name: new URL(`../../true-north-workflow/${entry}`, import.meta.url).href,
          config: { databasePath },
        },
        {
          id: 'expense',
          name: new URL(`../../true-north-expense/${entry}`, import.meta.url).href,
          config: { databasePath: join(root, 'expense.sqlite') },
        },
        { id: 'contribution', name: new URL(`../../true-north-expense-workflow/${entry}`, import.meta.url).href },
      ]),
    )
    for (const stage of ['seed', 'read'] as const) {
      const result = await runLoaderSmoke({
        label: `expense-workflow-${stage}`,
        cwd: root,
        binScript: fileURLToPath(new URL('./fixtures/expense-workflow.ts', import.meta.url)),
        libBinScript: fileURLToPath(new URL('./fixtures/expense-workflow.ts', import.meta.url)),
        configPath,
        binArgs: [configPath, databasePath, stage],
        tsconfigPath: fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url)),
        mode,
        sourceImport: 'tsx/esm',
      })
      const line = result.stdout.split('\n').find(value => value.startsWith('NATIVE_EXPENSE_WORKFLOW:'))
      expect(line).toBeDefined()
      expect(JSON.parse(line!.slice('NATIVE_EXPENSE_WORKFLOW:'.length))).toEqual(
        stage === 'seed'
          ? { stage, status: 'applied', count: 1, defaultTimeMatches: true, currency: 'USD', amount: 12.3 }
          : {
            stage,
            status: 'noop',
            count: 1,
            defaultTimeMatches: true,
            currency: 'USD',
            amount: 12.3,
            removed: 'applied',
            remaining: 0,
          },
      )
    }
  },
)
