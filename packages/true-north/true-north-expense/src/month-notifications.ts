/** Monthly inbox statements use Shanghai month selection without introducing Workflow events. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { NotificationInput, NotificationPanelId, NotificationUpsertResult } from '@deepseek-ai/dsh-true-north-notifications/types'
import { statementMonthOf } from './calendar.ts'
import { currencyDigits } from './money.ts'
import type { CurrencyTotal } from './types.ts'

/** Source-owned monthly aggregation and durable generic inbox acceptance. */
export interface MonthNotificationPorts {
  now: () => Date
  totals: (month: string) => Promise<CurrencyTotal[]>
  upsert: (input: NotificationInput) => Promise<NotificationUpsertResult>
  report: (error: unknown) => void
}

/**
 * Format the original currency-separated monthly statement without exchange conversion.
 * @param month - Selected YYYY-MM statement month.
 * @param totals - Exact income and expense totals grouped by currency, including unconfirmed currency.
 * @returns source-scoped presentation that opens only the existing Expense panel.
 */
export function monthNotification(month: string, totals: readonly CurrencyTotal[]): NotificationInput {
  const money = (amount: number, currency: string | null) => amount.toFixed(currencyDigits(currency))
  return { source: 'expense', dedupeKey: `month:${month}`, title: `${month.slice(0, 4)}年${Number(month.slice(5))}月账单`,
    body: totals.length ? totals.map(group => `${group.currency ?? '币种待确认'} · 收入 ${money(group.income, group.currency)} · 支出 ${money(group.expense, group.currency)}`).join('\n') : '收入 0.00 · 支出 0.00',
    target: { kind: 'panel', panelId: brandString<NotificationPanelId>('true-north-expense') } }
}

/** Startup, hourly month admission and debounced ledger changes share one ordered delivery worker. */
export class MonthNotificationDelivery {
  private readonly hourly: ReturnType<typeof setInterval>
  private timer: ReturnType<typeof setTimeout> | null = null
  private running: Promise<void> | null = null
  private pending: NotificationInput | null = null
  private requested = false
  private stopping = false
  private selectedMonth = ''
  private reported = false

  constructor(
    private readonly ports: MonthNotificationPorts, intervalMs: number,
    private readonly debounceMs: number, private readonly retryMs: number,
  ) {
    this.tick()
    this.hourly = setInterval(() => { this.tick() }, intervalMs)
  }

  /** Refresh only the currently selected month after committed ledger or currency changes. */
  notify(): void {
    this.requested = true
    if (this.stopping || this.running) return
    if (this.timer && !this.pending) clearTimeout(this.timer)
    if (!this.timer || !this.pending) this.schedule(this.pending ? this.retryMs : this.debounceMs)
  }

  /** Stop observations before calling this method; it drains any admitted query and send. */
  async close(): Promise<void> {
    this.stopping = true
    clearInterval(this.hourly)
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    await this.running
  }

  private tick(): void {
    const month = statementMonthOf(this.ports.now())
    if (month !== this.selectedMonth) { this.selectedMonth = month; this.notify() }
  }

  private schedule(ms: number): void {
    this.timer = setTimeout(() => {
      this.timer = null
      this.running = this.deliver().then(() => { this.reported = false }, (error: unknown) => {
        if (!this.reported) this.ports.report(error)
        this.reported = true
        this.requested = true
      }).finally(() => {
        this.running = null
        if (!this.stopping && this.requested) this.schedule(this.reported ? this.retryMs : this.debounceMs)
      })
    }, ms)
  }

  private async deliver(): Promise<void> {
    this.requested = false
    const retrying = this.pending !== null
    if (!this.pending) {
      const month = statementMonthOf(this.ports.now())
      this.pending = monthNotification(month, await this.ports.totals(month))
    }
    if (this.stopping) return
    await this.ports.upsert(this.pending)
    this.pending = null
    if (retrying) this.requested = true
  }
}
