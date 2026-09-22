export const TRIP_STATUSES = ['planning', 'upcoming', 'in_progress', 'completed', 'cancelled'] as const;
export type TripStatus = (typeof TRIP_STATUSES)[number];

export const ITEM_KINDS = ['transport', 'stay', 'attraction', 'meal', 'activity', 'free'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export const ITEM_STATUSES = ['planned', 'done', 'skipped', 'cancelled'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export const BOOKING_KINDS = ['flight', 'train', 'hotel', 'ticket', 'car', 'other'] as const;
export type BookingKind = (typeof BOOKING_KINDS)[number];

export const BOOKING_STATUSES = ['needed', 'booking', 'booked', 'cancelled'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const ACTION_STATUSES = ['pending', 'done', 'skipped'] as const;
export type ActionStatus = (typeof ACTION_STATUSES)[number];

export const SCHEDULE_MODES = ['absolute', 'relative'] as const;
export type ScheduleMode = (typeof SCHEDULE_MODES)[number];

export const ANCHOR_TYPES = ['trip', 'itinerary'] as const;
export type AnchorType = (typeof ANCHOR_TYPES)[number];

export const ANCHOR_POINTS = ['start', 'end'] as const;
export type AnchorPoint = (typeof ANCHOR_POINTS)[number];

export const COMPLETION_EFFECTS = ['action_only', 'complete_itinerary', 'mark_booking_booked'] as const;
export type CompletionEffect = (typeof COMPLETION_EFFECTS)[number];

export const SYNC_STATES = ['local', 'syncing', 'synced', 'conflict', 'error', 'detached'] as const;
export type SyncState = (typeof SYNC_STATES)[number];

export const PAYMENT_STATUSES = ['estimated', 'paid', 'refunded'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const ACCOUNTING_STATES = ['unlinked', 'syncing', 'linked', 'conflict', 'error'] as const;
export type AccountingState = (typeof ACCOUNTING_STATES)[number];

export const TRAVEL_CURRENCY = 'CNY';
export const DEFAULT_TRIP_TIME_ZONE = 'Asia/Shanghai';
