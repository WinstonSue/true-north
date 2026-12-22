/** Cordis-free user actions injected into Growth components. */
import type { GrowthRequest } from './store.ts'
import type { GrowthWorkflowPorts, GrowthWorkflowSelection } from './workflow.ts'
import type { GrowthWorkflowDecision } from './workflow.ts'

/** Root command owner freezes retry input and drains admitted remote operations. */
export interface GrowthUiActions {
  dispatch: (request: GrowthRequest, scope: 'editor' | 'timer', now: number) => Promise<boolean>
}
/** Entity-page entry prepares a native conversation draft without sending a model request. */
export interface GrowthPageActions extends GrowthUiActions {
  /** Return to the built-in plugin directory without applying a command. */
  backToPlugins: () => void
  prepareCreation: (kind: 'goal' | 'task' | 'todo' | 'habit' | 'repeat') => void
  prepareDecomposition: (kind: 'goal' | 'task', id: string, name: string) => void
  workflow: GrowthWorkflowPorts
  reviewAssociation: (selection: GrowthWorkflowSelection) => void
  reviewPlans: (decision: GrowthWorkflowDecision) => void
}
