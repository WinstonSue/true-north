/** Inventory views and explicit user-command forms. */
import { useEffect, useRef } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import {
  AccentSurface,
  Button,
  Checkbox,
  DesignSelect,
  EmptyState,
  IconArchiveOutlineRegular,
  IconPlusOutlineRegular,
  IconSearchOutlineRegular,
  InlineNotice,
  Input,
  ListSkeleton,
  PanelHeader,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime, PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type {
  InventoryCommand,
  InventoryCommandId,
  InventoryCommandResult,
} from '@deepseek-ai/dsh-true-north-inventory/types'
import { itemEditor, locationEditor, movementEditor, type InventoryEditor as Editor } from './model.ts'
import { InventoryEditorDialog } from './InventoryEditor.tsx'
import type { createInventoryStore } from './store.ts'
import styles from './InventoryPage.module.css'

/** Confirmed business command callback supplied by the plugin owner. */
export interface InventoryActions {
  /** Return to the built-in plugin directory without applying a command. */
  backToPlugins: () => void
  execute: (command: InventoryCommand, id: InventoryCommandId) => Promise<RemoteResult<InventoryCommandResult>>
}

type Props = PropsRuntime<'main'> & PropsRenderFactories &
  PropsLocale<'trueNorthInventory'> &
  InjectFace<InventoryActions> &
  PropsStore<ReturnType<typeof createInventoryStore>>

/**
 * Reuse the native archive glyph for physical inventory navigation.
 * @param props - Sidebar-owned icon dimensions.
 * @returns the decorative inventory icon.
 */
export function InventoryIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconArchiveOutlineRegular size={size} />
}

/**
 * Render stock, location hierarchy and immutable movements with confirmed mutations.
 * @param props - Native resource hook, typed locale and injected command callback.
 * @returns the inventory page.
 */
export function InventoryPage(props: Props) {
  const { t, actions } = props
  const { view, filter, retry, editor, located } = props.useStore(value => value)
  const container = useRef<HTMLElement>(null)
  const focused = useRef(0)
  const setView = actions.view
  const setFilter = actions.filter
  const resource = props.useResource<'true-north-inventory'>(`dsh-resource://true-north-inventory/list?retry=${retry}`)
  const data = resource.value
  const categories = [...new Set(data?.items.flatMap(item => (item.category ? [item.category] : [])) ?? [])].sort()
  const keyword = filter.keyword.trim().toLocaleLowerCase()
  const items =
    data?.items.filter(
      item =>
        (!item.archived || filter.archived) &&
        (!filter.category || item.category === filter.category) &&
        (!filter.low || item.lowStock) &&
        (!keyword ||
          item.name.toLocaleLowerCase().includes(keyword) ||
          item.note?.toLocaleLowerCase().includes(keyword)),
    ) ?? []

  useEffect(() => {
    if (!located || editor || focused.current === located.request) return
    const row = [...(container.current?.querySelectorAll<HTMLElement>('[data-entity-id]') ?? [])].find(
      element => element.dataset.entityId === located.id,
    )
    if (row) {
      row.scrollIntoView({ block: 'nearest' })
      row.focus({ preventScroll: true })
      focused.current = located.request
    }
  }, [data, editor, located])
  const open = (value: Editor): void => {
    actions.open(value, brandString<InventoryCommandId>(randomUUID()))
  }
  return (
    <AccentSurface ref={container} className={styles.page} accent="violet" aria-label={t('title')}>
      <PanelHeader
        back={props.renderFactorySlot('trueNorth.plugins.back', { onBack: props.backToPlugins })}
        title={t('title')}
        actions={(
          <>
            {view === 'items' && (
              <Button
                size="sm"
                variant="primary"
                className={styles.headerAction}
                icon={<IconPlusOutlineRegular size={13} />}
                onClick={() => {
                  open(itemEditor())
                }}
              >
                {t('addItem')}
              </Button>
            )}
            {view === 'locations' && (
              <Button
                size="sm"
                variant="primary"
                className={styles.headerAction}
                icon={<IconPlusOutlineRegular size={13} />}
                onClick={() => {
                  open({ kind: 'location', name: '', parentId: undefined, note: '' })
                }}
              >
                {t('addLocation')}
              </Button>
            )}
          </>
        )}
        tabs={(
          <nav className={styles.viewTabs} aria-label={t('views')}>
            {(['items', 'locations', 'movements'] as const).map(key => (
              <button
                key={key}
                type="button"
                className={styles.viewTab}
                aria-pressed={view === key}
                onClick={() => {
                  setView(key)
                }}
              >
                {t(key)}
              </button>
            ))}
          </nav>
        )}
      />
      <div className={styles.pageScroll}>
        <div className={styles.pageContent}>
          {view === 'items' && (
            <div className={styles.filters}>
              <div className={styles.filterSearch}>
                <Input
                  icon={<IconSearchOutlineRegular size={14} />}
                  aria-label={t('search')}
                  placeholder={t('search')}
                  value={filter.keyword}
                  onChange={(event) => {
                    setFilter({ ...filter, keyword: event.target.value })
                  }}
                />
              </div>
              <div className={styles.filterSelect}>
                <DesignSelect
                  aria-label={t('category')}
                  showSearch
                  value={filter.category}
                  options={[
                    { value: '', label: t('allCategories') },
                    ...categories.map(category => ({ value: category, label: category })),
                  ]}
                  onChange={(category) => {
                    setFilter({ ...filter, category })
                  }}
                />
              </div>
              <Checkbox
                checked={filter.low}
                label={t('onlyLow')}
                onChange={(low) => {
                  setFilter({ ...filter, low })
                }}
              />
              <Checkbox
                checked={filter.archived}
                label={t('showArchived')}
                onChange={(archived) => {
                  setFilter({ ...filter, archived })
                }}
              />
            </div>
          )}
          {resource.status === 'failed' && (
            <div className={styles.bannerNotice}>
              <InlineNotice
                tone="danger"
                action={(
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      actions.reload()
                    }}
                  >
                    {t('retry')}
                  </Button>
                )}
              >
                {t('loadFailed')}
              </InlineNotice>
            </div>
          )}
          <div className={styles.content}>
            {!data && resource.status !== 'failed' ? (
              <ListSkeleton label={t('loading')} />
            ) : data && view === 'items' ? (
              items.length ? (
                <div className={styles.rows}>
                  {items.map(item => (
                    <article
                      className={styles.row}
                      key={item.id}
                      data-entity-id={item.id}
                      tabIndex={-1}
                      aria-current={located?.id === item.id ? 'true' : undefined}
                    >
                      <div className={styles.itemInfo}>
                        <div className={styles.itemTitle}>
                          <h2>{item.name}</h2>
                          {item.lowStock && <Tag tone="warning">{t('lowStock')}</Tag>}
                          {item.archived && <Tag tone="neutral">{t('archived')}</Tag>}
                        </div>
                        <p className={styles.numericText}>
                          <span data-low-stock={item.lowStock || undefined}>{t('total')} {item.totalQuantity} {item.unit}</span>
                          {item.minStock !== null && (
                            <>
                              {' '}
                              · {t('minStock')} {item.minStock}
                            </>
                          )}
                          {item.targetStock !== null && (
                            <>
                              {' '}
                              · {t('targetStock')} {item.targetStock}
                            </>
                          )}
                          {item.restockQuantity > 0 && (
                            <>
                              {' '}
                              · <span data-low-stock={item.lowStock || undefined}>{t('restock')} {item.restockQuantity}</span>
                            </>
                          )}
                        </p>
                        {item.note && <p>{item.note}</p>}
                        <div className={styles.balances}>
                          {data.balances
                            .filter(balance => balance.itemId === item.id)
                            .map(balance => (
                              <span key={balance.locationId}>
                                {data.locations.find(location => location.id === balance.locationId)?.name}:{' '}
                                {balance.quantity} {item.unit}
                              </span>
                            ))}
                        </div>
                      </div>
                      <div className={styles.actions}>
                        <Button
                          size="sm"
                          variant="soft"
                          disabled={item.archived}
                          onClick={() => {
                            open(movementEditor(item, data))
                          }}
                        >
                          {t('move')}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            open(itemEditor(item))
                          }}
                        >
                          {t('edit')}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            open({ kind: 'archive', item })
                          }}
                        >
                          {t(item.archived ? 'restore' : 'archive')}
                        </Button>
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <EmptyState icon={<IconArchiveOutlineRegular size={22} />} title={t('emptyItems')} />
              )
            ) : data && view === 'locations' ? (
              data.locations.length ? (
                <div className={styles.rows}>
                  {data.locations.map(location => (
                    <article
                      className={styles.row}
                      key={location.id}
                      data-entity-id={location.id}
                      tabIndex={-1}
                      aria-current={located?.id === location.id ? 'true' : undefined}
                    >
                      <div className={styles.itemInfo}>
                        <h2>{location.name}</h2>
                        {location.parentId && (
                          <p>
                            {t('parent')}: {data.locations.find(row => row.id === location.parentId)?.name}
                          </p>
                        )}
                        {location.note && <p>{location.note}</p>}
                      </div>
                      <div className={styles.actions}>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            open(locationEditor(location))
                          }}
                        >
                          {t('edit')}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          tone="danger"
                          onClick={() => {
                            open({ kind: 'deleteLocation', location })
                          }}
                        >
                          {t('remove')}
                        </Button>
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <EmptyState icon={<IconArchiveOutlineRegular size={22} />} title={t('emptyLocations')} />
              )
            ) : data && view === 'movements' ? (
              data.movements.length ? (
                <div className={styles.rows}>
                  {data.movements.map(movement => (
                    <article
                      className={styles.row}
                      key={movement.id}
                      data-entity-id={movement.id}
                      tabIndex={-1}
                      aria-current={located?.id === movement.id ? 'true' : undefined}
                    >
                      <div className={styles.itemInfo}>
                        <div className={styles.itemTitle}>
                          <h2>{movement.itemName}</h2>
                          <Tag tone={movement.type === 'inbound' ? 'success' : movement.type === 'outbound' ? 'warning' : 'info'}>
                            {t(movement.type)}
                          </Tag>
                        </div>
                        <p className={styles.numericText}>
                          {movement.locationName} · {t('change')} {movement.quantity}
                        </p>
                        <p className={styles.numericText}>
                          {t('before')} {movement.beforeQty} → {t('after')} {movement.afterQty}
                        </p>
                        {movement.reversesMovementId && (
                          <p>
                            {t('reversesMovement')}{' '}
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                if (movement.reversesMovementId)
                                  actions.locate({ collection: 'movements', id: movement.reversesMovementId })
                              }}
                            >
                              {t('originalMovement')}
                            </Button>
                          </p>
                        )}
                        {movement.note && <p>{movement.note}</p>}
                      </div>
                      <time className={styles.time} dateTime={movement.occurredAt}>
                        {new Date(movement.occurredAt).toLocaleString()}
                      </time>
                    </article>
                  ))}
                </div>
              ) : (
                <EmptyState icon={<IconArchiveOutlineRegular size={22} />} title={t('emptyMovements')} />
              )
            ) : null}
          </div>
        </div>
      </div>
      <InventoryEditorDialog {...{ actions, useStore: props.useStore, t, data, execute: props.execute }} />
    </AccentSurface>
  )
}
