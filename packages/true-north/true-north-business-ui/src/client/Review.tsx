/** Projection-backed transcript cards and explicit user confirmation. */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AccentSurface,
  Button,
  IconChevronRightOutlineRegular,
  InlineNotice,
  Tag,
  type TagTone,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { HostObservable, InjectFace, PropsLocale, PropsRenderSlots, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { BusinessActionResult, BusinessFields, BusinessKindId, BusinessProposal, BusinessProposalId, BusinessProposalRef } from '@deepseek-ai/dsh-true-north-business/types'
import type { TrueNorthNavigation, TrueNorthNavigationResult } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import type {} from './definition.ts'
import { proposalId } from './address.ts'
import type { BusinessLocaleKey } from './locales.ts'
import { canQuickConfirm } from './risk.ts'
import css from './Review.module.css'

/** Session-bound navigation and optional inline quick actions for low-risk suggestions. */
export interface OpenSuggestion {
  open: (id: BusinessProposalId) => void
  quickConfirm?:
    | ((
      ref: BusinessProposalRef,
      input: BusinessFields,
      kind: BusinessKindId,
      owner: AbortSignal,
    ) => Promise<RemoteResult<BusinessActionResult>>)
    | undefined
  quickDismiss?: ((ref: BusinessProposalRef) => Promise<RemoteResult<BusinessActionResult>>) | undefined
}

/** Native same-Turn suggestion identities and Session-bound navigation. */
export interface SuggestionCardsActions extends OpenSuggestion {
  keyedHooks: { suggestions: (turn: string) => ObservableSnapshot<readonly { id: BusinessProposalId }[]> }
}

/** Native user actions and current editor availability, injected by the plugin owner. */
export interface ReviewActions {
  workbenchAccent: TrueNorthNavigation['workbenchAccent']
  save: (ref: BusinessProposalRef, input: BusinessFields) => Promise<RemoteResult<BusinessActionResult>>
  confirm: (ref: BusinessProposalRef, input: BusinessFields, kind: BusinessKindId,
    owner: AbortSignal, dockedTab?: ReviewTabId) => Promise<RemoteResult<BusinessActionResult>>
  dismiss: (ref: BusinessProposalRef) => Promise<RemoteResult<BusinessActionResult>>
  /** @param uri - Exact applied receipt address. @returns The result of opening the committed record. */
  openRecord: (uri: string) => Promise<TrueNorthNavigationResult>
  reviewPending?: (ref: BusinessProposalRef, input: BusinessFields) => Promise<RemoteResult<BusinessActionResult>>
  hooks: { editors: HostObservable<readonly { options: { key?: string } }[]> }
}

/** Fields supplied to an independently owned domain editor. */
export interface SuggestionEditorOwner {
  proposal: BusinessProposal
  input: BusinessFields
  disabled: boolean
  onChange: (input: BusinessFields) => void
  /**
   * Explicitly review a kind-supported continuation; the shared owner retains uncertain retries.
   * @param input - Complete proposed continuation, with already committed domain fields unchanged.
   * @returns completion of shared feedback; observe the new proposal revision to identify successful review.
   */
  reviewPending?: (input: BusinessFields) => Promise<void>
}

/**
 * Render one stable transcript entry using the Session's current proposal view.
 * @param props - Native node location, projection hook, localized copy and opener.
 * @returns a keyboard-accessible suggestion card or an invalid-history notice.
 */
export function SuggestionCard({ node, useProjection, open, quickConfirm, quickDismiss, t }: PropsRuntime<'conversation.chat.node', 'business-proposal'> & InjectFace<OpenSuggestion> & PropsLocale<'trueNorthBusiness'>) {
  const view = useProjection('trueNorthBusiness')
  const proposal = view && Object.hasOwn(view.proposals, node.data.id) ? view.proposals[node.data.id] : undefined
  if (view?.failure) return <p role="alert" className={css.notice}>{t('invalid')}</p>
  if (!proposal) return null
  return <ProposalCard proposal={proposal} open={open} quickConfirm={quickConfirm} quickDismiss={quickDismiss} t={t} />
}

/**
 * Keep every suggestion visible after its Turn without expanding the tool process.
 * @param props - Native same-Turn identities, Session projection and navigation.
 * @returns independent suggestion cards in invocation order.
 */
export function SuggestionCards({ turn, useSuggestions, useProjection, open, quickConfirm, quickDismiss, t }: PropsRuntime<'conversation.chat.turnTail'> & InjectFace<SuggestionCardsActions> & PropsLocale<'trueNorthBusiness'>) {
  const ids = useSuggestions(String(turn.turn))
  const view = useProjection('trueNorthBusiness')
  if (view?.failure) return <p role="alert" className={css.notice}>{t('invalid')}</p>
  if (!ids || !view) return null
  return <div className={css.cards}>{ids.map(({ id }) => {
    const proposal = Object.hasOwn(view.proposals, id) ? view.proposals[id] : undefined
    return proposal
      ? <ProposalCard key={id} proposal={proposal} open={open} quickConfirm={quickConfirm} quickDismiss={quickDismiss} t={t} />
      : null
  })}</div>
}

function proposalPhaseTone(phase: BusinessProposal['phase']): TagTone {
  switch (phase) {
    case 'applied':
      return 'success'
    case 'committing':
      return 'warning'
    case 'dismissed':
      return 'neutral'
    default:
      return 'info'
  }
}

/**
 * Compact Chat card linking to sidebar review, with inline confirm/dismiss for low-risk drafts.
 * @param props - Current proposal, navigation and optional inline quick-action callbacks.
 * @returns a keyboard-accessible suggestion card.
 */
export function ProposalCard({ proposal, open, quickConfirm, quickDismiss, t }: { proposal: BusinessProposal } & OpenSuggestion & PropsLocale<'trueNorthBusiness'>) {
  const quickOwner = useRef<AbortController | null>(null)
  const attachQuickOwner = useCallback((element: HTMLElement | null) => {
    if (element === null) quickOwner.current?.abort()
    else if (quickOwner.current === null || quickOwner.current.signal.aborted)
      quickOwner.current = new AbortController()
  }, [])
  const [busy, setBusy] = useState(false)
  const admitted = useRef(false)
  const showQuick = canQuickConfirm(proposal) && quickConfirm !== undefined && quickDismiss !== undefined

  const runQuick = async (verb: 'confirm' | 'dismiss'): Promise<void> => {
    const owner = quickOwner.current
    if (admitted.current || !owner || owner.signal.aborted || !quickConfirm || !quickDismiss) return
    const isAborted = (): boolean => owner.signal.aborted
    admitted.current = true
    setBusy(true)
    const ref: BusinessProposalRef = { id: proposal.id, revision: proposal.revision }
    try {
      const result = verb === 'confirm'
        ? await quickConfirm(ref, proposal.input, proposal.kind, owner.signal)
        : await quickDismiss(ref)
      if (!isAborted() && (!result.ok || result.value.status !== 'updated')) open(proposal.id)
    } catch (_error) {
      if (!isAborted()) open(proposal.id)
    } finally {
      admitted.current = false
      if (!isAborted()) setBusy(false)
    }
  }

  return (
    <div ref={attachQuickOwner} className={css.card}>
      <button
        type="button"
        className={css.cardMain}
        data-business-proposal={proposal.id}
        aria-label={`${t('review')}: ${proposal.title}`}
        onClick={() => { open(proposal.id) }}
      >
        <span className={css.cardText}>
          <strong>{proposal.title}</strong>
          <Tag tone={proposalPhaseTone(proposal.phase)}>{t(proposal.phase)}</Tag>
        </span>
        <span className={css.cardAction}>
          <span>{t('review')}</span>
          <IconChevronRightOutlineRegular size={14} />
        </span>
      </button>
      {showQuick && (
        <div className={css.cardQuickActions}>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            aria-label={`${t('dismiss')}: ${proposal.title}`}
            onClick={() => { void runQuick('dismiss') }}
          >
            {t('dismiss')}
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={busy}
            aria-label={`${t('quickConfirm')}: ${proposal.title}`}
            onClick={() => { void runQuick('confirm') }}
          >
            {t('quickConfirm')}
          </Button>
        </div>
      )}
    </div>
  )
}

type ReviewTabId = ReturnType<PropsRuntime<'sidebar.right.pane.tab'>['useTabInfo']>['tab']['id']

type ReviewProps = PropsRuntime<'sidebar.right.pane.tab'> & PropsLocale<'trueNorthBusiness'>
  & PropsRenderSlots<'business.suggestion.editor'> & InjectFace<ReviewActions>

/**
 * Resolve the opened suggestion from the same native Session projection as its Chat card.
 * @param props - Tab identity, projection reader, domain editor and user actions.
 * @returns the current suggestion review or a localized unavailable state.
 */
export function SuggestionPreview(props: ReviewProps) {
  const tab = props.useTabInfo()
  const view = props.useProjection('trueNorthBusiness')
  const id = proposalId(tab.tab.navigation.address)
  const proposal = id && view && Object.hasOwn(view.proposals, id) ? view.proposals[id] : undefined
  if (view?.failure) return <div className={css.review} role="alert">{props.t('invalid')}</div>
  if (!proposal) return <div className={css.review} role="status">{props.t(view ? 'missing' : 'loading')}</div>
  const dockedTab = tab.panel.isFloating ? undefined : tab.tab.id
  return <div className={css.reviewScroll}>
    <SuggestionReview key={proposal.id} {...props} proposal={proposal}
      confirm={(ref, input, kind, owner) => props.confirm(ref, input, kind, owner, dockedTab)} />
  </div>
}

/**
 * Preserve unsaved fields across remote revisions and freeze an unconfirmed submission for safe retry.
 * @param props - Current proposal, explicit domain editor and native user-action callbacks.
 * @returns the review form and durable result.
 */
export function SuggestionReview({ proposal, workbenchAccent, renderSlot, useEditors, save, confirm, dismiss, openRecord, reviewPending, t }: Pick<ReviewProps, 'workbenchAccent' | 'renderSlot' | 'useEditors' | 'save' | 'confirm' | 'dismiss' | 'openRecord' | 'reviewPending' | 't'> & { proposal: BusinessProposal }) {
  const confirmationOwner = useRef<AbortController | null>(null)
  const attachConfirmationOwner = useCallback((element: HTMLElement | null) => {
    if (element === null) confirmationOwner.current?.abort()
    else if (confirmationOwner.current === null || confirmationOwner.current.signal.aborted)
      confirmationOwner.current = new AbortController()
  }, [])
  const [draft, setDraft] = useState<{ ref: BusinessProposalRef; input: BusinessFields }>()
  const [uncertain, setUncertain] = useState<{ ref: BusinessProposalRef; input: BusinessFields }>()
  const [reviewSubmission, setReviewSubmission] = useState<{
    ref: BusinessProposalRef
    input: BusinessFields
    acknowledgedRevision?: number
  }>()
  const [needsReview, setNeedsReview] = useState(false)
  const [busy, setBusy] = useState(false)
  const admitted = useRef(false)
  const reviewLocked = useRef(false)
  const continuationRequired = useRef(false)
  const [error, setError] = useState<BusinessLocaleKey>()
  const hasEditor = useEditors(entries => entries.some(entry => entry.options.key === proposal.kind))
  useEffect(() => {
    if (reviewSubmission?.acknowledgedRevision !== undefined && proposal.revision >= reviewSubmission.acknowledgedRevision) {
      reviewLocked.current = false
      continuationRequired.current = false
      setReviewSubmission(undefined)
    }
  }, [proposal.revision, reviewSubmission])
  const input = reviewSubmission?.input ?? uncertain?.input ?? draft?.input ?? proposal.input
  const ref = uncertain?.ref ?? draft?.ref ?? { id: proposal.id, revision: proposal.revision }
  const stale = draft !== undefined && draft.ref.revision !== proposal.revision
  const pending = uncertain !== undefined || proposal.phase === 'committing'
  const editable = proposal.phase === 'draft' && !pending && !busy
  const sendReview = async (submitted: { ref: BusinessProposalRef; input: BusinessFields }, retry = false): Promise<void> => {
    if (admitted.current || !reviewPending || (!retry && reviewLocked.current)) return
    admitted.current = true
    reviewLocked.current = true
    continuationRequired.current = true
    setBusy(true); setError(undefined); setNeedsReview(true); setReviewSubmission(submitted)
    try {
      const result = await reviewPending(submitted.ref, submitted.input)
      if (!result.ok) {
        setError(result.error.code === 'business/invalid-input' ? 'invalidFields' : result.error.code === 'business/history-invalid' ? 'invalid' : 'failed')
        if (result.error.code === 'business/invalid-input') {
          reviewLocked.current = false
          setReviewSubmission(undefined)
        }
        return
      }
      switch (result.value.status) {
        case 'unavailable':
          reviewLocked.current = false; setError('unavailable'); setReviewSubmission(undefined); break
        case 'conflict':
          reviewLocked.current = false; setError('conflict'); setReviewSubmission(undefined); break
        case 'unconfirmed': setError('unknown'); break
        case 'updated':
          setDraft(undefined); setUncertain(undefined); setNeedsReview(false)
          setReviewSubmission({ ...submitted, acknowledgedRevision: result.value.proposal.revision })
          break
      }
    } catch (_error) {
      setError('failed')
    } finally { admitted.current = false; setBusy(false) }
  }
  const send = async (verb: 'save' | 'confirm' | 'dismiss'): Promise<void> => {
    const owner = confirmationOwner.current
    if (admitted.current || continuationRequired.current || reviewSubmission || needsReview || !owner || owner.signal.aborted) return
    admitted.current = true
    setBusy(true); setError(undefined)
    const submitted = { ref, input }
    try {
      const result = await (verb === 'save' ? save(ref, input) : verb === 'confirm'
        ? confirm(ref, input, proposal.kind, owner.signal) : dismiss(ref))
      if (!result.ok) {
        setError(result.error.code === 'business/invalid-input' ? 'invalidFields' : result.error.code === 'business/history-invalid' ? 'invalid' : 'failed')
        if (verb === 'confirm' && result.error.code !== 'business/invalid-input' && result.error.code !== 'business/history-invalid') setUncertain(submitted)
        return
      }
      switch (result.value.status) {
        case 'unavailable': setError('unavailable'); break
        case 'conflict': setError('conflict'); break
        case 'unconfirmed': setUncertain(submitted); setError('unknown'); break
        case 'updated': setDraft(undefined); setUncertain(undefined); break
      }
    } catch (_error) {
      setError('failed')
      if (verb === 'confirm') setUncertain(submitted)
    } finally { admitted.current = false; setBusy(false) }
  }
  const accent = workbenchAccent(proposal.kind.replace(/\..*$/, ''))
  const failure = proposal.phase === 'draft' ? proposal.failure : undefined
  return (
    <AccentSurface accent={accent} ref={attachConfirmationOwner} className={css.review} data-business-review={proposal.id} aria-label={t('review')}>
      <header className={css.reviewHeader}>
        <h2>{proposal.title}</h2>
        <p className={css.phaseRow}><Tag className={proposal.phase === 'draft' ? css.pending : undefined} tone={proposalPhaseTone(proposal.phase)}>{t(proposal.phase)}</Tag></p>
      </header>
      {proposal.phase === 'draft' && <p className={css.muted}>{t('help')}</p>}
      {renderSlot('business.suggestion.editor', { proposal, input, disabled: !editable,
        onChange: (fields) => { setDraft({ ref, input: fields }); setError(undefined) },
        ...(proposal.phase === 'committing' && reviewPending && !busy && !reviewSubmission
          ? { reviewPending: (fields: BusinessFields) => sendReview({
            ref: { id: proposal.id, revision: proposal.revision }, input: structuredClone(fields),
          }) } : {}),
      }, { entryKey: proposal.kind, fallback: <InlineNotice tone="warning">{t('noEditor')}</InlineNotice> })}
      {failure && (
        <InlineNotice tone="danger">
          {t(failure.status === 'conflict' ? 'stockConflict' : failure.status === 'notFound' ? 'notFound' : 'rejected')}
        </InlineNotice>
      )}
      {(stale || error) && (
        <InlineNotice
          tone="danger"
          action={!pending && (stale || error === 'conflict') ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => { setDraft(undefined); setError(undefined) }}
            >
              {t('reload')}
            </Button>
          ) : undefined}
        >
          {stale ? t('conflict') : error && t(error)}
        </InlineNotice>
      )}
      {reviewSubmission && (
        <InlineNotice tone="info" role="status">
          {t(reviewSubmission.acknowledgedRevision === undefined ? 'reviewPendingUnknown' : 'reviewPendingWaiting')}
        </InlineNotice>
      )}
      {needsReview && !reviewSubmission && (
        <InlineNotice tone="info" role="status">
          {t('reviewPendingHelp')}
        </InlineNotice>
      )}
      {pending && !needsReview && !reviewSubmission && (
        <InlineNotice tone="warning" role="status">
          {t('unknown')}
        </InlineNotice>
      )}
      {proposal.phase === 'applied' && (
        <div className={css.receipt}>
          <InlineNotice
            tone="success"
            role="status"
            action={(
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setError(undefined)
                  void openRecord(proposal.receipt.resource.uri).then(({ status }) => {
                    if (status === 'notFound') setError('recordMissing')
                    else if (status === 'unavailable' || status === 'invalid') setError('recordUnavailable')
                  }, () => { setError('recordUnavailable') })
                }}
              >
                {t('openRecord')}
              </Button>
            )}
          >
            {t('applied')}
          </InlineNotice>
        </div>
      )}
      {(proposal.phase === 'draft' || proposal.phase === 'committing') && (
        <footer className={css.actions}>
          {reviewSubmission ? (
            <Button
              variant="primary"
              disabled={busy || !hasEditor || reviewSubmission.acknowledgedRevision !== undefined}
              onClick={() => { void sendReview(reviewSubmission, true) }}
            >
              {t('reviewPendingRetry')}
            </Button>
          ) : needsReview ? null : pending ? (
            <Button variant="primary" disabled={busy || !hasEditor} onClick={() => { void send('confirm') }}>
              {t('retry')}
            </Button>
          ) : (
            <>
              <Button variant="outline" tone="danger" disabled={busy || stale} onClick={() => { void send('dismiss') }}>
                {t('dismiss')}
              </Button>
              <Button variant="outline" disabled={busy || stale || !hasEditor} onClick={() => { void send('save') }}>
                {t('save')}
              </Button>
              <Button variant="primary" disabled={busy || stale || !hasEditor} onClick={() => { void send('confirm') }}>
                {t('confirm')}
              </Button>
            </>
          )}
        </footer>
      )}
    </AccentSurface>
  )
}
