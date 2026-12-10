/** Independent SQLite receipts and native Session markers establish partial-confirmation recovery. */
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'

/**
 * Verify the actual saved todo, exact association outcomes and native pending-review relationship.
 * @param {string} cwd - Isolated recording or replay working directory.
 * @param {readonly { content: string }[]} logs - Actual native root Session logs.
 * @returns {void} normally when all independent observations agree.
 */
export function verifyGrowthWorkflowRecoveryRecording(cwd, logs) {
  if (logs.length !== 1) throw new Error('The recovery case must own one native root Session.')
  const growth = new DatabaseSync(join(cwd, '.dsh', 'true-north', 'growth.sqlite'), { readOnly: true })
  const workflow = new DatabaseSync(join(cwd, '.dsh', 'true-north', 'workflow.sqlite'), { readOnly: true })
  try {
    const todos = growth.prepare("SELECT payload FROM growth_record WHERE collection = 'todos' AND deleted = 0").all().map(row => JSON.parse(row.payload))
    if (todos.length !== 1 || todos[0].name !== 'Recovery todo' || todos[0].revision !== 1 || todos[0].status !== 'todo') throw new Error('Exactly the original unchanged todo may exist.')
    if (growth.prepare('SELECT count(*) AS n FROM growth_receipt').get().n !== 1) throw new Error('All confirmation retries must share one actual domain receipt.')
    const reviewed = workflow.prepare('SELECT value FROM workflow_association_review').all().map(row => JSON.parse(row.value))
    if (reviewed.length !== 2 || reviewed.map(value => value.result.status).sort().join(',') !== 'conflict,updated') throw new Error('SQLite must retain the old exact CAS refusal and the independently reviewed successful request.')
    const association = workflow.prepare('SELECT value FROM workflow_association').all().map(row => JSON.parse(row.value))
    if (association.length !== 1 || association[0].revision !== 2 || association[0].definitionId !== 'recorded-growth-completion' || association[0].owner.id !== todos[0].id) throw new Error('Only the actual saved todo may own the reviewed association.')
    if (workflow.prepare('SELECT count(*) AS n FROM workflow_association_receipt').get().n || workflow.prepare('SELECT count(*) AS n FROM workflow_plan').get().n) throw new Error('Human association receipts must not fabricate native plan ownership or execute the completion workflow.')
  } finally { workflow.close(); growth.close() }
  const events = logs[0].content.trim().split('\n').map(line => JSON.parse(line))
  const proposals = events.filter(event => event.type === 'business/proposal').map(event => event.data.proposal)
  const pending = proposals.find(value => value.phase === 'committing' && !value.pendingReview)
  const reviewed = proposals.find(value => value.phase === 'committing' && value.pendingReview)
  const applied = proposals.find(value => value.phase === 'applied')
  if (!pending || !reviewed || !applied || reviewed.pendingReview.fromRevision !== pending.revision || reviewed.commandId !== pending.commandId || applied.commandId !== pending.commandId || reviewed.input.title !== pending.input.title || reviewed.input.workflow.requestId !== 'reviewed-growth-association-second-stage' || reviewed.input.workflow.expectedRevision !== 1)
    throw new Error('The real Session must retain one domain command and an explicitly linked second-stage review.')
  if (events.filter(event => event.type === 'tool/call').map(event => event.data.name).join(',') !== 'suggest_todo,list_mcp_resources,read_mcp_resource') throw new Error('Only the original model proposal and actual post-confirmation resource reads may run.')
}
