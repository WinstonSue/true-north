/** Actual configured SQLite services feed native MCP resource tools across independent process lifetimes. */
import { DatabaseSync } from 'node:sqlite'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { brandString } from '@deepseek-ai/dsh-brand'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import type {} from '@deepseek-ai/dsh-true-north-library'
import type { LibraryCommandId } from '@deepseek-ai/dsh-true-north-library/types'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import { z } from 'zod'
import { openResourceConflict } from './conflict.ts'

const [config, stage, databasePath] = process.argv.slice(2)
if (!config || !databasePath || !stage || !['seed', 'change', 'replay'].includes(stage))
  throw new Error('Expected resource configuration, stage and database path')
const ctx = await boot('true-north-resources-fixture', config)
let database: DatabaseSync | undefined
try {
  if (stage === 'seed') {
    const created = await ctx.trueNorthLibrary.execute(
      { kind: 'createBookmark', input: { title: 'At conflict', url: 'https://example.com/loader' } },
      brandString<LibraryCommandId>('loader-source'),
    )
    if (created.status !== 'applied') throw new Error('Expected a durable source bookmark')
    await openResourceConflict(ctx, created.resource.uri)
  }
  const record = (await ctx.trueNorthLibrary.snapshot({})).items[0]
  if (!record) throw new Error('Expected the persisted source bookmark')
  if (stage === 'change') {
    const result = await ctx.trueNorthLibrary.execute(
      { kind: 'updateBookmark', id: record.id, expectedRevision: 1, input: { title: 'Current after restart' } },
      brandString<LibraryCommandId>('loader-independent-update'),
    )
    if (result.status !== 'applied') throw new Error('Expected an independent current-version update')
  }
  const evidence = (await ctx.trueNorthWorkflow.snapshot()).tickets[0]
  if (!evidence || evidence.result.status !== 'conflict') throw new Error('Expected the original persisted conflict')
  database = new DatabaseSync(databasePath, { readOnly: true })
  const count = () =>
    z.object({ total: z.number() }).parse(database!.prepare('SELECT count(*) AS total FROM library_receipt').get())
      .total
  const receipts = count()
  const call = async (name: string, args = {}) => {
    const result = await executeToolFixture(ctx, {
      name,
      arguments: { server: 'true-north', ...args },
      callId: ToolCallId(`resources-${stage}-${name}`),
      signal: new AbortController().signal,
    })
    if (result.isError) throw new Error(`Resource tool failed: ${JSON.stringify(result)}`)
    return result.value
  }
  const templates = z.object({ resourceTemplates: z.array(z.json()) }).parse(await call('list_mcp_resource_templates'))
  const records = z
    .object({ resources: z.array(z.object({ uri: z.string() })) })
    .parse(await call('list_mcp_resources'))
  const content = z
    .object({ contents: z.array(z.object({ text: z.string() })) })
    .parse(await call('read_mcp_resource', { uri: `tn://library/bookmarks/${record.id}` }))
  const current = z.object({ title: z.string(), revision: z.number() }).parse(JSON.parse(content.contents[0]!.text))
  if (
    count() !== receipts ||
    JSON.stringify((await ctx.trueNorthWorkflow.snapshot()).tickets[0]) !== JSON.stringify(evidence)
  )
    throw new Error('Resource reads changed a domain receipt or the original ticket')
  console.log(
    'TRUE_NORTH_RESOURCES:' +
      JSON.stringify({
        stage,
        version: current.revision,
        title: current.title,
        evidenceVersion: evidence.result.actualRevision,
        evidenceTitle: z.object({ title: z.string() }).parse(evidence.result.current).title,
        receipts,
        templates: templates.resourceTemplates.length,
        records: records.resources.length,
      }),
  )
} finally {
  database?.close()
  await ctx.fiber.dispose()
}
