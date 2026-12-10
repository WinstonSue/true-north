/** Existing Session suggestions are read-only sources for one-off workflow drafts. */
import type { Context } from '@deepseek-ai/cordis'
import { SessionId, type Session } from '@deepseek-ai/dsh-session'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-true-north-workflow'
import type { WorkflowSourceWorkspace } from '@deepseek-ai/dsh-true-north-workflow/types'
import { z } from 'zod'
import type { BusinessView } from './types.ts'

const identity = z.tuple([z.string().min(1), z.string().min(1)])

/**
 * Register an effect-owned reader over existing business suggestions, without another confirmation executor.
 * @param ctx - Child scope declaring Workflow and Session Query dependencies.
 * @param read - Business owner's synchronous projection read.
 * @param checkpoint - Owner's durability barrier after a live applied snapshot is captured.
 * @returns disposer that aborts and drains admitted source reads.
 */
export function registerBusinessWorkspaceSource(
  ctx: Context,
  read: (session: Session) => BusinessView,
  checkpoint: (session: Session) => Promise<void>,
): () => Promise<void> {
  ctx.on('session/event', (_session, event) => {
    if (event.type === 'business/proposal') ctx.trueNorthWorkflow.sourcesChanged()
  })
  return ctx.trueNorthWorkflow.registerProvider({
    namespace: 'business',
    workspaceSources: {
      proposal: {
        async resolve(id, signal): Promise<WorkflowSourceWorkspace | null> {
          let reference: [string, string]
          try {
            reference = identity.parse(JSON.parse(id))
          } catch (error) {
            throw new RemoteError(
              'business-workflow/invalid-input',
              'Business workspace identity requires a Session and proposal',
              { issues: ['workspace.id'] },
              { cause: error },
            )
          }
          const [sessionId, proposalId] = reference
          const project = (session: Session): WorkflowSourceWorkspace | null => {
            if (session.header.origin === 'subagent') return null
            const view = read(session)
            const proposal = Object.hasOwn(view.proposals, proposalId) ? view.proposals[proposalId] : undefined
            if (!proposal) return null
            return structuredClone({
              title: proposal.title,
              kind: proposal.kind,
              revision: proposal.revision,
              phase: proposal.phase,
              input: proposal.input,
              receipt:
                proposal.phase === 'applied'
                  ? { resource: proposal.receipt.resource, output: proposal.receipt.output }
                  : null,
            })
          }
          try {
            const live = ctx.sessions.get(SessionId(sessionId))
            if (live) {
              const snapshot = project(live)
              if (snapshot?.phase === 'applied') await checkpoint(live)
              signal.throwIfAborted()
              return snapshot
            }
            return await ctx.sessionQuery.inspectSession(SessionId(sessionId), project, signal)
          } catch (error) {
            if (
              typeof error === 'object' &&
              error !== null &&
              'code' in error &&
              error.code === 'SESSION_QUERY_SESSION_NOT_FOUND'
            )
              return null
            throw error
          }
        },
      },
    },
  })
}
