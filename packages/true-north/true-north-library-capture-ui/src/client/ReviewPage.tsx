/** One root review owns the full frozen capture and every unchanged save retry. */
import { Button, EmptyState, InlineNotice, PanelHeader, Tag, Textarea } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { CaptureActions } from './types.ts'
import type { CaptureSave, CaptureStoreProps } from './store.ts'
import css from './Capture.module.css'

type Props = PropsRuntime<'main'> & PropsLocale<'trueNorthLibraryCapture'> & CaptureStoreProps & InjectFace<CaptureActions>

/**
 * Keep unknown saves frozen while Browser visibility and selected Sessions change.
 * @param props - Root-owned snapshot, native Library operations and localized controls.
 * @returns complete source, article, image failures and explicit save confirmation.
 */
export function CaptureReviewPage(props: Props) {
  const review = props.useStore(state => state.review)
  const pending = props.useStore(state => state.pending)
  const saving = props.useStore(state => state.saving)
  const savedUri = props.useStore(state => state.savedUri)
  const notice = props.useStore(state => state.notice)
  const { t, actions } = props
  const openSaved = async (uri: string): Promise<void> => {
    try {
      const result = await props.openResource(uri)
      if (result.status === 'opened') actions.opened(uri)
      else if (result.status !== 'superseded') actions.navigationFailed(uri)
    } catch (_error) {
      actions.navigationFailed(uri)
    }
  }
  const save = async (): Promise<void> => {
    if (!review || saving || savedUri) return
    const submission: CaptureSave = pending ?? {
      id: review.commandId,
      command: structuredClone({ kind: 'saveDocument', document: review.value.document, assets: review.value.assets }),
    }
    actions.submitting(submission)
    try {
      const result = await props.execute(submission.command, submission.id)
      if (!result.ok) {
        actions.failed(submission.id, 'unknown', false)
        return
      }
      if (result.value.status === 'applied' || result.value.status === 'noop') {
        actions.saved(submission.id, result.value.resource.uri)
        await openSaved(result.value.resource.uri)
      } else {
        actions.failed(
          submission.id,
          result.value.status === 'rejected' && result.value.code === 'documentTooLarge' ? 'limit' : 'invalid',
          true,
        )
      }
    } catch (_error) {
      actions.failed(submission.id, 'unknown', false)
    }
  }
  const document = review?.value.document
  const blocked = document?.status === 'blocked'
  const readable = !!document?.contentMarkdown?.trim() && !blocked
  return (
    <section className={css.page} aria-label={t('title')}>
      <PanelHeader
        title={t('title')}
        actions={(
          <Button size="sm" variant="outline" className={css.headerAction} onClick={props.openLibrary}>
            {t('library')}
          </Button>
        )}
      />
      <div className={css.pageScroll}>
        <div className={css.pageContent}>
          <div className={css.content}>
            {notice && (
              <div className={css.bannerNotice}>
                <InlineNotice tone={notice === 'saved' ? 'success' : 'danger'} role={notice === 'saved' ? 'status' : 'alert'}>
                  {t(notice)}
                </InlineNotice>
              </div>
            )}
            {!review || !document ? (
              <EmptyState title={t('empty')} />
            ) : (
              <>
                <section className={css.source} aria-label={t('source')}>
                  <h2>{document.title ?? review.source.title}</h2>
                  <p className={css.sourceUrl}>{review.source.url}</p>
                  <div className={css.sourceMeta}>
                    <time dateTime={review.source.capturedAt}>{review.source.capturedAt}</time>
                    <span>{t('frozen')}</span>
                  </div>
                </section>
                {blocked && (
                  <div className={css.bannerNotice}>
                    <InlineNotice tone="warning" role="status">
                      {t('blocked')}
                    </InlineNotice>
                  </div>
                )}
                {!blocked && !readable && (
                  <div className={css.bannerNotice}>
                    <InlineNotice tone="info" role="status">
                      {t('noContent')}
                    </InlineNotice>
                  </div>
                )}
                <div className={css.summary}>
                  <Tag tone="neutral">{t('images', { count: review.value.assets.length })}</Tag>
                  <Tag tone={review.value.failures.length > 0 ? 'warning' : 'neutral'}>
                    {t('failures', { count: review.value.failures.length })}
                  </Tag>
                  <Tag tone="neutral">{t('bytes', { count: review.value.totalBytes })}</Tag>
                </div>
                <label className={css.article}>
                  {t('content')}
                  <Textarea className={css.articleInput} readOnly rows={14} value={document.contentMarkdown ?? ''} />
                </label>
                {review.value.failures.length > 0 && (
                  <ul className={css.failures}>
                    {review.value.failures.map(row => (
                      <li key={row.url}>
                        <span>{row.url}</span>
                        <span className={css.failureReason}>{t(row.reason)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className={css.footer}>
                  <Button
                    variant="outline"
                    tone="danger"
                    disabled={saving || pending !== null}
                    onClick={() => {
                      actions.discard()
                      props.openLibrary()
                    }}
                  >
                    {t('discard')}
                  </Button>
                  {savedUri ? (
                    <Button
                      variant="primary"
                      onClick={() => {
                        void openSaved(savedUri)
                      }}
                    >
                      {t('openSaved')}
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      disabled={!readable || saving}
                      onClick={() => {
                        void save()
                      }}
                    >
                      {t(pending ? 'retry' : 'save')}
                    </Button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
