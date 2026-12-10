/** Renderer-owned record navigation and exact, unfinished inventory submissions. */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type {
  InventoryCommand,
  InventoryCommandId,
  InventoryCommandResult,
  InventorySnapshot,
} from '@deepseek-ai/dsh-true-north-inventory/types'
import type { TrueNorthEntityTarget } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import type { InventoryEditor, InventoryView } from './model.ts'
import type { InventoryLocaleKey } from './locales.ts'

interface Request {
  command: InventoryCommand
  id: InventoryCommandId
}
interface State {
  view: InventoryView
  filter: { keyword: string; category: string; low: boolean; archived: boolean }
  retry: number
  located: { id: string; request: number } | undefined
  editor: InventoryEditor | undefined
  draftId: InventoryCommandId | undefined
  pending: Request | undefined
  busy: boolean
  error: InventoryLocaleKey | undefined
}
type InventoryStore = EngineStoreHandle<State, {
  view: (draft: State, view: InventoryView) => void
  filter: (draft: State, filter: State['filter']) => void
  reload: (draft: State) => void
  locate: (draft: State, target: { collection: InventoryView; id: string }) => void
  open: (draft: State, editor: InventoryEditor, id: InventoryCommandId) => void
  edit: (draft: State, editor: InventoryEditor) => void
  close: (draft: State) => void
  begin: (draft: State, request: Request) => void
  uncertain: (draft: State, id: InventoryCommandId) => void
  settled: (draft: State, id: InventoryCommandId, result: InventoryCommandResult) => void
}>
const failureKeys = {
  notCompensatable: 'notCompensatable',
  nameRequired: 'nameRequired',
  invalidQuantity: 'invalidQuantity',
  insufficientStock: 'insufficientStock',
  archived: 'archivedError',
  locationOccupied: 'locationOccupied',
  locationHasChildren: 'locationHasChildren',
  locationCycle: 'locationCycle',
  idempotencyCollision: 'idempotencyCollision',
} as const satisfies Record<string, InventoryLocaleKey>

/**
 * Resolve an existing inventory record without substituting another collection or record.
 * @param snapshot - Current authoritative inventory snapshot, including archived items.
 * @param target - Validated product link.
 * @returns the exact collection and record, or absence for unsupported or deleted resources.
 */
export function inventoryLocation(
  snapshot: InventorySnapshot,
  target: TrueNorthEntityTarget,
): { collection: InventoryView; id: string } | undefined {
  if (target.namespace !== 'inventory') return undefined
  const id: string = target.id
  switch (target.collection) {
    case 'items':
    case 'locations':
    case 'movements':
      return snapshot[target.collection].some(row => row.id === id)
        ? { collection: target.collection, id: target.id }
        : undefined
    default:
      return undefined
  }
}

/**
 * Declare retained navigation and forms; uncertain requests stay frozen until their identical retry settles.
 * @returns the handle mounted once in the native main-panel registration.
 */
export function createInventoryStore(): InventoryStore {
  return defineStore({
    init: (): State => ({
      view: 'items',
      filter: { keyword: '', category: '', low: false, archived: false },
      retry: 0,
      located: undefined,
      editor: undefined,
      draftId: undefined,
      pending: undefined,
      busy: false,
      error: undefined,
    }),
    actions: {
      view: (d, view: InventoryView) => {
        d.view = view
        d.located = undefined
      },
      filter: (d, filter: State['filter']) => {
        d.filter = filter
        d.located = undefined
      },
      reload: (d) => {
        d.retry++
      },
      locate: (d, target: { collection: InventoryView; id: string }) => {
        d.view = target.collection
        d.filter = { keyword: '', category: '', low: false, archived: true }
        d.retry++
        d.located = { id: target.id, request: d.retry }
      },
      open: (d, editor: InventoryEditor, id: InventoryCommandId) => {
        if (!d.busy && !d.pending) {
          d.editor = editor
          d.draftId = id
          d.error = undefined
        }
      },
      edit: (d, editor: InventoryEditor) => {
        if (!d.busy && !d.pending) {
          d.editor = editor
          d.error = undefined
        }
      },
      close: (d) => {
        if (!d.busy && !d.pending) {
          d.editor = undefined
          d.draftId = undefined
          d.error = undefined
        }
      },
      begin: (d, request: Request) => {
        if (d.busy || (d.pending && d.pending.id !== request.id)) return
        d.pending ??= request
        d.busy = true
        d.error = undefined
      },
      uncertain: (d, id: InventoryCommandId) => {
        if (d.pending?.id === id) {
          d.busy = false
          d.error = 'saveFailed'
        }
      },
      settled: (d, id: InventoryCommandId, result: InventoryCommandResult) => {
        if (d.pending?.id !== id) return
        d.busy = false
        d.pending = undefined
        switch (result.status) {
          case 'applied':
          case 'noop':
            d.editor = undefined
            d.draftId = undefined
            d.error = undefined
            break
          case 'conflict':
            d.error = 'conflict'
            break
          case 'notFound':
            d.error = 'missing'
            break
          case 'rejected':
            d.error = failureKeys[result.code]
            break
          default:
            assertNever(result)
        }
      },
    },
  })
}
