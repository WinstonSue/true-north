/** Automation navigation retains independent drafts and exact uncertain submissions. */
import { expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { defaultTiming } from '@deepseek-ai/dsh-client-ui-schedule/src/client/editor-timing.ts'
import type { WorkflowDefinitionId } from '@deepseek-ai/dsh-true-north-workflow/types'
import type { ScheduleExecutionCreateRequest, ScheduleRequestId } from '@deepseek-ai/dsh-schedule/client'
import { createWorkflowScheduleStore, workflowScheduleDraft } from '../src/client/WorkflowSchedules.tsx'

it('retains drafts across navigation and freezes an uncertain creation until it settles', () => {
  const store = createWorkflowScheduleStore().create()
  const definition = brandString<WorkflowDefinitionId>('daily')
  const draft = workflowScheduleDraft(defaultTiming(), definition, 1)
  store.actions.open('first', draft)
  store.actions.edit('first', { title: 'Retained title' })
  store.actions.close()
  store.actions.open('second', workflowScheduleDraft(defaultTiming(), definition, 2))
  store.actions.edit('second', { title: 'Separate draft' })
  store.actions.open('first', draft)
  expect(store.getSnapshot().drafts.first?.title).toBe('Retained title')
  const submission: ScheduleExecutionCreateRequest = { title: 'Retained title', timing: { kind: 'every', every_seconds: 3600 },
    execution: { kind: 'true-north-workflow', payload: { definitionId: definition, definitionVersion: 1 } },
    requestId: brandString<ScheduleRequestId>('uncertain') }
  store.actions.submit('first', submission)
  store.actions.edit('first', { title: 'Must not replace an unresolved request', definitionVersion: 2 })
  store.actions.close()
  store.actions.open('first', draft)
  expect(store.getSnapshot().drafts.first).toMatchObject({ title: 'Retained title', definitionVersion: 1, submission })
  store.actions.saved('first')
  expect(store.getSnapshot().drafts.first).toBeUndefined()
  expect(store.getSnapshot().drafts.second?.title).toBe('Separate draft')
})
