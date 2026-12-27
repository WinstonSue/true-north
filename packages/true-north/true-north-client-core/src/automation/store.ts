/** Retained authoring drafts and view selection, separate from authoritative automation records. */
import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'
import type { AutomationConnection, AutomationOperationId, AutomationRuleInput } from '@deepseek-ai/dsh-true-north-automation/types'
import type { AutomationLocaleKey } from './locales.ts'

/** Native automation sections; existing schedules and workflow panels keep their identity. */
export type AutomationTab = 'tasks' | 'workflows' | 'rules' | 'operations' | 'connections'
/** Editable rule with text retained before JSON validation succeeds. */
export interface RuleDraft {
  rule: AutomationRuleInput
  outputText: string
  eventTypesText: string
  derivedTypesText: string
  childRulesText: string
}
interface State {
  tab: 'rules' | 'operations' | 'connections'
  operationId: AutomationOperationId | null
  ruleDraft: RuleDraft | null
  connectionDraft: AutomationConnection | null
  busy: boolean
  uncertain: boolean
  notice: AutomationLocaleKey | null
}
const actions = {
  tab: (state: State, tab: State['tab']): void => { state.tab = tab },
  operation: (state: State, operationId: AutomationOperationId | null): void => { state.tab = 'operations'; state.operationId = operationId },
  ruleDraft: (state: State, ruleDraft: RuleDraft | null): void => { if (!state.busy && !state.uncertain) state.ruleDraft = ruleDraft },
  connectionDraft: (state: State, connectionDraft: AutomationConnection | null): void => {
    if (!state.busy && !state.uncertain) state.connectionDraft = connectionDraft
  },
  begin: (state: State): void => { state.busy = true; state.notice = null },
  unknown: (state: State): void => { state.busy = false; state.uncertain = true; state.notice = 'unknown' },
  settled: (state: State): void => { state.busy = false; state.uncertain = false; state.notice = null },
  notice: (state: State, notice: State['notice']): void => { state.notice = notice },
}

/**
 * Keep drafts and an unresolved submission visible across native navigation.
 * @returns the root-slot declaration; remote records remain in resources.
 */
export function createAutomationStore(): EngineStoreHandle<State, typeof actions> {
  return defineStore({
    init: (): State => ({ tab: 'operations', operationId: null, ruleDraft: null, connectionDraft: null, busy: false, uncertain: false, notice: null }),
    actions,
  })
}

/** Component shares bound by the root automation registration. */
export type AutomationStoreProps = import('@deepseek-ai/dsh-client-ui-slots').PropsStore<ReturnType<typeof createAutomationStore>>
