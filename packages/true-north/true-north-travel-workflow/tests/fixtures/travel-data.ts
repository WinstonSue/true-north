/** Full itinerary shared by native in-process and hard-exit graph fixtures. */
import type * as T from '@deepseek-ai/dsh-true-north-travel/types'
/** Explicit local itinerary fields; new drafts still require a separate paid confirmation. */
export const travelInput: T.TripInput = {
  title: 'Travel integration',
  legs: [{ key: 'out', origin: 'Shanghai', destination: 'Hangzhou', mode: 'train',
    departAt: '2026-11-20T08:00', arriveAt: '2026-11-20T10:00' }],
  activities: [{ key: 'lake', kind: 'attraction', title: 'Lake', startAt: '2026-11-20T11:00' }],
  purchases: [{ key: 'ticket', kind: 'ticket', title: 'Paid entry', amount: 28, currency: 'CNY',
    paymentStatus: 'paid', occurredAt: '2026-11-20T07:00' }],
  actions: [{ title: 'Visit lake', activityKey: 'lake', scheduleMode: 'absolute',
    absoluteDueAt: '2026-11-20T11:00', completionEffect: 'complete_activity' }],
}
