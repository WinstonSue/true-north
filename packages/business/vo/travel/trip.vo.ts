import type { BaseEntityVo } from '../common';
import type {
  AccountingState,
  ActionStatus,
  AnchorPoint,
  AnchorType,
  BookingKind,
  BookingStatus,
  CompletionEffect,
  ItemKind,
  ItemStatus,
  PaymentStatus,
  ScheduleMode,
  SyncState,
  TripStatus,
} from './types';

export type TripVo = BaseEntityVo & {
  title: string;
  destination?: string;
  startDate: string;
  endDate: string;
  timeZone: string;
  currency: string;
  status: TripStatus;
  notes?: string;
  revision: number;
};

export type TripSummaryVo = TripVo & {
  bookingBooked: number;
  bookingTotal: number;
  actionDone: number;
  actionTotal: number;
  linkedAmount: number;
};

export type ItineraryItemVo = BaseEntityVo & {
  tripId: string;
  kind: ItemKind;
  title: string;
  startAt?: string;
  endAt?: string;
  location?: string;
  description?: string;
  links: string[];
  sequence: number;
  status: ItemStatus;
  revision: number;
};

export type BookingVo = BaseEntityVo & {
  tripId: string;
  itineraryItemId?: string;
  kind: BookingKind;
  title: string;
  provider?: string;
  confirmationNo?: string;
  bookingDeadline?: string;
  status: BookingStatus;
  notes?: string;
  revision: number;
};

export type EffectSnapshot = {
  actionStatus: ActionStatus;
  completedAt?: string | null;
  item?: { id: string; status: ItemStatus };
  booking?: { id: string; status: BookingStatus };
};

export type TodoCommandSnapshot = {
  name: string;
  description?: string;
  planDate: string;
  planStartTime: string;
  planEndTime: string;
};

export type ExpenseCommandSnapshot = {
  transactionType: 'expense';
  amount: number;
  title: string;
  category: 'travel';
  tags: string[];
  occurredAt: string;
};

export type TravelActionVo = BaseEntityVo & {
  tripId: string;
  itineraryItemId?: string;
  bookingId?: string;
  title: string;
  description?: string;
  status: ActionStatus;
  completedAt?: string;
  scheduleMode: ScheduleMode;
  absoluteDueAt?: string;
  anchorType?: AnchorType;
  anchorId?: string;
  anchorPoint?: AnchorPoint;
  offsetMinutes?: number;
  dueAt?: string;
  completionEffect: CompletionEffect;
  templateKey?: string;
  todoUri?: string;
  todoRevision?: string;
  todoCreateKey?: string;
  todoCreateSnapshot?: TodoCommandSnapshot;
  syncedSnapshot?: TodoCommandSnapshot;
  syncState: SyncState;
  lastSyncError?: string;
  conflictRevision?: string;
  effectSnapshot?: EffectSnapshot;
  revision: number;
};

export type TripCostVo = BaseEntityVo & {
  tripId: string;
  itineraryItemId?: string;
  bookingId?: string;
  title: string;
  amount: number;
  currency: string;
  occurredAt?: string;
  paymentStatus: PaymentStatus;
  expenseUri?: string;
  expenseRevision?: string;
  expenseCreateKey?: string;
  expenseCreateSnapshot?: ExpenseCommandSnapshot;
  accountingState: AccountingState;
  lastSyncError?: string;
  revision: number;
};

export type TripDetailVo = TripVo & {
  items: ItineraryItemVo[];
  bookings: BookingVo[];
  actions: TravelActionVo[];
  costs: TripCostVo[];
};

export type TripDeletePreviewVo = {
  itemCount: number;
  bookingCount: number;
  actionCount: number;
  costCount: number;
  linkedTodoCount: number;
  linkedExpenseCount: number;
};

export type DraftItineraryItemVo = {
  key?: string;
  kind: ItemKind;
  title: string;
  startAt?: string;
  endAt?: string;
  location?: string;
  description?: string;
  links?: string[];
  status?: ItemStatus;
};

export type DraftBookingVo = {
  key?: string;
  itineraryKey?: string;
  kind: BookingKind;
  title: string;
  provider?: string;
  confirmationNo?: string;
  bookingDeadline?: string;
  status?: BookingStatus;
  notes?: string;
};

export type DraftActionVo = {
  key?: string;
  itineraryKey?: string;
  bookingKey?: string;
  title: string;
  description?: string;
  scheduleMode: ScheduleMode;
  absoluteDueAt?: string;
  anchorType?: AnchorType;
  anchorKey?: string;
  anchorPoint?: AnchorPoint;
  offsetMinutes?: number;
  completionEffect?: CompletionEffect;
  templateKey?: string;
};

export type DraftCostVo = {
  itineraryKey?: string;
  bookingKey?: string;
  title: string;
  amount: number;
  currency?: string;
  occurredAt?: string;
  paymentStatus?: PaymentStatus;
};

export type CreateTripDraftVo = {
  title: string;
  destination?: string;
  startDate: string;
  endDate: string;
  timeZone?: string;
  currency?: string;
  status?: TripStatus;
  notes?: string;
  items?: DraftItineraryItemVo[];
  bookings?: DraftBookingVo[];
  actions?: DraftActionVo[];
  costs?: DraftCostVo[];
};

export type UpdateTripVo = Partial<
  Pick<TripVo, 'title' | 'destination' | 'startDate' | 'endDate' | 'timeZone' | 'currency' | 'status' | 'notes'>
>;

export type UpsertItineraryItemVo = {
  kind: ItemKind;
  title: string;
  startAt?: string;
  endAt?: string;
  location?: string;
  description?: string;
  links?: string[];
  status?: ItemStatus;
};

export type UpsertBookingVo = {
  itineraryItemId?: string;
  kind: BookingKind;
  title: string;
  provider?: string;
  confirmationNo?: string;
  bookingDeadline?: string;
  status?: BookingStatus;
  notes?: string;
};

export type UpsertTravelActionVo = {
  itineraryItemId?: string;
  bookingId?: string;
  title: string;
  description?: string;
  scheduleMode: ScheduleMode;
  absoluteDueAt?: string;
  anchorType?: AnchorType;
  anchorId?: string;
  anchorPoint?: AnchorPoint;
  offsetMinutes?: number;
  completionEffect?: CompletionEffect;
  templateKey?: string;
};

export type UpsertTripCostVo = {
  itineraryItemId?: string;
  bookingId?: string;
  title: string;
  amount: number;
  currency?: string;
  occurredAt?: string;
  paymentStatus?: PaymentStatus;
};

export type SyncRecordVo = {
  syncState?: SyncState;
  lastSyncError?: string | null;
  todoUri?: string;
  todoRevision?: string;
  conflictRevision?: string | null;
  syncedSnapshot?: TodoCommandSnapshot;
  accountingState?: AccountingState;
  expenseUri?: string;
  expenseRevision?: string;
};

export type PreparedTodoLinkVo = {
  alreadyLinked: boolean;
  key?: string;
  input?: TodoCommandSnapshot;
  action: TravelActionVo;
};

export type PreparedExpenseLinkVo = {
  alreadyLinked: boolean;
  key?: string;
  input?: ExpenseCommandSnapshot;
  cost: TripCostVo;
};
