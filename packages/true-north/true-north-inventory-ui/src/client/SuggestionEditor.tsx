/** Domain-owned inventory fields inside the shared native confirmation sidebar. */
import { Button, DesignSelect, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-true-north-business-ui/client'
import type { BusinessFields } from '@deepseek-ai/dsh-true-north-business/types'
import type {} from './resource.ts'
import css from './InventoryPage.module.css'

type Props = PropsRuntime<'business.suggestion.editor'> & PropsLocale<'trueNorthInventory'>

function text(input: BusinessFields, key: string): string {
  const value = input[key]
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

/**
 * Edit a new physical item while keeping mutation authority in the shared confirmation form.
 * @param props - Suggestion fields, disabled state and user-edit callback.
 * @returns item details and optional initial-stock fields.
 */
export function ItemSuggestionEditor({ input, disabled, onChange, t, useResource }: Props) {
  const inventory = useResource<'true-north-inventory'>('dsh-resource://true-north-inventory/snapshot').value
  const change = (key: string, value: string, numeric = false): void => {
    const { [key]: _previous, ...rest } = input
    onChange(value === '' && numeric ? rest : { ...rest, [key]: numeric ? Number(value) : value })
  }
  const locationName =
    typeof input.locationId === 'string'
      ? (inventory?.locations.find(row => row.id === input.locationId)?.name ?? input.locationId)
      : text(input, 'locationName')
  return (
    <div className={css.form}>
      <fieldset disabled={disabled}>
        <label>
          {t('name')}
          <Input
            value={text(input, 'title')}
            onChange={(event) => {
              change('title', event.target.value)
            }}
          />
        </label>
        <label>
          {t('category')}
          <Input
            value={text(input, 'category')}
            onChange={(event) => {
              change('category', event.target.value)
            }}
          />
        </label>
        <label>
          {t('unit')}
          <Input
            value={text(input, 'unit')}
            onChange={(event) => {
              change('unit', event.target.value)
            }}
          />
        </label>
        <label>
          {t('minStock')}
          <Input
            type="number"
            min={0}
            step="any"
            value={text(input, 'minStock')}
            onChange={(event) => {
              change('minStock', event.target.value, true)
            }}
          />
        </label>
        <label>
          {t('targetStock')}
          <Input
            type="number"
            min={0}
            step="any"
            value={text(input, 'targetStock')}
            onChange={(event) => {
              change('targetStock', event.target.value, true)
            }}
          />
        </label>
        <label>
          {t('initialQuantity')}
          <Input
            type="number"
            min={0}
            step="any"
            value={text(input, 'quantity')}
            onChange={(event) => {
              change('quantity', event.target.value, true)
            }}
          />
        </label>
        <label>
          {t('locationName')}
          <Input
            value={locationName}
            placeholder={t('defaultLocation')}
            onChange={(event) => {
              const { locationId: _id, locationName: _name, ...rest } = input
              onChange(event.target.value.trim() ? { ...rest, locationName: event.target.value } : rest)
            }}
          />
        </label>
        <label>
          {t('note')}
          <textarea
            value={text(input, 'note')}
            onChange={(event) => {
              change('note', event.target.value)
            }}
          />
        </label>
      </fieldset>
    </div>
  )
}

/**
 * Review a stock change against its captured balance version; refresh only after an explicit user action.
 * @param props - Stock proposal, live inventory resource and user-edit callback.
 * @returns current/reviewed stock and editable movement values.
 */
export function MovementSuggestionEditor({ proposal, input, disabled, onChange, t, useResource }: Props) {
  const resource = useResource<'true-north-inventory'>('dsh-resource://true-north-inventory/snapshot')
  const inventory = resource.value
  const item = inventory?.items.find(row => row.id === input.itemId)
  const location =
    typeof input.locationId === 'string'
      ? inventory?.locations.find(row => row.id === input.locationId)
      : inventory?.locations.find(row => row.name === (text(input, 'locationName').trim() || '家'))
  const balance = inventory?.balances.find(row => row.itemId === input.itemId && row.locationId === location?.id)
  const stale =
    proposal.phase === 'draft' && inventory !== undefined && input.expectedRevision !== (balance?.revision ?? 0)
  const quantityKey = input.type === 'adjust' ? 'targetQuantity' : 'quantity'
  return (
    <div className={css.form}>
      {item && item.name !== proposal.title && (
        <p className={css.subject}>
          {t('name')}: {item.name}
        </p>
      )}
      {!inventory && (
        <p className={css.help} role="status">
          {t(resource.status === 'failed' ? 'loadFailed' : 'loading')}
        </p>
      )}
      {inventory && (
        <p className={css.help}>
          {t('currentQuantity')}: {balance?.quantity ?? 0} {item?.unit}
        </p>
      )}
      {stale && (
        <div className={css.form}>
          <p role="alert" className={css.help}>
            {t('reviewStockChanged')}
          </p>
          <Button
            disabled={disabled}
            onClick={() => {
              onChange({ ...input, expectedRevision: balance?.revision ?? 0 })
            }}
          >
            {t('reviewCurrentStock')}
          </Button>
        </div>
      )}
      <fieldset disabled={disabled}>
        <label>
          {t('movementType')}
          <DesignSelect
            aria-label={t('movementType')}
            disabled={disabled}
            value={text(input, 'type')}
            options={[
              { value: 'inbound', label: t('inbound') },
              { value: 'outbound', label: t('outbound') },
              { value: 'adjust', label: t('adjust') },
            ]}
            onChange={(next) => {
              const { quantity, targetQuantity, ...rest } = input
              onChange({
                ...rest,
                type: next,
                [next === 'adjust' ? 'targetQuantity' : 'quantity']: quantity ?? targetQuantity ?? 0,
              })
            }}
          />
        </label>
        <label>
          {t('location')}
          <DesignSelect
            aria-label={t('location')}
            value={location?.id ?? ''}
            disabled={disabled || !inventory}
            options={[
              { value: '', label: text(input, 'locationName') || t('defaultLocation') },
              ...(inventory?.locations.map(row => ({ value: row.id, label: row.name })) ?? []),
            ]}
            onChange={(nextValue) => {
              const { locationId: _id, locationName: _name, ...rest } = input
              const name = text(input, 'locationName')
              const next = nextValue
                ? inventory?.locations.find(row => row.id === nextValue)
                : inventory?.locations.find(row => row.name === (name.trim() || '家'))
              onChange({
                ...rest,
                ...(nextValue && next ? { locationId: next.id } : name.trim() ? { locationName: name } : {}),
                expectedRevision:
                  inventory?.balances.find(row => row.itemId === input.itemId && row.locationId === next?.id)
                    ?.revision ?? 0,
              })
            }}
          />
        </label>
        <label>
          {t('locationName')}
          <Input
            value={
              typeof input.locationId === 'string' ? (location?.name ?? input.locationId) : text(input, 'locationName')
            }
            placeholder={t('defaultLocation')}
            disabled={!inventory}
            onChange={(event) => {
              const { locationId: _id, locationName: _name, ...rest } = input
              const name = event.target.value,
                selected = inventory?.locations.find(row => row.name === (name.trim() || '家'))
              onChange({
                ...rest,
                ...(name.trim() ? { locationName: name } : {}),
                expectedRevision:
                  inventory?.balances.find(row => row.itemId === input.itemId && row.locationId === selected?.id)
                    ?.revision ?? 0,
              })
            }}
          />
        </label>
        <label>
          {t(input.type === 'adjust' ? 'targetQuantity' : 'quantity')}
          <Input
            type="number"
            min={0}
            step="any"
            value={text(input, quantityKey)}
            onChange={(event) => {
              const { [quantityKey]: _previous, ...rest } = input
              onChange(event.target.value === '' ? rest : { ...rest, [quantityKey]: Number(event.target.value) })
            }}
          />
        </label>
        <label>
          {t('note')}
          <textarea
            value={text(input, 'note')}
            onChange={(event) => {
              onChange({ ...input, note: event.target.value })
            }}
          />
        </label>
      </fieldset>
    </div>
  )
}
