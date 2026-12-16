/** User-authored drafts and navigation survive entry remounts without caching domain records. */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { PropsStore } from '@deepseek-ai/dsh-client-ui-slots'
import type { TrueNorthEntityTarget } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { emptyGraph } from './editor-model.ts'
import type { FieldDraft } from './Fields.tsx'
import type { WorkflowLocaleKey } from './locales.ts'

/** Authored association selection and its exact unresolved user request. */
export interface AssociationDraft {
  id: W.WorkflowAssociationId | null
  owner: W.WorkflowResourceOwner | null
  definition: W.WorkflowDefinitionId | ''
  policy: W.WorkflowAssociationInput['versionPolicy']
  version: string
  enabled: boolean
  revision: number | null
  submission: { commandId: W.WorkflowAssociationCommandId; input: W.WorkflowAssociationInput } | null
  busy: boolean
  notice: WorkflowLocaleKey | null
}

/** One editable copy with the revision the user originally reviewed. */
export interface DefinitionDraft {
  id: W.WorkflowDefinitionId | null
  createId: W.WorkflowDefinitionId
  revision: number | null
  title: string
  description: string
  graph: W.WorkflowDefinitionGraph
  raw: Record<string, FieldDraft>
}
/** Unsubmitted reviewed fields retain their original optimistic version. */
export interface WorkspaceDraft {
  revision: number
  fields: W.WorkflowFields
  raw: Record<string, FieldDraft>
  submission: { revision: number; fields: W.WorkflowFields } | null
}
/** One-off review retains authored input and the exact submission after an uncertain reply. */
export interface CompositionDraft {
  revision: number
  input: W.WorkflowCompositionInput
  raw: Record<string, FieldDraft>
  submission:
    | { kind: 'save'; revision: number; input: W.WorkflowCompositionInput }
    | { kind: 'activate'; revision: number }
    | null
}
/** An exact review selected through native entity navigation. */
export type WorkflowReviewLocation =
  | { kind: 'plan'; id: W.WorkflowPlanId }
  | { kind: 'workspace'; id: W.WorkflowWorkspaceId }
  | { kind: 'ticket'; id: W.WorkflowTicketId }

interface ViewState {
  tab: 'definitions' | 'compositions' | 'associations' | 'runs' | 'issues' | 'events'
  editing: boolean
  draft: DefinitionDraft | null
  mode: 'wizard' | 'canvas'
  selectedNode: string
  locatedAssociation: { id: W.WorkflowAssociationId; request: number } | null
  locatedReview: (WorkflowReviewLocation & { request: number }) | null
  workspaceDrafts: Record<string, WorkspaceDraft>
  compositionDrafts: Record<string, CompositionDraft>
  associationDrafts: Record<string, AssociationDraft>
}
const actions = {
  association: (state: ViewState, key: string, value: W.WorkflowAssociation | null) => {
    state.associationDrafts[key] ??= {
      id: value?.id ?? null,
      owner: value ? structuredClone(value.owner) : null,
      definition: value?.definitionId ?? '',
      policy: value?.versionPolicy ?? 'latest_published',
      version: String(value?.pinnedVersion ?? 1),
      enabled: value?.enabled ?? true,
      revision: value?.revision ?? null,
      submission: null,
      busy: false,
      notice: null,
    }
  },
  editAssociation: (state: ViewState, key: string, fields: Partial<Pick<AssociationDraft,
    'owner' | 'definition' | 'policy' | 'version' | 'enabled'>>) => {
    const draft = state.associationDrafts[key]
    if (draft && !draft.submission) {
      Object.assign(draft, fields)
      if (draft.notice !== 'conflict') draft.notice = null
    }
  },
  reloadAssociation: (state: ViewState, key: string, current: W.WorkflowAssociation | null) => {
    const draft = state.associationDrafts[key]
    if (!draft || draft.submission) return
    draft.definition = current?.definitionId ?? draft.definition
    draft.policy = current?.versionPolicy ?? draft.policy
    draft.version = String(current?.pinnedVersion ?? 1)
    draft.enabled = current?.enabled ?? draft.enabled
    draft.revision = current?.revision ?? null
    draft.notice = null
  },
  submitAssociation: (state: ViewState, key: string, submission: NonNullable<AssociationDraft['submission']>) => {
    const draft = state.associationDrafts[key]
    if (!draft || draft.submission && draft.submission.commandId !== submission.commandId) return
    draft.submission ??= structuredClone(submission)
    draft.busy = true
    draft.notice = null
  },
  associationUnknown: (state: ViewState, key: string, commandId: W.WorkflowAssociationCommandId) => {
    const draft = state.associationDrafts[key]
    if (draft?.submission?.commandId !== commandId) return
    draft.busy = false
    draft.notice = 'unknown'
  },
  settleAssociation: (state: ViewState, key: string, commandId: W.WorkflowAssociationCommandId, notice: WorkflowLocaleKey | null) => {
    const draft = state.associationDrafts[key]
    if (draft?.submission?.commandId !== commandId) return
    if (notice === null) state.associationDrafts = Object.fromEntries(
      Object.entries(state.associationDrafts).filter(([draftKey]) => draftKey !== key),
    )
    else {
      draft.submission = null
      draft.busy = false
      draft.notice = notice
    }
  },
  locateAssociation: (state: ViewState, id: W.WorkflowAssociationId) => {
    state.tab = 'associations'
    state.editing = false
    state.locatedAssociation = { id, request: (state.locatedAssociation?.request ?? 0) + 1 }
  },
  locateReview: (state: ViewState, target: WorkflowReviewLocation) => {
    state.tab = target.kind === 'plan' ? 'runs' : 'issues'
    state.editing = false
    state.locatedReview = { ...target, request: (state.locatedReview?.request ?? 0) + 1 }
  },
  reviewComposition: (state: ViewState, value: W.WorkflowCompositionDraft) => {
    state.compositionDrafts[value.id] ??= compositionDraft(value)
  },
  editComposition: (state: ViewState, id: W.WorkflowCompositionId, input: W.WorkflowCompositionInput) => {
    const draft = state.compositionDrafts[id]
    if (draft && !draft.submission) draft.input = input
  },
  compositionRaw: (state: ViewState, id: W.WorkflowCompositionId, path: string, value: FieldDraft) => {
    const draft = state.compositionDrafts[id]
    if (draft && !draft.submission) draft.raw[path] = value
  },
  submitComposition: (
    state: ViewState,
    id: W.WorkflowCompositionId,
    submission: NonNullable<CompositionDraft['submission']>,
  ) => {
    const draft = state.compositionDrafts[id]
    if (draft && !draft.submission) draft.submission = submission
  },
  settleComposition: (state: ViewState, id: W.WorkflowCompositionId) => {
    const draft = state.compositionDrafts[id]
    if (draft) draft.submission = null
  },
  reloadComposition: (state: ViewState, value: W.WorkflowCompositionDraft) => {
    if (!state.compositionDrafts[value.id]?.submission) state.compositionDrafts[value.id] = compositionDraft(value)
  },
  tab: (state: ViewState, tab: ViewState['tab']) => {
    state.tab = tab
    state.editing = false
  },
  open: (state: ViewState, definition: W.WorkflowDefinition | null) => {
    if (!state.draft || state.draft.id !== (definition?.id ?? null))
      state.draft = definition
        ? {
          id: definition.id,
          createId: definition.id,
          revision: definition.revision,
          title: definition.title,
          description: definition.description,
          graph: structuredClone(definition.graph),
          raw: {},
        }
        : {
          id: null,
          createId: randomUUID() as W.WorkflowDefinitionId,
          revision: null,
          title: '',
          description: '',
          graph: emptyGraph(),
          raw: {},
        }
    state.editing = true
  },
  replace: (state: ViewState, definition: W.WorkflowDefinition) => {
    state.draft = {
      id: definition.id,
      createId: definition.id,
      revision: definition.revision,
      title: definition.title,
      description: definition.description,
      graph: structuredClone(definition.graph),
      raw: {},
    }
  },
  draft: (state: ViewState, draft: DefinitionDraft) => {
    state.draft = draft
  },
  mode: (state: ViewState, mode: ViewState['mode']) => {
    state.mode = mode
  },
  select: (state: ViewState, key: string) => {
    state.selectedNode = key
  },
  raw: (state: ViewState, path: string, draft: FieldDraft | null) => {
    if (state.draft) {
      if (draft) state.draft.raw[path] = draft
      else state.draft.raw = Object.fromEntries(Object.entries(state.draft.raw).filter(([key]) => key !== path))
    }
  },
  workspace: (state: ViewState, workspace: W.WorkflowWorkspace) => {
    state.workspaceDrafts[workspace.id] ??= {
      revision: workspace.revision,
      fields: structuredClone(workspace.state),
      raw: {},
      submission: null,
    }
  },
  workspaceFields: (state: ViewState, id: W.WorkflowWorkspaceId, fields: W.WorkflowFields) => {
    const current = state.workspaceDrafts[id]
    if (current && !current.submission) current.fields = fields
  },
  workspaceRaw: (state: ViewState, id: W.WorkflowWorkspaceId, path: string, draft: FieldDraft) => {
    const current = state.workspaceDrafts[id]
    if (current && !current.submission) current.raw[path] = draft
  },
  submitWorkspace: (state: ViewState, id: W.WorkflowWorkspaceId, fields: W.WorkflowFields) => {
    const current = state.workspaceDrafts[id]
    if (current && !current.submission)
      current.submission = { revision: current.revision, fields: structuredClone(fields) }
  },
  settleWorkspace: (state: ViewState, id: W.WorkflowWorkspaceId) => {
    const current = state.workspaceDrafts[id]
    if (current) current.submission = null
  },
  reloadWorkspace: (state: ViewState, workspace: W.WorkflowWorkspace) => {
    if (!state.workspaceDrafts[workspace.id]?.submission)
      state.workspaceDrafts[workspace.id] = {
        revision: workspace.revision,
        fields: structuredClone(workspace.state),
        raw: {},
        submission: null,
      }
  },
}

function compositionDraft(value: W.WorkflowCompositionDraft): CompositionDraft {
  return {
    revision: value.revision,
    input: structuredClone({ title: value.title, nodes: value.nodes, edges: value.edges }),
    raw: {},
    submission: null,
  }
}

/**
 * Declare one entry's unsaved draft and navigation ownership.
 * @returns the renderer-owned store definition.
 */
export function createWorkflowStore(): EngineStoreHandle<ViewState, typeof actions> {
  return defineStore({
    init: (): ViewState => ({
      tab: 'definitions',
      editing: false,
      draft: null,
      mode: 'wizard',
      selectedNode: 'start',
      locatedAssociation: null,
      locatedReview: null,
      workspaceDrafts: {},
      compositionDrafts: {},
      associationDrafts: {},
    }),
    actions,
  })
}
/** Framework-bound draft selectors and explicit mutation actions. */
export type WorkflowStoreProps = PropsStore<ReturnType<typeof createWorkflowStore>>

/**
 * Address an association form's retained authored state without caching its business record.
 * @param id - Existing association identity, or absence for the new-association form.
 * @returns an unambiguous entry-local draft key.
 */
export function associationDraftKey(id: W.WorkflowAssociationId | null): string {
  return JSON.stringify(['association', id])
}

/**
 * Resolve a selected association from the current Workflow snapshot.
 * @param snapshot - Committed associations, including disabled records.
 * @param target - Parsed product entity address.
 * @returns the exact association identity, or absence for a missing or unsupported target.
 */
export function workflowAssociationLocation(
  snapshot: Pick<W.WorkflowSnapshot, 'associations'>,
  target: TrueNorthEntityTarget,
): W.WorkflowAssociationId | null {
  if (target.namespace !== 'workflow' || target.collection !== 'associations') return null
  return snapshot.associations.find(value => value.id === String(target.id))?.id ?? null
}

/**
 * Populate omitted free-text defaults only when a human opens a review.
 * @param workspace - Original captured inputs.
 * @param plan - Owner of the pinned review schema.
 * @returns A detached draft preserving explicit values.
 */
export function withReviewDefaults(workspace: W.WorkflowWorkspace, plan: W.WorkflowPlan | undefined): W.WorkflowWorkspace {
  const properties = plan?.pins.workspaces[workspace.contributionId]?.inputSchema.properties
  const state = { ...workspace.state }
  if (properties && typeof properties === 'object' && !Array.isArray(properties)) {
    for (const [field, property] of Object.entries(properties)) {
      if (field in state || !property || typeof property !== 'object' || Array.isArray(property)) continue
      if (typeof property.default === 'string' && !('enum' in property)) state[field] = property.default
    }
  }
  return { ...workspace, state }
}
