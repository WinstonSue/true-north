/** Bounded conflict evidence and immutable, proposal-only native tool results. */
import type { Context } from '@deepseek-ai/cordis'
import { defineTool, ToolArgsError, ToolContextUnavailableError, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { WorkflowConflictTicket, WorkflowSnapshot } from '@deepseek-ai/dsh-true-north-workflow/types'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { redactWorkflowDiagnostic } from '@deepseek-ai/dsh-true-north-workflow/diagnostic'
import type { Config } from './index.ts'
import type { WorkflowConflictSuggestion } from './types.ts'

/**
 * Register tools that never invoke a Workflow decision or business executor.
 * @param ctx - Lifecycle owner of conditional tool registrations.
 * @param config - Complete UTF-8 output and rationale limits.
 * @param requireTicket - Live-root and binding authority checked by the owning service.
 */
export function registerAssistanceTools(
  ctx: Context,
  config: Config,
  requireTicket: (execution: ToolRunContext) => Promise<{ ticket: WorkflowConflictTicket; snapshot: WorkflowSnapshot }>,
): void {
  const when = ({ agent }: { agent: ToolRunContext['agent'] }): boolean => {
    return ctx.trueNorthWorkflowAssist.hasAuthority(agent)
  }
  ctx.tools.register(
    defineTool({
      name: 'read_workflow_conflict',
      description:
        'Read this conversation’s bound conflict, recorded evidence, allowed decisions and owning workflow step.',
      parameters: {},
      output: { schema: { type: 'json' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
      async execute(_args, execution) {
        const { ticket, snapshot } = await requireTicket(execution)
        const plan = snapshot.plans.find(value => value.id === ticket.planId)
        const node = snapshot.nodes.find(value => value.planId === ticket.planId && value.nodeKey === ticket.nodeKey)
        const evidence = {
          ticket,
          plan: plan ? { id: plan.id, revision: plan.revision, status: plan.status } : null,
          command: plan?.pins.commands[ticket.commandId] ?? null,
          step: node
            ? {
              key: node.nodeKey,
              status: node.status,
              input: node.input,
              resource: node.resource,
              result: node.lastResult,
              compensationInput: node.compensationInput,
            }
            : null,
        }
        const value = redactWorkflowDiagnostic(JSON.parse(JSON.stringify(evidence)) as JsonValue, {
          diagnosticTextChars: config.maxOutputBytes,
          diagnosticArrayItems: config.maxOutputBytes,
        })
        if (Buffer.byteLength(JSON.stringify(value), 'utf8') > config.maxOutputBytes)
          throw new ToolContextUnavailableError(
            'This conflict evidence exceeds the result budget. Review the conflict directly.',
          )
        return value
      },
      presentCall: () => ({ card: 'generic', title: 'Read workflow conflict', kind: 'read' }),
      presentResult: () => ({ card: 'generic', title: 'Workflow conflict evidence' }),
      isConcurrencySafe: () => true,
    }),
    { when },
  )
  ctx.tools.register(
    defineTool({
      name: 'suggest_workflow_conflict_resolution',
      description:
        'Suggest a supported decision for the bound workflow conflict. The user must review and apply it separately.',
      parameters: {
        ticketId: { type: 'string', required: true, description: 'Ticket id from read_workflow_conflict.' },
        ticketRevision: { type: 'integer', required: true, description: 'Exact positive ticket version just read.' },
        action: {
          type: 'string',
          enum: ['retryWithRevision', 'skipEdge', 'cancelPlan', 'acceptCurrent', 'openInteraction'],
          required: true,
          description: 'One of this ticket’s allowed decisions.',
        },
        expectedRevision: {
          type: 'string',
          description:
            'Required for retryWithRevision and acceptCurrent; must match the ticket’s recorded current resource version.',
        },
        reason: {
          type: 'string',
          required: true,
          description: `Explain the recommendation and its effects in the user’s language, at most ${config.maxReasonChars} characters.`,
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            state: { type: 'string', const: 'awaiting_review', required: true },
            suggestion: {
              type: 'object',
              additionalProperties: false,
              required: true,
              properties: {
                ticketId: { type: 'string', required: true },
                ticketRevision: { type: 'integer', required: true },
                action: {
                  type: 'string',
                  enum: ['retryWithRevision', 'skipEdge', 'cancelPlan', 'acceptCurrent', 'openInteraction'],
                  required: true,
                },
                expectedRevision: { oneOf: [{ type: 'string' }, { type: 'null' }], required: true },
                reason: { type: 'string', required: true },
              },
            },
          },
        },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
        presentationMeta: (_args, value) => ({ kind: 'true-north-workflow-conflict-resolution', value }),
      },
      async execute(args, execution) {
        const { ticket } = await requireTicket(execution)
        if (args.ticketId !== ticket.id)
          throw new ToolArgsError(['Only the ticket bound to this conversation may be considered.'])
        if (ticket.status !== 'open') throw new ToolArgsError(['This conflict is closed.'])
        if (args.ticketRevision !== ticket.revision)
          throw new ToolArgsError(['The ticket version changed. Read the conflict again.'])
        if (!ticket.allowedActions.includes(args.action))
          throw new ToolArgsError(['This decision is not allowed by the conflict ticket.'])
        const actualRevision = ticket.result.status === 'conflict' ? ticket.result.actualRevision : undefined
        if ((args.action === 'retryWithRevision' || args.action === 'acceptCurrent') && !args.expectedRevision)
          throw new ToolArgsError(['This decision requires an explicitly reviewed resource version.'])
        if (args.expectedRevision !== undefined && args.expectedRevision !== actualRevision)
          throw new ToolArgsError(['The resource version differs from the ticket evidence. Read the conflict again.'])
        const reason = args.reason.trim()
        if (!reason || reason.length > config.maxReasonChars)
          throw new ToolArgsError([`Explain the suggested decision in 1 to ${config.maxReasonChars} characters.`])
        const suggestion: WorkflowConflictSuggestion = {
          ticketId: ticket.id,
          ticketRevision: ticket.revision,
          action: args.action,
          expectedRevision: args.expectedRevision ?? null,
          reason,
        }
        const value = { state: 'awaiting_review' as const, suggestion }
        const meta = { kind: 'true-north-workflow-conflict-resolution', value }
        if (Buffer.byteLength(JSON.stringify({ value, meta }), 'utf8') > config.maxOutputBytes)
          throw new ToolArgsError(['The recommendation exceeds the result budget. Shorten its explanation.'])
        return value
      },
      presentCall: () => ({ card: 'generic', title: 'Suggest conflict decision', kind: 'other' }),
      presentResult: () => ({ card: 'generic', title: 'Conflict decision ready for review' }),
    }),
    { when },
  )
}
