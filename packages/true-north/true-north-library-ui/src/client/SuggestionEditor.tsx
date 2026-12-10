/** Domain fields inside the shared native Business suggestion review. */
import { DesignSelect, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-true-north-business-ui/client'
import type { BusinessFields } from '@deepseek-ai/dsh-true-north-business/types'
import { en, type LibraryLocaleKey } from './locales.ts'
import css from './LibraryPage.module.css'

type Props = PropsRuntime<'business.suggestion.editor'> & PropsLocale<'trueNorthLibrary'>
function text(fields: BusinessFields, key: string): string {
  const value = fields[key]
  return typeof value === 'string' ? value : ''
}
/**
 * @param props - Native proposal and the shared review owner's editable values.
 * @returns bookmark fields within shared confirmation.
 */
export function BookmarkSuggestionEditor({ input, proposal, disabled, onChange, t, useResource }: Props) {
  const snapshot = useResource<'true-north-library'>('dsh-resource://true-north-library/snapshot').value
  const failure = proposal.phase === 'draft' && proposal.failure?.status === 'rejected' ? proposal.failure.code : null
  const change = (key: string, value: string): void => {
    onChange({ ...input, [key]: value })
  }
  return (
    <div className={css.form}>
      {failure && failure in en && (
        <p role="alert" className={css.notice}>
          {t(failure as LibraryLocaleKey)}
        </p>
      )}
      <fieldset disabled={disabled}>
        <label>
          {t('titleLabel')}
          <Input
            value={text(input, 'title')}
            maxLength={255}
            onChange={(event) => {
              change('title', event.target.value)
            }}
          />
        </label>
        <label>
          {t('url')}
          <Input
            type="url"
            value={text(input, 'url')}
            onChange={(event) => {
              change('url', event.target.value)
            }}
          />
        </label>
        <label>
          {t('excerpt')}
          <textarea
            value={text(input, 'note')}
            onChange={(event) => {
              change('note', event.target.value)
            }}
          />
        </label>
        <label>
          {t('tags')}
          <Input
            value={Array.isArray(input.tags) ? input.tags.filter(value => typeof value === 'string').join(', ') : ''}
            onChange={(event) => {
              onChange({
                ...input,
                tags: event.target.value
                  .split(/[,，]/u)
                  .map(value => value.trim())
                  .filter(Boolean),
              })
            }}
          />
        </label>
        <label>
          {t('folder')}
          <DesignSelect
            aria-label={t('folder')}
            disabled={disabled}
            showSearch
            value={text(input, 'folderId')}
            options={[
              { value: '', label: t('unfiled') },
              ...(snapshot?.folders.map(folder => ({ value: folder.id, label: folder.name })) ?? []),
            ]}
            onChange={(next) => {
              change('folderId', next)
            }}
          />
        </label>
      </fieldset>
    </div>
  )
}
