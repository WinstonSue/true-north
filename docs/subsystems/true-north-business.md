# Business suggestions

English | [中文](true-north-business.zh.md)

Session-backed suggestion types and domain registration. The [package reference](../../packages/true-north/true-north-business/README.md) owns persistence and human confirmation; registered domains own actual business writes.

Declarations retain their original JSDoc; [`verify-type-equiv`](../development.md#documenting-types-verbatim-ts-type-equiv) checks them against source.

- [Types](#types)
- [Cordis API](#cordis-surface)

<a id="types"></a>
## Types

### `BusinessKindId`

```ts type-equiv
/** One registered suggestion kind, such as inventory.create-item. */
type BusinessKindId = Branded<'TrueNorthBusinessKindId'>
```

### `BusinessProposalId`

```ts type-equiv
/** Suggestion identity within its owning Session. */
type BusinessProposalId = Branded<'TrueNorthBusinessProposalId'>
```

### `BusinessCommandId`

```ts type-equiv
/** Identity persisted before a confirmed domain command starts. */
type BusinessCommandId = Branded<'TrueNorthBusinessCommandId'>
```

### `BusinessFields`

```ts type-equiv
/** Domain-owned, lossless JSON form fields. */
type BusinessFields = Record<string, JsonValue>
```

### `BusinessReceipt`

```ts type-equiv
/** Domain receipt returned only after its transaction commits. */
type BusinessReceipt = {
  resource: { uri: string; revision: string }
  output: BusinessFields
} & ({ status: 'applied' } | { status: 'noop' })
```

### `BusinessFailure`

```ts type-equiv
/** Domain decisions which guarantee that no business changes committed. */
type BusinessFailure =
  | { status: 'conflict'; expectedRevision: string; actualRevision: string }
  | { status: 'rejected'; code: string }
  | { status: 'notFound' }
```

### `BusinessCommandResult`

```ts type-equiv
/** Command result shared by confirmation and Workflow adapters. */
type BusinessCommandResult = BusinessReceipt | BusinessFailure
```

### `BusinessProposalRef`

```ts type-equiv
/** Exact version of one suggestion shown to the user. */
interface BusinessProposalRef { id: BusinessProposalId; revision: number }
```

### `BusinessProposalFields`

```ts type-equiv
/** Immutable identity and editable values carried by each complete snapshot. */
interface BusinessProposalFields extends BusinessProposalRef {
  kind: BusinessKindId
  title: string
  turn: number
  input: BusinessFields
}
```

### `BusinessProposal`

```ts type-equiv
/** Every event contains the complete latest suggestion state. */
type BusinessProposal = BusinessProposalFields & (
  | { phase: 'draft'; failure?: BusinessFailure | undefined }
  | {
    phase: 'committing'
    commandId: BusinessCommandId
    /** Exact prior committing revision explicitly re-reviewed without creating another command. */
    pendingReview?: { fromRevision: number } | undefined
  }
  | { phase: 'applied'; commandId: BusinessCommandId; receipt: BusinessReceipt }
  | { phase: 'dismissed' }
)
```

### `BusinessView`

```ts type-equiv
/** Client view; an invalid durable record disables subsequent mutations. */
interface BusinessView {
  proposals: Record<string, BusinessProposal>
  failure: 'invalid-record' | null
}
```

### `BusinessActionResult`

```ts type-equiv
/** Outcome of a user form action, separate from transport failures. */
type BusinessActionResult =
  | { status: 'updated' | 'conflict' | 'unconfirmed'; proposal: BusinessProposal }
  | { status: 'unavailable'; reason: 'missing' | 'kind-unavailable' | 'closed' | 'read-only' | 'access-denied' }
```

### `BusinessProposalChange`

```ts type-equiv
/** Versioned business snapshot carried by the native Session log. */
interface BusinessProposalChange {
  kind: 'business/proposal'
  version: 1
  proposal: BusinessProposal
}
```

### `BusinessKind`

```ts type-equiv
/** Domain validation and execution; unregistration waits for admitted confirmations. */
interface BusinessKind<Input> {
  id: BusinessKindId
  schema: ZodType<Input>
  /**
   * Execute a persisted, explicitly confirmed command.
   * @param input - Validated and frozen-by-log user input.
   * @param commandId - Stable retry identity; the domain must commit it with its business mutation.
   * @returns a committed receipt or a no-write business decision.
   */
  execute(input: Input, commandId: BusinessCommandId): Promise<BusinessCommandResult>
  /**
   * Validate a user-reviewed continuation of an existing command without applying business changes.
   * @param originalInput - The command's latest approved input before this review.
   * @param replacementInput - Normalized replacement fields explicitly reviewed by the user.
   * @param commandId - Existing command identity whose committed effects must remain owned by that command.
   * @returns validation completion without a business write.
   * @throws business/invalid-input when replacement fields cannot safely continue this command.
   */
  reviewPending?(originalInput: Input, replacementInput: Input, commandId: BusinessCommandId): Promise<void>
}
```

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxtruenorthbusiness--truenorthbusiness"></a>

### `ctx.trueNorthBusiness` — `TrueNorthBusiness`

Keep suggestions durable while domain services own every actual business write.

```ts cordis-catalog
/**
 * Register one domain's schema and transactional executor.
 * @param kind - Current domain owner; input must normalize to a JSON object.
 * @returns asynchronous disposer that blocks new submissions and drains admitted confirmations.
 */
registerKind<Input>(kind: BusinessKind<Input>): () => Promise<void>

/**
 * Create a reviewable suggestion from a direct, logged root-Agent tool call.
 * @param kind - Registered domain suggestion kind.
 * @param title - User-language label for the suggestion.
 * @param input - Domain fields; proposing never invokes its business executor.
 * @param execution - Native tool execution which owns the durable call id.
 * @returns the suggestion after its Session durability checkpoint succeeds.
 */
async propose( kind: BusinessKindId, title: string, input: BusinessFields, execution: ToolRunContext, ): Promise<BusinessProposal>

/**
 * Create one independently reviewable item within an actual native tool call.
 * @param kind - Registered domain suggestion kind.
 * @param title - User-language label for this item.
 * @param input - Domain fields; proposing never invokes its business executor.
 * @param execution - Unmodified native execution owning the logged call.
 * @param itemKey - Stable, nonempty consumer key distinguishing siblings in that call.
 * @returns the independently checkpointed suggestion; unchanged call/key retries retain its identity.
 */
async proposeItem( kind: BusinessKindId, title: string, input: BusinessFields, execution: ToolRunContext, itemKey: string, ): Promise<BusinessProposal>

/**
 * Read the owning Session's prepared business projection.
 * @param session - Live Session with completed projection recovery.
 * @returns suggestions and their current durable decisions.
 */
view(session: Session): BusinessView

/**
 * Persist user edits without applying a business change.
 * @param agent - Native lookup of the displayed Session's live root.
 * @param ref - Exact suggestion revision the form edited.
 * @param input - User-edited domain fields.
 * @returns the saved draft, a stale-version conflict or availability decision.
 */
@Remote saveDraft(agent: Agent, ref: BusinessProposalRef, input: BusinessFields): Promise<BusinessActionResult>

/**
 * Persist confirmation before executing its domain command; retry an interrupted attempt with its original identity.
 * @param agent - Native lookup of the displayed Session's live root.
 * @param ref - Exact draft revision; an already-authorized committing attempt can be resumed.
 * @param input - Confirmed fields; a committing attempt refuses changed fields.
 * @returns the settled suggestion, no-write conflict or an unconfirmed attempt safe to retry unchanged.
 */
@Remote confirm(agent: Agent, ref: BusinessProposalRef, input: BusinessFields): Promise<BusinessActionResult>

/**
 * Persist an explicitly reviewed continuation without executing or replacing its command.
 * @param agent - Native lookup of the displayed Session's live root.
 * @param ref - Exact committing revision reviewed by the user.
 * @param input - Replacement fields accepted only by the owning kind's read-only validator.
 * @returns the checkpointed committing proposal, a revision conflict or an availability decision.
 */
@Remote reviewPending(agent: Agent, ref: BusinessProposalRef, input: BusinessFields): Promise<BusinessActionResult>

/**
 * Dismiss only an uncommitted draft; an uncertain command must be reconciled first.
 * @param agent - Native lookup of the displayed Session's live root.
 * @param ref - Exact displayed suggestion revision.
 * @returns the dismissal or a conflict retaining the current suggestion.
 */
@Remote dismiss(agent: Agent, ref: BusinessProposalRef): Promise<BusinessActionResult>
```

Types: [Agent](core.md) · [Session](session.md) · [ToolRunContext](tools.md)

Source: [`packages/true-north/true-north-business/src/index.ts`](../../packages/true-north/true-north-business/src/index.ts)
<!-- END GENERATED cordis-surface -->
