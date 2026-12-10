/** Committed Workflow attention states recover inbox delivery without a second domain history. */
import type { NotificationInput, NotificationUpsertResult } from '@deepseek-ai/dsh-true-north-notifications/types'
import type { WorkflowTransaction } from './store.ts'

/** One source-owned delivery identity and whether its underlying work still needs review. */
export interface WorkflowNotificationState {
  key: string
  pending: boolean
  input: NotificationInput
}

const MAX_NOTIFICATION_TITLE = 240
const MAX_NOTIFICATION_BODY = 16_384
function clampText(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max)
}

/**
 * Derive inbox state from one committed read of retained Workflow records.
 * @param tx - Read transaction owned by the Workflow runtime.
 * @returns stable workspace and conflict identities, including settled records for read acknowledgement.
 */
export async function workflowNotificationStates(tx: WorkflowTransaction): Promise<WorkflowNotificationState[]> {
  const plans = new Map((await tx.all('plan')).map(plan => [plan.id, plan]))
  const definitions = new Map((await tx.all('definition')).map(definition => [definition.id, definition]))
  const title = (planId: Parameters<typeof plans.get>[0]): string => {
    const plan = plans.get(planId)
    if (!plan) return planId
    return plan.origin.kind === 'composition'
      ? plan.origin.input.title
      : definitions.get(plan.origin.definitionId)?.title ?? plan.id
  }
  const states: WorkflowNotificationState[] = []
  for (const workspace of await tx.all('workspace')) {
    const key = `workspace:${workspace.id}`
    states.push({
      key,
      pending: workspace.status === 'pending' || workspace.status === 'open' || workspace.status === 'confirming',
      input: {
        source: 'workflow', dedupeKey: key, title: clampText(title(workspace.planId), MAX_NOTIFICATION_TITLE), body: clampText(workspace.nodeKey, MAX_NOTIFICATION_BODY),
        target: { kind: 'entity', uri: `tn://workflow/workspaces/${encodeURIComponent(workspace.id)}` },
      },
    })
  }
  for (const ticket of await tx.all('ticket')) {
    const key = `ticket:${ticket.id}`
    states.push({
      key, pending: ticket.status === 'open',
      input: {
        source: 'workflow', dedupeKey: key, title: clampText(title(ticket.planId), MAX_NOTIFICATION_TITLE), body: clampText(ticket.nodeKey, MAX_NOTIFICATION_BODY),
        target: { kind: 'entity', uri: `tn://workflow/tickets/${encodeURIComponent(ticket.id)}` },
      },
    })
  }
  return states
}

/** Workflow reads its own records; the shared inbox owns read and mute state. */
export interface WorkflowNotificationPorts {
  states: () => Promise<WorkflowNotificationState[]>
  upsert: (input: NotificationInput) => Promise<NotificationUpsertResult>
  markRead: (source: string, key: string) => Promise<number>
  report: (error: unknown) => void
}

/** One lifecycle-owned worker serializes source reconciliation and retries failed inbox operations. */
export class WorkflowNotificationDelivery {
  private requested = false
  private stopping = false
  private running: Promise<void> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private reported = false

  constructor(private readonly ports: WorkflowNotificationPorts, private readonly retryDelayMs: number) {}

  /** Reconcile startup or committed source changes; simultaneous changes coalesce into a trailing read. */
  notify(): void {
    if (this.stopping) return
    this.requested = true
    if (!this.running && !this.timer) this.start()
  }

  /** Stop admission and retry timers, then drain the admitted read and inbox operation. */
  async close(): Promise<void> {
    this.stopping = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    await this.running
  }

  private start(): void {
    this.running = this.reconcile().then(
      () => { this.reported = false },
      (error: unknown) => {
        this.requested = true
        if (!this.reported) this.ports.report(error)
        this.reported = true
      },
    ).finally(() => {
      this.running = null
      if (this.stopping || !this.requested) return
      this.timer = setTimeout(() => {
        this.timer = null
        this.start()
      }, this.reported ? this.retryDelayMs : 0)
    })
  }

  private async reconcile(): Promise<void> {
    while (!this.isStopping() && this.requested) {
      this.requested = false
      const states = await this.ports.states()
      for (const state of states) {
        if (this.isStopping()) return
        if (state.pending) await this.ports.upsert(state.input)
        else await this.ports.markRead('workflow', state.key)
      }
    }
  }

  private isStopping(): boolean {
    return this.stopping
  }
}
