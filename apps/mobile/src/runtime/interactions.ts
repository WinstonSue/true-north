/** Mobile queue for host-forwarded approval and structured user-question waterfalls. */
import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { ApprovalOutcome } from '@deepseek-ai/dsh-user-approval/types'
import type {
  AskUserQuestionAnswer,
  AskUserQuestionItem,
} from '@deepseek-ai/dsh-user-questions/types'
import type {} from './remotes.ts'

/** One live approval prompt waiting for a mobile user decision. */
export interface PendingMobileApproval {
  readonly id: string
  readonly toolName: string
  readonly reason?: string
  readonly displayReason?: { readonly en: string; readonly [locale: string]: string }
  readonly createdAt: number
}

/** One live structured user-question prompt waiting for mobile answers. */
export interface PendingMobileQuestion {
  readonly id: string
  readonly questions: readonly AskUserQuestionItem[]
  readonly createdAt: number
}

/** Immutable snapshot of active interactive prompts from the desktop host. */
export interface MobileInteractionSnapshot {
  readonly approvals: readonly PendingMobileApproval[]
  readonly questions: readonly PendingMobileQuestion[]
}

/** Coordinates host approval and question waterfalls with mobile bottom-sheet UI. */
export class MobileInteractionCenter {
  private readonly store = createSnapshotStore<MobileInteractionSnapshot>({ approvals: [], questions: [] })
  private readonly approvalResolvers = new Map<string, (outcome: ApprovalOutcome) => void>()
  private readonly questionResolvers = new Map<string, {
    resolve: (answer: AskUserQuestionAnswer) => void
    reject: (error: Error) => void
  }>()
  private sequence = 0

  /** Observable queue of active approval and question sheets. */
  get source(): ObservableSnapshot<MobileInteractionSnapshot> {
    return this.store
  }

  /**
   * Subscribe to forwarded `approval/request` and `user-questions/request` waterfalls.
   * @param ctx - Client Cordis root carrying `ctx.remote`.
   * @returns Disposer detaching listeners and cancelling pending prompts.
   */
  attach(ctx: Context): () => void {
    const offApproval = ctx.remote.$on('approval/request', (req) => {
      return this.enqueueApproval(req)
    })
    const offQuestion = ctx.remote.$on('user-questions/request', (req) => {
      return this.enqueueQuestion(req)
    })
    return () => {
      offApproval()
      offQuestion()
      this.disposeAll()
    }
  }

  /**
   * Resolve one pending approval request.
   * @param id - Pending approval identifier.
   * @param outcome - User decision returned to the desktop host.
   */
  resolveApproval(id: string, outcome: ApprovalOutcome): void {
    const resolve = this.approvalResolvers.get(id)
    if (!resolve) return
    this.approvalResolvers.delete(id)
    this.removeApproval(id)
    resolve(outcome)
  }

  /**
   * Submit answers to one pending structured question request.
   * @param id - Pending question identifier.
   * @param answer - User-selected answers.
   */
  answerQuestion(id: string, answer: AskUserQuestionAnswer): void {
    const entry = this.questionResolvers.get(id)
    if (!entry) return
    this.questionResolvers.delete(id)
    this.removeQuestion(id)
    entry.resolve(answer)
  }

  /**
   * Dismiss a pending question without submitting answers.
   * @param id - Pending question identifier.
   */
  dismissQuestion(id: string): void {
    const entry = this.questionResolvers.get(id)
    if (!entry) return
    this.questionResolvers.delete(id)
    this.removeQuestion(id)
    entry.reject(new Error('Question dismissed on mobile device'))
  }

  private enqueueApproval(req: {
    readonly toolName: string
    readonly reason?: string | undefined
    readonly displayReason?: { readonly en: string; readonly [locale: string]: string } | undefined
    readonly signal?: AbortSignal | undefined
  }): Promise<ApprovalOutcome> {
    if (req.signal?.aborted) return Promise.resolve('cancelled')
    const id = `approval-${String(++this.sequence)}`
    return new Promise<ApprovalOutcome>((resolve) => {
      const finish = (outcome: ApprovalOutcome): void => {
        req.signal?.removeEventListener('abort', onAbort)
        this.approvalResolvers.delete(id)
        this.removeApproval(id)
        resolve(outcome)
      }
      const onAbort = (): void => { finish('cancelled') }
      this.approvalResolvers.set(id, finish)
      req.signal?.addEventListener('abort', onAbort, { once: true })
      const current = this.store.getSnapshot()
      this.store.set({
        ...current,
        approvals: [
          ...current.approvals,
          {
            id,
            toolName: req.toolName,
            ...(req.reason === undefined ? {} : { reason: req.reason }),
            ...(req.displayReason === undefined ? {} : { displayReason: req.displayReason }),
            createdAt: Date.now(),
          },
        ],
      })
    })
  }

  private enqueueQuestion(req: {
    readonly questions: readonly AskUserQuestionItem[]
    readonly signal?: AbortSignal | undefined
  }): Promise<AskUserQuestionAnswer> {
    if (req.signal?.aborted) return Promise.reject(new Error('Question cancelled'))
    const id = `question-${String(++this.sequence)}`
    return new Promise<AskUserQuestionAnswer>((resolve, reject) => {
      const cleanup = (): void => {
        req.signal?.removeEventListener('abort', onAbort)
        this.questionResolvers.delete(id)
        this.removeQuestion(id)
      }
      const onAbort = (): void => {
        cleanup()
        reject(new Error('Question cancelled'))
      }
      this.questionResolvers.set(id, {
        resolve: (answer) => { cleanup(); resolve(answer) },
        reject: (error) => { cleanup(); reject(error) },
      })
      req.signal?.addEventListener('abort', onAbort, { once: true })
      const current = this.store.getSnapshot()
      this.store.set({
        ...current,
        questions: [
          ...current.questions,
          {
            id,
            questions: req.questions,
            createdAt: Date.now(),
          },
        ],
      })
    })
  }

  private removeApproval(id: string): void {
    const current = this.store.getSnapshot()
    this.store.set({
      ...current,
      approvals: current.approvals.filter(item => item.id !== id),
    })
  }

  private removeQuestion(id: string): void {
    const current = this.store.getSnapshot()
    this.store.set({
      ...current,
      questions: current.questions.filter(item => item.id !== id),
    })
  }

  private disposeAll(): void {
    for (const [id, resolve] of [...this.approvalResolvers]) {
      this.approvalResolvers.delete(id)
      resolve('cancelled')
    }
    for (const [id, entry] of [...this.questionResolvers]) {
      this.questionResolvers.delete(id)
      entry.reject(new Error('Mobile runtime disposed'))
    }
    this.store.set({ approvals: [], questions: [] })
  }
}
