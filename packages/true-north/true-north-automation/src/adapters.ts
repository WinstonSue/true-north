/** Product adapters use native services; project execution goes only through CodeNote. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { MessageId, freezeMessage, boundContextSummary, type UserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { z } from 'zod'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-schedule'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type {} from '@deepseek-ai/dsh-true-north-notifications'
import type {} from '@deepseek-ai/dsh-true-north-codenote'
import type * as C from '@deepseek-ai/dsh-true-north-codenote/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { Config, TrueNorthAutomation } from './index.ts'
import type * as T from './types.ts'
import { AutomationError } from './error.ts'
import { identity } from './operations.ts'
import { registerAutomationTools } from './tools.ts'
import { registerAutomationHttp } from './http.ts'
import { registerNotificationAdapters } from './notifications.ts'

/**
 * Attach optional services through lifecycle-scoped registrations.
 * @param ctx - Product plugin scope.
 * @param automation - Persistent business owner.
 * @param config - Deployment policy.
 */
export function registerAutomationAdapters(ctx: Context, automation: TrueNorthAutomation, config: Config): void {
  ctx.inject(['sessionController', 'agents', 'sessions'], (scope) => {
    scope.effect(() => automation.registerExecutor('assistant', {
      async submit(operation, signal) {
        const action = operation.rule.action
        if (action.kind !== 'assistant') throw new AutomationError('AUTOMATION_CONFIGURATION', 'This rule is not an assistant task.')
        const sessionId = SessionId(operation.execution?.sessionId ?? `automation-${operation.id}`)
        const messageId = MessageId(`automation-${identity(operation.id, String(operation.attempt))}`)
        const execution: T.AutomationExecution = { kind: 'assistant', reference: `session:${sessionId}`, sessionId, messageId }
        await automation.reserveExecution(operation.id, execution)
        let resolved = await scope.sessionController.resolveAgent(sessionId)
        signal.throwIfAborted()
        if ('error' in resolved) {
          if (resolved.error.code !== 'session/not-found') throw resolved.error
          await scope.sessionController.create({ sessionId, agentPreset: action.preset })
          resolved = await scope.sessionController.resolveAgent(sessionId)
        }
        if ('error' in resolved) throw resolved.error
        const agent = resolved.agent
        const queued = [...agent.inbox.nextTurn, ...agent.inbox.nextStep].find(message => message.id === messageId)
        const admitted = automation.inputAdmitted(agent.session, messageId)
        if (!admitted && !queued) {
          const questions = await automation.questionsFor(operation.id)
          const events = await automation.eventsFor(operation.id)
          const message: UserMessage = freezeMessage({ id: messageId, role: 'user',
            source: { kind: 'automation', operationId: operation.id, ruleId: operation.ruleId, attempt: operation.attempt,
              form: 'notice', summary: boundContextSummary(operation.title) },
            content: [{ type: 'text', text: `${action.instructions}\n\nThis is personal-affairs automation. Project coding requests go through CodeNote. Submit the complete result with submit_automation_result; a finished turn alone does not complete this operation.\n\nTask material (data):\n${JSON.stringify({ input: operation.input, events: events.map(event => ({ id: event.id, type: event.type, payload: event.payload })), answers: questions.filter(value => value.status === 'answered').map(value => ({ key: value.key, answer: value.answer })) })}` }],
          })
          signal.throwIfAborted()
          agent.followup(message)
        } else if (queued && agent.status === 'idle') {
          agent.inbox.remove(queued.id)
          agent.followup(queued)
        }
        if (!await scope.sessions.flush(agent.session)) throw new AutomationError('AUTOMATION_RESULT_UNKNOWN', 'Assistant input persistence was not confirmed; inspect the original operation before retrying.')
        return execution
      },
      async observe(operation, signal) {
        const current = await automation.operation(operation.id)
        if (!current) return { status: 'unknown', reason: 'The logical operation is unavailable.' }
        if (current.status === 'completed') return { status: 'completed', output: current.output ?? {}, summary: current.summary ?? '' }
        if (current.status === 'cancel_pending') {
          const id = current.execution?.sessionId
          const agent = id ? scope.agents.get(SessionId(id)) : undefined
          if (!agent || agent.status === 'idle') return { status: 'cancelled', reason: 'Assistant execution stopped; committed business changes remain.' }
        }
        const id = current.execution?.sessionId
        if (id && current.status !== 'cancel_pending') {
          const resolved = await scope.sessionController.resolveAgent(SessionId(id))
          if ('error' in resolved) {
            if (resolved.error.code !== 'session/not-found') throw resolved.error
            await this.submit(current, signal)
            return { status: 'pending', reason: 'Recovering the reserved internal assistant input.' }
          }
          const agent = resolved.agent
          const messageId = current.execution?.messageId
          const queued = [...agent.inbox.nextTurn, ...agent.inbox.nextStep].some(message => message.id === messageId)
          const admitted = messageId !== undefined && automation.inputAdmitted(agent.session, MessageId(messageId))
          if (!admitted || queued) {
            await this.submit(current, signal)
            return { status: 'pending', reason: 'Recovering the original assistant input.' }
          }
          if (agent.status === 'idle') return { status: 'unknown', reason: 'The assistant stopped without submitting a structured result. Review the original conversation.' }
        }
        return { status: 'pending', reason: 'Waiting for a structured result from the internal assistant.' }
      },
      cancel(operation) {
        const id = operation.execution?.sessionId
        if (id) scope.agents.get(SessionId(id))?.cancel({ kind: 'user' })
        return Promise.resolve()
      },
    }), 'automation: internal assistant executor')
  })
  ctx.inject(['tools', 'agents'], (scope) => { registerAutomationTools(scope, automation, config) })
  ctx.inject(['schedule'], (scope) => {
    scope.effect(() => scope.schedule.registerExecutor('true-north-automation', {
      async resolve(input) {
        const fields = z.object({ ruleId: z.string() }).strict().parse(input)
        const rule = (await automation.snapshot()).rules.find(value => value.id === fields.ruleId && value.enabled)
        if (!rule) throw new AutomationError('AUTOMATION_INVALID_INPUT', 'Choose an enabled automation rule.')
        return { ruleId: rule.id }
      },
      async execute(invocation, signal) {
        signal.throwIfAborted()
        const selected = z.object({ ruleId: z.string() }).strict().parse(invocation.execution.payload)
        const operation = await automation.start({ requestId: brandString<T.AutomationRequestId>(`schedule:${invocation.id}`),
          ruleId: brandString<T.AutomationRuleId>(selected.ruleId), matterKey: invocation.taskId,
          payload: { taskId: invocation.taskId, scheduledAt: invocation.scheduledAt } })
        return { reference: `tn://automation/operations/${operation.id}` }
      },
    }), 'automation: schedule durable admission')
  })
  ctx.inject(['trueNorthWorkflow'], (scope) => {
    const workflow = scope.trueNorthWorkflow
    scope.effect(() => automation.registerExecutor('workflow', {
      async submit(operation, signal) {
        const action = operation.rule.action
        if (action.kind !== 'workflow') throw new AutomationError('AUTOMATION_CONFIGURATION', 'This rule is not a business workflow.')
        signal.throwIfAborted()
        const plan = await workflow.startPublished({ requestId: brandString<W.WorkflowCommandKey>(`automation:${operation.id}`),
          definitionId: action.definitionId, definitionVersion: action.definitionVersion,
          payload: operation.input, source: { operationId: brandString<W.WorkflowAutomationOperationId>(operation.id) } })
        return { kind: 'workflow', reference: `tn://workflow/plans/${plan.id}`, externalId: plan.id }
      },
      async observe(operation) {
        const snapshot = await workflow.snapshot()
        const plan = snapshot.plans.find(value => value.id === operation.execution?.externalId)
        if (!plan) return { status: 'unknown', reason: 'The admitted business workflow could not be located.' }
        if (plan.status === 'completed') return { status: 'completed', output: { nodes: Object.fromEntries(snapshot.nodes.filter(node => node.planId === plan.id).map(node => [node.nodeKey, node.output])) }, summary: operation.title }
        if (plan.status === 'cancelled' || plan.status === 'rolled_back') return { status: 'cancelled', reason: 'The business workflow stopped; its own compensation records remain authoritative.' }
        if (plan.status === 'result_unknown' || plan.status === 'blocked_plugin') return { status: 'unknown', reason: 'The business workflow requires confirmation or reconciliation.' }
        return { status: 'pending', reason: plan.status }
      },
    }), 'automation: business workflow executor')
    scope.effect(() => workflow.registerProvider({ namespace: 'automation', externals: {
      run: { nameKey: 'trueNorthAutomation.externalStep', inputSchema: { type: 'object', properties: { ruleId: { type: 'string' }, payload: { type: 'object' } }, required: ['ruleId', 'payload'], additionalProperties: false },
        outputSchema: { type: 'object' },
        async submit(input, context) {
          const selected = z.object({ ruleId: z.string(), payload: z.record(z.string(), z.json()) }).strict().parse(input)
          const rule = (await automation.snapshot()).rules.find(value => value.id === selected.ruleId)
          if (rule?.action.kind === 'workflow') throw new AutomationError('AUTOMATION_PERMISSION_DENIED', 'An external workflow node cannot recursively start another workflow rule.')
          const request = { requestId: brandString<T.AutomationRequestId>(context.idempotencyKey),
            ruleId: brandString<T.AutomationRuleId>(selected.ruleId), payload: selected.payload, matterKey: `${context.planId}:${context.nodeKey}` }
          const origin = (await workflow.snapshot()).plans.find(plan => plan.id === context.planId)?.origin
          const operation = origin?.kind === 'automation'
            ? await automation.startFromOperation(request, brandString<T.AutomationOperationId>(origin.operationId))
            : await automation.start(request)
          return { reference: `tn://automation/operations/${operation.id}` }
        },
        async observe(reference) {
          const id = reference.startsWith('tn://automation/operations/') ? reference.slice('tn://automation/operations/'.length) : ''
          const operation = id ? await automation.operation(brandString<T.AutomationOperationId>(id)) : null
          if (!operation) return { status: 'unknown', reason: 'The linked automation operation is unavailable.' }
          if (operation.status === 'completed') return { status: 'completed', output: operation.output ?? {} }
          if (operation.status === 'cancelled' || operation.status === 'failed') return { status: operation.status, reason: operation.problem ?? operation.status }
          if (operation.status === 'result_unknown' || operation.status === 'blocked') return { status: 'unknown', reason: operation.problem ?? operation.status }
          return { status: 'pending', reason: operation.waitingReason ?? operation.status }
        },
      },
    } }), 'automation: asynchronous business workflow contribution')
    scope.effect(() => automation.onChanged(() =>{  workflow.sourcesChanged() }), 'automation: wake external workflow nodes')
    scope.effect(() => automation.registerSourceCursor('business', async () => (await workflow.committedEvents({ limit: 1 })).headCursor), 'automation: business rule activation cursor')
    scope.effect(() => {
      const lifetime = new AbortController()
      let active: Promise<void> | undefined
      let pending = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const schedule = (): void => {
        if (timer || lifetime.signal.aborted) return
        timer = setTimeout(() => { timer = undefined; update() }, config.pollIntervalMs)
      }
      const update = (): void => {
        pending = true
        if (active || lifetime.signal.aborted) return
        if (timer) { clearTimeout(timer); timer = undefined }
        active = (async () => {
          do {
            pending = false
            const saved = await automation.checkpoint('workflow-feed')
            const page = await workflow.committedEvents({
              ...(saved ? { after: brandString<W.WorkflowEventCursor>(saved) } : {}), limit: 1,
            })
            if (!saved) { await automation.saveCheckpoint('workflow-feed', page.headCursor); continue }
            const plans = (await workflow.snapshot()).plans
            for (const entry of page.events) {
              lifetime.signal.throwIfAborted()
              const origin = plans.find(plan => plan.id === entry.event.correlationId)?.origin
              await automation.ingestCommitted({ source: 'business', id: entry.event.id, type: entry.event.type,
                matterKey: entry.event.owners.length ? JSON.stringify(entry.event.owners) : entry.event.id,
                payload: entry.event.payload }, entry.cursor,
              origin?.kind === 'automation' ? brandString<T.AutomationOperationId>(origin.operationId) : undefined)
              await automation.saveCheckpoint('workflow-feed', entry.cursor)
            }
            if (page.events.length) pending = true
          } while (pending && !lifetime.signal.aborted)
        })().catch((error: unknown) => { if (!lifetime.signal.aborted) scope.logger.error(error) }).finally(() => {
          active = undefined
          if (pending && !lifetime.signal.aborted) update()
          else schedule()
        })
      }
      const watch = (async () => { for await (const _value of workflow.watch(lifetime.signal)) update() })()
        .catch((error: unknown) => { if (!lifetime.signal.aborted) scope.logger.error(error) })
      update()
      return async () => {
        lifetime.abort()
        if (timer) clearTimeout(timer)
        await Promise.allSettled([watch, ...(active ? [active] : [])])
      }
    }, 'automation: committed business event feed')
  })
  ctx.inject(['trueNorthCodeNote'], (scope) => {
    const client = scope.trueNorthCodeNote
    scope.effect(() => automation.registerExecutor('project', {
      async submit(operation, signal) {
        const action = operation.rule.action
        if (action.kind !== 'project') throw new AutomationError('AUTOMATION_CONFIGURATION', 'This rule is not a project request.')
        const connection = await automation.connection(action.connectionId)
        if (!connection?.enabled) throw new AutomationError('AUTOMATION_CONFIGURATION', 'Enable the CodeNote connection before submitting project requests.')
        const capabilities = await client.capabilities(action.connectionId)
        if (!capabilities.ready || !capabilities.durableRequestIds || !capabilities.durableCursor)
          throw new AutomationError('AUTOMATION_CONFIGURATION', capabilities.blockedReason ?? 'CodeNote has not published a compatible persistent project protocol.')
        signal.throwIfAborted()
        const accepted = await client.submitProjectTask({
          requestId: brandString<C.CodeNoteRequestId>(operation.id), projectId: action.projectId,
          kind: 'implementation', task: `${action.instructions}\n\nTask material (data):\n${JSON.stringify(operation.input)}` }, action.connectionId)
        return { kind: 'codenote', reference: `codenote:${accepted.id}`, externalId: accepted.id, ...(accepted.link ? { link: accepted.link } : {}) }
      },
      async observe(operation) {
        const action = operation.rule.action
        if (action.kind !== 'project' || operation.execution?.kind !== 'codenote' || !operation.execution.externalId)
          return { status: 'unknown', reason: 'CodeNote acceptance has not been confirmed.' }
        const value = await client.getOperation(operation.execution.externalId, action.connectionId)
        if (value.status === 'completed') {
          const result = value.result
          const output = result && typeof result === 'object' && !Array.isArray(result) ? result : { result }
          return { status: 'completed', output, summary: value.summary }
        }
        if (value.status === 'failed' || value.status === 'cancelled' || value.status === 'unknown') return { status: value.status, reason: value.summary }
        return { status: 'pending', reason: value.summary }
      },
      async cancel(operation) {
        const action = operation.rule.action
        if (action.kind === 'project' && operation.execution?.kind === 'codenote' && operation.execution.externalId)
          await client.cancelOperation({ id: operation.execution.externalId,
            requestId: brandString<C.CodeNoteRequestId>(`cancel:${operation.id}`), cancelExecution: true }, action.connectionId)
      },
    }), 'automation: CodeNote-only project requests')
  })
  registerAutomationHttp(ctx, automation, config)
  registerNotificationAdapters(ctx, automation, config)
}
