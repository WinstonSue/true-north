/** Loader-owned business fixture; external project execution is replaced only at the CodeNote protocol adapter. */
import { boot } from '@deepseek-ai/dsh-app-boot'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type {} from '@deepseek-ai/dsh-true-north-expense'
import type {} from '@deepseek-ai/dsh-true-north-automation'
import type {} from '@deepseek-ai/dsh-true-north-codenote'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type * as A from '@deepseek-ai/dsh-true-north-automation/types'
import type * as C from '@deepseek-ai/dsh-true-north-codenote/types'
import type { ExpenseCommandId, TransactionId } from '@deepseek-ai/dsh-true-north-expense/types'

const configPath = process.argv[2]
if (!configPath) throw new Error('Automation fixture requires a Loader configuration.')
const ctx = await boot('true-north-automation-fixture', configPath)
const contribution = (value: string) => brandString<W.WorkflowContributionId>(`fixture.${value}`)
const request = (value: string) => brandString<A.AutomationRequestId>(value)
const fields: W.JsonSchemaObject = {
  type: 'object',
  properties: { amount: { type: 'number' } },
  required: ['amount'],
  additionalProperties: false,
}
async function operationAt(id: A.AutomationOperationId, status: A.AutomationStatus): Promise<A.AutomationOperation> {
  for await (const snapshot of ctx.trueNorthAutomation.watch(AbortSignal.timeout(15000))) {
    const operation = snapshot.operations.find(value => value.id === id)
    if (operation?.status === status) return operation
  }
  throw new Error(`Automation did not reach ${status}.`)
}
const rule = (id: string, action: A.AutomationAction): A.AutomationRuleInput => ({
  id: brandString<A.AutomationRuleId>(id),
  title: id,
  enabled: true,
  source: 'fixture',
  eventTypes: ['requested'],
  action,
  outputSchema: { type: 'object' },
  derivedEventTypes: [],
  childRuleIds: [],
  notificationConnectionIds: [],
})

try {
  ctx.effect(
    () =>
      ctx.trueNorthWorkflow.registerProvider({
        namespace: 'fixture',
        events: { requested: { payloadSchema: fields } },
        workspaces: { review: { inputSchema: fields, producesCommand: contribution('book') } },
        commands: {
          book: {
            inputSchema: fields,
            compensate: contribution('undo'),
            execute: async (input, context) => {
              const result = await ctx.trueNorthExpense.execute(
                {
                  kind: 'createTransaction',
                  input: {
                    type: 'expense',
                    amount: Number(input.amount),
                    currency: 'CNY',
                    description: 'Automation confirmation',
                    category: 'dining',
                    transactionDateTime: '2026-10-01T04:00:00.000Z',
                  },
                },
                brandString<ExpenseCommandId>(context.idempotencyKey),
              )
              if (result.status !== 'applied') throw new Error(`Unexpected ledger outcome: ${result.status}`)
              return {
                status: 'applied',
                resource: { uri: result.resource.uri, revision: String(result.resource.revision) },
                output: { id: result.output.id ?? null },
              }
            },
          },
          undo: {
            inputSchema: {
              type: 'object',
              properties: { uri: { type: 'string' }, expectedRevision: { type: 'string' } },
              required: ['uri', 'expectedRevision'],
              additionalProperties: false,
            },
            execute: async (input, context) => {
              const result = await ctx.trueNorthExpense.execute(
                {
                  kind: 'deleteTransaction',
                  id: brandString<TransactionId>((input.uri as string).replace('tn://expense/transactions/', '')),
                  expectedRevision: Number(input.expectedRevision),
                },
                brandString<ExpenseCommandId>(context.idempotencyKey),
              )
              if (result.status !== 'applied') throw new Error(`Unexpected ledger inverse: ${result.status}`)
              return {
                status: 'applied',
                resource: { uri: result.resource.uri, revision: String(result.resource.revision) },
                output: { id: result.output.id ?? null },
              }
            },
          },
        },
      }),
    'automation fixture: native expense contribution',
  )
  const graph: W.WorkflowDefinitionGraph = {
    schemaVersion: 1,
    start: { eventContributionId: contribution('requested') },
    rollbackPolicy: 'confirmThenCompensate',
    bindings: [],
    nodes: [
      { key: 'review', kind: 'workspace', contributionId: contribution('review'), config: { amount: 1 } },
      { key: 'book', kind: 'command', contributionId: contribution('book'), config: { amount: 1 } },
    ],
    edges: [
      { key: 'start-review', from: 'start', to: 'review' },
      { key: 'review-book', from: 'review', to: 'book' },
    ],
  }
  const draft = await ctx.trueNorthWorkflow.createDefinition({ title: 'Confirmed automation expense', graph })
  if (draft.status !== 'updated') throw new Error(JSON.stringify(draft))
  const published = await ctx.trueNorthWorkflow.publishDefinition(draft.value.id, draft.value.revision)
  if (published.status !== 'updated') throw new Error(JSON.stringify(published))
  const personal = await ctx.trueNorthAutomation.saveRule({
    requestId: request('workflow-rule'),
    rule: rule('personal-expense', {
      kind: 'workflow',
      definitionId: draft.value.id,
      definitionVersion: published.value.version,
    }),
  })
  const started = await ctx.trueNorthAutomation.start({
    requestId: request('personal-once'),
    ruleId: personal.id,
    matterKey: 'receipt',
    payload: { amount: 12.3 },
  })
  let confirmation: W.WorkflowWorkspace | undefined
  for await (const snapshot of ctx.trueNorthWorkflow.watch(AbortSignal.timeout(15000))) {
    confirmation = snapshot.workspaces.find(value => value.status === 'pending')
    if (confirmation) break
  }
  if (!confirmation)
    throw new Error(
      `A human confirmation was not created: ${JSON.stringify({
        automation: await ctx.trueNorthAutomation.snapshot(),
        workflow: await ctx.trueNorthWorkflow.snapshot(),
      })}`,
    )
  const beforeConfirmation = (await ctx.trueNorthExpense.snapshot({})).transactions.length
  if (beforeConfirmation !== 0) throw new Error('Automation must not bypass business confirmation.')
  const confirmed = await ctx.trueNorthWorkflow.confirmWorkspace(confirmation.id, confirmation.revision, {
    amount: 12.3,
  })
  if (confirmed.status !== 'applied') throw new Error(JSON.stringify(confirmed))
  const completed = await operationAt(started.id, 'completed')
  await ctx.trueNorthWorkflow.startPublished({
    requestId: brandString<W.WorkflowCommandKey>(`automation:${started.id}`),
    definitionId: draft.value.id,
    definitionVersion: published.value.version,
    payload: started.input,
    source: { operationId: brandString<W.WorkflowAutomationOperationId>(started.id) },
  })
  const connectionId = brandString<A.AutomationConnectionId>('project')
  await ctx.trueNorthAutomation.saveConnection({
    requestId: request('project-connection'),
    connection: {
      id: connectionId,
      kind: 'codenote',
      name: 'Project',
      enabled: true,
      provider: 'codenote',
      endpoint: '',
      credentialRef: '',
      destination: '',
      status: 'unchecked',
      problem: null,
    },
  })
  const project = await ctx.trueNorthAutomation.saveRule({
    requestId: request('project-rule'),
    rule: rule('project-task', {
      kind: 'project',
      connectionId,
      projectId: brandString<C.CodeNoteProjectId>('repository'),
      instructions: 'Implement the authorized project request.',
    }),
  })
  const unavailable = await ctx.trueNorthAutomation.start({
    requestId: request('project-unavailable'),
    ruleId: project.id,
    matterKey: 'unavailable',
    payload: { task: 'A project task' },
  })
  const blocked = await operationAt(unavailable.id, 'blocked')
  let submitted: C.CodeNoteProjectTask | undefined,
    submissions = 0
  const external: C.CodeNoteOperation = {
    id: brandString<C.CodeNoteOperationId>('external-project-operation'),
    status: 'completed',
    summary: 'Delivery confirmed.',
    link: null,
    result: { delivered: true },
  }
  ctx.effect(
    () =>
      ctx.trueNorthCodeNote.registerAdapter(
        {
          capabilities: async () => ({
            protocolVersion: 1,
            durableRequestIds: true,
            durableCursor: true,
            ready: true,
            blockedReason: null,
          }),
          submitProjectTask: async (input) => {
            submitted = input
            submissions++
            return external
          },
          getOperation: async () => external,
          async *watchOperations() {},
          cancelOperation: async () => ({ ...external, status: 'cancelled' }),
        },
        connectionId,
      ),
    'automation fixture: external CodeNote protocol',
  )
  const accepted = await ctx.trueNorthAutomation.start({
    requestId: request('project-accepted'),
    ruleId: project.id,
    matterKey: 'accepted',
    payload: { task: 'A project task' },
  })
  const finishedProject = await operationAt(accepted.id, 'completed')
  console.log(
    `TRUE_NORTH_AUTOMATION:${JSON.stringify({
      beforeConfirmation,
      afterConfirmation: (await ctx.trueNorthExpense.snapshot({})).transactions.length,
      workflowStatus: completed.status,
      workflowPlans: (await ctx.trueNorthWorkflow.snapshot()).plans.length,
      projectBeforeAdapter: blocked.status,
      executionBeforeAdapter: blocked.execution,
      projectSubmissions: submissions,
      projectAfterAdapter: finishedProject.status,
      requestIdentityPreserved:
        String(submitted?.requestId) === String(accepted.id) &&
        submitted?.projectId === 'repository' &&
        submitted.task.includes('A project task'),
      projectOutput: finishedProject.output,
    })}`,
  )
} finally {
  await ctx.fiber.dispose()
}
