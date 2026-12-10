// @vitest-environment jsdom
/** Human answers and rule edits preserve the selected scope and frozen submissions. */
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type * as A from '@deepseek-ai/dsh-true-north-automation/types'
import { RuleForm, ConnectionForm, OperationDetail } from '../src/client/Page.tsx'
import { createAutomationStore, type RuleDraft } from '../src/client/store.ts'
import { en } from '../src/client/locales.ts'
import type { AutomationCommand } from '../src/client/types.ts'

afterEach(cleanup)
const t = makeTranslate(en)
const id = brandString<A.AutomationRuleId>('rule')
function rule(): A.AutomationRuleInput {
  return { id, title: 'Daily check', enabled: true, source: 'travel', eventTypes: ['changed'], action: { kind: 'assistant', preset: 'assistant', instructions: 'Review changes' }, outputSchema: {}, derivedEventTypes: [], childRuleIds: [], notificationConnectionIds: [] }
}

it('retains authored JSON and blocks replacement while an unchanged submission is unresolved', () => {
  const store = createAutomationStore().create()
  const draft = { rule: rule(), outputText: '{unfinished', eventTypesText: 'changed', derivedTypesText: '', childRulesText: '' }
  store.actions.ruleDraft(draft)
  store.actions.begin()
  store.actions.unknown()
  store.actions.tab('connections')
  store.actions.ruleDraft({ ...draft, rule: { ...rule(), title: 'Replacement' }, outputText: '{}' })
  store.actions.tab('rules')
  expect(store.getSnapshot().ruleDraft).toEqual(draft)
  expect(store.getSnapshot().uncertain).toBe(true)
  store.actions.settled()
  store.actions.ruleDraft(null)
  expect(store.getSnapshot().ruleDraft).toBeNull()
})

it('refuses malformed output JSON and submits the human-selected action and follow-up grants', () => {
  const save = vi.fn()
  function Harness() {
    const [draft, change] = useState<RuleDraft>({ rule: rule(), outputText: 'broken', eventTypesText: 'changed', derivedTypesText: '', childRulesText: '' })
    return <RuleForm {...{ draft, change, save, t }} connections={[]} disabled={false} close={() => {}} />
  }
  render(<Harness />)
  fireEvent.click(screen.getByText(en.advanced))
  fireEvent.submit(screen.getByRole('button', { name: en.save }).closest('form')!)
  expect(save).not.toHaveBeenCalled()
  expect(screen.getByRole('alert').textContent).toBe(en.invalidJson)
  fireEvent.change(screen.getByLabelText(en.outputSchema), { target: { value: '{"type":"object"}' } })
  fireEvent.change(screen.getByLabelText(en.derivedTypes), { target: { value: 'reviewed, completed' } })
  fireEvent.submit(screen.getByRole('button', { name: en.save }).closest('form')!)
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ outputSchema: { type: 'object' }, derivedEventTypes: ['reviewed', 'completed'], action: rule().action }))
})

it('keeps webhook secrets out of connection fields and resets edited connection availability', () => {
  const change = vi.fn()
  const draft: A.AutomationConnection = { id: brandString<A.AutomationConnectionId>('notice'), kind: 'notification', name: 'Updates', enabled: true, provider: 'slack', endpoint: '', credentialRef: 'slack-hook', destination: '', status: 'available', problem: null }
  render(<ConnectionForm {...{ draft, change, t }} disabled={false} save={() => {}} close={() => {}} />)
  expect(screen.queryByLabelText(en.endpoint)).toBeNull()
  expect(screen.getByText(en.webhookCredentialHelp)).toBeTruthy()
  fireEvent.change(screen.getByLabelText(en.name), { target: { value: 'Updated name' } })
  expect(change).toHaveBeenCalledWith(expect.objectContaining({ name: 'Updated name', status: 'unchecked', endpoint: '' }))
})

it('answers the exact business question version and links to external approval ownership', () => {
  const operationId = brandString<A.AutomationOperationId>('operation'), now = '2026-12-01T00:00:00.000Z'
  const frozen: A.AutomationRule = { ...rule(), revision: 2, createdAt: now, updatedAt: now, activatedAfter: 0 }
  const operation: A.AutomationOperation = { id: operationId, ruleId: id, rule: frozen, title: 'Review trip', matterKey: 'trip', eventIds: [], input: {}, status: 'waiting_answer', executionStatus: 'awaiting permission', parentId: null, rootId: operationId, depth: 0, allowedRuleIds: [], createdAt: now, updatedAt: now, waitingReason: 'Business decision', problem: null, execution: { kind: 'codenote', reference: 'remote-operation', link: 'codenote://operations/remote-operation' }, output: null, summary: null, attempt: 1, nextCheckAt: null }
  const question: A.AutomationQuestion = { id: brandString<A.AutomationQuestionId>('question'), operationId, key: 'continue', revision: 3, prompt: 'Continue the trip?', choices: ['Yes', 'No'], status: 'open', answer: null, createdAt: now }
  const snapshot: A.AutomationSnapshot = { rules: [frozen], operations: [operation], events: [], questions: [question],
    rechecks: [], connections: [], problem: null }
  const commands: AutomationCommand[] = []
  const send = vi.fn(async (command: AutomationCommand) => { commands.push(command); return true }), openExecution = vi.fn()
  render(<OperationDetail {...{ operation, snapshot, send, openExecution, t }} disabled={false} busy={false} uncertain={false}
    notice={null} renderSlot={() => null} close={() => {}} />)
  fireEvent.mouseDown(screen.getByRole('combobox', { name: question.prompt }))
  fireEvent.click(
    Array.from(document.querySelectorAll<HTMLElement>('[class*="-select-item-option"]'))
      .filter(item => item.getAttribute('title') === 'No')
      .at(-1)!,
  )
  fireEvent.click(screen.getByRole('button', { name: en.answer }))
  expect(commands).toEqual([{ kind: 'answer', questionId: question.id, revision: 3, answer: 'No' }])
  fireEvent.click(screen.getByRole('button', { name: en.openExecution }))
  expect(openExecution).toHaveBeenCalledWith(operation.execution)
  expect(screen.getByText(en.externalApproval)).toBeTruthy()
})

it('explains a known configuration failure while retaining original diagnostics and provider-specific reasons', () => {
  const operationId = brandString<A.AutomationOperationId>('blocked'), now = '2026-12-01T00:00:00.000Z'
  const frozen: A.AutomationRule = { ...rule(), revision: 1, createdAt: now, updatedAt: now, activatedAfter: 0 }
  const operation: A.AutomationOperation = { id: operationId, ruleId: id, rule: frozen, title: 'Review project',
    matterKey: 'project', eventIds: [], input: {},
    status: 'blocked', executionStatus: 'configuration_blocked', parentId: null, rootId: operationId,
    depth: 0, allowedRuleIds: [], createdAt: now,
    updatedAt: now, waitingReason: null, problem: 'protocol-unavailable', execution: null, output: null, summary: null, attempt: 1, nextCheckAt: null }
  const snapshot: A.AutomationSnapshot = { rules: [frozen], operations: [operation], events: [], questions: [], rechecks: [],
    connections: [], problem: null }
  const props: Parameters<typeof OperationDetail>[0] = { operation, snapshot, disabled: false, busy: false, uncertain: false,
    notice: null, send: async () => true, openExecution: () => {}, close: () => {}, t, renderSlot: () => null }
  const view = render(<OperationDetail {...props} />)
  expect(screen.getByRole('alert').textContent).toBe(en.protocolUnavailable)
  expect(screen.getByText(en.executionConfigurationBlocked)).toBeTruthy()
  const diagnostics = screen.getByText(en.diagnostics).closest('details')!
  expect(diagnostics.open).toBe(false)
  expect(diagnostics.textContent).toContain('protocol-unavailable')
  expect(screen.queryByText(en.rechecks)).toBeNull()
  view.rerender(<OperationDetail {...props} operation={{ ...operation, problem: 'Project archived by its owner' }} />)
  expect(screen.getByRole('alert').textContent).toBe('Project archived by its owner')
})
