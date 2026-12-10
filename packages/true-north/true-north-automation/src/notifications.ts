/** Committed automation records drive native inbox state and durable outbound acceptance. */
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { DeliveryInput, DeliveryRequestId } from '@deepseek-ai/dsh-true-north-notification-delivery/types'
import type {} from '@deepseek-ai/dsh-true-north-notifications'
import type {} from '@deepseek-ai/dsh-true-north-codenote'
import type {} from '@deepseek-ai/dsh-true-north-notification-delivery'
import type { Config, TrueNorthAutomation } from './index.ts'
import { identity } from './operations.ts'

const MAX_NOTIFICATION_TITLE = 240
const MAX_NOTIFICATION_BODY = 16_384
function clampText(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max)
}
const noticeSchema = z.object({ key: z.string(), title: z.string(), body: z.string(),
  operationId: z.string(), connectionIds: z.array(z.string()) })
const attention = new Set(['waiting_answer', 'blocked', 'result_unknown', 'cancel_pending', 'failed', 'completed'])

/** One source reconciliation owns its retry timer and every admitted destination call. */
export class NotificationReconciler {
  private readonly lifetime = new AbortController()
  private active: Promise<void> | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private pending = false

  /**
   * @param reconcile - Read complete source records and durably admit their notification updates.
   * @param report - Independent visible reporting for a failed reconciliation.
   * @param retryDelayMs - Deployment-configured delay before retrying a failed source read or destination admission.
   */
  constructor(
    private readonly reconcile: (signal: AbortSignal) => Promise<void>,
    private readonly report: (error: unknown) => void,
    private readonly retryDelayMs: number,
  ) {}

  /** Request a startup or committed-source read; concurrent changes coalesce into a trailing read. */
  request(): void {
    if (this.lifetime.signal.aborted) return
    this.pending = true
    if (!this.active && !this.timer) this.start()
  }

  /**
   * Stop admission and the retry timer, then drain every admitted destination call.
   * @returns completion after active source and destination operations settle.
   */
  async close(): Promise<void> {
    this.lifetime.abort()
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    await this.active
  }

  private start(): void {
    let failed = false
    this.active = (async () => {
      do {
        this.pending = false
        await this.reconcile(this.lifetime.signal)
      } while (this.requested() && !this.lifetime.signal.aborted)
    })().catch((error: unknown) => {
      if (!this.lifetime.signal.aborted) { failed = true; this.pending = true; this.report(error) }
    }).finally(() => {
      this.active = undefined
      if (!this.pending || this.lifetime.signal.aborted) return
      this.timer = setTimeout(() => { this.timer = undefined; this.start() }, failed ? this.retryDelayMs : 0)
    })
  }
  private requested(): boolean { return this.pending }
}

/**
 * Attach source reconciliation independently of bounded UI history.
 * @param ctx - Product scope whose optional destinations outlive admitted callbacks.
 * @param automation - Persistent source whose notification reads are independent of UI pagination.
 * @param config - Source admission retry policy.
 */
export function registerNotificationAdapters(
  ctx: Context, automation: TrueNorthAutomation, config: Pick<Config, 'notificationRetryDelayMs'>,
): void {
  ctx.inject(['trueNorthNotifications'], (scope) => {
    const worker = new NotificationReconciler(async (signal) => {
      const snapshot = await automation.notificationStates()
      for (const operation of snapshot.operations) {
        if (!attention.has(operation.status)) continue
        signal.throwIfAborted()
        await scope.trueNorthNotifications.upsert({ source: 'automation', dedupeKey: operation.id, muteKey: operation.ruleId,
          title: clampText(operation.title, MAX_NOTIFICATION_TITLE),
          body: clampText(operation.summary ?? operation.waitingReason ?? operation.problem ?? operation.status, MAX_NOTIFICATION_BODY),
          target: { kind: 'entity', uri: `tn://automation/operations/${operation.id}` } })
      }
    }, (error) =>{  scope.logger.error(error) }, config.notificationRetryDelayMs)
    scope.effect(() => {
      const off = automation.onChanged(() => { worker.request() })
      worker.request()
      return async () => { off(); await worker.close() }
    }, 'automation: reconcile native inbox with retry')
  })
  ctx.inject(['trueNorthCodeNote', 'trueNorthNotificationDelivery'], (scope) => {
    const delivery = scope.trueNorthNotificationDelivery
    scope.effect(() => automation.registerConnectionProbe(async (connection, signal) => {
      if (connection.kind === 'codenote') {
        await scope.trueNorthCodeNote.probeTools(connection.endpoint || null)
        signal.throwIfAborted()
        const capabilities = await scope.trueNorthCodeNote.capabilities(connection.id)
        return { available: capabilities.ready && capabilities.durableRequestIds && capabilities.durableCursor,
          problem: capabilities.blockedReason }
      }
      if (connection.provider === 'codenote') return { available: false, problem: 'Choose a notification provider.' }
      await delivery.configureChannel({ id: connection.id, provider: connection.provider, enabled: connection.enabled,
        endpoint: connection.endpoint, credentialRef: connection.credentialRef, destination: connection.destination })
      return { available: true, problem: null }
    }), 'automation: explicit connection capability checks')
    const enqueue = (key: string, input: Omit<DeliveryInput, 'requestId'>) => delivery.enqueue({ ...input,
      requestId: brandString<DeliveryRequestId>(`automation:${identity(key, JSON.stringify(input))}`) })
    const worker = new NotificationReconciler(async (signal) => {
      const snapshot = await automation.notificationStates()
      for (const connection of snapshot.connections) {
        if (connection.kind !== 'notification' || connection.provider === 'codenote') continue
        signal.throwIfAborted()
        await delivery.configureChannel({ id: connection.id, provider: connection.provider, enabled: connection.enabled,
          endpoint: connection.endpoint, credentialRef: connection.credentialRef, destination: connection.destination })
      }
      for (const operation of snapshot.operations) {
        if (!attention.has(operation.status)) continue
        const question = snapshot.questions.find(value => value.operationId === operation.id && value.status === 'open')
        const replyUrl = question ? await automation.replyLink(question) : null
        const body = question?.prompt ?? operation.summary ?? operation.waitingReason ?? operation.problem ?? operation.status
        for (const channelId of operation.rule.notificationConnectionIds) {
          const connection = snapshot.connections.find(value => value.id === channelId && value.enabled)
          if (!connection || connection.kind !== 'notification') continue
          signal.throwIfAborted()
          await enqueue(`${operation.id}:${operation.status}:${operation.attempt}`, {
            channelId, subjectKey: operation.id, title: operation.title, body,
            ...(operation.execution?.link ? { url: operation.execution.link } : {}),
            ...(question ? { problemId: question.id, problemVersion: question.revision } : {}),
            ...(replyUrl ? { replyUrl } : {}), target: `tn://automation/operations/${operation.id}`,
          })
        }
      }
      for (const row of await automation.pendingNotices()) {
        if (row.value === 'delivered') continue
        const notice = noticeSchema.parse(JSON.parse(row.value))
        const title = clampText(notice.title, MAX_NOTIFICATION_TITLE)
        const body = clampText(notice.body, MAX_NOTIFICATION_BODY)
        for (const channelId of notice.connectionIds) {
          const connection = snapshot.connections.find(value => value.id === channelId && value.enabled)
          if (!connection || connection.kind !== 'notification' || connection.provider === 'codenote') continue
          signal.throwIfAborted()
          await enqueue(row.id, { channelId, subjectKey: `${notice.operationId}:${notice.key}`, title,
            body, target: `tn://automation/operations/${notice.operationId}` })
        }
        signal.throwIfAborted()
        await scope.get('trueNorthNotifications')?.upsert({ source: 'automation-notice', dedupeKey: row.id,
          title, body, target: { kind: 'entity', uri: `tn://automation/operations/${notice.operationId}` } })
        signal.throwIfAborted()
        await automation.acknowledgeNotice(row.id)
      }
    }, (error) =>{  scope.logger.error(error) }, config.notificationRetryDelayMs)
    scope.effect(() => {
      const off = automation.onChanged(() => { worker.request() })
      worker.request()
      return async () => { off(); await worker.close() }
    }, 'automation: durably admit external notifications with retry')
  })
}
