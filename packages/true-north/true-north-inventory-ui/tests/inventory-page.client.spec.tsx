// @vitest-environment jsdom
/** User confirmation, recovery and optimistic-concurrency behavior of the native inventory forms. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { InventoryPage, type InventoryActions } from '../src/client/InventoryPage.tsx'
import { createInventoryStore, inventoryLocation } from '../src/client/store.ts'
import { en } from '../src/client/locales.ts'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { TrueNorthEntityId } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import type {
  InventoryCommandId,
  InventoryMovementId,
  InventoryItemId,
  InventoryLocationId,
  InventorySnapshot,
} from '@deepseek-ai/dsh-true-north-inventory/types'
import type {} from '../src/client/index.ts'
import type {} from '../src/client/resource.ts'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
import type { ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'

const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  if (originalScroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll)
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
})

function snapshot(): InventorySnapshot {
  const itemId = 'item' as InventoryItemId
  const locationId = 'kitchen' as InventoryLocationId
  const common = { createdAt: '2026-11-13T00:00:00.000Z', updatedAt: '2026-11-13T00:00:00.000Z', revision: 1 }
  return {
    items: [
      {
        ...common,
        id: itemId,
        name: 'Filter cartridge',
        category: 'Kitchen',
        unit: 'pcs',
        minStock: 2,
        targetStock: 5,
        note: 'Under sink',
        archived: false,
        totalQuantity: 1,
        restockQuantity: 4,
        lowStock: true,
      },
    ],
    locations: [{ ...common, id: locationId, name: 'Kitchen', parentId: null, note: null }],
    balances: [{ itemId, locationId, quantity: 1, revision: 3 }],
    movements: [],
  }
}

function mount(execute: InventoryActions['execute'], data = snapshot(), store = createInventoryStore().create()) {
  function unused(): never {
    throw new Error('Inventory page does not read this framework seat')
  }
  const values: Partial<ResourceProtocolMap> = { 'true-north-inventory': data }
  function useResource<P extends keyof ResourceProtocolMap>(address: string): ResourceSnapshot<ResourceProtocolMap[P]> {
    const protocol = new URL(address).hostname as P
    return { status: 'live', value: values[protocol], failure: undefined }
  }
  const props: Parameters<typeof InventoryPage>[0] = {
    backToPlugins: () => {},
    renderFactorySlot: () => null,
    t: makeTranslate(en),
    execute,
    actions: store.actions,
    useStore: bindSnapshotSelector(store),
    useResource,
    usePanelInfo: unused,
    useRemoteAccess: unused,
    useSessions: unused,
    useSessionStatus: unused,
    useSessionRetainInfo: unused,
    useWorkspaces: unused,
    useSessionAccess: unused,
    useWorkspaceAccess: unused,
    useContextMenu: unused,
  }
  return render(<InventoryPage {...props} />)
}

it('filters local items and keeps stock changes behind an explicit submit', () => {
  const execute = vi.fn<InventoryActions['execute']>()
  mount(execute)
  expect(screen.getByRole('heading', { name: 'Filter cartridge' })).toBeDefined()
  fireEvent.change(screen.getByRole('textbox', { name: en.search }), { target: { value: 'missing' } })
  expect(screen.queryByRole('heading', { name: 'Filter cartridge' })).toBeNull()
  fireEvent.change(screen.getByRole('textbox', { name: en.search }), { target: { value: 'sink' } })
  fireEvent.click(screen.getByRole('button', { name: en.move }))
  expect(execute).not.toHaveBeenCalled()
  const dialog = screen.getByRole('dialog', { name: en.move })
  expect(within(dialog).getByText(`${en.currentQuantity}: 1 pcs`)).toBeDefined()
  fireEvent.click(within(dialog).getByRole('button', { name: en.cancel }))
  expect(execute).not.toHaveBeenCalled()
})

it('retries the identical command identity after an unconfirmed transport result', async () => {
  const execute = vi
    .fn<InventoryActions['execute']>()
    .mockResolvedValueOnce({ ok: false, error: new RemoteError('inventory/storage', 'temporary failure', {}) })
    .mockResolvedValueOnce({
      ok: true,
      value: {
        status: 'noop',
        resource: { uri: 'tn://inventory/items/created', revision: 1 },
        output: { id: 'created' },
      },
    })
  mount(execute)
  fireEvent.click(screen.getByRole('button', { name: en.addItem }))
  const dialog = screen.getByRole('dialog', { name: en.addItem })
  fireEvent.change(within(dialog).getByRole('textbox', { name: en.name }), { target: { value: 'Water' } })
  fireEvent.change(within(dialog).getByRole('spinbutton', { name: en.initialQuantity }), { target: { value: '5' } })
  fireEvent.click(within(dialog).getByRole('button', { name: en.save }))
  await waitFor(() => {
    expect(within(dialog).getByRole('alert').textContent).toBe(en.saveFailed)
  })
  expect(within(dialog).getByRole('textbox', { name: en.name }).matches(':disabled')).toBe(true)
  fireEvent.click(within(dialog).getByRole('button', { name: en.retry }))
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  expect(execute).toHaveBeenCalledTimes(2)
  expect(execute.mock.calls[0]).toEqual(execute.mock.calls[1])
  expect(execute.mock.calls[0]?.[0]).toMatchObject({ kind: 'createItem', input: { name: 'Water', quantity: 5 } })
})

it('submits the selected balance revision and retains a conflicted draft for review', async () => {
  const execute = vi
    .fn<InventoryActions['execute']>()
    .mockResolvedValue({ ok: true, value: { status: 'conflict', expectedRevision: 3, actualRevision: 4 } })
  mount(execute)
  fireEvent.click(screen.getByRole('button', { name: en.move }))
  const dialog = screen.getByRole('dialog', { name: en.move })
  const movementField = within(dialog).getByRole('combobox', { name: en.movementType })
  fireEvent.mouseDown(movementField)
  fireEvent.click(
    Array.from(document.querySelectorAll<HTMLElement>('[class*="-select-item-option"]'))
      .filter(item => item.getAttribute('title') === en.outbound)
      .at(-1)!,
  )
  fireEvent.change(within(dialog).getByRole('spinbutton', { name: en.quantity }), { target: { value: '1' } })
  fireEvent.click(within(dialog).getByRole('button', { name: en.save }))
  await waitFor(() => {
    expect(within(dialog).getByRole('alert').textContent).toBe(en.conflict)
  })
  expect(execute.mock.calls[0]?.[0]).toMatchObject({
    kind: 'recordMovement',
    type: 'outbound',
    quantity: 1,
    expectedRevision: 3,
  })
  expect(within(dialog).getByRole<HTMLInputElement>('spinbutton', { name: en.quantity }).value).toBe('1')
})

it('keeps an occupied location and its delete confirmation visible after rejection', async () => {
  const execute = vi
    .fn<InventoryActions['execute']>()
    .mockResolvedValue({ ok: true, value: { status: 'rejected', code: 'locationOccupied' } })
  mount(execute)
  fireEvent.click(screen.getByRole('button', { name: en.locations }))
  fireEvent.click(screen.getByRole('button', { name: en.remove }))
  const dialog = screen.getByRole('dialog', { name: en.deleteTitle })
  fireEvent.click(within(dialog).getByRole('button', { name: en.remove }))
  await waitFor(() => {
    expect(within(dialog).getByRole('alert').textContent).toBe(en.locationOccupied)
  })
  expect(screen.getByRole('heading', { name: 'Kitchen' })).toBeDefined()
})

it('preserves an uncertain request across unmount and exact-record navigation', async () => {
  const execute = vi
    .fn<InventoryActions['execute']>()
    .mockRejectedValueOnce(new Error('Connection lost after submission'))
    .mockResolvedValueOnce({
      ok: true,
      value: {
        status: 'noop',
        resource: { uri: 'tn://inventory/items/created', revision: 1 },
        output: { id: 'created' },
      },
    })
  const store = createInventoryStore().create()
  const first = mount(execute, snapshot(), store)
  fireEvent.click(screen.getByRole('button', { name: en.addItem }))
  fireEvent.change(screen.getByRole('textbox', { name: en.name }), { target: { value: 'Water' } })
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: en.save }))
  await waitFor(() => {
    expect(screen.getByRole('alert').textContent).toBe(en.saveFailed)
  })
  const firstRequest = store.getSnapshot().pending
  first.unmount()
  store.actions.locate({ collection: 'locations', id: 'kitchen' })
  mount(execute, snapshot(), store)
  const dialog = screen.getByRole('dialog', { name: en.addItem })
  expect(within(dialog).getByRole<HTMLInputElement>('textbox', { name: en.name }).value).toBe('Water')
  expect(within(dialog).getByRole('button', { name: en.cancel }).matches(':disabled')).toBe(true)
  expect(store.getSnapshot().pending).toEqual(firstRequest)
  fireEvent.click(within(dialog).getByRole('button', { name: en.retry }))
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  expect(execute.mock.calls[1]).toEqual(execute.mock.calls[0])
  expect(screen.getByRole('heading', { name: 'Kitchen' })).toBeDefined()
})

it('resolves exact collection membership and reveals an archived row without filters', async () => {
  const data = snapshot()
  const item = data.items[0]
  if (!item) throw new Error('Fixture requires an inventory item')
  item.archived = true
  const target = { namespace: 'inventory', collection: 'items', id: brandString<TrueNorthEntityId>(item.id) }
  expect(inventoryLocation(data, { ...target, collection: 'locations' })).toBeUndefined()
  expect(inventoryLocation(data, { ...target, namespace: 'expense' })).toBeUndefined()
  expect(inventoryLocation(data, { ...target, id: brandString<TrueNorthEntityId>('missing') })).toBeUndefined()
  const location = inventoryLocation(data, target)
  if (!location) throw new Error('Exact archived resource must resolve')
  const store = createInventoryStore().create()
  store.actions.filter({ keyword: 'missing', category: 'other', low: true, archived: false })
  mount(vi.fn<InventoryActions['execute']>(), data, store)
  expect(screen.queryByRole('heading', { name: item.name })).toBeNull()
  act(() => {
    store.actions.locate(location)
  })
  await waitFor(() => {
    const row = screen.getByRole('heading', { name: item.name }).closest('article')
    expect(document.activeElement).toBe(row)
    expect(row?.getAttribute('aria-current')).toBe('true')
  })
})

it('identifies a reversing movement and focuses its immutable original without writing stock', async () => {
  const data = snapshot()
  const item = data.items[0],
    location = data.locations[0],
    balance = data.balances[0]
  if (!item || !location || !balance) throw new Error('Fixture requires stock and location')
  item.totalQuantity = 0
  item.restockQuantity = 5
  item.revision = 3
  balance.quantity = 0
  balance.revision = 2
  const original = {
    id: brandString<InventoryMovementId>('original'),
    itemId: item.id,
    itemName: item.name,
    locationId: location.id,
    locationName: location.name,
    type: 'inbound' as const,
    quantity: 1,
    beforeQty: 0,
    afterQty: 1,
    note: null,
    occurredAt: '2026-11-13T00:00:00.000Z',
    commandId: brandString<InventoryCommandId>('receive'),
    reversesMovementId: null,
    itemRevision: 2,
    balanceRevision: 1,
  }
  const reversal = {
    ...original,
    id: brandString<InventoryMovementId>('reversal'),
    type: 'outbound' as const,
    beforeQty: 1,
    afterQty: 0,
    commandId: brandString<InventoryCommandId>('reverse'),
    reversesMovementId: original.id,
    itemRevision: 3,
    balanceRevision: 2,
  }
  data.movements = [reversal, original]
  const store = createInventoryStore().create()
  store.actions.view('movements')
  const execute = vi.fn<InventoryActions['execute']>()
  mount(execute, data, store)
  expect(screen.getByText(en.reversesMovement)).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: en.originalMovement }))
  await waitFor(() => {
    const row = document.querySelector('[data-entity-id="original"]')
    expect(document.activeElement).toBe(row)
    expect(row?.getAttribute('aria-current')).toBe('true')
  })
  expect(execute).not.toHaveBeenCalled()
})
