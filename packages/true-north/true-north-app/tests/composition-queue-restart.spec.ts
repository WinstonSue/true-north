/** Fresh source/artifact processes reconcile one-off receipts and reverse only queued mutations. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, onTestFinished } from 'vitest'
import { runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'
import { recordSchemas } from '@deepseek-ai/dsh-true-north-workflow/src/schemas.ts'
type PersistedAttempt = ReturnType<typeof recordSchemas.attempt.parse>

function attempts(path: string): PersistedAttempt[] {
  const file = new DatabaseSync(path, { readOnly: true })
  try {
    return file
      .prepare('SELECT value FROM workflow_attempt ORDER BY rowid')
      .all()
      .map(row => recordSchemas.attempt.parse(JSON.parse(String(row.value))))
  } finally {
    file.close()
  }
}

it.each(['src', 'lib'] as const)(
  'recovers one-off queue and reviewed input after a committed effect crashes the %s process',
  async (mode) => {
    const root = await mkdtemp(join(tmpdir(), 'true-north-one-off-process-'))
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
      ]),
    )
    let original: PersistedAttempt | undefined
    let bookKeys: string[] = []
    for (const stage of ['seed', 'recover', 'rollback', 'replay'] as const) {
      const result = await runLoaderSmoke({
        label: `one-off-queue-${stage}`,
        cwd: root,
        binScript: fileURLToPath(new URL('./fixtures/composition-queue.ts', import.meta.url)),
        libBinScript: fileURLToPath(new URL('./fixtures/composition-queue.ts', import.meta.url)),
        configPath,
        expectedExitCode: stage === 'seed' ? 42 : 0,
        binArgs: [configPath, stage],
        mode,
        sourceImport: 'tsx/esm',
        tsconfigPath: fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url)),
      })
      const line = result.stdout.split('\n').find(value => value.startsWith('NATIVE_COMPOSITION_QUEUE:'))
      if (!line) throw new Error('Queue fixture did not report a completed stage')
      const parsed: unknown = JSON.parse(line.slice('NATIVE_COMPOSITION_QUEUE:'.length))
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
        throw new Error('Expected a queue report object')
      const report = parsed as Record<string, unknown>
      expect(report).toMatchObject({
        stage,
        plans: 1,
        definitions: 0,
        associations: 0,
        events: 0,
        externalCount: 2,
        sourcesFrozen: 2,
      })
      const stored = attempts(databasePath)
      if (stage === 'seed') {
        expect(report).toMatchObject({
          workspace: 'confirming',
          ledgerCount: 3,
          firstAmount: 3,
          secondAmount: null,
        })
        expect(['running', 'awaiting_interaction']).toContain(report.status)
        expect(stored).toHaveLength(1)
        original = stored[0]
        expect(original).toMatchObject({ status: 'running', input: { amount: 3, title: 'Queued first' }, result: null })
      } else {
        expect(report.sourceReads).toBe(0)
        expect(stored[0]).toMatchObject({
          id: original?.id,
          idempotencyKey: original?.idempotencyKey,
          input: original?.input,
          createdAt: original?.createdAt,
          status: 'completed',
        })
        if (stage === 'recover') {
          expect(report).toMatchObject({
            status: 'completed',
            workspace: 'adopted',
            ledgerCount: 4,
            firstAmount: 3,
            secondAmount: 4,
            previousReceiptBound: true,
            booked: [
              { key: original?.idempotencyKey, amount: 3, status: 'noop' },
              { key: stored[1]?.idempotencyKey, amount: 4, status: 'applied' },
            ],
          })
          expect(stored).toHaveLength(2)
          bookKeys = stored.map(value => String(value.idempotencyKey))
        } else {
          expect(report).toMatchObject({ status: 'rolled_back', ledgerCount: 2, booked: [] })
          expect(stored).toHaveLength(4)
          expect(stored.slice(0, 2).map(value => value.idempotencyKey)).toEqual(bookKeys)
          const receipts = stored.slice(0, 2).map((attempt) => {
            const result = attempt.result
            if (!result || (result.status !== 'applied' && result.status !== 'noop') || !result.resource)
              throw new Error('Expected both committed forward receipts')
            return result.resource.uri
          })
          expect(report.reversed).toEqual(stage === 'rollback' ? receipts.reverse() : [])
          expect(report.rollback).toBe(stage === 'rollback' ? 'applied' : null)
        }
      }
    }
  },
)
