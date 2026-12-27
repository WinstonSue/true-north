/** Read-only native receipts distinguish a saved todo from an unfinished association across Session recovery. */
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { suggestionAssociationRequest } from './workflow.ts'

/** No receipt differs from a failed read; neither permits assuming the original command committed. */
export interface GrowthConfirmationReceipts {
  domain: G.GrowthReceipt | null
  association: W.WorkflowMutationResult<W.WorkflowAssociation | null> | null
}
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap {
    /** Exact first- and second-stage receipts for a single persisted native confirmation. */
    'true-north-growth-confirmation': GrowthConfirmationReceipts
  }
}

/**
 * Observe the two native owners until the exact confirmed request has a durable result.
 * @param ctx - Native Remote and stream owner; reading this resource never executes a command.
 * @returns a receipt-only provider that aborts and drains both observation streams on disposal.
 */
export function growthConfirmationResourceProvider(ctx: Context): ResourceProvider<'true-north-growth-confirmation'> {
  return {
    protocol: 'true-north-growth-confirmation',
    async *open(address, { signal }) {
      const query = new URL(address).searchParams,
        commandId = query.get('commandId'),
        definitionId = query.get('definitionId'),
        revision = query.get('revision'),
        requestId = query.get('requestId')
      if (
        !commandId?.trim() ||
        commandId.length > 1000 ||
        (definitionId?.length ?? 0) > 256 ||
        (requestId?.length ?? 0) > 1000 ||
        (revision !== null &&
          revision !== 'null' &&
          (!/^[1-9][0-9]*$/u.test(revision) || !Number.isSafeInteger(Number(revision))))
      )
        throw new RemoteError(
          'growth/resource-failed',
          'The confirmed request reference is invalid. Reopen its native suggestion.',
          {},
        )
      const selection =
        definitionId === null
          ? undefined
          : {
            definitionId: definitionId === '' ? null : brandString<W.WorkflowDefinitionId>(definitionId),
            expectedRevision: revision === null || revision === 'null' ? null : Number(revision),
            ...(requestId === null ? {} : { requestId }),
          }
      let requested = true,
        wake = Promise.withResolvers<void>(),
        failure: { error: unknown } | undefined
      const notify = () => {
        requested = true
        wake.resolve()
      }
      const growth = ctx.remote.$stream<G.GrowthSnapshot>({
        name: 'growth confirmation domain changes',
        open: lifetime => ctx.remote.trueNorthGrowth.watch(lifetime),
        ended: () => new Error('Growth receipt observation ended.'),
      })
      const workflow = ctx.remote.$stream<W.WorkflowSnapshot>({
        name: 'growth confirmation association changes',
        open: lifetime => ctx.remote.trueNorthWorkflow.watch(lifetime),
        ended: () => new Error('Workflow receipt observation ended.'),
      })
      const observe = async (stream: AsyncIterable<{ accept: () => void }>) => {
        try {
          for await (const frame of stream) {
            if (signal.aborted) return
            notify()
            frame.accept()
          }
        } catch (error) {
          if (!signal.aborted) {
            failure = { error }
            notify()
          }
        }
      }
      const observers = [observe(growth), observe(workflow)]
      const abort = () => {
        notify()
        void growth.dispose()
        void workflow.dispose()
      }
      signal.addEventListener('abort', abort, { once: true })
      try {
        while (!signal.aborted) {
          if (!requested) await wake.promise
          signal.throwIfAborted()
          requested = false
          wake = Promise.withResolvers<void>()
          if (failure) throw failure.error
          const domain = await ctx.remote.trueNorthGrowth.receipt(brandString<G.GrowthCommandId>(commandId))
          signal.throwIfAborted()
          if (!domain.ok) {
            yield domain
            return
          }
          let association: GrowthConfirmationReceipts['association'] = null
          if (domain.value && selection) {
            yield { ok: true, value: { domain: domain.value, association: null } }
            const request = suggestionAssociationRequest(commandId, domain.value, selection)
            const result = await ctx.remote.trueNorthWorkflow.associationReceipt(request.id, request.input)
            signal.throwIfAborted()
            if (!result.ok) {
              yield result
              return
            }
            association = result.value
          }
          yield { ok: true, value: { domain: domain.value, association } }
          if (domain.value && (!selection || association)) return
        }
      } catch (error) {
        if (!signal.aborted)
          yield {
            ok: false,
            error:
              remoteErrorOf(error) ??
              new RemoteError(
                'growth/resource-failed',
                'The confirmation receipts could not be read. Reconnect and retry.',
                {},
                { cause: error },
              ),
          }
      } finally {
        signal.removeEventListener('abort', abort)
        await Promise.allSettled([growth.dispose(), workflow.dispose()])
        await Promise.allSettled(observers)
      }
    },
  }
}
