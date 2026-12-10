/** Shared inventory editor and exact retry handling for the page and the workbench. */
import { useRef } from 'react'
import { Button, DesignSelect, InlineNotice, Input, Modal, Textarea } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { InventoryCommand, InventorySnapshot } from '@deepseek-ai/dsh-true-north-inventory/types'
import type { InventoryActions } from './InventoryPage.tsx'
import type { InventoryEditor as Editor } from './model.ts'
import type { createInventoryStore } from './store.ts'
import styles from './InventoryPage.module.css'

function commandFor(editor: Editor): InventoryCommand {
  switch (editor.kind) {
    case 'item': {
      const common = { name: editor.name, unit: editor.unit, note: editor.note }
      return editor.item
        ? {
          kind: 'updateItem',
          id: editor.item.id,
          expectedRevision: editor.item.revision,
          input: {
            ...common,
            category: editor.category || null,
            minStock: editor.minStock === '' ? null : Number(editor.minStock),
            targetStock: editor.targetStock === '' ? null : Number(editor.targetStock),
          },
        }
        : {
          kind: 'createItem',
          input: {
            ...common,
            category: editor.category,
            locationName: editor.locationName,
            ...(editor.minStock === '' ? {} : { minStock: Number(editor.minStock) }),
            ...(editor.targetStock === '' ? {} : { targetStock: Number(editor.targetStock) }),
            ...(editor.quantity === '' ? {} : { quantity: Number(editor.quantity) }),
          },
        }
    }
    case 'location':
      return editor.location
        ? {
          kind: 'updateLocation',
          id: editor.location.id,
          expectedRevision: editor.location.revision,
          input: { name: editor.name, parentId: editor.parentId ?? null, note: editor.note },
        }
        : {
          kind: 'createLocation',
          input: { name: editor.name, note: editor.note, ...(editor.parentId ? { parentId: editor.parentId } : {}) },
        }
    case 'movement':
      return {
        kind: 'recordMovement',
        itemId: editor.item.id,
        type: editor.type,
        note: editor.note,
        expectedRevision: editor.expectedRevision,
        ...(editor.locationId ? { locationId: editor.locationId } : {}),
        ...(editor.type === 'adjust'
          ? { targetQuantity: Number(editor.quantity) }
          : { quantity: Number(editor.quantity) }),
      }
    case 'deleteLocation':
      return { kind: 'deleteLocation', id: editor.location.id, expectedRevision: editor.location.revision }
    case 'archive':
      return {
        kind: 'updateItem',
        id: editor.item.id,
        expectedRevision: editor.item.revision,
        input: { archived: !editor.item.archived },
      }
  }
}

interface EditorProps extends PropsLocale<'trueNorthInventory'>, PropsStore<ReturnType<typeof createInventoryStore>> {
  readonly data: InventorySnapshot | undefined
  readonly execute: InventoryActions['execute']
  readonly visible?: boolean
  readonly onSaved?: () => Promise<void>
}

/**
 * Render an independently bound inventory editor with the domain's existing revision and retry rules.
 * @param props - Editor store, committed inventory, and explicit execution callback.
 * @returns The native form dialog, retained in its caller's store while hidden.
 */
export function InventoryEditorDialog({ actions, useStore, t, data, execute, visible = true, onSaved }: EditorProps) {
  const { editor, pending, draftId, busy, error } = useStore(value => value)
  const admitted = useRef(false)
  const close = actions.close
  const change = actions.edit
  const submit = async (): Promise<void> => {
    if (!visible || !editor || busy || !draftId || admitted.current) return
    const request = pending ?? { command: commandFor(editor), id: draftId }
    admitted.current = true
    actions.begin(request)
    try {
      const result = await execute(request.command, request.id)
      if (!result.ok) {
        actions.uncertain(request.id)
        return
      }
      actions.settled(request.id, result.value)
      if (result.value.status === 'applied' || result.value.status === 'noop') void onSaved?.()
    } catch (_error) {
      actions.uncertain(request.id)
    } finally {
      admitted.current = false
    }
  }
  const title =
    editor?.kind === 'item'
      ? t(editor.item ? 'editItem' : 'addItem')
      : editor?.kind === 'location'
        ? t(editor.location ? 'editLocation' : 'addLocation')
        : editor?.kind === 'movement'
          ? t('move')
          : editor?.kind === 'deleteLocation'
            ? t('deleteTitle')
            : editor?.kind === 'archive'
              ? t(editor.item.archived ? 'restoreTitle' : 'archiveTitle')
              : ''

  const isDelete = editor?.kind === 'deleteLocation'
  return (
    <Modal
      open={visible && editor !== undefined}
      {...(isDelete ? { tone: 'warning' as const } : {})}
      title={title}
      closeLabel={t('close')}
      onClose={close}
    >
      {editor && (
        <form
          className={styles.form}
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <fieldset disabled={busy || pending !== undefined}>
            {editor.kind === 'item' && (
              <>
                <label>
                  {t('name')}
                  <Input
                    required
                    data-modal-autofocus
                    value={editor.name}
                    onChange={(event) => {
                      change({ ...editor, name: event.target.value })
                    }}
                  />
                </label>
                <div className={styles.formPair}>
                  <label>
                    {t('category')}
                    <Input
                      value={editor.category}
                      onChange={(event) => {
                        change({ ...editor, category: event.target.value })
                      }}
                    />
                  </label>
                  <label>
                    {t('unit')}
                    <Input
                      value={editor.unit}
                      onChange={(event) => {
                        change({ ...editor, unit: event.target.value })
                      }}
                    />
                  </label>
                </div>
                <div className={styles.formPair}>
                  <label>
                    {t('minStock')}
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      value={editor.minStock}
                      onChange={(event) => {
                        change({ ...editor, minStock: event.target.value })
                      }}
                    />
                  </label>
                  <label>
                    {t('targetStock')}
                    <Input
                      type="number"
                      min="0"
                      step="any"
                      value={editor.targetStock}
                      onChange={(event) => {
                        change({ ...editor, targetStock: event.target.value })
                      }}
                    />
                  </label>
                </div>
                {!editor.item && (
                  <div className={styles.formPair}>
                    <label>
                      {t('initialQuantity')}
                      <Input
                        type="number"
                        min="0"
                        step="any"
                        value={editor.quantity}
                        onChange={(event) => {
                          change({ ...editor, quantity: event.target.value })
                        }}
                      />
                    </label>
                    <label>
                      {t('locationName')}
                      <Input
                        value={editor.locationName}
                        placeholder={t('defaultLocation')}
                        onChange={(event) => {
                          change({ ...editor, locationName: event.target.value })
                        }}
                      />
                    </label>
                  </div>
                )}
                <label>
                  {t('note')}
                  <Textarea
                    value={editor.note}
                    onChange={(event) => {
                      change({ ...editor, note: event.target.value })
                    }}
                  />
                </label>
              </>
            )}
            {editor.kind === 'location' && (
              <>
                <label>
                  {t('name')}
                  <Input
                    required
                    data-modal-autofocus
                    value={editor.name}
                    onChange={(event) => {
                      change({ ...editor, name: event.target.value })
                    }}
                  />
                </label>
                <label>
                  {t('parent')}
                  <DesignSelect
                    aria-label={t('parent')}
                    disabled={busy || pending !== undefined}
                    value={editor.parentId ?? ''}
                    options={[
                      { value: '', label: t('noParent') },
                      ...(data?.locations
                        .filter(location => location.id !== editor.location?.id)
                        .map(location => ({ value: location.id, label: location.name })) ?? []),
                    ]}
                    onChange={(next) => {
                      change({
                        ...editor,
                        parentId: data?.locations.find(location => location.id === next)?.id,
                      })
                    }}
                  />
                </label>
                <label>
                  {t('note')}
                  <Textarea
                    value={editor.note}
                    onChange={(event) => {
                      change({ ...editor, note: event.target.value })
                    }}
                  />
                </label>
              </>
            )}
            {editor.kind === 'movement' && (
              <>
                <p className={styles.subject}>{editor.item.name}</p>
                <label>
                  {t('movementType')}
                  <DesignSelect
                    aria-label={t('movementType')}
                    disabled={busy || pending !== undefined}
                    value={editor.type}
                    options={(['inbound', 'outbound', 'adjust'] as const).map(type => ({
                      value: type,
                      label: t(type),
                    }))}
                    onChange={(type) => {
                      if (type === 'inbound' || type === 'outbound' || type === 'adjust') change({ ...editor, type })
                    }}
                  />
                </label>
                <label>
                  {t('location')}
                  <DesignSelect
                    aria-label={t('location')}
                    disabled={busy || pending !== undefined}
                    value={editor.locationId ?? ''}
                    options={[
                      ...(!data?.locations.length ? [{ value: '', label: t('defaultLocation') }] : []),
                      ...(data?.locations.map(location => ({ value: location.id, label: location.name })) ?? []),
                    ]}
                    onChange={(next) => {
                      const locationId = data?.locations.find(location => location.id === next)?.id
                      const balance = data?.balances.find(
                        row => row.itemId === editor.item.id && row.locationId === locationId,
                      )
                      change({ ...editor, locationId, expectedRevision: balance?.revision ?? 0 })
                    }}
                  />
                </label>
                <p className={styles.help}>
                  {t('currentQuantity')}:{' '}
                  {data?.balances.find(row => row.itemId === editor.item.id && row.locationId === editor.locationId)
                    ?.quantity ?? 0}{' '}
                  {editor.item.unit}
                </p>
                <label>
                  {t(editor.type === 'adjust' ? 'targetQuantity' : 'quantity')}
                  <Input
                    required
                    type="number"
                    min="0"
                    step="any"
                    value={editor.quantity}
                    onChange={(event) => {
                      change({ ...editor, quantity: event.target.value })
                    }}
                  />
                </label>
                <label>
                  {t('note')}
                  <Textarea
                    value={editor.note}
                    onChange={(event) => {
                      change({ ...editor, note: event.target.value })
                    }}
                  />
                </label>
              </>
            )}
            {editor.kind === 'deleteLocation' && (
              <>
                <p className={styles.subject}>{editor.location.name}</p>
                <p className={styles.help}>{t('deleteHelp')}</p>
              </>
            )}
            {editor.kind === 'archive' && (
              <>
                <p className={styles.subject}>{editor.item.name}</p>
                <p className={styles.help}>{t('archiveHelp')}</p>
              </>
            )}
          </fieldset>
          {error && <InlineNotice tone="danger">{t(error)}</InlineNotice>}
          <div className={styles.formActions}>
            <Button variant="outline" disabled={busy || pending !== undefined} onClick={close}>
              {t('cancel')}
            </Button>
            <Button
              type="submit"
              variant="primary"
              {...(isDelete ? { tone: 'danger' as const } : {})}
              disabled={busy}
            >
              {pending && !busy ? t('retry') : isDelete ? t('remove') : t('save')}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  )
}
