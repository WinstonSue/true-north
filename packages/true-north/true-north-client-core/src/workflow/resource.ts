/** Native observation owns reconnects and workflow record publication. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type {
  WorkflowDefinitionVersion,
  WorkflowDefinitionId,
  WorkflowSnapshot,
  WorkflowResourcePage,
  WorkflowResourceOption,
  WorkflowResourceKindId,
  WorkflowOwnerResourceId,
  WorkflowSourceWorkspace,
  WorkflowSourceWorkspaceId,
  WorkflowWorkspaceSourceId,
} from '@deepseek-ai/dsh-true-north-workflow/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ScheduleExecutionHistory, ScheduleInvocationId, ScheduleId } from '@deepseek-ai/dsh-schedule/client'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap {
    /** Immutable published versions available for an explicit fixed selection. */
    'true-north-workflow-versions': WorkflowDefinitionVersion[]
    /** Saved schedule acknowledgments; null when no task is selected. */
    'true-north-workflow-schedule-history': ScheduleExecutionHistory | null
    /** Committed business graphs and execution records. */ 'true-north-workflow': WorkflowSnapshot
    /** Bounded resource search snapshot. */ 'true-north-workflow-resources': WorkflowResourcePage
    /** Current selected-resource name, or absence after removal. */ 'true-north-workflow-resource': WorkflowResourceOption | null
    /** Detached externally owned suggestion for an explicit one-off review. */ 'true-north-workflow-source': WorkflowSourceWorkspace | null
  }
}

/**
 * Read immutable versions through the shared resource cache.
 * @param ctx - Generated workflow reads.
 * @returns Published versions of the selected definition.
 */
export function workflowVersionsProvider(ctx: Context): ResourceProvider<'true-north-workflow-versions'> {
  return { protocol: 'true-north-workflow-versions', async *open(address, { signal }) {
    const id = new URL(address).searchParams.get('id')
    if (!id) { yield { ok: true, value: [] }; return }
    try {
      const result = await ctx.remote.trueNorthWorkflow.publishedVersions(brandString<WorkflowDefinitionId>(id))
      if (!signal.aborted) yield result
    } catch (error) {
      if (!signal.aborted) yield { ok: false, error: remoteErrorOf(error) ?? new RemoteError('business-workflow/resource-failed', 'Published versions could not be read', {}) }
    }
  } }
}

/**
 * Read saved execution acknowledgments without loading a Session.
 * @param ctx - Generated Schedule reads.
 * @returns A retained history page or null before task selection.
 */
export function workflowScheduleHistoryProvider(ctx: Context): ResourceProvider<'true-north-workflow-schedule-history'> {
  return { protocol: 'true-north-workflow-schedule-history', async *open(address, { signal }) {
    const query = new URL(address).searchParams, id = query.get('id'), before = query.get('before')
    if (!id) { yield { ok: true, value: null }; return }
    try {
      const result = await ctx.remote.schedule.history({ id: brandString<ScheduleId>(id), limit: 100,
        ...(before ? { before: brandString<ScheduleInvocationId>(before) } : {}) })
      if (signal.aborted) return
      if (!result.ok) { yield result; return }
      if (!('execution' in result.value)) throw new Error('A workflow schedule history was unavailable')
      yield { ok: true, value: result.value }
    } catch (error) {
      if (!signal.aborted) yield { ok: false, error: remoteErrorOf(error) ?? new RemoteError('business-workflow/resource-failed', 'Execution history could not be read', {}) }
    }
  } }
}

/**
 * Inspect an external suggestion without retaining its Session or confirmation authority.
 * @param ctx - Owner of generated read-only source calls.
 * @returns a shared-cache resource; a new review or refresh address rereads the source.
 */
export function workflowSourceProvider(ctx: Context): ResourceProvider<'true-north-workflow-source'> {
  return {
    protocol: 'true-north-workflow-source',
    async *open(address, { signal }) {
      try {
        const query = new URL(address).searchParams
        const result = await ctx.remote.trueNorthWorkflow.sourceWorkspace({
          source: (query.get('source') ?? '') as WorkflowWorkspaceSourceId,
          id: (query.get('id') ?? '') as WorkflowSourceWorkspaceId,
        })
        if (!signal.aborted) yield result
      } catch (error) {
        if (!signal.aborted)
          yield {
            ok: false,
            error:
              remoteErrorOf(error) ??
              new RemoteError('business-workflow/resource-failed', 'Suggestion read failed', {}),
          }
      }
    },
  }
}

/**
 * Read a bounded resource-search snapshot through the shared native cache.
 * @param ctx - Owner of generated Remote calls; a new address refreshes the query.
 * @returns a one-result resource provider; release discards the cached query state.
 */
export function workflowResourceSearchProvider(ctx: Context): ResourceProvider<'true-north-workflow-resources'> {
  return {
    protocol: 'true-north-workflow-resources',
    async *open(address, { signal }) {
      try {
        const query = new URL(address).searchParams
        const kind = (query.get('kind') ?? '') as WorkflowResourceKindId
        const result = await ctx.remote.trueNorthWorkflow.searchResources(
          kind,
          query.get('q') ?? '',
          Number(query.get('offset') ?? 0),
        )
        if (!signal.aborted) yield result
      } catch (error) {
        if (!signal.aborted)
          yield {
            ok: false,
            error:
              remoteErrorOf(error) ??
              new RemoteError('business-workflow/resource-failed', 'Resource search failed', {}),
          }
      }
    },
  }
}

/**
 * Resolve a selected business name without storing business records in a component.
 * @param ctx - Owner of generated Remote calls.
 * @returns a one-result resource provider; missing records and failed reads remain distinct.
 */
export function workflowResourceNameProvider(ctx: Context): ResourceProvider<'true-north-workflow-resource'> {
  return {
    protocol: 'true-north-workflow-resource',
    async *open(address, { signal }) {
      try {
        const query = new URL(address).searchParams
        const result = await ctx.remote.trueNorthWorkflow.resolveResource({
          namespace: query.get('namespace') ?? '',
          kind: query.get('kind') ?? '',
          id: (query.get('id') ?? '') as WorkflowOwnerResourceId,
        })
        if (!signal.aborted) yield result
      } catch (error) {
        if (!signal.aborted)
          yield {
            ok: false,
            error:
              remoteErrorOf(error) ??
              new RemoteError('business-workflow/resource-failed', 'Resource name lookup failed', {}),
          }
      }
    },
  }
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Business workflows could not be observed. */ 'business-workflow/resource-failed': Record<string, never>
  }
}

/**
 * Observe the workflow owner's committed snapshot through native stream recovery.
 * @param ctx - Client owner of the generated workflow Remote API.
 * @returns the resource provider; its stream ends at subscriber disposal.
 */
export function workflowResourceProvider(ctx: Context): ResourceProvider<'true-north-workflow'> {
  return {
    protocol: 'true-north-workflow',
    async *open(_address, { signal }) {
      const stream = ctx.remote.$stream<WorkflowSnapshot>({
        name: 'true-north-workflow',
        open: lifetime => ctx.remote.trueNorthWorkflow.watch(lifetime),
        ended: () => new Error('Workflow observation ended'),
      })
      const abort = (): void => {
        void stream.dispose()
      }
      signal.addEventListener('abort', abort, { once: true })
      try {
        for await (const frame of stream) {
          if (signal.aborted) return
          yield { ok: true, value: frame.value }
          frame.accept()
        }
      } catch (error) {
        if (!signal.aborted)
          yield {
            ok: false,
            error:
              remoteErrorOf(error) ?? new RemoteError('business-workflow/resource-failed', 'Workflow read failed', {}),
          }
      } finally {
        signal.removeEventListener('abort', abort)
        await stream.dispose()
      }
    },
  }
}
