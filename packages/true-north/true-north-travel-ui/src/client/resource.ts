/** Native resources supervise committed travel and published Workflow observations. */
import type { Context } from '@deepseek-ai/cordis'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type { RemoteStream } from '@deepseek-ai/dsh-api-gateway/client'
import { RemoteError, remoteErrorOf, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { TravelSnapshot } from '@deepseek-ai/dsh-true-north-travel/types'
import type { WorkflowSnapshot } from '@deepseek-ai/dsh-true-north-workflow/types'
declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap {
    /** Committed itinerary aggregates. */
    'true-north-travel': TravelSnapshot
    /** Published graph choices and resource associations for explicit travel requests. */
    'true-north-travel-workflow': WorkflowSnapshot
  }
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Native travel observation failed and can be retried. */
    'travel/resource-failed': Record<string, never>
  }
}
function stopped(signal: AbortSignal): boolean { return signal.aborted }
async function* frames<Value>(
  stream: RemoteStream<Value>,
  signal: AbortSignal,
  report: (error: unknown) => void,
): AsyncIterable<RemoteResult<Value>> {
  const abort = (): void => { void stream.dispose().catch(report) }
  signal.addEventListener('abort', abort, { once: true })
  try {
    if (stopped(signal))
      return
    for await (const frame of stream) {
      if (stopped(signal))
        return
      yield { ok: true, value: frame.value }
      frame.accept()
    }
  }
  catch (error) {
    if (!stopped(signal))
      yield {
        ok: false,
        error: remoteErrorOf(error)
                    ?? new RemoteError('travel/resource-failed', 'Travel observation failed', {}, {
                      cause: error,
                    }),
      }
  }
  finally {
    signal.removeEventListener('abort', abort)
    await stream.dispose()
  }
}
/**
 * Observe committed Travel through the native reconnecting resource supervisor.
 * @param ctx - Owner of the generated Travel Remote API.
 * @returns reconnecting committed itinerary observations.
 */
export function travelResourceProvider(ctx: Context): ResourceProvider<'true-north-travel'> {
  return { protocol: 'true-north-travel', open(_address, { signal }) {
    const stream = ctx.remote.$stream<TravelSnapshot>({
      name: 'travel',
      open: lifetime => ctx.remote.trueNorthTravel.watch(lifetime),
      ended: () => new Error('Travel observation ended'),
    })
    return frames(stream, signal, (error) => { ctx.logger.error(error) })
  } }
}
/**
 * Observe published choices and associations through the native resource supervisor.
 * @param ctx - Owner of generated read-only Workflow calls.
 * @returns graph and association choices for a user-reviewed request.
 */
export function travelWorkflowResourceProvider(ctx: Context): ResourceProvider<'true-north-travel-workflow'> {
  return { protocol: 'true-north-travel-workflow', open(_address, { signal }) {
    const stream = ctx.remote.$stream<WorkflowSnapshot>({
      name: 'travel-workflow',
      open: lifetime => ctx.remote.trueNorthWorkflow.watch(lifetime),
      ended: () => new Error('Travel Workflow observation ended'),
    })
    return frames(stream, signal, (error) => { ctx.logger.error(error) })
  } }
}
