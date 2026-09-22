import 'reflect-metadata';
import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '@true-north/plugin-sdk/main';
import type {
  AccountingState,
  ActionStatus,
  AnchorPoint,
  AnchorType,
  BookingKind,
  BookingStatus,
  CompletionEffect,
  EffectSnapshot,
  ExpenseCommandSnapshot,
  ItemKind,
  ItemStatus,
  PaymentStatus,
  ScheduleMode,
  SyncState,
  TodoCommandSnapshot,
  TripStatus,
} from '@true-north/vo';

@Entity('travel_trip')
export class TripRecord extends BaseEntity {
  @Column('varchar', { length: 255 })
  title!: string;

  @Column('varchar', { length: 255, nullable: true })
  destination?: string;

  @Column('varchar', { length: 10 })
  startDate!: string;

  @Column('varchar', { length: 10 })
  endDate!: string;

  @Column('varchar', { length: 64 })
  timeZone!: string;

  @Column('varchar', { length: 8 })
  currency!: string;

  @Column('varchar', { length: 32 })
  status!: TripStatus;

  @Column('text', { nullable: true })
  notes?: string;

  @Column('int', { default: 1 })
  revision!: number;
}

@Entity('travel_itinerary_item')
export class ItineraryItemRecord extends BaseEntity {
  @Index()
  @Column('varchar')
  tripId!: string;

  @Column('varchar', { length: 32 })
  kind!: ItemKind;

  @Column('varchar', { length: 255 })
  title!: string;

  @Column('varchar', { length: 40, nullable: true })
  startAt?: string;

  @Column('varchar', { length: 40, nullable: true })
  endAt?: string;

  @Column('varchar', { length: 255, nullable: true })
  location?: string;

  @Column('text', { nullable: true })
  description?: string;

  @Column('simple-json', { nullable: true })
  links?: string[];

  @Column('int', { default: 0 })
  sequence!: number;

  @Column('varchar', { length: 32 })
  status!: ItemStatus;

  @Column('int', { default: 1 })
  revision!: number;
}

@Entity('travel_booking')
export class BookingRecord extends BaseEntity {
  @Index()
  @Column('varchar')
  tripId!: string;

  @Column('varchar', { nullable: true })
  itineraryItemId?: string;

  @Column('varchar', { length: 32 })
  kind!: BookingKind;

  @Column('varchar', { length: 255 })
  title!: string;

  @Column('varchar', { length: 255, nullable: true })
  provider?: string;

  @Column('varchar', { length: 255, nullable: true })
  confirmationNo?: string;

  @Column('varchar', { length: 40, nullable: true })
  bookingDeadline?: string;

  @Column('varchar', { length: 32 })
  status!: BookingStatus;

  @Column('text', { nullable: true })
  notes?: string;

  @Column('int', { default: 1 })
  revision!: number;
}

@Entity('travel_action')
export class TravelActionRecord extends BaseEntity {
  @Index()
  @Column('varchar')
  tripId!: string;

  @Column('varchar', { nullable: true })
  itineraryItemId?: string;

  @Column('varchar', { nullable: true })
  bookingId?: string;

  @Column('varchar', { length: 255 })
  title!: string;

  @Column('text', { nullable: true })
  description?: string;

  @Column('varchar', { length: 32 })
  status!: ActionStatus;

  @Column('varchar', { length: 40, nullable: true })
  completedAt?: string;

  @Column('varchar', { length: 16 })
  scheduleMode!: ScheduleMode;

  @Column('varchar', { length: 40, nullable: true })
  absoluteDueAt?: string;

  @Column('varchar', { length: 16, nullable: true })
  anchorType?: AnchorType;

  @Column('varchar', { nullable: true })
  anchorId?: string;

  @Column('varchar', { length: 16, nullable: true })
  anchorPoint?: AnchorPoint;

  @Column('int', { nullable: true })
  offsetMinutes?: number;

  @Column('varchar', { length: 40, nullable: true })
  dueAt?: string;

  @Column('varchar', { length: 32 })
  completionEffect!: CompletionEffect;

  @Column('varchar', { length: 64, nullable: true })
  templateKey?: string;

  @Index()
  @Column('varchar', { nullable: true })
  todoUri?: string;

  @Column('varchar', { nullable: true })
  todoRevision?: string;

  @Column('varchar', { nullable: true })
  todoCreateKey?: string;

  @Column('simple-json', { nullable: true })
  todoCreateSnapshot?: TodoCommandSnapshot;

  @Column('simple-json', { nullable: true })
  syncedSnapshot?: TodoCommandSnapshot;

  @Column('varchar', { length: 16 })
  syncState!: SyncState;

  @Column('varchar', { nullable: true })
  lastSyncError?: string;

  @Column('varchar', { nullable: true })
  conflictRevision?: string;

  @Column('simple-json', { nullable: true })
  effectSnapshot?: EffectSnapshot;

  @Column('int', { default: 1 })
  revision!: number;
}

@Entity('travel_cost')
export class TripCostRecord extends BaseEntity {
  @Index()
  @Column('varchar')
  tripId!: string;

  @Column('varchar', { nullable: true })
  itineraryItemId?: string;

  @Column('varchar', { nullable: true })
  bookingId?: string;

  @Column('varchar', { length: 255 })
  title!: string;

  @Column('real')
  amount!: number;

  @Column('varchar', { length: 8 })
  currency!: string;

  @Column('varchar', { length: 40, nullable: true })
  occurredAt?: string;

  @Column('varchar', { length: 16 })
  paymentStatus!: PaymentStatus;

  @Column('varchar', { nullable: true })
  expenseUri?: string;

  @Column('varchar', { nullable: true })
  expenseRevision?: string;

  @Column('varchar', { nullable: true })
  expenseCreateKey?: string;

  @Column('simple-json', { nullable: true })
  expenseCreateSnapshot?: ExpenseCommandSnapshot;

  @Column('varchar', { length: 16 })
  accountingState!: AccountingState;

  @Column('varchar', { nullable: true })
  lastSyncError?: string;

  @Column('int', { default: 1 })
  revision!: number;
}
