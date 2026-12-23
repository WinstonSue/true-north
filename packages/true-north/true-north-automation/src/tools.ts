/** Model tools invoke human-authorized rules and submit only the current assistant result. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { defineTool, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import { boundedPage } from '@deepseek-ai/dsh-tools/pipeline'
import type { TrueNorthAutomation, Config } from './index.ts'
import type * as T from './types.ts'
import { resultSchema } from './schemas.ts'

/**
 * Expose authorized rule discovery, execution and attempt-bound results to the internal assistant.
 * @param ctx - Owning Agent/tool scope.
 * @param automation - Business authority.
 * @param config - Complete result limits.
 */
export function registerAutomationTools(ctx: Context, automation: TrueNorthAutomation, config: Config): void {
  ctx.tools.register(defineTool({
    name: 'read_automation_rules', description: 'Read enabled personal-affairs rules and CodeNote project targets before choosing a task.',
    parameters: { offset: { type: 'integer', description: 'Nonnegative result offset; defaults to zero. Use nextOffset to read another page.' } },
    output: { schema: { type: 'json' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute(args) {
      const offset = args.offset ?? 0
      if (!Number.isSafeInteger(offset) || offset < 0) throw new ToolArgsError(['offset must be a nonnegative safe integer.'])
      const snapshot = await automation.snapshot()
      const rules = snapshot.rules.filter(rule => rule.enabled).map(rule => ({
        id: rule.id, value: { id: rule.id, title: rule.title, action: rule.action.kind },
      }))
      return { ...boundedPage(rules, 'automation-rules', offset, config.pageSize, config.maxInputBytes, 'automation') }
    },
    presentCall: () => ({ card: 'generic', title: 'Read automation rules', kind: 'read' }),
    presentResult: () => ({ card: 'generic', title: 'Automation rules' }), isConcurrencySafe: () => true,
  }))
  for (const project of [false, true]) ctx.tools.register(defineTool({
    name: project ? 'submit_project_task' : 'run_automation',
    description: project ? 'Submit a project coding or maintenance request to CodeNote using an authorized project rule. CodeNote manages the project and delegates coding to T3.' : 'Run an authorized personal-affairs rule using the internal assistant or a business workflow. Business confirmations remain required.',
    parameters: {
      ruleId: { type: 'string', required: true, description: 'Enabled rule identity from read_automation_rules.' },
      requestId: { type: 'string', required: true, description: 'Retain this unique identity and unchanged input until acceptance is confirmed.' },
      matterKey: { type: 'string', required: true, description: 'Stable identity of the business matter.' },
      payload: { type: 'json', required: true, description: 'Task material as a JSON object.' },
    }, output: { schema: { type: 'json' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute(args) {
      const rule = (await automation.snapshot()).rules.find(value => value.id === args.ruleId && value.enabled)
      if (!rule || (rule.action.kind === 'project') !== project) throw new ToolArgsError(['Choose an enabled rule for this task category.'])
      const payload = args.payload
      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) throw new ToolArgsError(['payload must be a JSON object.'])
      const request = { requestId: brandString<T.AutomationRequestId>(args.requestId), ruleId: rule.id, matterKey: args.matterKey, payload }
      const initiator = ctx.agents.currentInitiator()
      const parent = initiator ? await automation.currentForSession(initiator.session.id) : null
      const operation = parent ? await automation.startFromOperation(request, parent.id) : await automation.start(request)
      return { operationId: operation.id, status: operation.status, reference: `tn://automation/operations/${operation.id}` }
    },
    presentCall: args => ({ card: 'generic', title: project ? 'Submit project request' : 'Run personal automation', kind: 'execute', rawInput: args.ruleId }),
    presentResult: () => ({ card: 'generic', title: 'Automation accepted' }), isConcurrencySafe: () => false,
  }))
  ctx.tools.register(defineTool({
    name: 'read_automation_operation',
    description: 'Read a personal or CodeNote project operation’s saved progress, result and waiting reason.',
    parameters: { operationId: { type: 'string', required: true, description: 'Operation identity returned when the task was accepted.' } },
    output: { schema: { type: 'json' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute(args) {
      const operation = await automation.operation(brandString<T.AutomationOperationId>(args.operationId))
      if (!operation) throw new ToolArgsError(['The operation was not found.'])
      const view = { operationId: operation.id, status: operation.status, summary: operation.summary,
        waitingReason: operation.waitingReason, output: operation.output, reference: `tn://automation/operations/${operation.id}` }
      return { ...boundedPage([{ id: operation.id, value: view }], 'automation-operation', 0, 1, config.maxInputBytes, 'automation') }
    },
    presentCall: args => ({ card: 'generic', title: 'Read automation operation', kind: 'read', rawInput: args.operationId }),
    presentResult: () => ({ card: 'generic', title: 'Automation progress' }), isConcurrencySafe: () => true,
  }))
  ctx.tools.register(defineTool({
    name: 'submit_automation_result',
    description: 'Submit this personal-affairs operation’s result, business questions, notices, reviews and authorized follow-up events. A business question never approves project execution permissions.',
    parameters: { result: { type: 'json', required: true, description: 'Object with outcome (done, nothing, failed), summary, output object, and arrays questions [{key,prompt,choices}], notices [{key,title,body}], rechecks [{key,at,reason}], events [{id,type,matterKey,payload}]. Empty arrays are required. Failed outcomes cannot request questions, reviews or events.' } },
    output: { schema: { type: 'json' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute(args) {
      const agent = ctx.agents.currentInitiator()
      if (!agent) throw new ToolContextUnavailableError('No current automation assistant is available.')
      const operation = await automation.currentForSession(agent.session.id)
      if (!operation) throw new ToolContextUnavailableError('This conversation is not executing a personal automation operation.')
      const admitted = automation.activeAttemptOf(agent.session)
      if (admitted?.operationId !== operation.id || admitted.attempt !== operation.attempt)
        throw new ToolContextUnavailableError('The current turn does not belong to the operation’s active attempt.')
      const parsed = resultSchema.safeParse(args.result)
      if (!parsed.success) throw new ToolArgsError(parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`))
      const accepted = await automation.submitResult(operation.id, agent.session.id, operation.attempt, parsed.data)
      return { operationId: accepted.id, status: accepted.status, summary: accepted.summary }
    },
    presentCall: () => ({ card: 'generic', title: 'Submit automation result', kind: 'execute' }),
    presentResult: () => ({ card: 'generic', title: 'Automation result' }), isConcurrencySafe: () => false,
  }))
}
