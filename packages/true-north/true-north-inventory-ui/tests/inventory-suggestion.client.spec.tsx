// @vitest-environment jsdom
/** A location-name edit reviews the selected balance while confirmation remains with the shared owner. */
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots'
import type { ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { BusinessFields, BusinessKindId, BusinessProposalId } from '@deepseek-ai/dsh-true-north-business/types'
import type {
  InventoryItemId,
  InventoryLocationId,
  InventorySnapshot,
} from '@deepseek-ai/dsh-true-north-inventory/types'
import { MovementSuggestionEditor } from '../src/client/SuggestionEditor.tsx'
import { en } from '../src/client/locales.ts'
import type {} from '../src/client/index.ts'

type Props = Parameters<typeof MovementSuggestionEditor>[0]
afterEach(cleanup)
const itemId = brandString<InventoryItemId>('filter'),
  kitchen = brandString<InventoryLocationId>('kitchen'),
  home = brandString<InventoryLocationId>('home')
const common = { revision: 1, createdAt: '2026-11-14T00:00:00Z', updatedAt: '2026-11-14T00:00:00Z' }
const snapshot: InventorySnapshot = {
  items: [
    {
      ...common,
      id: itemId,
      name: 'Filter',
      unit: 'pcs',
      category: null,
      minStock: null,
      targetStock: null,
      note: null,
      archived: false,
      totalQuantity: 10,
      restockQuantity: 0,
      lowStock: false,
    },
  ],
  locations: [
    { ...common, id: kitchen, name: 'Kitchen', parentId: null, note: null },
    { ...common, id: home, name: '家', parentId: null, note: null },
  ],
  balances: [
    { itemId, locationId: kitchen, quantity: 4, revision: 3 },
    { itemId, locationId: home, quantity: 6, revision: 5 },
  ],
  movements: [],
}
function fixture(input: BusinessFields, disabled = false, available = true) {
  const changed = vi.fn<(input: BusinessFields) => void>()
  function unused(): never {
    throw new Error('The inventory suggestion does not consume this framework seat')
  }
  function useResource<P extends keyof ResourceProtocolMap>(): ResourceSnapshot<ResourceProtocolMap[P]> {
    const values: Partial<ResourceProtocolMap> = available ? { 'true-north-inventory': snapshot } : {}
    return { status: available ? 'live' : 'loading', value: values['true-north-inventory' as P], failure: undefined }
  }
  function Preview() {
    const [fields, setFields] = useState(input)
    const props: Props = {
      input: fields,
      disabled,
      onChange(value) {
        changed(value)
        setFields(value)
      },
      proposal: {
        id: brandString<BusinessProposalId>('movement'),
        kind: brandString<BusinessKindId>('inventory.record-movement'),
        revision: 1,
        turn: 1,
        title: 'Filter',
        input,
        phase: 'draft',
      },
      t: makeTranslate(en),
      useResource,
      sessionId: brandString<Props['sessionId']>('session'),
      useSession: unused,
      useProjection: unused,
      useAccess: unused,
      useConversation: unused,
      useTrajectory: unused,
      useInput: unused,
      useChat: unused,
      inputActions: {
        insertQuote: unused,
        captureInsertion: unused,
        insertText: unused,
        setDraft: unused,
        persistDraft: unused,
        addAttachments: unused,
        removeAttachment: unused,
        pruneAttachments: unused,
        submit: unused,
      },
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
    return <MovementSuggestionEditor {...props} />
  }
  render(<Preview />)
  return changed
}
const movement = { itemId, type: 'outbound', quantity: 1, locationId: kitchen, expectedRevision: 3 }

it('lets the user name a new location and drops the previous id and balance revision', () => {
  const changed = fixture(movement)
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: en.locationName }).value).toBe('Kitchen')
  fireEvent.change(screen.getByRole('textbox', { name: en.locationName }), { target: { value: 'Garage' } })
  expect(changed).toHaveBeenLastCalledWith({
    itemId,
    type: 'outbound',
    quantity: 1,
    locationName: 'Garage',
    expectedRevision: 0,
  })
  expect(screen.getByText(`${en.currentQuantity}: 0 pcs`)).toBeTruthy()
})

it('reviews an existing named balance and the actual default balance after clearing the name', () => {
  const { locationId: _location, ...named } = movement
  const changed = fixture({ ...named, locationName: 'Garage', expectedRevision: 0 })
  fireEvent.change(screen.getByRole('textbox', { name: en.locationName }), { target: { value: ' Kitchen ' } })
  expect(changed).toHaveBeenLastCalledWith({
    itemId,
    type: 'outbound',
    quantity: 1,
    locationName: ' Kitchen ',
    expectedRevision: 3,
  })
  expect(screen.getByText(`${en.currentQuantity}: 4 pcs`)).toBeTruthy()
  fireEvent.change(screen.getByRole('textbox', { name: en.locationName }), { target: { value: '' } })
  expect(changed).toHaveBeenLastCalledWith({ itemId, type: 'outbound', quantity: 1, expectedRevision: 5 })
  expect(screen.getByText(`${en.currentQuantity}: 6 pcs`)).toBeTruthy()
})

it('switches an id-selected location to the real default balance rather than assuming an absent balance', () => {
  const changed = fixture(movement)
  fireEvent.mouseDown(screen.getByRole('combobox', { name: en.location }))
  fireEvent.click(
    Array.from(document.querySelectorAll<HTMLElement>('[class*="-select-item-option"]'))
      .filter(item => item.getAttribute('title') === en.defaultLocation)
      .at(-1)!,
  )
  expect(changed).toHaveBeenLastCalledWith({ itemId, type: 'outbound', quantity: 1, expectedRevision: 5 })
})

it('keeps a stale balance explicit while quantity edits preserve the original reviewed revision', () => {
  const changed = fixture({ itemId, type: 'outbound', quantity: 1, locationName: ' Kitchen ', expectedRevision: 2 })
  expect(screen.getByRole('alert').textContent).toBe(en.reviewStockChanged)
  fireEvent.change(screen.getByRole('spinbutton', { name: en.quantity }), { target: { value: '2' } })
  expect(changed).toHaveBeenLastCalledWith({
    itemId,
    type: 'outbound',
    quantity: 2,
    locationName: ' Kitchen ',
    expectedRevision: 2,
  })
  fireEvent.click(screen.getByRole('button', { name: en.reviewCurrentStock }))
  expect(changed).toHaveBeenLastCalledWith({
    itemId,
    type: 'outbound',
    quantity: 2,
    locationName: ' Kitchen ',
    expectedRevision: 3,
  })
})

it('keeps location fields disabled while an outcome is unresolved or the stock resource is absent', () => {
  fixture(movement, true)
  expect(screen.getByRole('textbox', { name: en.locationName }).matches(':disabled')).toBe(true)
  cleanup()
  fixture(movement, false, false)
  expect(screen.getByRole('textbox', { name: en.locationName }).matches(':disabled')).toBe(true)
  expect(screen.getByRole('combobox', { name: en.location }).matches(':disabled')).toBe(true)
})
