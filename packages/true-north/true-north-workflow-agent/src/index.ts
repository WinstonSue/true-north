/** Native model tools create one-off intent; only owner UI actions can approve its execution. */
import type { Context } from '@deepseek-ai/cordis'
import schema from '@deepseek-ai/schemastery'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { brandString } from '@deepseek-ai/dsh-brand'
import { defineTool, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import { boundedPage } from '@deepseek-ai/dsh-tools/pipeline'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-true-north-business'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { compositionRequest } from './input.ts'

export const name = 'true-north-workflow-agent'
export const inject = ['agents', 'tools', 'trueNorthBusiness', 'trueNorthWorkflow']

/** Deployment-owned bounds for complete capability-query results. */
export interface Config {
  /** Maximum returned capability records. */
  maxResults: number
  /** Maximum UTF-8 bytes including pagination metadata and omissions. */
  maxOutputBytes: number
}
/** Validated complete-result budgets. */
export const Config: schema<Config> = schema.object({
  maxResults: schema.number().min(1).max(1000).step(1).default(50),
  maxOutputBytes: schema.number().min(1024).step(1).default(16384),
})

/**
 * Register capability discovery and proposal-only one-off composition.
 * @param ctx - Lifecycle owner of native tool registrations and current root lookup.
 * @param config - Complete-result limits supplied by the product composition.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.tools.register(
    defineTool({
      name: 'read_workflow_capabilities',
      description:
        'Read registered action schemas, inverses and paired confirmations before drafting a one-off workflow. Continue with nextOffset. Omitted records are unavailable within this result budget.',
      parameters: {
        id: { type: 'string', description: 'Optional exact action or confirmation id.' },
        offset: { type: 'integer', description: 'Zero-based result index; defaults to zero.' },
        limit: {
          type: 'integer',
          description: `Records from 1 to ${config.maxResults}; defaults to ${config.maxResults}.`,
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            collection: { type: 'string', required: true },
            total: { type: 'integer', required: true },
            offset: { type: 'integer', required: true },
            nextOffset: { oneOf: [{ type: 'integer' }, { type: 'null' }], required: true },
            records: { type: 'array', items: { type: 'json' }, required: true },
            omittedIds: { type: 'array', items: { type: 'string' }, required: true },
          },
        },
        render: (_args, result) => [{ type: 'text', text: JSON.stringify(result) }],
      },
      async execute(args) {
        const offset = args.offset ?? 0,
          limit = args.limit ?? config.maxResults
        if (
          !Number.isSafeInteger(offset) ||
          offset < 0 ||
          !Number.isSafeInteger(limit) ||
          limit < 1 ||
          limit > config.maxResults
        )
          throw new ToolArgsError([
            `offset must be a nonnegative safe integer and limit must be from 1 to ${config.maxResults}.`,
          ])
        const { catalog } = await ctx.trueNorthWorkflow.snapshot()
        const records = [
          ...Object.entries(catalog.commands).map(([id, spec]) => ({ id, value: { id, kind: 'action', ...spec } })),
          ...Object.entries(catalog.workspaces).map(([id, spec]) => ({
            id,
            value: { id, kind: 'confirmation', ...spec },
          })),
        ].filter(record => !args.id || record.id === args.id)
        return boundedPage(records, 'workflow-capabilities', offset, limit, config.maxOutputBytes, 'workflow')
      },
      presentCall: args => ({
        card: 'generic',
        title: 'Read workflow capabilities',
        kind: 'read',
        rawInput: args.id,
      }),
      presentResult: () => ({ card: 'generic', title: 'Workflow capabilities' }),
      isConcurrencySafe: () => true,
    }),
  )
  ctx.tools.register(
    defineTool({
      name: 'suggest_workflow',
      description:
        'Draft a one-off workflow connecting existing suggestions in this conversation for human review. Queued actions require separate approval; this call never runs them.',
      parameters: {
        title: { type: 'string', required: true, description: 'Short user-language workflow name.' },
        sources: {
          type: 'array',
          required: true,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              key: {
                type: 'string',
                required: true,
                description: 'Unique single-segment alias used by edge endpoints and nodes.<key> bindings.',
              },
              suggestionId: {
                type: 'string',
                required: true,
                description: 'Existing business suggestion id returned in this conversation.',
              },
            },
          },
        },
        edges: {
          type: 'array',
          required: true,
          description:
            'Each connection waits for both source suggestions to be applied before its ordered actions can run.',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              key: { type: 'string', required: true },
              from: { type: 'string', required: true },
              to: { type: 'string', required: true },
              interactionId: { type: 'string', description: 'Optional confirmation id paired with the first action.' },
              commands: {
                type: 'array',
                required: true,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    commandId: {
                      type: 'string',
                      required: true,
                      description: 'Action id from read_workflow_capabilities; writes require a registered inverse.',
                    },
                    input: {
                      type: 'json',
                      required: true,
                      description: 'Object of fixed fields matching the action input schema.',
                    },
                    bindings: {
                      type: 'array',
                      required: true,
                      description:
                        'Assignments applied after fixed fields. Sources: nodes.<key>.input/output/resource or previous.output/resource. Targets: input or input.<field>. Previous is unavailable in the first action.',
                      items: {
                        type: 'object',
                        additionalProperties: false,
                        properties: {
                          from: { type: 'string', required: true },
                          to: { type: 'string', required: true },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            draftId: { type: 'string', required: true },
            revision: { type: 'integer', required: true },
            state: { type: 'string', const: 'awaiting_review', required: true },
          },
        },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      async execute(args, execution) {
        const agent = execution.agent
        if (
          !agent ||
          execution.parent !== undefined ||
          agent.session.header.origin === 'subagent' ||
          ctx.agents.get(agent.id) !== agent
        )
          throw new ToolContextUnavailableError('Draft workflows from a direct call in the main conversation.')
        execution.signal.throwIfAborted()
        const parsed = compositionRequest.safeParse(args)
        if (!parsed.success) throw new ToolArgsError([parsed.error.message])
        const { title, sources, edges } = parsed.data
        const nodes = sources.map(({ key, suggestionId }) => ({
          key,
          workspace: {
            source: brandString<W.WorkflowWorkspaceSourceId>('business.proposal'),
            id: brandString<W.WorkflowSourceWorkspaceId>(JSON.stringify([agent.session.id, suggestionId])),
          },
        }))
        const id = brandString<W.WorkflowCompositionId>(
          JSON.stringify(['suggest-workflow', agent.session.id, execution.callId]),
        )
        if (!(await ctx.trueNorthWorkflow.composition(id))) {
          const view = ctx.trueNorthBusiness.view(agent.session)
          for (const { suggestionId } of sources) {
            const suggestion = Object.hasOwn(view.proposals, suggestionId) ? view.proposals[suggestionId] : undefined
            if (!suggestion || suggestion.phase === 'dismissed')
              throw new ToolArgsError([`Suggestion ${suggestionId} is not available in this conversation.`])
          }
        }
        const result = await ctx.trueNorthWorkflow.composeDraft(id, {
          title,
          nodes,
          edges: edges.map(({ interactionId, ...edge }) =>
            interactionId === undefined ? edge : { ...edge, interactionId },
          ),
        })
        switch (result.status) {
          case 'updated':
            return { draftId: result.value.id, revision: result.value.revision, state: 'awaiting_review' as const }
          case 'rejected':
            throw new ToolArgsError(result.issues.map(issue => `${issue.code}: ${issue.message}`))
          case 'conflict':
            throw new ToolArgsError([
              'This call already identifies another or edited workflow draft. Review the existing draft.',
            ])
          case 'notFound':
            throw new ToolContextUnavailableError('The workflow draft is unavailable.')
          default:
            return assertNever(result)
        }
      },
      presentCall: args => ({ card: 'generic', title: 'Suggest workflow', kind: 'other', rawInput: args.title }),
      presentResult: () => ({ card: 'generic', title: 'Workflow ready for review' }),
    }),
  )
}
