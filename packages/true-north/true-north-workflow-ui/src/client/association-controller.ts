/** Root-owned association requests retain their exact input and drain before their store is released. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { WorkflowLocaleKey } from './locales.ts'
import type { createWorkflowStore } from './store.ts'

type Store = ReturnType<typeof createWorkflowStore>
type Instance = ReturnType<Store['create']>
type Sender = (
  commandId: W.WorkflowAssociationCommandId, input: W.WorkflowAssociationInput,
) => Promise<RemoteResult<W.WorkflowMutationResult<W.WorkflowAssociation | null>>>

/** One native main registration's request admission and renderer-created root instance. */
export class WorkflowAssociationController {
  /** Same handle for main, navigation and submission; repeated factory calls share its adopted root instance. */
  readonly store: Store
  private instance: Instance | undefined
  private closing = false
  private readonly operations = new Map<string, Promise<boolean>>()

  /**
   * @param ctx - Native registry used to verify the owning main registration.
   * @param panelId - Exact Workflow main key.
   * @param handle - Root store definition; the renderer invokes its factory lazily.
   * @param send - Reviewed association Remote with durable request receipts.
   */
  constructor(
    private readonly ctx: Pick<Context, 'slots'>,
    private readonly panelId: MainPanelId,
    handle: Store,
    private readonly send: Sender,
  ) {
    this.store = {
      ...handle,
      create: (scopeKey) => {
        if (this.closing) throw new Error('Workflow association store registration is inactive')
        this.instance ??= handle.create(scopeKey)
        return this.instance
      },
    }
  }

  /**
   * Submit the current authored selection or retry its retained unresolved request.
   * @param key - Draft key in the registered native root store.
   * @returns whether a known successful result committed while the owner was still active.
   */
  submit(key: string): Promise<boolean> {
    if (!this.available()) return Promise.resolve(false)
    const previous = this.operations.get(key)
    if (previous) return previous
    const operation = Promise.resolve().then(() => this.run(key))
    this.operations.set(key, operation)
    const release = (): void => { if (this.operations.get(key) === operation) this.operations.delete(key) }
    void operation.then(release, release)
    return operation
  }

  /** Stop admission and await admitted sends before releasing the renderer-created instance. */
  async dispose(): Promise<void> {
    this.closing = true
    await Promise.allSettled([...this.operations.values()])
    this.instance = undefined
  }

  private available(): boolean {
    return !this.closing && this.instance !== undefined && this.ctx.slots.entries('main').some(entry =>
      entry.options.key === this.panelId && entry.store === this.store)
  }

  private async run(key: string): Promise<boolean> {
    if (!this.available()) return false
    const draft = this.instance?.getSnapshot().associationDrafts[key]
    if (!draft) return false
    const version = Number(draft.version)
    let submission = draft.submission
    if (!submission) {
      if (draft.notice === 'conflict') return false
      if (!draft.owner || !draft.definition ||
        draft.policy === 'pinned' && (!Number.isSafeInteger(version) || version < 1)) return false
      submission = {
        commandId: brandString<W.WorkflowAssociationCommandId>(randomUUID()),
        input: {
          owner: draft.owner, expectedRevision: draft.revision, definitionId: draft.definition,
          versionPolicy: draft.policy, pinnedVersion: draft.policy === 'pinned' ? version : null, enabled: draft.enabled,
        },
      }
    }
    this.ctx.slots.rootActions(this.store).submitAssociation(key, submission)
    if (!this.available()) return false
    try {
      const result = await this.send(submission.commandId, submission.input)
      if (!this.available()) return false
      if (!result.ok) {
        this.ctx.slots.rootActions(this.store).associationUnknown(key, submission.commandId)
        return false
      }
      const notice: WorkflowLocaleKey | null = result.value.status === 'updated' ? null
        : result.value.status === 'conflict' ? 'conflict' : result.value.status === 'notFound' ? 'notFound' : 'validation'
      this.ctx.slots.rootActions(this.store).settleAssociation(key, submission.commandId, notice)
      return result.value.status === 'updated'
    } catch (_error) {
      if (this.available()) this.ctx.slots.rootActions(this.store).associationUnknown(key, submission.commandId)
      return false
    }
  }
}
