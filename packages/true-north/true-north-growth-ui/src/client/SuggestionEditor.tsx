/** Growth-owned fields are shared by individual review and the multi-item decomposition workspace. */
import { parseGrowthRepeatRule } from '@deepseek-ai/dsh-true-north-growth/recurrence'
import { RecurrenceEditor } from './RecurrenceEditor.tsx'
import { useEffect, useRef, useState } from 'react'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { Button, DesignDatePicker, DesignSelect, DesignTimePicker, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { BusinessFields } from '@deepseek-ai/dsh-true-north-business/types'
import type {} from '@deepseek-ai/dsh-true-north-business-ui/client'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import type {} from '@deepseek-ai/dsh-true-north-workflow-ui/client'
import type {} from './confirmation-resource.ts'
import {
  defaultTodoWorkflow,
  growthAssociation,
  todoWorkflowSelection,
  type GrowthWorkflowSelection,
  type GrowthWorkflowPorts,
} from './workflow.ts'
import { WorkflowSelectionField } from './WorkflowFields.tsx'
import css from './Growth.module.css'

type Locale = PropsLocale<'trueNorthGrowth'>
type Props = PropsRuntime<'business.suggestion.editor'> & Locale
type Parent = {
  kind: 'goal' | 'task'
  id: string
  revision: number
  name: string
  importance: number
  difficulty: number
  startAt: string | null
  endAt: string | null
}

/**
 * Read the documented parent fields from a Session-owned proposal.
 * @param input - Persisted JSON fields validated by the Business kind.
 * @returns captured parent context or null for a different or incomplete suggestion.
 */
export function suggestionParent(input: BusinessFields): Parent | null {
  const parent = input.parent
  if (
    parent === null ||
    typeof parent !== 'object' ||
    Array.isArray(parent) ||
    (parent.kind !== 'goal' && parent.kind !== 'task') ||
    typeof parent.id !== 'string' ||
    typeof parent.revision !== 'number' ||
    typeof parent.name !== 'string' ||
    typeof parent.importance !== 'number' ||
    typeof parent.difficulty !== 'number' ||
    !(parent.startAt === null || typeof parent.startAt === 'string') ||
    !(parent.endAt === null || typeof parent.endAt === 'string')
  )
    return null
  return {
    kind: parent.kind,
    id: parent.id,
    revision: parent.revision,
    name: parent.name,
    importance: parent.importance,
    difficulty: parent.difficulty,
    startAt: parent.startAt,
    endAt: parent.endAt,
  }
}
const text = (input: BusinessFields, key: string) =>
  typeof input[key] === 'string' || typeof input[key] === 'number' ? String(input[key]) : ''

/**
 * Identify user-correctable priority and planned-date conflicts before adoption.
 * @param input - Current editable fields.
 * @returns true when those fields exceed the captured parent limits.
 */
export function exceedsParent(input: BusinessFields): boolean {
  const parent = suggestionParent(input),
    planned = text(input, 'planned')
  return (
    parent !== null &&
    (Number(input.importance) > parent.importance ||
      Number(input.difficulty) > parent.difficulty ||
      Boolean(input.kind !== 'task' && parent.startAt && planned < parent.startAt.slice(0, 10)) ||
      Boolean(input.kind !== 'task' && parent.endAt && planned > parent.endAt.slice(0, 10)))
  )
}

/**
 * Replace a stale captured parent only after explicit review of current domain facts.
 * @param input - Suggestion whose own authored fields remain unchanged.
 * @param record - Current selected goal or task shown beside the review action.
 * @returns fields retaining the item while capturing the explicitly reviewed parent version.
 */
export function reviewedParent(input: BusinessFields, record: G.GrowthGoal | G.GrowthTask): BusinessFields {
  const parent = suggestionParent(input)
  return parent
    ? {
      ...input,
      parent: {
        kind: parent.kind,
        id: record.id,
        revision: record.revision,
        name: record.name,
        importance: record.importance,
        difficulty: record.difficulty,
        startAt: record.startAt,
        endAt: record.endAt,
        urgency: 'urgency' in record ? (record.urgency ?? 3) : 3,
      },
    }
    : input
}

/**
 * Edit only authored decomposition fields; the shared review owns confirmation authority.
 * @param props - Domain JSON draft, disabled state and explicit change callback.
 * @returns independent item fields and its captured parent limits.
 */
export function DecompositionFields({
  directTask = false,
  input,
  disabled,
  onChange,
  t,
}: Locale & { directTask?: boolean; input: BusinessFields; disabled: boolean; onChange: (input: BusinessFields) => void }) {
  const frequency = parseGrowthRepeatRule(input.rule)
  const parent = suggestionParent(input),
    change = (key: string, value: string, numeric = false) => {
      const next = { ...input, [key]: numeric ? Number(value) : value }
      if (key === 'kind' && value !== 'habit') delete next.rule
      if (key === 'kind' && value !== 'todo') delete next.workflow
      onChange(next)
    }
  return (
    <fieldset disabled={disabled} className={css.form}>
      <label>
        {t('name')}
        <Input
          value={text(input, 'title')}
          required
          onChange={(event) => {
            change('title', event.target.value)
          }}
        />
      </label>
      {!directTask && <div className={css.pair}>
        <label>
          {t('type')}
          <DesignSelect
            aria-label={t('type')}
            disabled={disabled}
            value={text(input, 'kind')}
            options={(
              parent?.kind === 'task' ? (['task', 'todo'] as const) : (['goal', 'task', 'todo', 'habit'] as const)
            ).map(kind => ({ value: kind, label: t(kind) }))}
            onChange={(next) => {
              change('kind', next)
            }}
          />
        </label>
        {input.kind !== 'task' && input.kind !== 'habit' && (
          <label>
            {t('planDate')}
            <DesignDatePicker
              aria-label={t('planDate')}
              disabled={disabled}
              value={text(input, 'planned')}
              onChange={(next) => {
                change('planned', next)
              }}
            />
          </label>
        )}
      </div>}
      {input.kind === 'habit' && <>
        {!frequency.ok && <p role="alert">{t('chooseSchedule')}</p>}
        <RecurrenceEditor habit t={t} value={frequency.ok ? frequency.value :
          { repeatMode: 'none', repeatStartDate: text(input, 'planned'), repeatEndMode: 'forever' }}
        onChange={rule => onChange({ ...input, rule, planned: rule.repeatStartDate })} />
      </>}
      <div className={css.pair}>
        <label>
          {t('importance')}
          <Input
            type="number"
            min={1}
            max={parent?.importance ?? 5}
            value={text(input, 'importance')}
            onChange={(event) => {
              change('importance', event.target.value, true)
            }}
          />
        </label>
        <label>
          {t('difficulty')}
          <Input
            type="number"
            min={1}
            max={parent?.difficulty ?? 5}
            value={text(input, 'difficulty')}
            onChange={(event) => {
              change('difficulty', event.target.value, true)
            }}
          />
        </label>
      </div>
      <label>
        {t(directTask || input.kind === 'task' ? 'completionCriteria' : input.kind === 'todo' ? 'notes' : 'reason')}
        <textarea
          value={text(input, directTask ? 'description' : 'reason')}
          onChange={(event) => {
            change(directTask ? 'description' : 'reason', event.target.value)
          }}
        />
      </label>
      {!directTask && <label>
        {t('impact')}
        <textarea
          value={text(input, 'impact')}
          onChange={(event) => {
            change('impact', event.target.value)
          }}
        />
      </label>}
      {exceedsParent(input) && (
        <p role="alert" className={css.notice}>
          {t('boundsConflict')}
        </p>
      )}
    </fieldset>
  )
}

/**
 * Show current and captured parent facts inside the native individual suggestion editor.
 * @param props - Native proposal owner and live Growth resource.
 * @returns authored fields plus explicit parent-version review.
 */
export function DecompositionSuggestionEditor({
  input,
  disabled,
  onChange,
  t,
  useResource,
  workflowLabel,
  ...rest
}: Props & InjectFace<{ workflowLabel: GrowthWorkflowPorts['label'] }>) {
  const data = useResource<'true-north-growth'>('dsh-resource://true-north-growth/snapshot').value,
    parent = suggestionParent(input)
  const current = parent
    ? (parent.kind === 'goal' ? data?.goals : data?.tasks)?.find(row => row.id === parent.id)
    : undefined
  return (
    <div className={css.form}>
      {parent && (
        <p className={css.help}>
          {t('parent')}: {parent.name} · {t('importance')} ≤ {parent.importance} · {t('difficulty')} ≤{' '}
          {parent.difficulty}
        </p>
      )}
      {current && current.revision !== parent?.revision && (
        <div className={css.form}>
          <p role="alert" className={css.notice}>
            {t('staleParent')}
          </p>
          <p className={css.help}>
            {current.name} · {t('importance')} {current.importance} · {t('difficulty')} {current.difficulty}
          </p>
          <Button
            disabled={disabled}
            onClick={() => {
              onChange(reviewedParent(input, current))
            }}
          >
            {t('reviewLatest')}
          </Button>
        </div>
      )}
      <DecompositionFields directTask={rest.proposal.kind === 'growth.create-task'} input={input} disabled={disabled} onChange={onChange} t={t} />
      {input.kind === 'todo' && (
        <TodoSuggestionEditor
          {...rest}
          input={input}
          disabled={disabled}
          onChange={onChange}
          t={t}
          useResource={useResource}
          workflowLabel={workflowLabel}
          fields={false}
          defaultExpense={false}
        />
      )}
    </div>
  )
}

/**
 * Review an independent reminder without creating records from editor changes.
 * @param props - Shared native suggestion draft and domain-owned copy.
 * @returns todo name, date, clock and note fields.
 */
export function TodoSuggestionEditor({
  proposal,
  input,
  disabled,
  onChange,
  useResource,
  reviewPending,
  workflowLabel,
  t,
  fields = true,
  defaultExpense = true,
}: Props &
  InjectFace<{ workflowLabel: GrowthWorkflowPorts['label'] }> & { fields?: boolean; defaultExpense?: boolean }) {
  const workflows = useResource<'true-north-workflow'>('dsh-resource://true-north-workflow/snapshot'),
    data = workflows.value
  const initialized = useRef(false),
    [readAttempt, setReadAttempt] = useState(0)
  let selection: ReturnType<typeof todoWorkflowSelection> = undefined,
    malformed = false
  try {
    selection = todoWorkflowSelection(proposal.phase === 'committing' ? proposal.input : input)
  } catch (_error) {
    malformed = true
  }
  useEffect(() => {
    if (
      defaultExpense &&
      !initialized.current &&
      !malformed &&
      !disabled &&
      proposal.phase === 'draft' &&
      selection === undefined &&
      data
    ) {
      initialized.current = true
      onChange({ ...input, workflow: { definitionId: defaultTodoWorkflow(data), expectedRevision: null } })
    }
  }, [data, defaultExpense, disabled, input, malformed, onChange, proposal.phase, selection])
  const query = new URLSearchParams({ retry: String(readAttempt) })
  if (proposal.phase === 'committing') query.set('commandId', proposal.commandId)
  if (selection) {
    query.set('definitionId', selection.definitionId ?? '')
    query.set('revision', String(selection.expectedRevision))
    if (selection.requestId) query.set('requestId', selection.requestId)
  }
  const receipts = useResource<'true-north-growth-confirmation'>(
    proposal.phase === 'committing' && !malformed
      ? `dsh-resource://true-north-growth-confirmation/receipts?${query}`
      : '',
  )
  const associationResult = receipts.value?.association
  const refused = associationResult && associationResult.status !== 'updated'
  const current =
    data && receipts.value?.domain ? growthAssociation(data, 'todos', receipts.value.domain.output.id) : undefined
  return (
    <div className={css.form}>
      <fieldset disabled={disabled} className={css.form}>
        {fields && (
          <>
            <label>
              {t('name')}
              <Input
                required
                value={text(input, 'title')}
                onChange={(event) => {
                  onChange({ ...input, title: event.target.value })
                }}
              />
            </label>
            <div className={css.pair}>
              <label>
                {t('planDate')}
                <DesignDatePicker
                  aria-label={t('planDate')}
                  disabled={disabled}
                  value={text(input, 'planned')}
                  onChange={(next) => {
                    onChange({ ...input, planned: next })
                  }}
                />
              </label>
              <label>
                {t('startTime')}
                <DesignTimePicker
                  aria-label={t('startTime')}
                  disabled={disabled}
                  value={text(input, 'plannedTime')}
                  onChange={(next) => {
                    onChange({ ...input, plannedTime: next })
                  }}
                />
              </label>
            </div>
            <label>
              {t('notes')}
              <textarea
                value={text(input, 'note')}
                onChange={(event) => {
                  onChange({ ...input, note: event.target.value })
                }}
              />
            </label>
          </>
        )}
        <WorkflowSelectionField
          data={data}
          failure={workflows.failure !== undefined || malformed}
          value={selection?.definitionId ?? null}
          revision={selection?.expectedRevision ?? null}
          disabled={disabled || malformed}
          label={workflowLabel}
          t={t}
          onChange={(workflow) => {
            initialized.current = true
            onChange({ ...input, workflow: { ...workflow } })
          }}
        />
      </fieldset>
      {proposal.phase === 'committing' && (
        <div className={css.form}>
          {receipts.value?.domain && (
            <p role="status" className={css.help}>
              {t(
                !selection
                  ? 'workflowSuggestionAcknowledgement'
                  : receipts.value.association?.status === 'updated'
                    ? 'workflowSuggestionComplete'
                    : 'workflowSuggestionSaved',
              )}
            </p>
          )}
          {receipts.value?.domain === null && (
            <p className={css.help} role="status">
              {t('workflowNoReceipt')}
            </p>
          )}
          {receipts.failure && (
            <div role="alert" className={css.notice}>
              {t('workflowReceiptFailed')}{' '}
              <Button
                onClick={() => {
                  setReadAttempt(value => value + 1)
                }}
              >
                {t('retry')}
              </Button>
            </div>
          )}
          {refused && (
            <p role="alert" className={css.notice}>
              {t(
                associationResult.status === 'conflict'
                  ? 'workflowConflict'
                  : associationResult.status === 'notFound'
                    ? 'missing'
                    : 'workflowRejected',
              )}
            </p>
          )}
          {refused && data && (
            <TodoAssociationReview
              key={`${proposal.id}/${proposal.revision}`}
              input={proposal.input}
              data={data}
              value={selection?.definitionId ?? null}
              revision={current?.revision ?? null}
              review={reviewPending}
              label={workflowLabel}
              t={t}
            />
          )}
        </div>
      )}
    </div>
  )
}

function TodoAssociationReview({
  input,
  data,
  value,
  revision,
  review,
  label,
  t,
}: Locale & {
  input: BusinessFields
  data: import('@deepseek-ai/dsh-true-north-workflow/types').WorkflowSnapshot
  value: import('@deepseek-ai/dsh-true-north-workflow/types').WorkflowDefinitionId | null
  revision: number | null
  review: Props['reviewPending']
  label: GrowthWorkflowPorts['label']
}) {
  const [selection, setSelection] = useState<GrowthWorkflowSelection>({
      definitionId: value,
      expectedRevision: revision,
    }),
    [requestId] = useState(randomUUID)
  return (
    <div className={css.form}>
      <WorkflowSelectionField
        data={data}
        failure={false}
        value={selection.definitionId}
        revision={revision}
        disabled={!review}
        onChange={setSelection}
        label={label}
        t={t}
      />
      <div className={css.actions}>
        <Button
          disabled={!review}
          onClick={() => {
            if (review)
              void review({
                ...input,
                workflow: { definitionId: selection.definitionId, expectedRevision: revision, requestId },
              })
          }}
        >
          {t('workflowSaveReview')}
        </Button>
      </div>
    </div>
  )
}
