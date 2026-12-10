/** Native business workflow actions and localized capability metadata. */
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { HostObservable, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { TrueNorthNavigationResult } from '@deepseek-ai/dsh-true-north-ui/client/navigation'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import type {
  WorkflowConflictBinding,
  WorkflowConflictOpenResult,
} from '@deepseek-ai/dsh-true-north-workflow-assist/types'

/** Localized copy bound by the native renderer. */
export type WorkflowText = PropsLocale<'trueNorthWorkflow'>['t']
/** Native Remote operations exposed to the presentation layer. */
export interface WorkflowActions {
  /** Open the retained schedule editor with an explicit published selection. */
  schedule: (id: W.WorkflowDefinitionId, version: number) => void
  investigate: (binding: WorkflowConflictBinding) => Promise<RemoteResult<WorkflowConflictOpenResult>>
  saveComposition: (
    id: W.WorkflowCompositionId,
    revision: number,
    input: W.WorkflowCompositionInput,
  ) => Promise<RemoteResult<W.WorkflowMutationResult<W.WorkflowCompositionDraft>>>
  activateComposition: (
    id: W.WorkflowCompositionId,
    revision: number,
  ) => Promise<RemoteResult<W.WorkflowMutationResult<W.WorkflowPlan>>>
  create: (input: {
    id: W.WorkflowDefinitionId
    title: string
    description: string
    graph: W.WorkflowDefinitionGraph
  }) => Promise<RemoteResult<W.WorkflowMutationResult<W.WorkflowDefinition>>>
  save: (
    id: W.WorkflowDefinitionId,
    revision: number,
    input: { title: string; description: string; graph: W.WorkflowDefinitionGraph },
  ) => Promise<RemoteResult<W.WorkflowMutationResult<W.WorkflowDefinition>>>
  publish: (
    id: W.WorkflowDefinitionId,
    revision: number,
  ) => Promise<RemoteResult<W.WorkflowMutationResult<W.WorkflowDefinitionVersion>>>
  validate: (graph: W.WorkflowDefinitionGraph) => Promise<RemoteResult<W.WorkflowDefinitionIssue[]>>
  connection: (
    graph: W.WorkflowDefinitionGraph,
    from: string,
    to: string,
  ) => Promise<RemoteResult<W.WorkflowDefinitionIssue['code'] | null>>
  sources: (graph: W.WorkflowDefinitionGraph, key: string, path: string) => Promise<RemoteResult<string[]>>
  /**
   * Submit or exactly retry the association draft owned by the registered main store.
   * @param draftKey - Existing entry-local association draft key.
   * @returns whether a known successful result arrived while that entry remained active.
   */
  associate: (draftKey: string) => Promise<boolean>
  saveWorkspace: (
    id: W.WorkflowWorkspaceId,
    revision: number,
    fields: W.WorkflowFields,
  ) => Promise<RemoteResult<W.WorkflowMutationResult<W.WorkflowWorkspace>>>
  confirm: (
    id: W.WorkflowWorkspaceId,
    revision: number,
    fields: W.WorkflowFields,
  ) => Promise<RemoteResult<W.WorkflowCommandResult>>
  resolve: (input: {
    ticketId: W.WorkflowTicketId
    revision: number
    action: W.ConflictAction
    expectedRevision?: string
  }) => Promise<RemoteResult<W.WorkflowCommandResult>>
  rollback: (id: W.WorkflowPlanId, revision: number) => Promise<RemoteResult<W.WorkflowCommandResult>>
  detach: (id: W.WorkflowPlanId, revision: number) => Promise<RemoteResult<W.WorkflowCommandResult>>
  recover: () => Promise<RemoteResult<void>>
  retryDelivery: (id: W.WorkflowEventId) => Promise<RemoteResult<boolean>>
  /** Open the event's original source URI without executing a business command. */
  openEventResource: (uri: string) => Promise<TrueNorthNavigationResult>
  label: (key: string | undefined, fallback: string) => string
  hooks: { localization: HostObservable<{ active: string; revision: number }> }
}
