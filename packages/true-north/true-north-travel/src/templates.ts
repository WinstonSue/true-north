/** Purchase preparation actions with stable per-kind template identities. */
import type { AnchorPoint, CompletionEffect, PurchaseKind, ScheduleMode } from './types.ts'
/** Stable preparation recipe whose title and completion effect become user-owned travel data. */
export type ActionTemplate = {
  key: string
  title: string
  scheduleMode: ScheduleMode
  anchorPoint?: AnchorPoint
  offsetMinutes?: number
  completionEffect: CompletionEffect
}
/** Purchase-kind preparation recipes; existing template identities suppress duplicates. */
export const PURCHASE_ACTION_TEMPLATES: Record<PurchaseKind, ActionTemplate[]> = {
  flight: [
    {
      key: 'buy',
      title: '购买机票',
      scheduleMode: 'relative',
      anchorPoint: 'start',
      offsetMinutes: -24 * 60,
      completionEffect: 'mark_purchase_secured',
    },
    {
      key: 'checkin',
      title: '值机',
      scheduleMode: 'relative',
      anchorPoint: 'start',
      offsetMinutes: -24 * 60,
      completionEffect: 'action_only',
    },
    { key: 'leave', title: '前往出发地', scheduleMode: 'relative', anchorPoint: 'start', offsetMinutes: -120, completionEffect: 'action_only' },
  ],
  train: [
    {
      key: 'buy',
      title: '购买火车票',
      scheduleMode: 'relative',
      anchorPoint: 'start',
      offsetMinutes: -24 * 60,
      completionEffect: 'mark_purchase_secured',
    },
    { key: 'station', title: '前往车站', scheduleMode: 'relative', anchorPoint: 'start', offsetMinutes: -45, completionEffect: 'action_only' },
  ],
  hotel: [
    {
      key: 'confirm',
      title: '确认住宿订单',
      scheduleMode: 'relative',
      anchorPoint: 'start',
      offsetMinutes: -24 * 60,
      completionEffect: 'action_only',
    },
    {
      key: 'checkin',
      title: '入住',
      scheduleMode: 'relative',
      anchorPoint: 'start',
      offsetMinutes: 0,
      completionEffect: 'complete_activity',
    },
    { key: 'checkout', title: '退房', scheduleMode: 'relative', anchorPoint: 'end', offsetMinutes: 0, completionEffect: 'action_only' },
  ],
  ticket: [
    {
      key: 'buy',
      title: '购买门票',
      scheduleMode: 'relative',
      anchorPoint: 'start',
      offsetMinutes: -24 * 60,
      completionEffect: 'mark_purchase_secured',
    },
    {
      key: 'prepare',
      title: '准备入园证件',
      scheduleMode: 'relative',
      anchorPoint: 'start',
      offsetMinutes: -60,
      completionEffect: 'action_only',
    },
  ],
  car: [
    {
      key: 'confirm',
      title: '确认租车',
      scheduleMode: 'relative',
      anchorPoint: 'start',
      offsetMinutes: -24 * 60,
      completionEffect: 'mark_purchase_secured',
    },
  ],
  other: [],
}
/**
 * Qualify a preparation template within its purchase category.
 * @param kind - Purchase category.
 * @param key - Stable recipe identity.
 * @returns the per-category template identity.
 */
export function templateKeyFor(kind: PurchaseKind, key: string): string {
  return `${kind}.${key}`
}
