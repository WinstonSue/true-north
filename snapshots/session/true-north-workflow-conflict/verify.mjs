/** Independent SQLite and actual Session checks for root-bound, proposal-only conflict assistance. */
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { reportFirstRequestMetrics } from '../true-north-workflow-composition/request-metrics.mjs'

/** Verify the real persisted business mutation, conflict history and model-visible reads. */
export function verifyWorkflowConflictRecording(cwd, logs) {
  if (logs.length !== 1) throw new Error('The conflict fixture must own exactly one native root Session.')
  const growth = new DatabaseSync(join(cwd, '.dsh', 'true-north', 'growth.sqlite'), { readOnly: true })
  const workflow = new DatabaseSync(join(cwd, '.dsh', 'true-north', 'workflow.sqlite'), { readOnly: true })
  const inbox = new DatabaseSync(join(cwd, '.dsh', 'true-north', 'notifications.sqlite'), { readOnly: true })
  try {
    const todos = growth.prepare("SELECT payload FROM growth_record WHERE collection = 'todos' AND deleted = 0").all().map(row => JSON.parse(row.payload))
    if (todos.length !== 1 || todos[0].name !== 'Current value' || todos[0].revision !== 4 || todos[0].status !== 'done')
      throw new Error('Only the explicit reviewed human retry may complete the actual todo at revision 4.')
    if (growth.prepare('SELECT count(*) AS count FROM growth_receipt').get().count !== 4)
      throw new Error('Three setup writes and one reviewed completion must retain exactly four domain receipts.')
    const rows = table => workflow.prepare(`SELECT value FROM workflow_${table}`).all().map(row => JSON.parse(row.value))
    const tickets = rows('ticket'), plans = rows('plan')
    if (tickets.length !== 1 || tickets[0].status !== 'resolved' || tickets[0].revision !== 2 || tickets[0].result.status !== 'conflict' || tickets[0].result.actualRevision !== '2' || tickets[0].result.expectedRevision !== '1')
      throw new Error('The resolved ticket must retain its original 1-to-2 recorded conflict evidence.')
    const definitions = rows('definition').filter(value => value.title === 'Recorded conflict workflow')
    if (plans.length !== 1 || plans[0].status !== 'completed' || definitions.length !== 1 || rows('association').length !== 1 || rows('composition').length)
      throw new Error('The human decision must settle the existing published workflow, without creating one-off intent or another run.')
    const nodes = rows('node')
    if (!nodes.some(node => node.input?.expectedRevision === '3' && node.resource?.revision === '4'))
      throw new Error('The executed step must retain the reviewed current revision and actual completed resource version.')
    const notifications = inbox.prepare('SELECT payload, read_at FROM notification').all().filter(row => {
      const payload = JSON.parse(row.payload)
      return payload.source === 'workflow' && payload.dedupeKey === `ticket:${tickets[0].id}`
    })
    if (notifications.length !== 1 || notifications[0].read_at === null)
      throw new Error('The actual conflict notification must be acknowledged after the human decision settles its source.')
    const notification = JSON.parse(notifications[0].payload)
    if (notification.source !== 'workflow' || notification.dedupeKey !== `ticket:${tickets[0].id}` || notification.target?.uri !== `tn://workflow/tickets/${encodeURIComponent(tickets[0].id)}`)
      throw new Error('The inbox must link the actual retained conflict ticket without inventing another review identity.')
  } finally { inbox.close(); workflow.close(); growth.close() }
  const events = logs[0].content.trim().split('\n').map(line => JSON.parse(line))
  reportFirstRequestMetrics('true-north-workflow-conflict', events)
  const header = events[0]
  const bindings = events.filter(event => event.type === 'workflow/conflict-assistance')
  if (header.agentPreset !== 'workflow-conflict' || header.origin === 'subagent' || header.parentSession || bindings.length !== 1 || bindings[0].data.version !== 1)
    throw new Error('A native root must retain exactly one actual required conflict binding.')
  const calls = events.filter(event => event.type === 'tool/call').map(event => event.data.name)
  if (calls.join(',') !== 'read_workflow_conflict,read_mcp_resource,suggest_workflow_conflict_resolution,read_mcp_resource')
    throw new Error('The restricted model must read old evidence and live business state, suggest only, and reread the saved result.')
  const result = id => events.find(event => event.type === 'tool/result' && event.data.message.toolCallId === id)
  const output = id => {
    const blocks = result(id)?.data.message.content
    const text = blocks?.find(block => block.type === 'text')?.text
    if (!text) throw new Error(`The native tool result ${id} must contain actual model-visible text.`)
    return JSON.parse(text.startsWith('MCP server: ') ? text.slice(text.indexOf('\n') + 1) : text)
  }
  const recorded = output('call_conflict_evidence')
  const current = JSON.parse(output('call_conflict_current').contents[0].text)
  const saved = JSON.parse(output('call_conflict_saved').contents[0].text)
  if (recorded.ticket.result.actualRevision !== '2' || current.name !== 'Current value' || current.revision !== 3 || saved.revision !== 4 || saved.status !== 'done')
    throw new Error('Actual model-visible results must distinguish persisted old evidence, current revision 3 and human-saved revision 4.')
  const suggestion = output('call_conflict_suggestion')
  if (suggestion.state !== 'awaiting_review' || suggestion.suggestion.action !== 'retryWithRevision' || suggestion.suggestion.expectedRevision !== '2')
    throw new Error('The native recommendation must remain an explicit human-review proposal about the recorded ticket evidence.')
}
