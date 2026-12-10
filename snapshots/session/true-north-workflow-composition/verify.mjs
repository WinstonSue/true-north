/** Independent database and native transcript checks for reviewed one-off execution. */
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { reportFirstRequestMetrics } from './request-metrics.mjs'

/** Verify external domain effects and the persisted queue, independently of model prose. */
export function verifyWorkflowCompositionRecording(cwd, logs) {
  const growth = new DatabaseSync(join(cwd, '.dsh', 'true-north', 'growth.sqlite'), { readOnly: true })
  const workflow = new DatabaseSync(join(cwd, '.dsh', 'true-north', 'workflow.sqlite'), { readOnly: true })
  try {
    const todos = growth.prepare("SELECT payload, deleted FROM growth_record WHERE collection = 'todos'").all().map(row => ({ value: JSON.parse(row.payload), deleted: row.deleted }))
    const active = todos.filter(row => row.deleted === 0)
    if (todos.length !== 3 || active.length !== 2 || active.map(row => row.value.name).sort().join(',') !== 'Chapter draft source,Chapter review source' || !todos.some(row => row.deleted === 1 && row.value.name === 'Reviewed queued follow-up'))
      throw new Error('Only the two independent source records may remain after compensating the queue-owned todo.')
    if (growth.prepare('SELECT count(*) AS count FROM growth_receipt').get().count !== 4)
      throw new Error('Two source writes, one queue write and one inverse must retain four exact receipts.')
    const rows = table => workflow.prepare(`SELECT value FROM workflow_${table}`).all().map(row => JSON.parse(row.value))
    const drafts = rows('composition'), plans = rows('plan')
    if (drafts.length !== 1 || drafts[0].revision !== 2 || drafts[0].title !== 'Reviewed chapter workflow' || plans.length !== 1 || plans[0].status !== 'rolled_back' || plans[0].origin.kind !== 'composition' || plans[0].origin.compositionRevision !== 2 || plans[0].origin.input.edges[0].commands[0].input.title !== 'Reviewed queued follow-up')
      throw new Error('SQLite must retain one reviewed revision and its single frozen compensated execution.')
    if (rows('definition').length || rows('association').length || rows('ticket').length)
      throw new Error('A one-off approved queue must not create a reusable definition, association or conflict.')
    const attempts = rows('attempt')
    if (attempts.length !== 2 || attempts.some(attempt => attempt.result?.status !== 'applied'))
      throw new Error('The original queue and its inverse must each have exactly one committed native attempt.')
  } finally { workflow.close(); growth.close() }
  const events = logs[0].content.trim().split('\n').map(line => JSON.parse(line))
  reportFirstRequestMetrics('true-north-workflow-composition', events)
  const calls = events.filter(event => event.type === 'tool/call').map(event => event.data.name)
  if (calls.join(',') !== 'suggest_todo,suggest_todo,read_workflow_capabilities,suggest_workflow,list_mcp_resources,read_mcp_resource')
    throw new Error('Native model calls must discover capabilities, draft intent, then read the actual saved business state.')
  const proposals = events.filter(event => event.type === 'business/proposal').map(event => event.data.proposal)
  if (proposals.filter(proposal => proposal.phase === 'draft').length !== 2 || proposals.filter(proposal => proposal.phase === 'applied').length !== 2)
    throw new Error('Each actual source proposal must retain its independent human confirmation in the Session.')
  const saved = events.find(event => event.type === 'tool/result' && event.data.message.toolCallId === 'call_composition_saved_todo')
  if (!JSON.stringify(saved).includes('Chapter draft source')) throw new Error('The later MCP read must expose the actual uncompensated source record.')
}
