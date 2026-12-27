/** Mobile Conversation Detail screen: streaming chat, reasoning/tool fold, business proposal review, model/preset & file uploads. */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { AgentPresetRow } from '@deepseek-ai/dsh-agent-preset-registry/types'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ModelCatalog, PromptContentPart } from '@deepseek-ai/dsh-api-session-controller/types'
import type { ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { BusinessFields, BusinessProposal } from '@deepseek-ai/dsh-true-north-business/types'
import {
  canQuickConfirm,
  en as businessEn,
  zh as businessZh,
} from '@deepseek-ai/dsh-true-north-client-core/business'
import {
  foldConversationTimeline,
  type TimelineAssistantItem,
  type TimelineProposalItem,
} from '@deepseek-ai/dsh-true-north-client-core/conversation'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import {
  useDomainTranslator,
  useMobileApp,
  useMobileRuntime,
  useObservable,
} from '../../runtime/app-controller.tsx'
import { useMobileNavigation } from '../../router/navigation.tsx'
import {
  Badge,
  BottomSheet,
  Button,
  ErrorBanner,
  SkeletonList,
  TopBar,
} from '../../ui/Components.tsx'
import {
  IconChevronDown,
  IconClose,
  IconImage,
  IconPaperclip,
  IconSend,
  IconStop,
} from '../../ui/Icons.tsx'
import { MobileMarkdown } from '../../ui/MobileMarkdown.tsx'

interface StagedAttachment {
  readonly kind: 'image' | 'file'
  readonly receiptId: Extract<PromptContentPart, { type: 'file' }>['receiptId']
  readonly name: string
}

function isImageMediaType(value: string): value is ImageMediaType {
  return value === 'image/png' || value === 'image/jpeg' || value === 'image/webp' || value === 'image/gif'
}

function isBusinessView(value: unknown): value is { proposals: Record<string, BusinessProposal>; failure: string | null } {
  return typeof value === 'object' && value !== null && 'proposals' in value
}

function proposalAccent(kind: string): 'pine' | 'gold' | 'violet' | 'blue' | 'teal' | 'slate' | 'indigo' {
  if (kind.startsWith('growth') || kind.startsWith('todo') || kind.startsWith('task') || kind.startsWith('habit') || kind.startsWith('goal')) return 'pine'
  if (kind.startsWith('expense') || kind.startsWith('budget')) return 'gold'
  if (kind.startsWith('inventory')) return 'violet'
  if (kind.startsWith('library')) return 'blue'
  if (kind.startsWith('travel')) return 'teal'
  if (kind.startsWith('account')) return 'slate'
  if (kind.startsWith('workflow') || kind.startsWith('automation')) return 'indigo'
  return 'blue'
}

function AssistantMessageCard({ item }: { readonly item: TimelineAssistantItem }) {
  const { t } = useMobileApp()
  const [showReasoning, setShowReasoning] = useState(false)
  const [showTools, setShowTools] = useState(false)

  return (
    <div className="tnm-bubble-assistant tnm-stack">
      {item.reasoning ? (
        <div>
          <button
            type="button"
            className="tnm-collapse-trigger"
            aria-expanded={showReasoning}
            onClick={() => { setShowReasoning(prev => !prev) }}
          >
            <span>{item.streaming ? t('chatThinking') : t('chatThoughtProcess')}</span>
            <span className="tnm-collapse-chevron" data-open={showReasoning ? 'true' : undefined}>
              <IconChevronDown size={15} />
            </span>
          </button>
          {showReasoning ? (
            <div className="tnm-collapse-body tnm-subtitle" style={{ whiteSpace: 'pre-wrap' }}>
              {item.reasoning}
            </div>
          ) : null}
        </div>
      ) : null}

      {item.text ? <MobileMarkdown content={item.text} /> : null}

      {item.toolCalls.length > 0 ? (
        <div>
          <button
            type="button"
            className="tnm-collapse-trigger"
            aria-expanded={showTools}
            onClick={() => { setShowTools(prev => !prev) }}
          >
            <span className="tnm-tabular">
              {t('chatToolCalls')} ({String(item.toolCalls.length)})
            </span>
            <span className="tnm-collapse-chevron" data-open={showTools ? 'true' : undefined}>
              <IconChevronDown size={15} />
            </span>
          </button>
          {showTools ? (
            <div className="tnm-stack" style={{ marginTop: 6 }}>
              {item.toolCalls.map(call => (
                <div key={call.id} className="tnm-collapse-body tnm-stack" style={{ marginTop: 0 }}>
                  <div className="tnm-row-between">
                    <span className="tnm-mono">{call.name}</span>
                    <Badge
                      tone={call.status === 'completed' ? 'success' : call.status === 'error' ? 'danger' : 'warning'}
                    >
                      {call.status === 'completed'
                        ? t('chatToolDone')
                        : call.status === 'error'
                          ? t('chatToolError')
                          : t('chatToolRunning')}
                    </Badge>
                  </div>
                  {call.outputText ? (
                    <div className="tnm-meta" style={{ maxHeight: 120, overflow: 'auto', whiteSpace: 'pre-wrap' }}>
                      {call.outputText.slice(0, 400)}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {item.streaming ? <span className="tnm-meta">{t('chatThinking')}…</span> : null}
      {item.interrupted ? <Badge tone="warning">{t('chatInterrupted')}</Badge> : null}
    </div>
  )
}

function ProposalCard({
  item,
  sessionId,
  onOpenReview,
}: {
  readonly item: TimelineProposalItem
  readonly sessionId: SessionId
  readonly onOpenReview: (proposal: BusinessProposal) => void
}) {
  const { t, pushToast } = useMobileApp()
  const tb = useDomainTranslator(businessEn, businessZh)
  const runtime = useMobileRuntime()
  const { openEntityUri } = useMobileNavigation()
  const [busy, setBusy] = useState(false)
  const proposal = item.proposal

  const tone = proposal.phase === 'applied'
    ? 'success'
    : proposal.phase === 'dismissed'
      ? 'neutral'
      : proposal.phase === 'committing'
        ? 'warning'
        : 'accent'

  const phaseLabel = proposal.phase === 'applied'
    ? tb('applied')
    : proposal.phase === 'dismissed'
      ? tb('dismissed')
      : proposal.phase === 'committing'
        ? tb('committing')
        : tb('draft')

  const handleQuickConfirm = async (): Promise<void> => {
    if (!runtime || busy) return
    setBusy(true)
    try {
      const result = await runtime.ctx.remote.trueNorthBusiness.confirm(
        sessionId,
        { id: proposal.id, revision: proposal.revision },
        proposal.input,
      )
      if (!result.ok) throw new Error(result.error.message)
      if (result.value.status === 'updated' && result.value.proposal.phase === 'applied') {
        pushToast(t('chatQuickConfirmSuccess'), 'success')
      } else {
        onOpenReview(proposal)
      }
    } catch (error) {
      pushToast(error instanceof Error ? error.message : tb('failed'), 'danger')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="tnm-proposal-card tnm-stack" data-dsw-accent={proposalAccent(proposal.kind)}>
      <div className="tnm-row-between">
        <span className="tnm-title-md">{proposal.title}</span>
        <Badge tone={tone}>{phaseLabel}</Badge>
      </div>
      <div className="tnm-meta">{proposal.kind}</div>
      <div className="tnm-row-wrap">
        {canQuickConfirm(proposal) ? (
          <Button size="sm" variant="primary" disabled={busy} onClick={() => { void handleQuickConfirm() }}>
            {tb('quickConfirm')}
          </Button>
        ) : null}
        {proposal.phase === 'applied' ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              if (!openEntityUri(proposal.receipt.resource.uri)) {
                pushToast(tb('recordUnavailable'), 'danger')
              }
            }}
          >
            {tb('openRecord')}
          </Button>
        ) : null}
        <Button size="sm" variant="secondary" onClick={() => { onOpenReview(proposal) }}>
          {t('chatReviewSuggestion')}
        </Button>
      </div>
    </div>
  )
}

export function ChatDetailPage({ sessionId }: { readonly sessionId: SessionId }) {
  const { t, pushToast } = useMobileApp()
  const tb = useDomainTranslator(businessEn, businessZh)
  const runtime = useMobileRuntime()
  const { pop, push, openEntityUri } = useMobileNavigation()

  const [reference, setReference] = useState<SessionReference | null>(null)
  const [composerText, setComposerText] = useState('')
  const [attachments, setAttachments] = useState<readonly StagedAttachment[]>([])
  const [uploading, setUploading] = useState(false)
  const [sending, setSending] = useState(false)
  const [reviewProposal, setReviewProposal] = useState<BusinessProposal | null>(null)
  const [proposalDraftJson, setProposalDraftJson] = useState('')
  const [proposalBusy, setProposalBusy] = useState(false)
  const [proposalError, setProposalError] = useState<string | null>(null)

  const [showModelSheet, setShowModelSheet] = useState(false)
  const [modelCatalog, setModelCatalog] = useState<ModelCatalog | null>(null)
  const [showPresetSheet, setShowPresetSheet] = useState(false)
  const [presets, setPresets] = useState<readonly AgentPresetRow[]>([])

  const imageInputRef = useRef<HTMLInputElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const messagesEndRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!runtime) return
    const ref = runtime.ctx.sessions.retain(sessionId, { source: 'controllerOperation' })
    setReference(ref)
    return () => {
      ref.release()
      setReference(null)
    }
  }, [runtime, sessionId])

  const sessionSnap = useObservable(reference?.binding.session, undefined)
  const eventWindow = useObservable(reference?.binding.eventSource, undefined)
  const businessProj = useObservable(
    reference?.binding.session.projections.faceOf('trueNorthBusiness'),
    undefined,
  )
  const sessionList = useObservable(runtime?.ctx.sessions.list, undefined)
  const summary = sessionList?.byId[sessionId]

  const timeline = useMemo(() => {
    return foldConversationTimeline({
      entries: eventWindow?.entries ?? [],
      pendingSubmissions: sessionSnap?.pendingSubmissions ?? [],
      businessView: isBusinessView(businessProj) ? businessProj as Parameters<typeof foldConversationTimeline>[0]['businessView'] : undefined,
    })
  }, [businessProj, eventWindow?.entries, sessionSnap?.pendingSubmissions])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [timeline.length])

  const openProposalReview = (proposal: BusinessProposal): void => {
    setReviewProposal(proposal)
    setProposalDraftJson(JSON.stringify(proposal.input, null, 2))
    setProposalError(null)
  }

  const parseEditedFields = (): BusinessFields | null => {
    try {
      const parsed: unknown = JSON.parse(proposalDraftJson)
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        setProposalError(tb('invalidFields'))
        return null
      }
      return parsed as Record<string, JsonValue>
    } catch {
      setProposalError(tb('invalidFields'))
      return null
    }
  }

  const handleProposalAction = async (action: 'save' | 'confirm' | 'dismiss'): Promise<void> => {
    if (!runtime || !reviewProposal) return
    setProposalBusy(true)
    setProposalError(null)
    try {
      const ref = { id: reviewProposal.id, revision: reviewProposal.revision }
      if (action === 'dismiss') {
        const res = await runtime.ctx.remote.trueNorthBusiness.dismiss(sessionId, ref)
        if (!res.ok) throw new Error(res.error.message)
        setReviewProposal(null)
        return
      }
      const fields = parseEditedFields()
      if (!fields) {
        setProposalBusy(false)
        return
      }
      const res = action === 'save'
        ? await runtime.ctx.remote.trueNorthBusiness.saveDraft(sessionId, ref, fields)
        : await runtime.ctx.remote.trueNorthBusiness.confirm(sessionId, ref, fields)
      if (!res.ok) throw new Error(res.error.message)
      if (res.value.status === 'conflict') {
        setProposalError(tb('conflict'))
        setReviewProposal(res.value.proposal)
        setProposalDraftJson(JSON.stringify(res.value.proposal.input, null, 2))
      } else if (res.value.status === 'unavailable') {
        setProposalError(tb('unavailable'))
      } else {
        setReviewProposal(res.value.proposal)
        if (action === 'confirm' && res.value.proposal.phase === 'applied') {
          pushToast(t('chatQuickConfirmSuccess'), 'success')
          setReviewProposal(null)
        } else if (action === 'save') {
          pushToast(t('settingsSavedToast'), 'success')
        }
      }
    } catch (error) {
      setProposalError(error instanceof Error ? error.message : tb('failed'))
    } finally {
      setProposalBusy(false)
    }
  }

  const handleFileUpload = async (file: File, kind: 'image' | 'file'): Promise<void> => {
    if (!runtime) return
    setUploading(true)
    try {
      const result = kind === 'image' && isImageMediaType(file.type)
        ? await runtime.fileUpload.uploadImage(sessionId, file, file.type, file.name)
        : await runtime.fileUpload.upload(sessionId, file, file.name)
      if (!result.ok) throw new Error(result.error.message)
      setAttachments(prev => [...prev, { kind, receiptId: result.value.receiptId, name: file.name }])
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('chatUploadFailed'), 'danger')
    } finally {
      setUploading(false)
    }
  }

  const handleSend = async (): Promise<void> => {
    if (!reference || sending) return
    const text = composerText.trim()
    if (!text && attachments.length === 0) return
    setSending(true)
    const parts: PromptContentPart[] = []
    if (text) parts.push({ type: 'text', text })
    for (const att of attachments) {
      parts.push({ type: 'file', receiptId: att.receiptId })
    }
    const submission = reference.binding.session.beginSubmission({
      mode: 'queue',
      text,
      attachments: [],
    })
    setComposerText('')
    setAttachments([])
    try {
      const result = await reference.binding.session.prompt(parts, 'queue', undefined, submission.requestId)
      if (!result.ok) {
        pushToast(result.error.message || t('chatSendFailed'), 'danger')
      }
    } catch (error) {
      submission.abandon()
      pushToast(error instanceof Error ? error.message : t('chatSendFailed'), 'danger')
    } finally {
      setSending(false)
    }
  }

  const openModels = async (): Promise<void> => {
    if (!runtime) return
    setShowModelSheet(true)
    const res = await runtime.ctx.remote.session.modelCatalog()
    if (res.ok) setModelCatalog(res.value)
  }

  const openPresets = async (): Promise<void> => {
    if (!runtime) return
    setShowPresetSheet(true)
    const res = await runtime.ctx.remote.agentPresets.list()
    if (res.ok) setPresets(res.value.presets)
  }

  const isRunning = sessionSnap?.running === true || summary?.running === true

  return (
    <div className="tnm-shell">
      <TopBar
        title={summary?.displayTitle || t('chatUntitled')}
        onBack={pop}
        right={
          <div className="tnm-row" style={{ gap: 4 }}>
            <Button size="sm" variant="ghost" onClick={() => { void openModels() }}>
              {t('chatModel')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => { void openPresets() }}>
              {t('chatPreset')}
            </Button>
          </div>
        }
      />

      <div className="tnm-chat-messages">
        {sessionSnap?.openState === 'loading' && timeline.length === 0 ? (
          <SkeletonList count={4} />
        ) : null}

        {sessionSnap?.promptError ? (
          <ErrorBanner message={sessionSnap.promptError.error.message} />
        ) : null}

        {timeline.map((item) => {
          switch (item.kind) {
            case 'user':
              return (
                <div key={item.key} className="tnm-bubble-user" style={{ opacity: item.pending ? 0.72 : 1 }}>
                  {item.text}
                  {item.files.length > 0 ? (
                    <div className="tnm-row-wrap" style={{ marginTop: 6 }}>
                      {item.files.map(file => (
                        <Badge key={file.attachmentId}>{file.name}</Badge>
                      ))}
                    </div>
                  ) : null}
                </div>
              )
            case 'assistant':
              return <AssistantMessageCard key={item.key} item={item} />
            case 'proposal':
              return (
                <ProposalCard
                  key={item.key}
                  item={item}
                  sessionId={sessionId}
                  onOpenReview={openProposalReview}
                />
              )
            case 'conflict-suggestion':
              return (
                <div key={item.key} className="tnm-card tnm-stack">
                  <div className="tnm-row-between">
                    <span className="tnm-title-md">{t('chatConflictSuggestion')}</span>
                    <Badge tone="warning">{item.suggestion.action}</Badge>
                  </div>
                  <p className="tnm-subtitle">{item.suggestion.reason}</p>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      push({ kind: 'automation', subTab: 'workflows', focusId: item.suggestion.ticketId })
                    }}
                  >
                    {t('autoResolveConflict')}
                  </Button>
                </div>
              )
            case 'notice':
              return (
                <ErrorBanner key={item.key} message={item.message} />
              )
            default:
              return null
          }
        })}
        <div ref={messagesEndRef} />
      </div>

      <div className="tnm-composer">
        {attachments.length > 0 ? (
          <div className="tnm-row-wrap">
            {attachments.map((att, idx) => (
              <span key={att.receiptId} className="tnm-attach-chip">
                <span>{att.name}</span>
                <button
                  type="button"
                  className="tnm-attach-chip-remove"
                  aria-label={t('close')}
                  onClick={() => {
                    setAttachments(prev => prev.filter((_, i) => i !== idx))
                  }}
                >
                  <IconClose size={12} />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        <input
          ref={imageInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          style={{ display: 'none' }}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void handleFileUpload(file, 'image')
          }}
        />
        <input
          ref={fileInputRef}
          type="file"
          style={{ display: 'none' }}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void handleFileUpload(file, 'file')
          }}
        />

        <div className="tnm-composer-pill">
          <button
            type="button"
            className="tnm-icon-btn"
            aria-label={t('chatAttachPhoto')}
            disabled={uploading}
            onClick={() => { imageInputRef.current?.click() }}
          >
            <IconImage size={18} />
          </button>
          <button
            type="button"
            className="tnm-icon-btn"
            aria-label={t('chatAttachFile')}
            disabled={uploading}
            onClick={() => { fileInputRef.current?.click() }}
          >
            <IconPaperclip size={18} />
          </button>
          <textarea
            rows={1}
            className="tnm-composer-input"
            placeholder={uploading ? t('chatUploading') : t('chatComposerPlaceholder')}
            value={composerText}
            onChange={(event) => { setComposerText(event.target.value) }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                void handleSend()
              }
            }}
          />
          {isRunning ? (
            <button
              type="button"
              className="tnm-composer-send"
              data-stop="true"
              aria-label={t('chatStop')}
              onClick={() => { void reference?.binding.session.cancel() }}
            >
              <IconStop size={14} />
            </button>
          ) : (
            <button
              type="button"
              className="tnm-composer-send"
              aria-label={t('chatSend')}
              disabled={sending || (!composerText.trim() && attachments.length === 0)}
              onClick={() => { void handleSend() }}
            >
              <IconSend size={15} weight="medium" />
            </button>
          )}
        </div>
      </div>

      {/* Proposal Full Review BottomSheet */}
      <BottomSheet
        open={reviewProposal !== null}
        title={reviewProposal?.title ?? tb('review')}
        onClose={() => { setReviewProposal(null) }}
        footer={
          reviewProposal && reviewProposal.phase === 'draft' ? (
            <>
              <Button variant="danger" disabled={proposalBusy} onClick={() => { void handleProposalAction('dismiss') }}>
                {tb('dismiss')}
              </Button>
              <Button variant="secondary" disabled={proposalBusy} onClick={() => { void handleProposalAction('save') }}>
                {tb('save')}
              </Button>
              <Button block variant="primary" disabled={proposalBusy} onClick={() => { void handleProposalAction('confirm') }}>
                {tb('confirm')}
              </Button>
            </>
          ) : reviewProposal?.phase === 'applied' ? (
            <Button
              block
              variant="primary"
              onClick={() => {
                if (openEntityUri(reviewProposal.receipt.resource.uri)) {
                  setReviewProposal(null)
                }
              }}
            >
              {tb('openRecord')}
            </Button>
          ) : undefined
        }
      >
        {reviewProposal ? (
          <div className="tnm-stack">
            <p className="tnm-subtitle">{tb('help')}</p>
            {proposalError ? <ErrorBanner message={proposalError} /> : null}
            <textarea
              className="tnm-textarea tnm-mono"
              style={{ minHeight: 220 }}
              readOnly={reviewProposal.phase !== 'draft'}
              value={proposalDraftJson}
              onChange={(event) => { setProposalDraftJson(event.target.value) }}
            />
          </div>
        ) : null}
      </BottomSheet>

      {/* Model Selector BottomSheet */}
      <BottomSheet
        open={showModelSheet}
        title={t('chatSelectModel')}
        onClose={() => { setShowModelSheet(false) }}
      >
        <div className="tnm-stack">
          {!modelCatalog ? (
            <SkeletonList count={3} />
          ) : (
            modelCatalog.groups.flatMap(provider =>
              provider.models.map(model => (
                <button
                  key={`${provider.id}:${model.id}`}
                  type="button"
                  className="tnm-card tnm-card-interactive"
                  onClick={() => {
                    if (!runtime) return
                    void runtime.ctx.remote.session.selectModel({
                      sessionId,
                      provider: provider.id,
                      model: model.id,
                    }).then((res) => {
                      if (res.ok) {
                        pushToast(t('settingsSavedToast'), 'success')
                        setShowModelSheet(false)
                      } else {
                        pushToast(res.error.message, 'danger')
                      }
                    })
                  }}
                >
                  <div className="tnm-title-md">{model.name || model.id}</div>
                  <div className="tnm-meta">{provider.name}</div>
                </button>
              )),
            )
          )}
        </div>
      </BottomSheet>

      {/* Agent Preset Selector BottomSheet */}
      <BottomSheet
        open={showPresetSheet}
        title={t('chatSelectPreset')}
        onClose={() => { setShowPresetSheet(false) }}
      >
        <div className="tnm-stack">
          {presets.map(preset => (
            <button
              key={preset.id}
              type="button"
              className="tnm-card tnm-card-interactive"
              disabled={Boolean(preset.broken)}
              onClick={() => {
                if (!runtime) return
                void runtime.ctx.remote.agentPresets.select(sessionId, preset.id).then((res) => {
                  if (res.ok) {
                    pushToast(t('settingsSavedToast'), 'success')
                    setShowPresetSheet(false)
                  } else {
                    pushToast(res.error.message, 'danger')
                  }
                })
              }}
            >
              <div className="tnm-row-between">
                <span className="tnm-title-md">{preset.name || preset.id}</span>
                {preset.isDefault ? <Badge tone="accent">{t('chatDefaultModel')}</Badge> : null}
              </div>
              {preset.description ? <p className="tnm-subtitle" style={{ marginTop: 4 }}>{preset.description}</p> : null}
            </button>
          ))}
        </div>
      </BottomSheet>
    </div>
  )
}
