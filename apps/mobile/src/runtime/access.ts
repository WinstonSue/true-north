/** Slot-free Peer access snapshot controller for the mobile companion runtime. */
import type { Context } from '@deepseek-ai/cordis'
import {
  RemoteSnapshotStream,
  RemoteStreamCarrierError,
} from '@deepseek-ai/dsh-api-gateway/client'
import type { RemoteAccessFrame } from '@deepseek-ai/dsh-api-remote-access/types'
import { ClientAccessState } from '@deepseek-ai/dsh-api-remote-access/src/client/state.ts'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from './remotes.ts'

type BaselineFrame = Extract<RemoteAccessFrame, { type: 'baseline' }>
type IncrementFrame = Exclude<RemoteAccessFrame, { type: 'baseline' }>

/** Observable Peer RBAC access answers backed by `remoteAccess/follow`. */
export class MobileAccessController {
  private readonly state = new ClientAccessState()
  private stream: RemoteSnapshotStream<BaselineFrame, IncrementFrame> | undefined

  /**
   * Observe whether the paired companion Peer may call a global Remote action.
   * @param action - Canonical `<namespace>/<method>` action string.
   * @returns Identity-stable boolean observable.
   */
  global(action: string): HostObservable<boolean> {
    return this.state.global(action)
  }

  /**
   * Observe whether the paired companion Peer may call an action on a resource.
   * @param kind - Resource kind name.
   * @param id - Resource identity.
   * @param action - Canonical `<namespace>/<method>` action string.
   * @returns Identity-stable boolean observable.
   */
  resource(kind: string, id: string, action: string): HostObservable<boolean> {
    return this.state.resource(kind, id, action)
  }

  /**
   * Attach to `remoteAccess/follow` on an active Client context.
   * @param ctx - Client Cordis root carrying `ctx.remote.remoteAccess`.
   * @returns Async disposer stopping the snapshot stream.
   */
  start(ctx: Context): () => Promise<void> {
    const remote = ctx.remote
    const stream = remote.$stream<RemoteAccessFrame>({
      name: 'Mobile remote access stream',
      open: signal => remote.remoteAccess.follow(signal),
      ended: accepted => accepted
        ? new RemoteStreamCarrierError('Remote access stream ended without a terminal result')
        : new Error('Remote access stream ended before its opening snapshot'),
    })
    const snapshotStream = new RemoteSnapshotStream<BaselineFrame, IncrementFrame>(stream, {
      name: 'Mobile remote access stream',
      isSnapshot: (frame): frame is BaselineFrame => frame.type === 'baseline',
      replace: (frame) => { this.state.replace(frame) },
      update: (frame) => { this.state.update(frame) },
      failed: () => { this.state.unavailable() },
    })
    this.stream = snapshotStream
    snapshotStream.start()
    return async () => {
      if (this.stream === snapshotStream) this.stream = undefined
      await snapshotStream.dispose()
    }
  }
}
