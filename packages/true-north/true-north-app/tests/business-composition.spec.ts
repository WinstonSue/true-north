/** Business plugins boot from real cordis.yml and reopen their files in a second process. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'

it.each(['src', 'lib'] as const)('boots native business plugins through Loader in %s mode and replays data across process restarts', async (mode) => {
  const root = await mkdtemp(join(tmpdir(), 'true-north-composition-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, JSON.stringify([
    { id: 'accounts', name: new URL(`../../true-north-accounts/${mode === 'src' ? 'src/index.ts' : 'lib/index.js'}`, import.meta.url).href, config: { databasePath: join(root, 'accounts.sqlite') } },
    { id: 'inventory', name: new URL(`../../true-north-inventory/${mode === 'src' ? 'src/index.ts' : 'lib/index.js'}`, import.meta.url).href, config: { databasePath: join(root, 'inventory.sqlite') } },
    { id: 'expense', name: new URL(`../../true-north-expense/${mode === 'src' ? 'src/index.ts' : 'lib/index.js'}`, import.meta.url).href, config: { databasePath: join(root, 'expense.sqlite') } },
  ]))
  for (const stage of ['seed', 'read'] as const) {
    const result = await runLoaderSmoke({
      label: `true-north-business-${stage}`, cwd: root,
      binScript: fileURLToPath(new URL('./fixtures/business.ts', import.meta.url)),
      libBinScript: fileURLToPath(new URL('./fixtures/business.ts', import.meta.url)),
      configPath, binArgs: [configPath, stage],
      tsconfigPath: fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url)),
      mode, sourceImport: 'tsx/esm',
    })
    const line = result.stdout.split('\n').find(line => line.startsWith('TRUE_NORTH_BUSINESS:'))
    expect(line).toBeDefined()
    expect(JSON.parse(line!.slice('TRUE_NORTH_BUSINESS:'.length))).toEqual({
      stage, status: stage === 'seed' ? 'applied' : 'noop', accountCount: 1, summariesContainHint: false,
      explicitHintAvailable: true, items: 1, movements: 1, quantity: 3,
      transactions: 1, expenseStatus: stage === 'seed' ? 'applied' : 'noop', totalExpense: 12.3,
    })
  }
})
