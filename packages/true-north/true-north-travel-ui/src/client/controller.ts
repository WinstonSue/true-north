/** Native root ownership and exact association/domain stages for reviewed travel submissions. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type * as T from '@deepseek-ai/dsh-true-north-travel/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { commandFor } from './commands.ts'
import type { createTravelStore, TravelSubmission } from './store.ts'
import type { TravelLocaleKey } from './locales.ts'

/** Host services own association receipts and domain effects; the Client owns only reviewed requests. */
export interface TravelPorts {
  execute: (command: T.TravelCommand, id: T.TravelCommandId) => Promise<RemoteResult<T.TravelCommandResult>>
  associate: (id: W.WorkflowAssociationCommandId, input: W.WorkflowAssociationInput) =>
  Promise<RemoteResult<W.WorkflowMutationResult<W.WorkflowAssociation | null>>>
  receipt: (id: W.WorkflowAssociationCommandId, input: W.WorkflowAssociationInput) =>
  Promise<RemoteResult<W.WorkflowMutationResult<W.WorkflowAssociation | null> | null>>
}
type Store = ReturnType<typeof createTravelStore>
type Instance = ReturnType<Store['create']>
type Registration = { kind: 'main'; id: MainPanelId } | { kind: 'workbench' }
function failure(result: T.TravelCommandResult): TravelLocaleKey | null {
  switch (result.status) {
    case 'applied': case 'noop': return null
    case 'conflict': return 'conflict'
    case 'notFound': return 'missing'
    case 'rejected': return result.code === 'validation' || result.code === 'status' ? 'invalid'
      : result.code === 'linked' ? 'linkedAction' : result.code
    default: return assertNever(result)
  }
}

/** One Travel editor registration adopts its renderer-created instance and drains admitted submissions. */
export class TravelController {
  /** Renderer-owned editor state shared with the submission stages. */
  readonly store: Store
  private instance: Instance | undefined
  private stopping = false
  private running: Promise<boolean> | null = null

  /**
   * @param ctx - Registry providing current main ownership and root actions.
   * @param registration - The page or workbench action entry that owns this editor.
   * @param handle - Root definition; no instance is created until renderer adoption.
   * @param ports - Reviewed association receipts and domain execution.
   */
  constructor(private readonly ctx: Pick<Context, 'slots'>, private readonly registration: Registration,
    handle: Store, private readonly ports: TravelPorts) {
    this.store = { ...handle, create: (scopeKey) => {
      if (this.stopping) throw new Error('Travel editor registration is inactive')
      this.instance ??= handle.create(scopeKey)
      return this.instance
    } }
  }

  /**
   * Submit the retained association and domain request, replaying exact identities after an unknown outcome.
   * @returns the known successful outcome, or false for uncertainty, refusal or inactive ownership.
   */
  submit(): Promise<boolean> {
    if (!this.available()) return Promise.resolve(false)
    if (this.running) return this.running
    const admission = Promise.withResolvers<boolean>()
    this.running = admission.promise
    void this.run().then(admission.resolve, admission.reject)
    const release = (): void => { if (this.running === admission.promise) this.running = null }
    void admission.promise.then(release, release)
    return admission.promise
  }

  /** Stop admission and drain the active send before releasing the adopted instance. */
  async dispose(): Promise<void> {
    this.stopping = true
    await Promise.allSettled(this.running ? [this.running] : [])
    this.instance = undefined
  }

  private available(): boolean {
    if (this.stopping || this.instance === undefined) return false
    const registration = this.registration
    return registration.kind === 'main'
      ? this.ctx.slots.entries('main').some(entry => entry.options.key === registration.id && entry.store === this.store)
      : this.ctx.slots.entries('trueNorth.workbench.recordActions').some(entry => entry.store === this.store)
  }

  private async run(): Promise<boolean> {
    if (!this.available()) return false
    const state = this.instance?.getSnapshot()
    if (!state?.editor) return false
    const editor = state.editor
    if (!state.pending && editor.workflow && !editor.workflow.definitionId) {
      this.ctx.slots.rootActions(this.store).notice(editor.commandId, 'noWorkflow', true)
      return false
    }
    const selected = editor.workflow
    const submission: TravelSubmission = state.pending ?? {
      id: editor.commandId, command: commandFor(editor),
      association: selected ? {
        id: JSON.stringify(['travel-association', editor.commandId]) as W.WorkflowAssociationCommandId,
        input: { owner: selected.owner, expectedRevision: selected.association?.revision ?? null,
          definitionId: selected.definitionId as W.WorkflowDefinitionId, versionPolicy: 'latest_published', pinnedVersion: null, enabled: true },
        attempted: false, result: null,
      } : null,
    }
    this.ctx.slots.rootActions(this.store).submit(submission)
    if (!this.available()) return false
    let stage: 'association' | 'domain' = submission.association?.result ? 'domain' : 'association'
    try {
      const association = submission.association
      if (association) {
        let result = association.result
        if (!result && association.attempted) {
          const receipt = await this.ports.receipt(association.id, association.input)
          if (!this.available()) return false
          if (!receipt.ok) { this.uncertain(submission.id, 'workflowUnknown'); return false }
          result = receipt.value
        }
        if (!result) {
          this.ctx.slots.rootActions(this.store).associationAttempted(submission.id)
          if (!this.available()) return false
          const response = await this.ports.associate(association.id, association.input)
          if (!this.available()) return false
          if (!response.ok) { this.uncertain(submission.id, 'workflowUnknown'); return false }
          result = response.value
        }
        this.ctx.slots.rootActions(this.store).associationResult(submission.id, result)
        if (result.status !== 'updated' || result.value === null) {
          this.ctx.slots.rootActions(this.store).notice(submission.id, 'workflowChanged', true)
          return false
        }
      }
      stage = 'domain'
      if (!this.available()) return false
      const result = await this.ports.execute(submission.command, submission.id)
      if (!this.available()) return false
      if (!result.ok) { this.uncertain(submission.id, 'unknown'); return false }
      const notice = failure(result.value)
      if (notice) this.ctx.slots.rootActions(this.store).notice(submission.id, notice, true)
      else this.ctx.slots.rootActions(this.store).finish(submission.id)
      return notice === null
    } catch (_error) {
      if (this.available()) this.uncertain(submission.id, stage === 'association' ? 'workflowUnknown' : 'unknown')
      return false
    }
  }

  private uncertain(id: T.TravelCommandId, notice: TravelLocaleKey): void {
    this.ctx.slots.rootActions(this.store).notice(id, notice, false)
  }
}
