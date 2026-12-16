/** One native Session workbench preserves independent edits, selection, adoption and follow-up. */
import { useEffect, useState } from 'react'
import { AccentSurface, Button, Checkbox, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  BusinessActionResult,
  BusinessFields,
  BusinessProposal,
  BusinessProposalRef,
} from '@deepseek-ai/dsh-true-north-business/types'
import { DecompositionFields, exceedsParent, reviewedParent, suggestionParent } from './SuggestionEditor.tsx'
import type { GrowthLocaleKey } from './locales.ts'
import css from './Growth.module.css'

/** Session-bound group navigation never confirms a suggestion. */
export interface OpenDecomposition {
  openGroup: (batchId: string) => void
}
/** Each native confirmation keeps its own optimistic version and exact command identity. */
export interface DecompositionActions {
  save: (ref: BusinessProposalRef, input: BusinessFields) => Promise<RemoteResult<BusinessActionResult>>
  confirm: (ref: BusinessProposalRef, input: BusinessFields) => Promise<RemoteResult<BusinessActionResult>>
  dismiss: (ref: BusinessProposalRef) => Promise<RemoteResult<BusinessActionResult>>
  prefill: (text: string) => boolean
  openEntity: (uri: string) => Promise<boolean>
  openSuggestion: (id: BusinessProposal['id']) => void
}
type Locale = PropsLocale<'trueNorthGrowth'>
type Pending = { ref: BusinessProposalRef; input: BusinessFields }

/**
 * Decode a local workbench address without interpreting its opaque native call identity.
 * @param address - Sidebar resource address.
 * @returns exact batch id or null for another resource.
 */
export function decompositionId(address: string): string | null {
  const match = /^dsh-resource:\/\/growth-decomposition\/([^/?#]+)$/u.exec(address)
  if (!match?.[1]) return null
  try {
    return decodeURIComponent(match[1]) || null
  } catch (_error) {
    return null
  }
}

/**
 * Offer a group entry beneath the original model turn while retaining independent Business cards.
 * @param props - Native turn, Session proposal projection and group navigation.
 * @returns one workbench entry per actual decomposition tool call.
 */
export function DecompositionEntries({
  turn,
  useProjection,
  openGroup,
  t,
}: PropsRuntime<'conversation.chat.turnTail'> & Locale & InjectFace<OpenDecomposition>) {
  const view = useProjection('trueNorthBusiness')
  if (!view || view.failure) return null
  const groups = new Map<string, number>()
  for (const proposal of Object.values(view.proposals))
    if (
      proposal.kind === 'growth.decompose-item' &&
      proposal.turn === turn.turn &&
      typeof proposal.input.batchId === 'string'
    )
      groups.set(proposal.input.batchId, (groups.get(proposal.input.batchId) ?? 0) + 1)
  return (
    <div className={css.reviewOpen}>
      {[...groups].map(([batchId, count]) => (
        <Button
          key={batchId}
          onClick={() => {
            openGroup(batchId)
          }}
        >
          {t('openDecomposition', { count })}
        </Button>
      ))}
    </div>
  )
}

/**
 * Resolve a review group solely from the same recovered native Session projection as individual cards.
 * @param props - Sidebar address, proposal projection and Session-bound user actions.
 * @returns a recoverable multi-item workbench or localized unavailable state.
 */
export function DecompositionWorkspace(
  props: PropsRuntime<'sidebar.right.pane.tab'> & Locale & InjectFace<DecompositionActions>,
) {
  const tab = props.useTabInfo(),
    view = props.useProjection('trueNorthBusiness'),
    batchId = decompositionId(tab.tab.navigation.address)
  const proposals = view
    ? Object.values(view.proposals).filter(
      proposal => proposal.kind === 'growth.decompose-item' && proposal.input.batchId === batchId,
    )
    : []
  const data = props.useResource<'true-north-growth'>('dsh-resource://true-north-growth/snapshot').value
  if (view?.failure)
    return (
      <p className={css.notice} role="alert">
        {props.t('invalidHistory')}
      </p>
    )
  const [first, ...remaining] = proposals
  if (!batchId || !first)
    return (
      <p className={css.help} role="status">
        {props.t(view ? 'missing' : 'loading')}
      </p>
    )
  return <DecompositionReview key={batchId} {...props} proposals={[first, ...remaining]} data={data} />
}

/**
 * Keep unsaved per-item fields and unknown confirmations independent during selected-item adoption.
 * @param props - Current recovered group, committed parent records and explicit user actions.
 * @returns editable item forms, individual and selected actions, and selected-only follow-up drafting.
 */
export function DecompositionReview({
  proposals,
  data,
  save,
  confirm,
  dismiss,
  prefill,
  openEntity,
  openSuggestion,
  t,
}: Locale &
  DecompositionActions & {
    proposals: [BusinessProposal, ...BusinessProposal[]]
    data: import('@deepseek-ai/dsh-true-north-growth/types').GrowthSnapshot | undefined
  }) {
  const [drafts, setDrafts] = useState<Record<string, Pending>>({}),
    [uncertain, setUncertain] = useState<Record<string, Pending>>({})
  const [selected, setSelected] = useState<string[]>(() =>
    proposals
      .filter(proposal => proposal.phase === 'draft' && !exceedsParent(proposal.input))
      .map(proposal => proposal.id),
  )
  const [busy, setBusy] = useState(false),
    [errors, setErrors] = useState<Record<string, GrowthLocaleKey>>({}),
    [notice, setNotice] = useState<GrowthLocaleKey>()
  useEffect(() => {
    const reviewed = new Set<string>(
      proposals
        .filter((proposal) => {
          const pending = uncertain[proposal.id]
          return (
            proposal.phase === 'committing' &&
            proposal.pendingReview &&
            pending &&
            proposal.revision > pending.ref.revision
          )
        })
        .map(proposal => proposal.id),
    )
    if (!reviewed.size) return
    setUncertain(values => Object.fromEntries(Object.entries(values).filter(([id]) => !reviewed.has(id))))
    setDrafts(values => Object.fromEntries(Object.entries(values).filter(([id]) => !reviewed.has(id))))
    setErrors(values => Object.fromEntries(Object.entries(values).filter(([id]) => !reviewed.has(id))))
  }, [proposals, uncertain])
  const [first] = proposals,
    parent = suggestionParent(first.input),
    summary = typeof first.input.analysisSummary === 'string' ? first.input.analysisSummary : ''
  const inputFor = (proposal: BusinessProposal) =>
    uncertain[proposal.id]?.input ?? drafts[proposal.id]?.input ?? proposal.input
  const currentParent = (input: BusinessFields) => {
    const parent = suggestionParent(input)
    return parent
      ? (parent.kind === 'goal' ? data?.goals : data?.tasks)?.find(row => row.id === parent.id)
      : undefined
  }
  const staleParent = (input: BusinessFields) => {
    const current = currentParent(input)
    return data !== undefined && (!current || current.revision !== suggestionParent(input)?.revision)
  }
  const refFor = (proposal: BusinessProposal) =>
    uncertain[proposal.id]?.ref ?? drafts[proposal.id]?.ref ?? { id: proposal.id, revision: proposal.revision }
  const change = (proposal: BusinessProposal, input: BusinessFields) => {
    setDrafts(values => ({
      ...values,
      [proposal.id]: { ref: drafts[proposal.id]?.ref ?? { id: proposal.id, revision: proposal.revision }, input },
    }))
  }
  const clear = (setter: typeof setDrafts, id: string) => {
    setter(values => Object.fromEntries(Object.entries(values).filter(([key]) => key !== id)))
  }
  const send = async (proposal: BusinessProposal, verb: 'confirm' | 'save' | 'dismiss'): Promise<void> => {
    const input = inputFor(proposal),
      ref = refFor(proposal)
    if (verb === 'confirm') setUncertain(values => ({ ...values, [proposal.id]: { ref, input } }))
    try {
      const result = await (verb === 'confirm'
        ? confirm(ref, input)
        : verb === 'save'
          ? save(ref, input)
          : dismiss(ref))
      if (!result.ok) {
        setErrors(values => ({
          ...values,
          [proposal.id]: result.error.code === 'business/invalid-input' ? 'invalidInput' : 'saveFailed',
        }))
        if (result.error.code === 'business/invalid-input' || result.error.code === 'business/history-invalid')
          clear(setUncertain, proposal.id)
        return
      }
      if (result.value.status === 'unconfirmed') {
        setErrors(values => ({ ...values, [proposal.id]: 'saveFailed' }))
        return
      }
      clear(setUncertain, proposal.id)
      if (result.value.status === 'unavailable') {
        setErrors(values => ({ ...values, [proposal.id]: 'missing' }))
        return
      }
      if (result.value.status === 'conflict') {
        setErrors(values => ({ ...values, [proposal.id]: 'conflict' }))
        return
      }
      clear(setDrafts, proposal.id)
      const next = result.value.proposal
      const failure = next.phase === 'draft' ? next.failure : undefined
      if (failure)
        setErrors(values => ({
          ...values,
          [proposal.id]:
            failure.status === 'conflict' ? 'staleParent' : failure.status === 'notFound' ? 'missing' : 'invalidInput',
        }))
      else {
        setErrors(values => Object.fromEntries(Object.entries(values).filter(([key]) => key !== proposal.id)))
        if (next.phase === 'applied' || next.phase === 'dismissed')
          setSelected(values => values.filter(id => id !== proposal.id))
      }
    } catch (_error) {
      setErrors(values => ({ ...values, [proposal.id]: 'saveFailed' }))
    }
  }
  const perform = async (items: BusinessProposal[], verb: 'confirm' | 'save' | 'dismiss') => {
    if (busy) return
    setBusy(true)
    try {
      for (const proposal of items) await send(proposal, verb)
    } finally {
      setBusy(false)
    }
  }
  const adoptable = (proposal: BusinessProposal) => {
    const draft = drafts[proposal.id]
    return (
      uncertain[proposal.id] !== undefined ||
      proposal.phase === 'committing' ||
      (proposal.phase === 'draft' &&
        !exceedsParent(inputFor(proposal)) &&
        !staleParent(inputFor(proposal)) &&
        (!draft || draft.ref.revision === proposal.revision))
    )
  }
  const selectable = proposals.filter(proposal => proposal.phase === 'draft')
  const selectedItems = proposals.filter(
    proposal => selected.includes(proposal.id) && proposal.phase !== 'applied' && proposal.phase !== 'dismissed',
  )
  return (
    <AccentSurface accent="pine" className={css.review} aria-label={t('decomposition')}>
      <h2>{t('decomposition')}</h2>
      {parent && (
        <button
          type="button"
          className={css.titleButton}
          onClick={() => {
            void openEntity(
              `tn://growth/${parent.kind === 'goal' ? 'goals' : 'tasks'}/${encodeURIComponent(parent.id)}`,
            ).then(
              (opened) => {
                if (!opened) setNotice('missing')
              },
              () => {
                setNotice('loadFailed')
              },
            )
          }}
        >
          {parent.name}
        </button>
      )}
      {summary && (
        <div>
          <h3>{t('analysis')}</h3>
          <p className={css.help}>{summary}</p>
        </div>
      )}
      <div className={css.actions}>
        <Checkbox
          label={t('selectAll')}
          checked={
            selectedItems.length > 0 &&
            selectedItems.length === selectable.length
          }
          disabled={busy || selectable.length === 0}
          onChange={(checked) => {
            setSelected(checked ? selectable.map(proposal => proposal.id) : [])
          }}
        />
        <Button
          variant="primary"
          className={css.adoptSelected}
          disabled={busy || !selectedItems.some(adoptable)}
          onClick={() => {
            void perform(selectedItems.filter(adoptable), 'confirm')
          }}
        >
          {t('adoptSelected')}
        </Button>
        <Button
          variant="outline"
          disabled={busy || !selectedItems.length}
          onClick={() => {
            const items = selectedItems
              .map((proposal) => {
                const input = inputFor(proposal)
                return `${typeof input.kind === 'string' ? t(input.kind as 'goal' | 'task' | 'todo' | 'habit') : ''}: ${typeof input.title === 'string' ? input.title : proposal.title}\n${typeof input.reason === 'string' ? input.reason : ''}`
              })
              .join('\n\n')
            if (!prefill(t('followupPrompt', { parent: parent?.name ?? '', items }))) setNotice('followupBlocked')
          }}
        >
          {t('followup')}
        </Button>
      </div>
      {notice && (
        <p role="alert" className={css.notice}>
          {t(notice)}
        </p>
      )}
      {proposals.map((proposal) => {
        const input = inputFor(proposal),
          pending = proposal.phase === 'committing' || uncertain[proposal.id] !== undefined,
          editable = proposal.phase === 'draft' && !pending && !busy
        const draft = drafts[proposal.id],
          error = errors[proposal.id],
          current = currentParent(input),
          stale = staleParent(input),
          draftStale = draft && draft.ref.revision !== proposal.revision
        return (
          <article className={css.reviewItem} key={proposal.id} data-growth-suggestion={proposal.id}>
            <div className={css.actions}>
              <Checkbox
                label={t('selectRecord', { name: typeof input.title === 'string' ? input.title : proposal.title })}
                checked={selected.includes(proposal.id)}
                disabled={busy || proposal.phase === 'applied' || proposal.phase === 'dismissed'}
                onChange={(checked) => {
                  setSelected(checked ? [...selected, proposal.id] : selected.filter(id => id !== proposal.id))
                }}
              />
              <Tag className={proposal.phase === 'draft' ? css.pending : undefined}>{t(proposal.phase === 'applied' ? 'accepted' : proposal.phase)}</Tag>
            </div>
            {proposal.phase === 'applied' || proposal.phase === 'dismissed' ? (
              <h3>{typeof input.title === 'string' ? input.title : proposal.title}</h3>
            ) : (
              <DecompositionFields
                input={input}
                disabled={!editable}
                t={t}
                onChange={(input) => {
                  change(proposal, input)
                }}
              />
            )}
            {stale && proposal.phase === 'draft' && (
              <div className={css.form}>
                <p className={css.notice} role="alert">
                  {t('staleParent')}
                </p>
                {current && (
                  <>
                    <p className={css.help}>
                      {current.name} · {t('importance')} {current.importance} · {t('difficulty')} {current.difficulty}
                    </p>
                    <Button
                      disabled={!editable}
                      onClick={() => {
                        change(proposal, reviewedParent(input, current))
                      }}
                    >
                      {t('reviewLatest')}
                    </Button>
                  </>
                )}
              </div>
            )}
            {draftStale && !pending && (
              <div className={css.actions}>
                <p className={css.notice} role="alert">
                  {t('conflict')}
                </p>
                <Button
                  disabled={busy}
                  onClick={() => {
                    clear(setDrafts, proposal.id)
                  }}
                >
                  {t('reviewLatest')}
                </Button>
              </div>
            )}
            {error && (
              <p className={css.notice} role="alert">
                {t(error)}
              </p>
            )}
            <div className={css.actions}>
              {proposal.phase !== 'applied' && proposal.phase !== 'dismissed' && (
                <Button
                  variant="primary"
                  disabled={busy || !adoptable(proposal)}
                  onClick={() => {
                    void perform([proposal], 'confirm')
                  }}
                >
                  {t(pending ? 'retry' : 'adopt')}
                </Button>
              )}
              {input.kind === 'todo' && proposal.phase !== 'applied' && proposal.phase !== 'dismissed' && (
                <Button
                  disabled={busy || (Boolean(drafts[proposal.id]) && !pending)}
                  onClick={() => {
                    openSuggestion(proposal.id)
                  }}
                >
                  {t('reviewTodoWorkflow')}
                </Button>
              )}
              {editable && (
                <>
                  <Button
                    variant="outline"
                    disabled={Boolean(draftStale)}
                    onClick={() => {
                      void perform([proposal], 'save')
                    }}
                  >
                    {t('save')}
                  </Button>
                  <Button
                    tone="danger"
                    onClick={() => {
                      void perform([proposal], 'dismiss')
                    }}
                  >
                    {t('dismiss')}
                  </Button>
                </>
              )}
              {proposal.phase === 'applied' && (
                <Button
                  variant="soft"
                  onClick={() => {
                    void openEntity(proposal.receipt.resource.uri).then(
                      (opened) => {
                        if (!opened) setNotice('missing')
                      },
                      () => {
                        setNotice('loadFailed')
                      },
                    )
                  }}
                >
                  {t('openDetails', { name: proposal.title })}
                </Button>
              )}
            </div>
          </article>
        )
      })}
    </AccentSurface>
  )
}
