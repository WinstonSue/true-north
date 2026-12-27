/** Confirmation completion admits navigation before the remote write and drains it with its Client owner. */
import type { Context } from '@deepseek-ai/cordis'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { BusinessActionResult, BusinessKindId, BusinessProposal, BusinessProposalRef } from '@deepseek-ai/dsh-true-north-business/types'

/** Complete applied proposal returned by the authoritative confirmation operation. */
export type AppliedBusinessProposal = Extract<BusinessProposal, { phase: 'applied' }>
/**
 * Continue navigation after confirmation without starting another business write.
 * @param proposal - Actual applied acknowledgement from the original remote operation.
 * @param signal - Original navigation admission; check it before each view commit.
 * @param prepareHandoff - Release the submitting review's presentation immediately before selecting the next view.
 * @returns completion of any admitted navigation work.
 */
export type BusinessConfirmationContinuation = (
  proposal: AppliedBusinessProposal, signal: AbortSignal, prepareHandoff: () => void,
) => void | Promise<void>
type Result = RemoteResult<BusinessActionResult>
interface Ports {
  beginNavigation: () => AbortSignal
  report: (error: unknown) => void
}
interface Registration {
  continuation: BusinessConfirmationContinuation
  lifetime: AbortController
  operations: Set<Promise<Result>>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Instance-owned continuation of explicitly confirmed business suggestions. */
    trueNorthBusinessConfirmation: BusinessConfirmationController
  }
}

/** Domain callbacks never replace a known confirmation result with a navigation or reporting failure. */
export class BusinessConfirmationController {
  private readonly registrations = new Map<BusinessKindId, Registration>()
  private readonly operations = new Set<Promise<Result>>()
  private completed = new WeakMap<AbortSignal, string>()
  private readonly lifetime = new AbortController()
  private closing: Promise<void> | undefined

  /** @param ports - Native navigation admission and an independently owned diagnostic sink. */
  constructor(private readonly ports: Ports) {}

  /**
   * Register a continuation for one currently available business kind.
   * @param kind - Exact suggestion kind whose confirmation may open a follow-up view.
   * @param continuation - Consumer of the original navigation admission; no business write belongs here.
   * @returns disposer that synchronously aborts admission before waiting for accepted confirmations and callbacks.
   */
  register(kind: BusinessKindId, continuation: BusinessConfirmationContinuation): () => Promise<void> {
    this.lifetime.signal.throwIfAborted()
    if (this.registrations.has(kind)) throw new Error(`A confirmation continuation is already registered for ${kind}`)
    const entry: Registration = { continuation, lifetime: new AbortController(), operations: new Set() }
    this.registrations.set(kind, entry)
    return async () => {
      entry.lifetime.abort()
      if (this.registrations.get(kind) === entry) this.registrations.delete(kind)
      await Promise.allSettled([...entry.operations])
    }
  }

  /**
   * Retain an accepted remote confirmation while its optional navigation remains owned by the submitting view.
   * @param kind - Actual proposal kind selected by the shared review component.
   * @param ref - Exact proposal version reviewed before this confirmation.
   * @param owner - Aborted when that review component leaves the Client tree.
   * @param run - Original native confirmation call; its result remains authoritative after navigation cancellation.
   * @param prepareHandoff - Optional action for the originating review when a continuation commits navigation.
   * @returns the unchanged remote result, after its admitted continuation settles.
   */
  async confirm(kind: BusinessKindId, ref: BusinessProposalRef, owner: AbortSignal, run: () => Promise<Result>,
    prepareHandoff?: () => void): Promise<Result> {
    this.lifetime.signal.throwIfAborted()
    owner.throwIfAborted()
    const reviewed = { ...ref }
    const entry = this.registrations.get(kind)
    const navigation = entry
      ? AbortSignal.any([owner, this.lifetime.signal, entry.lifetime.signal, this.ports.beginNavigation()])
      : undefined
    const operation = Promise.resolve().then(run).then(async (result) => {
      if (!result.ok || result.value.status !== 'updated' || !entry || !navigation || navigation.aborted
        || this.registrations.get(kind) !== entry) return result
      const proposal = result.value.proposal
      if (proposal.phase !== 'applied' || proposal.kind !== kind || proposal.id !== reviewed.id || proposal.revision <= reviewed.revision) return result
      const identity = JSON.stringify([kind, proposal.id, proposal.commandId])
      if (this.completed.get(owner) === identity) return result
      this.completed.set(owner, identity)
      try {
        await entry.continuation(proposal, navigation, () => {
          if (!navigation.aborted) prepareHandoff?.()
        })
      } catch (error) {
        try { this.ports.report(error) } catch (_reportError) {
          // A failed diagnostic sink cannot alter an already committed business result.
        }
      }
      return result
    })
    this.operations.add(operation)
    entry?.operations.add(operation)
    try { return await operation } finally { this.operations.delete(operation); entry?.operations.delete(operation) }
  }

  /**
   * Abort navigation admission and wait for every accepted remote call and continuation.
   * @returns completion before its service or remote dependencies may be released.
   */
  close(): Promise<void> {
    if (this.closing) return this.closing
    this.lifetime.abort()
    for (const entry of this.registrations.values()) entry.lifetime.abort()
    this.registrations.clear()
    this.closing = Promise.allSettled([...this.operations]).then(() => { this.completed = new WeakMap() })
    return this.closing
  }
}

/**
 * Publish one Client-owned confirmation controller with drain preceding service withdrawal.
 * @param ctx - Owner of the native service registration and accepted confirmation operations.
 * @param ports - Navigation admission and independent failure reporting.
 * @returns the controller used by the original native remote-confirm wrapper.
 */
export function provideBusinessConfirmation(ctx: Context, ports: Ports): BusinessConfirmationController {
  const controller = new BusinessConfirmationController(ports)
  ctx.effect(function* () {
    yield ctx.reflect.provide('trueNorthBusinessConfirmation', controller)
    yield () => controller.close()
  })
  return controller
}
