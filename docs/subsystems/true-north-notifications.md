# Business notifications

English | [中文](true-north-notifications.zh.md)

The shared inbox retains source-scoped delivery, read and mute state independently of domain lifetime. The [service reference](../../packages/true-north/true-north-notifications/README.md) owns configuration; the [Client reference](../../packages/true-north/true-north-notifications-ui/README.md) owns user actions.

Declarations retain their original JSDoc and are checked against source.

- [Types](#types)
- [Cordis API](#cordis-surface)

<a id="types"></a>
## Types

### `NotificationId`

```ts type-equiv
/** Stable identity derived from a source and its deduplication key. */
type NotificationId = Branded<'TrueNorthNotificationId'>
```

### `NotificationCommandId`

```ts type-equiv
/** Retry identity for one unchanged, explicitly requested inbox operation. */
type NotificationCommandId = Branded<'TrueNorthNotificationCommandId'>
```

### `NotificationPanelId`

```ts type-equiv
/** Native main-panel registration identity, verified again by the Client. */
type NotificationPanelId = Branded<'TrueNorthNotificationPanelId'>
```

### `NotificationTarget`

```ts type-equiv
/** Opening a notification changes the view without executing a business command. */
type NotificationTarget = { kind: 'entity'; uri: string } | { kind: 'panel'; panelId: NotificationPanelId }
```

### `NotificationInput`

```ts type-equiv
/** Sources own their key namespace and the current presentation of a durable notification. */
interface NotificationInput {
  source: string
  dedupeKey: string
  muteKey?: string
  title: string
  body: string
  target: NotificationTarget | null
}
```

### `NotificationRecord`

```ts type-equiv
/** Read state and original creation time survive subsequent source updates. */
interface NotificationRecord extends NotificationInput {
  muteKey: string
  id: NotificationId
  createdAt: string
  updatedAt: string
  readAt: string | null
}
```

### `InboxSnapshot`

```ts type-equiv
/** A bounded inbox page and the unread count across all retained notifications. */
interface InboxSnapshot {
  items: NotificationRecord[]
  unreadCount: number
  offset: number
  pageSize: number
  total: number
  hasMore: boolean
}
```

### `NotificationUpsertResult`

```ts type-equiv
/** Muted keys count as accepted delivery and cannot be resurrected by their source. */
interface NotificationUpsertResult { status: 'stored' | 'muted'; id: NotificationId }
```

### `NotificationReceipt`

```ts type-equiv
/** A mutation receipt is stable across unknown transport outcomes and service restarts. */
interface NotificationReceipt { status: 'applied' | 'notFound'; affected: number }
```

### `NotificationCommand`

```ts type-equiv
/** A bulk read selects its rows once in the first successful receipt transaction. */
type NotificationCommand =
  | { kind: 'markRead'; id: NotificationId }
  | { kind: 'markAllRead' }
  | { kind: 'ignore'; id: NotificationId }
  | { kind: 'mute'; source: string; muteKey: string }
```

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxtruenorthnotifications--truenorthnotifications"></a>

### `ctx.trueNorthNotifications` — `TrueNorthNotifications`

A source may disappear without deleting notifications, acknowledgements or mute preferences.

```ts cordis-catalog
/** Register the organizer's read-only feed.
 * @param read - Resolve one current calendar.
 * @returns Registration disposer.
 */
registerCalendar(read:()=>Promise<string>):()=>void

/** Manage LAN access from desktop Settings.
 * @param action - Requested settings operation.
 * @returns Public pairing and preference state.
 */
@Remote async phoneSettings(action:string):Promise<N.PhoneStatus>

/**
 * Store the current source presentation while preserving original creation and read state.
 * @param growthKind - Domain classification of an organizer reminder.
 * @param input - Complete source-owned presentation and stable deduplication key.
 * @returns durable acceptance, including suppressed delivery for a muted key.
 */
upsert(input: N.NotificationInput, growthKind?:'todo'|'habit'|'task'): Promise<N.NotificationUpsertResult>

/**
 * Acknowledge an existing notification after its owning source settles the underlying work.
 * @param source - Owning source namespace.
 * @param dedupeKey - Original delivery identity within that source.
 * @returns the number of newly read rows; an absent delivery creates neither a row nor a retry receipt.
 */
markSourceRead(source: string, dedupeKey: string): Promise<number>

/**
 * Read the bounded unread-first inbox without changing user state.
 * @returns current rows and the total unread count.
 */
@Remote snapshot(): Promise<N.InboxSnapshot>

/**
 * Read one historical page.
 * @param offset - Nonnegative row offset in unread-first order.
 * @returns bounded rows with current total and continuation availability.
 */
@Remote page(offset: number): Promise<N.InboxSnapshot>

/**
 * Follow committed inbox state.
 * @param signal - Caller cancellation.
 * @returns initial state and later committed snapshots.
 */
@Remote({ mode: 'stream' }) async *watch(signal: AbortSignal): AsyncIterable<N.InboxSnapshot>

/**
 * Mark one reviewed notification read.
 * @param id - Notification selected by the user.
 * @param commandId - Exact retry identity.
 * @returns durable mutation receipt.
 */
@Remote markRead(id: N.NotificationId, commandId: N.NotificationCommandId): Promise<N.NotificationReceipt>

/**
 * Mark every currently unread notification read in one transaction.
 * @param commandId - Exact retry identity; replay never reads notifications arriving after the original commit.
 * @returns durable mutation receipt.
 */
@Remote markAllRead(commandId: N.NotificationCommandId): Promise<N.NotificationReceipt>

/**
 * Read and permanently suppress this source key.
 * @param id - Selected notification.
 * @param commandId - Exact retry identity.
 * @returns durable mutation receipt.
 */
@Remote ignore(id: N.NotificationId, commandId: N.NotificationCommandId): Promise<N.NotificationReceipt>

/**
 * Suppress a source key even before its first delivery.
 * @param source - Source namespace.
 * @param muteKey - Source-owned suppression group.
 * @param commandId - Exact retry identity.
 * @returns durable mutation receipt.
 */
@Remote mute(source: string, muteKey: string, commandId: N.NotificationCommandId): Promise<N.NotificationReceipt>
```

Source: [`packages/true-north/true-north-notifications/src/index.ts`](../../packages/true-north/true-north-notifications/src/index.ts)
<!-- END GENERATED cordis-surface -->
