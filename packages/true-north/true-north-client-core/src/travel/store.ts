/** User-owned travel drafts, reviewed evidence and uncertain submissions survive panel remounts. */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { BusinessFields } from '@deepseek-ai/dsh-true-north-business/types'
import type * as T from '@deepseek-ai/dsh-true-north-travel/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type { TravelLocaleKey } from './locales.ts'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
/** One form retains the exact resource versions originally shown to the user. */
export interface TravelEditor {
  kind: 'newTrip' | 'trip' | 'leg' | 'activity' | 'purchase' | 'action' | 'decision' | 'request'
  title: TravelLocaleKey
  commandId: T.TravelCommandId
  trip: T.TravelTripDetail | null
  record: T.TravelRecord | null
  fields: BusinessFields
  intent: T.TravelCommand | null
  workflow: {
    event: 'actionDispatchRequested' | 'purchasePostingRequested'
    owner: W.WorkflowResourceOwner
    association: W.WorkflowAssociation | null
    definitionId: string
  } | null
}
/** Frozen request payload retained when a transport result is uncertain. */
export interface TravelSubmission {
  command: T.TravelCommand
  id: T.TravelCommandId
  association: {
    id: W.WorkflowAssociationCommandId
    input: W.WorkflowAssociationInput
    attempted: boolean
    result: W.WorkflowMutationResult<W.WorkflowAssociation | null> | null
  } | null
}
/** Exact committed row selected by a travel resource URI. */
export interface TravelLocation {
  tripId: T.TravelId
  tab: 'overview' | 'route' | 'purchases' | 'actions'
  recordId: T.TravelId
}
interface ViewState {
  submitting: boolean
  selected: T.TravelId | null
  tab: TravelLocation['tab']
  target: T.TravelId | null
  locationVersion: number
  editor: TravelEditor | null
  pending: TravelSubmission | null
  notice: TravelLocaleKey | null
}
const actions = {
  select: (state: ViewState, id: T.TravelId | null) => { state.selected = id; state.tab = 'overview'; state.target = null },
  tab: (state: ViewState, tab: ViewState['tab']) => { state.tab = tab; state.target = null },
  locate: (state: ViewState, location: TravelLocation) => {
    state.selected = location.tripId
    state.tab = location.tab
    state.target = location.recordId
    state.locationVersion++
  },
  open: (state: ViewState, editor: TravelEditor) => { if (!state.pending) {
    state.editor = editor
    state.notice = null
  } },
  fields: (state: ViewState, fields: BusinessFields) => { if (state.editor && !state.pending)
    state.editor.fields = fields },
  workflow: (state: ViewState, definitionId: string) => {
    if (state.editor?.workflow
            && !state.pending)
      state.editor.workflow.definitionId = definitionId
  },
  submit: (state: ViewState, pending: TravelSubmission) => {
    state.pending ??= structuredClone(pending)
    state.submitting = true
    state.notice = null
  },
  associationAttempted: (state: ViewState, id: T.TravelCommandId) => {
    if (state.pending?.id === id && state.pending.association) state.pending.association.attempted = true
  },
  associationResult: (state: ViewState, id: T.TravelCommandId, result: W.WorkflowMutationResult<W.WorkflowAssociation | null>) => {
    if (state.pending?.id === id && state.pending.association) state.pending.association.result = structuredClone(result)
  },
  notice: (state: ViewState, id: T.TravelCommandId, notice: TravelLocaleKey, knownNoWrite: boolean) => {
    if (state.editor?.commandId !== id
            || state.pending
                && state.pending.id !== id)
      return
    state.submitting = false
    state.notice = notice
    if (knownNoWrite) {
      state.pending = null
      state.editor.commandId = randomUUID() as T.TravelCommandId
    }
  },
  close: (state: ViewState) => { if (!state.pending) {
    state.editor = null
    state.notice = null
  } },
  finish: (state: ViewState, id: T.TravelCommandId) => {
    if (state.pending?.id !== id)
      return
    state.submitting = false
    if (state.pending.command.kind === 'deleteTrip')
      state.selected = null
    state.editor = null
    state.pending = null
    state.notice = null
  },
}
/**
 * Retain travel navigation and reviewed submission state independently of panel mounting.
 * @returns a renderer-owned store for travel navigation and explicitly reviewed submissions.
 */
export function createTravelStore(): EngineStoreHandle<ViewState, typeof actions> {
  return defineStore({
    init: (): ViewState => ({
      submitting: false,
      selected: null,
      tab: 'overview',
      target: null,
      locationVersion: 0,
      editor: null,
      pending: null,
      notice: null,
    }),
    actions,
  })
}
/**
 * Resolve a travel URI against committed records; missing children never select a substitute row.
 * @param snapshot - Authoritative domain snapshot read before navigation.
 * @param uri - Exact tn://travel collection and record URI.
 * @returns the owning itinerary, tab and row, or null when unavailable or unsupported.
 */
export function findTravelLocation(snapshot: T.TravelSnapshot, uri: string): TravelLocation | null {
  const match = /^tn:\/\/travel\/(trips|legs|activities|purchases|actions)\/([^/?#]+)$/.exec(uri)
  if (!match?.[1] || !match[2])
    return null
  const collection = match[1]
  let id: string
  try {
    id = decodeURIComponent(match[2])
  }
  catch (_error) {
    return null
  }
  for (const trip of snapshot.trips) {
    if (collection === 'trips' && trip.id === id)
      return { tripId: trip.id, tab: 'overview', recordId: trip.id }
    if (collection === 'legs'
            && trip.legs.some(row => row.id === id)
            || collection === 'activities'
                && trip.activities.some(row => row.id === id))
      return {
        tripId: trip.id,
        tab: 'route',
        recordId: id as T.TravelId,
      }
    if (collection === 'purchases'
            && trip.purchases.some(row => row.id === id))
      return {
        tripId: trip.id,
        tab: 'purchases',
        recordId: id as T.TravelId,
      }
    if (collection === 'actions'
            && trip.actions.some(row => row.id === id))
      return {
        tripId: trip.id,
        tab: 'actions',
        recordId: id as T.TravelId,
      }
  }
  return null
}
/** Framework-created selectors and complete user-draft mutation actions. */
export type TravelStoreProps = PropsStore<ReturnType<typeof createTravelStore>>
