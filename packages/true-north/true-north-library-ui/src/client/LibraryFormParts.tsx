/** Reusable Library folder selectors, record fields, tree navigation, and editor modal. */
import {
  Button,
  DesignSelect,
  InlineNotice,
  Input,
  Modal,
  Textarea,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type * as T from '@deepseek-ai/dsh-true-north-library/types'
import type { LibraryLocaleKey } from './locales.ts'
import type { LibraryEditor, LibraryStoreProps } from './store.ts'
import { folderOptions } from './LibraryEditorHelpers.ts'
import css from './LibraryPage.module.css'

type Text = PropsLocale<'trueNorthLibrary'>['t']

/**
 * Render a searchable hierarchical folder selector with an unfiled option.
 * @param props - Folder list, current selection, change handler, and localization helpers.
 * @returns Labeled folder select control.
 */
export function FolderField({
  folders,
  value,
  change,
  t,
  labelKey,
}: {
  folders: readonly T.LibraryFolder[]
  value: T.LibraryFolderId | null
  change: (value: T.LibraryFolderId | null) => void
  t: Text
  labelKey: LibraryLocaleKey
}) {
  const options = [
    { value: '', label: t('unfiled') },
    ...(value && !folders.some(folder => folder.id === value) ? [{ value, label: t('folderMissing') }] : []),
    ...folderOptions(folders).map(folder => ({ value: folder.id, label: folder.label })),
  ]
  return (
    <label>
      {t(labelKey)}
      <DesignSelect
        aria-label={t(labelKey)}
        showSearch
        value={value ?? ''}
        options={options}
        onChange={(next) => {
          change(next ? (next as T.LibraryFolderId) : null)
        }}
      />
    </label>
  )
}

/**
 * Render the same editable Library fields in its main page and Workbench record.
 * @param props - Reviewed draft, current folder choices and localized field labels.
 * @returns The fields for a bookmark, managed file, or folder.
 */
export function LibraryRecordFields({ editor, t, folders, change }: {
  editor: Extract<LibraryEditor, { kind: 'bookmark' | 'rename' | 'folder' }>
  t: Text
  folders: readonly T.LibraryFolder[]
  change: (editor: LibraryEditor) => void
}) {
  if (editor.kind === 'rename') return (
    <label>
      {t('titleLabel')}
      <Input required maxLength={255} value={editor.title}
        onChange={(event) => { change({ ...editor, title: event.target.value }) }} />
    </label>
  )
  if (editor.kind === 'folder') return <>
    <label>
      {t('folderName')}
      <Input required maxLength={255} value={editor.name}
        onChange={(event) => { change({ ...editor, name: event.target.value }) }} />
    </label>
    <FolderField folders={folders} value={editor.parentId}
      change={(parentId) => { change({ ...editor, parentId }) }} t={t} labelKey="parentFolder" />
  </>
  return <>
    <p className={css.help}>{t(editor.record ? 'edit' : 'addHelp')}</p>
    <label>
      {t('url')}
      <Input type="url" required value={editor.url}
        onChange={(event) => { change({ ...editor, url: event.target.value }) }} />
    </label>
    <label>
      {t(editor.record ? 'titleLabel' : 'titleOptional')}
      <Input maxLength={255} value={editor.title}
        onChange={(event) => { change({ ...editor, title: event.target.value }) }} />
    </label>
    {editor.record && <>
      <label>
        {t('excerpt')}
        <Textarea value={editor.excerpt}
          onChange={(event) => { change({ ...editor, excerpt: event.target.value }) }} />
      </label>
      <label>
        {t('tags')}
        <Input value={editor.tags}
          onChange={(event) => { change({ ...editor, tags: event.target.value }) }} />
      </label>
    </>}
    <FolderField folders={folders} value={editor.folderId}
      change={(folderId) => { change({ ...editor, folderId }) }} t={t} labelKey="folder" />
  </>
}

/**
 * Render nested Library folders as a recursive sidebar navigation tree.
 * @param props - Committed folder list, active selection, and click handler.
 * @returns Nested unordered folder navigation list.
 */
export function FolderTree({
  folders,
  parentId = null,
  choose,
  selected,
}: {
  folders: readonly T.LibraryFolder[]
  parentId?: T.LibraryFolderId | null
  choose: (id: T.LibraryFolderId) => void
  selected: string
}) {
  return (
    <ul className={css.folderTree}>
      {folders
        .filter(folder => folder.parentId === parentId)
        .map(folder => (
          <li key={folder.id}>
            <Button
              variant="ghost"
              aria-current={selected === folder.id ? 'page' : undefined}
              onClick={() => {
                choose(folder.id)
              }}
            >
              {folder.name}
            </Button>
            <FolderTree folders={folders} parentId={folder.id} choose={choose} selected={selected} />
          </li>
        ))}
    </ul>
  )
}

/**
 * Render the Library mutation modal for creating, editing, moving, linking, or deleting items and folders.
 * @param props - Active editor state, current snapshot items/folders, lock flags, and lifecycle handlers.
 * @returns Modal dialog enclosing the active Library review form.
 */
export function LibraryEditorModal({
  editor,
  titleKey,
  isDelete,
  locked,
  busy,
  hasPending,
  notice,
  items,
  folders,
  actions,
  save,
  reload,
  t,
}: {
  editor: LibraryEditor
  titleKey: LibraryLocaleKey
  isDelete: boolean
  locked: boolean
  busy: boolean
  hasPending: boolean
  notice: LibraryLocaleKey | null
  items: readonly T.LibraryItem[]
  folders: readonly T.LibraryFolder[]
  actions: LibraryStoreProps['actions']
  save: () => Promise<void>
  reload: () => Promise<void>
  t: Text
}) {
  return (
    <Modal
      open
      {...(isDelete ? { tone: 'warning' as const } : {})}
      title={t(titleKey)}
      closeLabel={t('close')}
      onClose={() => {
        actions.close()
      }}
      className={css.dialog ?? ''}
      contentClassName={css.dialogContent ?? ''}
    >
      <form
        className={css.form}
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <fieldset disabled={locked}>
          {(editor.kind === 'bookmark' || editor.kind === 'folder' || editor.kind === 'rename') && (
            <LibraryRecordFields editor={editor} folders={folders} t={t} change={actions.edit} />
          )}
          {editor.kind === 'linkDocument' && (
            <>
              <p className={css.help}>{t('linkDocumentHelp')}</p>
              <label>
                {t('localDocument')}
                <DesignSelect
                  aria-label={t('localDocument')}
                  showSearch
                  disabled={!editor.ready || busy || hasPending}
                  value={editor.documentId ?? ''}
                  options={[
                    { value: '', label: t('noDocument') },
                    ...editor.documents.map(document => ({ value: document.id, label: document.title })),
                  ]}
                  onChange={(next) => {
                    actions.edit({
                      ...editor,
                      documentId: next ? (next as T.LibraryItemId) : null,
                    })
                  }}
                />
              </label>
            </>
          )}
          {(editor.kind === 'delete' || editor.kind === 'move') && (
            <>
              <ul>
                {editor.selection.map(item => (
                  <li key={item.id}>{items.find(value => value.id === item.id)?.title ?? item.id}</li>
                ))}
              </ul>
              {editor.kind === 'move' ? (
                <FolderField
                  folders={folders}
                  value={editor.folderId}
                  change={(folderId) => {
                    actions.edit({ ...editor, folderId })
                  }}
                  t={t}
                  labelKey="folder"
                />
              ) : (
                <p className={css.help}>{t('deleteHelp')}</p>
              )}
            </>
          )}
          {editor.kind === 'deleteFolder' && (
            <>
              <p className={css.deleteSummary}>{editor.record.name}</p>
              <p className={css.help}>{t('folderDeleteHelp')}</p>
            </>
          )}
        </fieldset>
        {hasPending && <p className={css.help}>{t('pendingHelp')}</p>}
        {notice && <InlineNotice tone="danger">{t(notice)}</InlineNotice>}
        {(notice === 'conflict' || (editor.kind === 'linkDocument' && !editor.ready)) && (
          <div className={css.actions}>
            <Button
              size="sm"
              variant="outline"
              disabled={locked}
              onClick={() => {
                void reload()
              }}
            >
              {t('reload')}
            </Button>
          </div>
        )}
        <div className={css.footer}>
          <Button
            variant="outline"
            disabled={locked}
            onClick={() => {
              actions.close()
            }}
          >
            {t('cancel')}
          </Button>
          <Button
            type="submit"
            variant="primary"
            {...(isDelete ? { tone: 'danger' as const } : {})}
            disabled={busy || (editor.kind === 'linkDocument' && !editor.ready)}
          >
            {t(hasPending ? 'retry' : isDelete ? 'delete' : 'save')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
