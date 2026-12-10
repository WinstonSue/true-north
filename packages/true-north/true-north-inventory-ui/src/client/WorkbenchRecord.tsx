/** Exact inventory record controls with a workbench-owned editor. */
import { brandString } from '@deepseek-ai/dsh-brand'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { InventoryCommandId } from '@deepseek-ai/dsh-true-north-inventory/types'
import type {} from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { InventoryEditorDialog } from './InventoryEditor.tsx'
import type { InventoryActions } from './InventoryPage.tsx'
import { itemEditor, locationEditor, movementEditor, type InventoryEditor } from './model.ts'
import type { createInventoryStore } from './store.ts'
import styles from './InventoryPage.module.css'

type Props = PropsRuntime<'trueNorth.workbench.recordActions'> & PropsLocale<'trueNorthInventory'>
  & PropsStore<ReturnType<typeof createInventoryStore>> & InjectFace<Pick<InventoryActions, 'execute'>>

function editsRecord(editor: InventoryEditor | undefined, id: string): boolean {
  switch (editor?.kind) {
    case 'item':
    case 'movement':
    case 'archive':
      return editor.item?.id === id
    case 'location':
    case 'deleteLocation':
      return editor.location?.id === id
    default:
      return false
  }
}

/** Show inventory actions for an existing item or location and reuse the native editor.
 * @param props - Exact workbench selection, independent editor state and domain execute callback.
 * @returns Current stock breakdown, editable record actions, and a scoped native dialog.
 */
export function InventoryWorkbenchRecord(props: Props) {
  const { actions, execute, reload, signal, t, target, useStore, visible } = props
  const { editor, pending } = useStore(value => value)
  const resource = props.useResource<'true-north-inventory'>('dsh-resource://true-north-inventory/list?retry=0')
  const data = resource.value
  const id: string = target.id
  const item = target.collection === 'items' ? data?.items.find(row => row.id === id) : undefined
  const location = target.collection === 'locations' ? data?.locations.find(row => row.id === id) : undefined
  const currentEditor = editsRecord(editor, id)
  const open = (value: InventoryEditor): void => {
    if (!signal.aborted) actions.open(value, brandString<InventoryCommandId>(randomUUID()))
  }
  const blocked = pending !== undefined
  return <>
    {item && data && <>
      <div className={styles.balances}>
        {data.balances.filter(balance => balance.itemId === item.id).map(balance => (
          <span key={balance.locationId}>
            {data.locations.find(row => row.id === balance.locationId)?.name}: {balance.quantity} {item.unit}
          </span>
        ))}
      </div>
      <Button size="sm" variant="outline" disabled={blocked} onClick={() => { open(itemEditor(item)) }}>{t('edit')}</Button>
      <Button size="sm" variant="outline" disabled={blocked || item.archived} onClick={() => { open(movementEditor(item, data)) }}>
        {t('move')}
      </Button>
      <Button size="sm" variant="outline" disabled={blocked} onClick={() => { open({ kind: 'archive', item }) }}>
        {t(item.archived ? 'restore' : 'archive')}
      </Button>
    </>}
    {location && <>
      <Button size="sm" variant="outline" disabled={blocked} onClick={() => { open(locationEditor(location)) }}>{t('edit')}</Button>
      <Button size="sm" variant="outline" tone="danger" disabled={blocked} onClick={() => { open({ kind: 'deleteLocation', location }) }}>
        {t('remove')}
      </Button>
    </>}
    {resource.status === 'failed' && <span role="status">{t('loadFailed')}</span>}
    {data && !item && !location && (target.collection === 'items' || target.collection === 'locations') &&
      <span role="status">{t('missing')}</span>}
    <InventoryEditorDialog {...{ actions, useStore, t, data, execute }}
      onSaved={reload} visible={visible && currentEditor} />
  </>
}
