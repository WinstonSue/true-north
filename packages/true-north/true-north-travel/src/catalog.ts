/** Travel status, scheduling and currency vocabulary. */
/** Closed travel vocabulary retained by persisted records and native forms. */
export const TRIP_STATUSES = ['planning', 'upcoming', 'in_progress', 'completed', 'cancelled'] as const
/** Closed travel vocabulary retained by persisted records and native forms. */
export const LEG_MODES = ['flight', 'train', 'car', 'ferry', 'walk', 'other'] as const
/** Closed travel vocabulary retained by persisted records and native forms. */
export const LEG_STATUSES = ['planned', 'done', 'cancelled'] as const
/** Closed travel vocabulary retained by persisted records and native forms. */
export const ACTIVITY_KINDS = ['stay', 'attraction', 'meal', 'activity', 'free'] as const
/** Closed travel vocabulary retained by persisted records and native forms. */
export const ACTIVITY_STATUSES = ['planned', 'done', 'skipped', 'cancelled'] as const
/** Closed travel vocabulary retained by persisted records and native forms. */
export const PURCHASE_KINDS = ['flight', 'train', 'hotel', 'ticket', 'car', 'other'] as const
/** Closed travel vocabulary retained by persisted records and native forms. */
export const PROCUREMENT_STATUSES = ['planned', 'ordering', 'secured', 'cancelled'] as const
/** Closed travel vocabulary retained by persisted records and native forms. */
export const PAYMENT_STATUSES = ['estimated', 'paid', 'refunded'] as const
/** Closed travel vocabulary retained by persisted records and native forms. */
export const ACCOUNTING_STATES = ['unlinked', 'syncing', 'linked', 'conflict', 'error'] as const
/** Closed travel vocabulary retained by persisted records and native forms. */
export const ACTION_STATUSES = ['pending', 'done', 'skipped'] as const
/** Closed travel vocabulary retained by persisted records and native forms. */
export const SCHEDULE_MODES = ['absolute', 'relative'] as const
/** Closed travel vocabulary retained by persisted records and native forms. */
export const ANCHOR_TYPES = ['trip', 'leg', 'activity', 'purchase'] as const
/** Closed travel vocabulary retained by persisted records and native forms. */
export const ANCHOR_POINTS = ['start', 'end'] as const
/** Closed travel vocabulary retained by persisted records and native forms. */
export const COMPLETION_EFFECTS = ['action_only', 'complete_activity', 'complete_leg', 'mark_purchase_secured'] as const
/** Closed travel vocabulary retained by persisted records and native forms. */
export const SYNC_STATES = ['local', 'syncing', 'synced', 'conflict', 'error', 'detached'] as const
/** Closed travel vocabulary retained by persisted records and native forms. */
export const TRAVEL_CURRENCY = 'CNY'
