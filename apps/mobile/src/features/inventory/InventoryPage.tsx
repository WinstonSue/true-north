/** Mobile Inventory page: item catalog, locations, stock history, add item & quick stock movement sheets. */
import { useMemo, useRef, useState } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {
  InventoryCommand,
  InventoryCommandId,
  InventoryItem,
  InventoryLocation,
  MovementType,
} from '@deepseek-ai/dsh-true-north-inventory/types'
import { useMobileApp, useMobileResource, useMobileRuntime } from '../../runtime/app-controller.tsx'
import { useMobileNavigation } from '../../router/navigation.tsx'
import {
  Badge,
  BottomSheet,
  Button,
  EmptyState,
  ErrorBanner,
  SearchInput,
  SegmentedControl,
  SkeletonList,
  TopBar,
} from '../../ui/Components.tsx'
import { IconInventory, IconPlus } from '../../ui/Icons.tsx'

function newInvCommandId(): InventoryCommandId {
  return brandString<InventoryCommandId>(`mob-inv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`)
}

export function InventoryPage() {
  const { t, pushToast } = useMobileApp()
  const runtime = useMobileRuntime()
  const { pop } = useMobileNavigation()

  const snap = useMobileResource('true-north-inventory', 'dsh-resource://true-north-inventory/snapshot')
  const data = snap.value

  const [subTab, setSubTab] = useState<'items' | 'locations' | 'movements'>('items')
  const [query, setQuery] = useState('')
  const attempts = useRef(new Map<string, ReturnType<typeof newInvCommandId>>())
  const [busy, setBusy] = useState(false)

  // Add Item sheet
  const [editItem, setEditItem] = useState<InventoryItem | null>(null)
  const [location, setLocation] = useState<{ record?: InventoryLocation; name: string; parent: string } | null>(null)
  const [balances, setBalances] = useState(data?.balances)
  function path(loc: InventoryLocation): string {
    const parts = [loc.name]
    let parent = loc.parentId
    const visited = new Set([loc.id])
    while (parent && !visited.has(parent)) {
      const next = data?.locations.find(item => item.id === parent)
      if (!next) break
      visited.add(next.id)
      parts.unshift(next.name)
      parent = next.parentId
    }
    return parts.join(' / ')
  }
  const options = data?.locations.map(loc => (
    <option key={loc.id} value={loc.id}>
      {path(loc)}
    </option>
  ))
  const [showAddItem, setShowAddItem] = useState(false)
  const [itemName, setItemName] = useState('')
  const [itemUnit, setItemUnit] = useState('')
  const [itemQty, setItemQty] = useState('')
  const [itemLocation, setItemLocation] = useState('')

  // Stock Movement sheet
  const [moveItem, setMoveItem] = useState<InventoryItem | null>(null)
  const [destination, setDestination] = useState('')
  const [moveType, setMoveType] = useState<MovementType | 'transfer'>('inbound')
  const [moveQty, setMoveQty] = useState('1')
  const [moveLocation, setMoveLocation] = useState('')

  const execute = async (command: InventoryCommand): Promise<boolean> => {
    if (!runtime) return false
    setBusy(true)
    try {
      const key = JSON.stringify(command)
      const request = attempts.current.get(key) ?? newInvCommandId()
      attempts.current.set(key, request)
      const res = await runtime.ctx.remote.trueNorthInventory.execute(command, request)
      if (!res.ok) throw new Error(res.error.message)
      attempts.current.delete(key)
      if (res.value.status === 'rejected') throw new Error(res.value.code)
      if (res.value.status === 'notFound') throw new Error(t('noData'))
      if (res.value.status === 'conflict') throw new Error(t('recordConflict'))
      return true
    } catch (error) {
      pushToast(error instanceof Error ? error.message : t('settingsOperationFailed'), 'danger')
      return false
    } finally {
      setBusy(false)
    }
  }

  const filteredItems = useMemo(() => {
    if (!data) return []
    const q = query.trim().toLowerCase()
    return data.items.filter(
      item =>
        !item.archived && (!q || item.name.toLowerCase().includes(q) || (item.category ?? '').toLowerCase().includes(q)),
    )
  }, [data, query])

  const handleCreateItem = async (): Promise<void> => {
    const name = itemName.trim()
    if (!name) return
    const qty = Number(itemQty)
    const selected = data?.locations.find(loc => loc.id === itemLocation)
    const ok = await execute(
      editItem
        ? {
          kind: 'updateItem',
          id: editItem.id,
          expectedRevision: editItem.revision,
          input: { name, unit: itemUnit.trim() || editItem.unit },
        }
        : {
          kind: 'createItem',
          input: {
            name,
            ...(itemUnit.trim() ? { unit: itemUnit.trim() } : {}),
            ...(Number.isFinite(qty) && qty > 0 ? { quantity: qty } : {}),
            ...(selected ? { locationId: selected.id } : {}),
          },
        },
    )
    if (ok) {
      setShowAddItem(false)
      setItemName('')
      setItemUnit('')
      setItemQty('')
      setItemLocation('')
      pushToast(t('settingsSavedToast'), 'success')
    }
  }

  const handleRecordMovement = async (): Promise<void> => {
    if (!moveItem) return
    const qty = Number(moveQty)
    if (!Number.isFinite(qty) || qty < 0) return
    const from = data?.locations.find(loc => loc.id === moveLocation)?.id
    const to = data?.locations.find(loc => loc.id === destination)?.id
    const revision = (id: string) =>
      balances?.find(row => row.itemId === moveItem.id && row.locationId === id)?.revision ?? 0
    let command: InventoryCommand
    if (moveType === 'transfer') {
      if (!from || !to || from === to) return
      command = {
        kind: 'transferStock', itemId: moveItem.id, from, to, quantity: qty,
        fromRevision: revision(from), toRevision: revision(to),
      }
    } else {
      command = {
        kind: 'recordMovement', itemId: moveItem.id, type: moveType,
        ...(moveType === 'adjust' ? { targetQuantity: qty } : { quantity: qty }),
        ...(from ? { locationId: from, expectedRevision: revision(from) } : {}),
      }
    }
    const ok = await execute(command)
    if (ok) {
      setMoveItem(null)
      pushToast(t('settingsSavedToast'), 'success')
    }
  }

  return (
    <div className="tnm-shell tnm-page" data-dsw-accent="violet">
      <TopBar
        title={t('hubInventory')}
        onBack={pop}
        right={
          <button
            type="button"
            className="tnm-icon-btn"
            aria-label={t('inventoryNewItem')}
            onClick={() => {
              setEditItem(null)
              setItemName('')
              setItemUnit('')
              setItemLocation('')
              setItemQty('')
              setShowAddItem(true)
            }}
          >
            <IconPlus size={20} />
          </button>
        }
      />

      <div className="tnm-scroll">
        <div className="tnm-stack">
          <SegmentedControl
            value={subTab}
            options={[
              { value: 'items', label: t('inventoryTabItems') },
              { value: 'locations', label: t('inventoryTabLocations') },
              { value: 'movements', label: t('inventoryTabMovements') },
            ]}
            onChange={setSubTab}
          />

          {snap.status === 'failed' && snap.failure ? <ErrorBanner message={snap.failure.message} /> : null}

          {snap.status === 'loading' && !data ? (
            <SkeletonList count={4} />
          ) : data ? (
            <>
              {subTab === 'items' ? (
                <div className="tnm-stack">
                  <SearchInput value={query} placeholder={t('search')} onChange={setQuery} />
                  {filteredItems.length === 0 ? (
                    <EmptyState icon={<IconInventory size={22} />} title={t('noData')} />
                  ) : (
                    filteredItems.map(item => (
                      <div key={item.id} className="tnm-card tnm-row-between">
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="tnm-title-md">{item.name}</div>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setEditItem(item)
                              setItemName(item.name)
                              setItemUnit(item.unit)
                              setShowAddItem(true)
                            }}
                          >
                            {t('edit')}
                          </Button>
                          <div className="tnm-row-wrap" style={{ marginTop: 4 }}>
                            <Badge tone={item.lowStock ? 'warning' : 'accent'}>
                              {String(item.totalQuantity)} {item.unit}
                            </Badge>
                            {item.lowStock ? <Badge tone="danger">{t('inventoryLowStock')}</Badge> : null}
                            {item.category ? <span className="tnm-meta">{item.category}</span> : null}
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setMoveItem(item)
                            setMoveType('inbound')
                            setDestination('')
                            setMoveQty('1')
                            setBalances(data.balances)
                            setMoveLocation(
                              data.balances.find(row => row.itemId === item.id && row.quantity > 0)?.locationId ??
                                data.locations[0]?.id ??
                                '',
                            )
                          }}
                        >
                          {t('inventoryRecordMove')}
                        </Button>
                      </div>
                    ))
                  )}
                </div>
              ) : null}

              {subTab === 'locations' ? (
                <div className="tnm-stack">
                  <Button onClick={() => setLocation({ name: '', parent: '' })}>
                    {t('create')} · {t('inventoryLocation')}
                  </Button>
                  {data.locations.length === 0 ? (
                    <EmptyState title={t('noData')} />
                  ) : (
                    data.locations.map((loc) => {
                      const count = data.balances.filter(b => b.locationId === loc.id && b.quantity > 0).length
                      return (
                        <div key={loc.id} className="tnm-card tnm-row-between">
                          <div>
                            <div className="tnm-title-md">{path(loc)}</div>
                            <Button
                              size="sm"
                              onClick={() => setLocation({ record: loc, name: loc.name, parent: loc.parentId ?? '' })}
                            >
                              {t('edit')}
                            </Button>
                            {loc.note ? <div className="tnm-meta">{loc.note}</div> : null}
                          </div>
                          <Badge>{String(count)}</Badge>
                        </div>
                      )
                    })
                  )}
                </div>
              ) : null}

              {subTab === 'movements' ? (
                <div className="tnm-stack">
                  {data.movements.length === 0 ? (
                    <EmptyState title={t('noData')} />
                  ) : (
                    data.movements.slice(0, 40).map(mv => (
                      <div key={mv.id} className="tnm-card tnm-row-between">
                        <div>
                          <div className="tnm-title-md">{mv.itemName}</div>
                          <div className="tnm-meta">
                            {mv.locationName} · {mv.occurredAt.slice(0, 10)}
                          </div>
                        </div>
                        <Badge tone={mv.type === 'inbound' ? 'success' : mv.type === 'outbound' ? 'warning' : 'info'}>
                          {mv.beforeQty} → {mv.afterQty}
                        </Badge>
                      </div>
                    ))
                  )}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      <BottomSheet open={!!location} title={t('inventoryLocation')} onClose={() => setLocation(null)}>
        {location && (
          <div className="tnm-stack">
            <label>
              {t('inventoryLocation')}
              <input
                className="tnm-input"
                value={location.name}
                onChange={e => setLocation({ ...location, name: e.target.value })}
              />
            </label>
            <label>
              {t('parentLocation')}
              <select
                className="tnm-input"
                value={location.parent}
                onChange={e => setLocation({ ...location, parent: e.target.value })}
              >
                <option value="">—</option>
                {options}
              </select>
            </label>
            <Button
              disabled={busy || !location.name.trim()}
              onClick={() => {
                const parentId = data?.locations.find(loc => loc.id === location.parent)?.id
                const name = location.name.trim()
                void execute(
                  location.record
                    ? {
                      kind: 'updateLocation',
                      id: location.record.id,
                      expectedRevision: location.record.revision,
                      input: { name, parentId: parentId ?? null },
                    }
                    : { kind: 'createLocation', input: { name, ...(parentId ? { parentId } : {}) } },
                ).then((ok) => {
                  if (ok) setLocation(null)
                })
              }}
            >
              {t('save')}
            </Button>
          </div>
        )}
      </BottomSheet>
      {/* Add Item Sheet */}
      <BottomSheet
        open={showAddItem}
        title={editItem ? t('edit') : t('inventoryNewItem')}
        onClose={() => {
          setShowAddItem(false)
        }}
        footer={
          <Button
            block
            variant="primary"
            disabled={busy || !itemName.trim()}
            onClick={() => {
              void handleCreateItem()
            }}
          >
            {editItem ? t('save') : t('create')}
          </Button>
        }
      >
        <div className="tnm-stack">
          <div className="tnm-field">
            <label className="tnm-label">{t('inventoryTabItems')}</label>
            <input
              type="text"
              className="tnm-input"
              value={itemName}
              onChange={(e) => {
                setItemName(e.target.value)
              }}
            />
          </div>
          <div className="tnm-field">
            <label className="tnm-label">
              {t('inventoryUnit')} ({t('optional')})
            </label>
            <input
              type="text"
              className="tnm-input"
              value={itemUnit}
              onChange={(e) => {
                setItemUnit(e.target.value)
              }}
            />
          </div>
          {!editItem && (
            <>
              {' '}
              <div className="tnm-field">
                <label className="tnm-label">
                  {t('inventoryQuantity')} ({t('optional')})
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  className="tnm-input"
                  value={itemQty}
                  onChange={(e) => {
                    setItemQty(e.target.value)
                  }}
                />
              </div>
              <div className="tnm-field">
                <label className="tnm-label">
                  {t('inventoryLocation')} ({t('optional')})
                </label>
                <select className="tnm-input" value={itemLocation} onChange={e => setItemLocation(e.target.value)}>
                  <option value="">—</option>
                  {options}
                </select>
              </div>
            </>
          )}
        </div>
      </BottomSheet>

      {/* Quick Movement Sheet */}
      <BottomSheet
        open={moveItem !== null}
        title={moveItem ? `${t('inventoryRecordMove')} · ${moveItem.name}` : t('inventoryRecordMove')}
        onClose={() => {
          setMoveItem(null)
        }}
        footer={
          <Button
            block
            variant="primary"
            disabled={
              busy ||
              !moveQty ||
              (moveType === 'transfer' && (!destination || !moveLocation || destination === moveLocation))
            }
            onClick={() => {
              void handleRecordMovement()
            }}
          >
            {t('confirm')}
          </Button>
        }
      >
        <div className="tnm-stack">
          <SegmentedControl
            value={moveType}
            options={[
              { value: 'inbound', label: t('inventoryMoveIn') },
              { value: 'outbound', label: t('inventoryMoveOut') },
              { value: 'adjust', label: t('inventoryMoveAdjust') },
              ...(data?.canTransfer && data.locations.length > 1
                ? [{ value: 'transfer' as const, label: t('moveItem') }]
                : []),
            ]}
            onChange={setMoveType}
          />
          <div className="tnm-field">
            <label className="tnm-label">{t('inventoryQuantity')}</label>
            <input
              type="number"
              inputMode="decimal"
              className="tnm-input"
              value={moveQty}
              onChange={(e) => {
                setMoveQty(e.target.value)
              }}
            />
          </div>
          <div className="tnm-field">
            <label className="tnm-label">{t('inventoryLocation')}</label>
            <select className="tnm-input" value={moveLocation} onChange={e => setMoveLocation(e.target.value)}>
              <option value="">—</option>
              {options}
            </select>
            {moveType === 'transfer' && (
              <label>
                {t('travelDestination')}
                <select className="tnm-input" value={destination} onChange={e => setDestination(e.target.value)}>
                  <option value="">—</option>
                  {options}
                </select>
              </label>
            )}
          </div>
        </div>
      </BottomSheet>
    </div>
  )
}
