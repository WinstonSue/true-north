/** Independent SQLite and logged-event oracles for the owning Growth recorded Session. */
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'

/** Inspect actual external effects and native decisions without using model prose as an oracle. */
export function verifyGrowthRecording(cwd, logs) {
  const database = new DatabaseSync(join(cwd, '.dsh', 'true-north', 'growth.sqlite'), { readOnly: true })
  try {
    const rows = database.prepare('SELECT collection, payload FROM growth_record WHERE deleted = 0 ORDER BY collection').all().map(row => ({ collection: row.collection, value: JSON.parse(row.payload) }))
    if (rows.length !== 3 || rows.filter(row => row.collection === 'tasks').length !== 1 || rows.filter(row => row.collection === 'todos').length !== 1)
      throw new Error('The actual SQLite database must contain only the seed and two confirmed children.')
    const parent = rows.find(row => row.collection === 'goals').value
    const task = rows.find(row => row.collection === 'tasks').value
    const todo = rows.find(row => row.collection === 'todos').value
    if (parent.revision !== 1 || task.name !== 'Edited snapshot chapter' || task.goalId !== parent.id || todo.name !== 'Snapshot outline review' || todo.source.kind !== 'goal' || todo.source.id !== parent.id)
      throw new Error('Saved children must retain the reviewed edits and exact parent relationship.')
    if (database.prepare('SELECT count(*) AS count FROM growth_receipt').get().count !== 3)
      throw new Error('Retrying a user confirmation must not execute a fourth domain command.')
  } finally { database.close() }
  const events = logs[0].content.trim().split('\n').map(line => JSON.parse(line))
  const calls = events.filter(event => event.type === 'tool/call')
  if (calls.map(event => event.data.name).join(',') !== 'search_goals,get_growth_goal,decompose_goal,get_growth_goal,search_tasks')
    throw new Error('The recorded model must read before proposing and read actual saved state afterward.')
  const proposals = events.filter(event => event.type === 'business/proposal').map(event => event.data.proposal)
  if (proposals.filter(proposal => proposal.phase === 'draft' && proposal.revision === 1).length !== 3 || proposals.filter(proposal => proposal.phase === 'applied').length !== 2 || proposals.filter(proposal => proposal.phase === 'dismissed').length !== 1)
    throw new Error('The native log must retain all independent proposals and user outcomes.')
  const savedRead = events.find(event => event.type === 'tool/result' && event.data.message.toolCallId === 'call_growth_saved_tasks')
  if (!JSON.stringify(savedRead).includes('Edited snapshot chapter')) throw new Error('The later model read must contain the actual saved task.')
}
