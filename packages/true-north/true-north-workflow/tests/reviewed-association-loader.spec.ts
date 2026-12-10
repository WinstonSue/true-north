/** Independent Hosts retain a reviewed selection after the confirmation owner loses its response. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, onTestFinished } from 'vitest'
import { runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'
import { z } from 'zod'

const ownerSchema = z
  .object({ namespace: z.literal('owned'), kind: z.literal('record'), id: z.literal('target') })
  .strict()
const associationSchema = z
  .object({
    id: z.string(),
    revision: z.number().int(),
    owner: ownerSchema,
    definitionId: z.string(),
    versionPolicy: z.literal('pinned'),
    pinnedVersion: z.literal(1),
    enabled: z.boolean(),
  })
  .strict()
const resultSchema = z.object({ status: z.literal('updated'), value: associationSchema }).strict()
const receiptSchema = z
  .object({
    commandId: z.literal('reviewed-association-hard-exit'),
    inputHash: z.string().regex(/^[a-f0-9]{64}$/u),
    input: z
      .object({
        owner: ownerSchema,
        expectedRevision: z.null(),
        definitionId: z.string(),
        versionPolicy: z.literal('pinned'),
        pinnedVersion: z.literal(1),
        enabled: z.literal(true),
      })
      .strict(),
    result: resultSchema,
  })
  .strict()

it.each(['src', 'lib'] as const)(
  'replays a lost reviewed confirmation through the %s association Loader without overwriting a later edit',
  async (mode) => {
    const root = await mkdtemp(join(tmpdir(), 'workflow-reviewed-association-loader-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const config = join(root, 'cordis.yml'),
      databasePath = join(root, 'workflow.sqlite'),
      face = mode === 'src' ? 'src/index.ts' : 'lib/index.js'
    await writeFile(
      config,
      JSON.stringify([{ name: new URL(`../${face}`, import.meta.url).href, config: { databasePath } }]),
    )
    const fixture = fileURLToPath(new URL('./fixtures/reviewed-association-process.ts', import.meta.url))
    const launch = (stage: 'commit-crash' | 'retry') =>
      runLoaderSmoke({
        label: `reviewed-association-${mode}-${stage}`,
        cwd: root,
        configPath: config,
        binScript: fixture,
        libBinScript: fixture,
        binArgs: [config, stage],
        mode,
        sourceImport: 'tsx/esm',
        expectedExitCode: stage === 'commit-crash' ? 44 : 0,
        tsconfigPath: fileURLToPath(new URL('../../../../tsconfig.base.json', import.meta.url)),
      })
    const crashed = await launch('commit-crash')
    expect(crashed.stdout).not.toContain('REVIEWED_ASSOCIATION:')
    let original: z.infer<typeof receiptSchema>
    const committed = new DatabaseSync(databasePath, { readOnly: true })
    try {
      expect(committed.prepare('PRAGMA user_version').get()?.user_version).toBe(7)
      const rows = committed.prepare('SELECT key, value FROM workflow_association_review').all()
      expect(rows).toHaveLength(1)
      expect(rows[0]?.key).toBe('reviewed-association-hard-exit')
      original = receiptSchema.parse(JSON.parse(z.string().parse(rows[0]?.value)))
      expect(original.result.value).toMatchObject({
        revision: 1,
        enabled: true,
        definitionId: original.input.definitionId,
      })
      const associations = committed.prepare('SELECT value FROM workflow_association').all()
      expect(associations).toHaveLength(1)
      expect(associationSchema.parse(JSON.parse(z.string().parse(associations[0]?.value)))).toEqual(
        original.result.value,
      )
      for (const table of ['workflow_association_receipt', 'workflow_plan', 'workflow_attempt'])
        expect(committed.prepare(`SELECT count(*) AS count FROM ${table}`).get()?.count).toBe(0)
    } finally {
      committed.close()
    }
    const resumed = await launch('retry'),
      line = resumed.stdout.split('\n').find(value => value.startsWith('REVIEWED_ASSOCIATION:'))
    expect(line).toBeDefined()
    const delivered = z
      .object({ original: resultSchema, afterEditReplay: resultSchema, current: associationSchema })
      .strict()
      .parse(JSON.parse(line!.slice('REVIEWED_ASSOCIATION:'.length)))
    expect(delivered.original).toEqual(original.result)
    expect(delivered.afterEditReplay).toEqual(original.result)
    expect(delivered.current).toEqual({ ...original.result.value, revision: 2, enabled: false })
    const preserved = new DatabaseSync(databasePath, { readOnly: true })
    try {
      const rows = preserved.prepare('SELECT value FROM workflow_association_review').all()
      expect(rows).toHaveLength(1)
      expect(receiptSchema.parse(JSON.parse(z.string().parse(rows[0]?.value)))).toEqual(original)
      expect(
        associationSchema.parse(
          JSON.parse(z.string().parse(preserved.prepare('SELECT value FROM workflow_association').get()?.value)),
        ),
      ).toEqual(delivered.current)
      for (const table of ['workflow_association_receipt', 'workflow_plan', 'workflow_attempt'])
        expect(preserved.prepare(`SELECT count(*) AS count FROM ${table}`).get()?.count).toBe(0)
    } finally {
      preserved.close()
    }
  },
)
