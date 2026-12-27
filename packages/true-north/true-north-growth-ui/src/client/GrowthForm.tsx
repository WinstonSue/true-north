/** Forms expose domain fields while the shared command owner retains version and retry identity. */
import {
  Checkbox,
  DesignDatePicker,
  DesignDateTimePicker,
  DesignSelect,
  DesignTimePicker,
  Input,
  Textarea,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { firstOccurrence } from '@deepseek-ai/dsh-true-north-growth/recurrence'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import { localInput, type GrowthEditor } from './model.ts'
import { RecurrenceEditor } from './RecurrenceEditor.tsx'
import { parseReminderTokens, ReminderSlotEditor } from './ReminderSlotEditor.tsx'
import { WorkflowSelectionField } from './WorkflowFields.tsx'
import { growthAssociation, type GrowthWorkflowPorts } from './workflow.ts'
import css from './Growth.module.css'

/**
 * Edit one current domain record without including lifecycle state in field updates.
 * @param props - Captured form, committed choices, disabled state and explicit user edit callback.
 * @returns labeled native fields for the selected record family.
 */
export function GrowthForm({
  editor,
  review = false,
  data,
  workflowData,
  workflowFailure,
  workflowLabel,
  disabled,
  onChange,
  t,
}: PropsLocale<'trueNorthGrowth'> & {
  editor: GrowthEditor
  review?: boolean
  data: G.GrowthSnapshot
  workflowData: W.WorkflowSnapshot | undefined
  workflowFailure: boolean
  workflowLabel: GrowthWorkflowPorts['label']
  disabled: boolean
  onChange: (editor: GrowthEditor) => void
}) {
  const first = review && editor.collection === 'repeats' ? firstOccurrence(editor.rule) : null
  const change = (values: Partial<GrowthEditor>) => {
    onChange({ ...editor, ...values })
  }
  const kind = editor.collection,
    bounds = kind === 'goals' || kind === 'tasks',
    timed = kind === 'todos' || kind === 'repeats'
  const todoSourceLocked =
    kind === 'todos' && editor.record && 'source' in editor.record && editor.record.source.kind !== 'none'
  const association =
    workflowData && (kind === 'todos' || kind === 'repeats') && editor.record
      ? growthAssociation(workflowData, kind, editor.record.id)
      : undefined
  return (
    <fieldset disabled={disabled} className={css.form}>
      {kind !== 'times' && (
        <label>
          {t('name')}
          <Input
            required
            data-modal-autofocus
            value={editor.name}
            onChange={(event) => {
              change({ name: event.target.value })
            }}
          />
        </label>
      )}
      {kind === 'goals' && (
        <label>
          {t('type')}
          <DesignSelect
            aria-label={t('type')}
            disabled={!editor.parent}
            value={editor.goalType}
            options={[
              { value: 'vision', label: t('vision') },
              { value: 'result', label: t('result') },
            ]}
            onChange={(value) => {
              change({ goalType: value as 'vision' | 'result' })
            }}
          />
        </label>
      )}
      {bounds && (
        <label>
          {t('parent')}
          <DesignSelect
            aria-label={t('parent')}
            showSearch
            value={editor.parent}
            options={[
              ...(kind === 'tasks' ? [] : [{ value: '', label: t('none') }]),
              ...data.goals
                .filter(row => row.id !== editor.record?.id)
                .map(row => ({ value: `goal/${row.id}`, label: `${t('goal')}: ${row.name}` })),
              ...(kind === 'tasks'
                ? data.tasks
                  .filter(row => row.id !== editor.record?.id)
                  .map(row => ({ value: `task/${row.id}`, label: `${t('task')}: ${row.name}` }))
                : []),
            ]}
            onChange={(value) => {
              const parent = [...data.goals, ...data.tasks].find(row => row.id === value.split('/')[1])
              change({
                parent: value,
                ...(kind === 'goals' && !parent ? { goalType: 'vision' } : {}),
                ...(kind === 'goals' && parent && 'type' in parent && parent.type === 'result' ? { goalType: 'result' } : {}),
                ...(!editor.record && parent
                  ? {
                    importance: String(parent.importance),
                    difficulty: String(parent.difficulty),
                    startAt: editor.startAt || localInput(parent.startAt),
                    endAt: editor.endAt || localInput(parent.endAt),
                  }
                  : {}),
              })
            }}
          />
        </label>
      )}
      {kind === 'habits' && (
        <div className={css.form}>
          <span>{t('goals')}</span>
          {data.goals
            .filter(row => row.status === 'todo' || row.status === 'doing' || editor.goalIds.includes(row.id))
            .map(row => (
              <Checkbox
                key={row.id}
                label={row.name}
                checked={editor.goalIds.includes(row.id)}
                onChange={(checked) => {
                  change({
                    goalIds: checked ? [...editor.goalIds, row.id] : editor.goalIds.filter(id => id !== row.id),
                  })
                }}
              />
            ))}
        </div>
      )}
      {kind !== 'times' && (
        <div className={css.pair}>
          <label>
            {t('importance')}
            <Input
              type="number"
              min={1}
              max={5}
              required={bounds || kind === 'habits'}
              value={editor.importance}
              onChange={(event) => {
                change({ importance: event.target.value })
              }}
            />
          </label>
          {bounds || kind === 'habits' ? (
            <label>
              {t('difficulty')}
              <Input
                type="number"
                min={1}
                max={5}
                required
                value={editor.difficulty}
                onChange={(event) => {
                  change({ difficulty: event.target.value })
                }}
              />
            </label>
          ) : (
            <label>
              {t('urgency')}
              <Input
                type="number"
                min={1}
                max={5}
                value={editor.urgency}
                onChange={(event) => {
                  change({ urgency: event.target.value })
                }}
              />
            </label>
          )}
        </div>
      )}
      {(bounds || kind === 'times') && (
        <div className={css.pair}>
          <label>
            {t('startAt')}
            <DesignDateTimePicker
              aria-label={t('startAt')}
              value={editor.startAt}
              onChange={(startAt) => {
                change({ startAt })
              }}
            />
          </label>
          <label>
            {t('endAt')}
            <DesignDateTimePicker
              aria-label={t('endAt')}
              value={editor.endAt}
              onChange={(endAt) => {
                change({ endAt })
              }}
            />
          </label>
        </div>
      )}
      {kind === 'tasks' && (
        <div className={css.pair}>
          <label>
            {t('estimate')}
            <Input
              type="number"
              min={0}
              step="any"
              value={editor.estimate}
              onChange={(event) => {
                change({ estimate: event.target.value })
              }}
            />
          </label>
          <label>
            {t('urgency')}
            <Input
              type="number"
              min={1}
              max={5}
              value={editor.urgency}
              onChange={(event) => {
                change({ urgency: event.target.value })
              }}
            />
          </label>
        </div>
      )}
      {(kind === 'tasks' || kind === 'habits') && (
        <label>
          {t('tags')}
          <Input
            value={editor.tags}
            onChange={(event) => {
              change({ tags: event.target.value })
            }}
          />
        </label>
      )}
      {timed && !review && !editor.record && !editor.source && (
        <Checkbox
          label={t('repeatTodo')}
          checked={kind === 'repeats'}
          onChange={(checked) => {
            change(
              checked
                ? { collection: 'repeats', rule: { ...editor.rule, repeatStartDate: editor.planDate } }
                : { collection: 'todos', planDate: editor.rule.repeatStartDate },
            )
          }}
        />
      )}
      {kind === 'todos' && (
        <label>
          {t('planDate')}
          <DesignDatePicker
            aria-label={t('planDate')}
            value={editor.planDate}
            onChange={(planDate) => {
              change({ planDate })
            }}
          />
        </label>
      )}
      {timed && (
        <div className={css.pair}>
          <label>
            {t('startTime')}
            <DesignTimePicker
              aria-label={t('startTime')}
              value={editor.planStartTime}
              onChange={(planStartTime) => {
                change({ planStartTime })
              }}
            />
          </label>
          <label>
            {t('endTime')}
            <DesignTimePicker
              aria-label={t('endTime')}
              value={editor.planEndTime}
              onChange={(planEndTime) => {
                change({ planEndTime })
              }}
            />
          </label>
        </div>
      )}
      {timed && !review && (
        <WorkflowSelectionField
          data={workflowData}
          failure={workflowFailure}
          disabled={disabled}
          value={
            editor.workflow === undefined
              ? association?.enabled
                ? association.definitionId
                : null
              : editor.workflow.definitionId
          }
          revision={association?.revision ?? null}
          onChange={(workflow) => {
            change({ workflow })
          }}
          label={workflowLabel}
          t={t}
        />
      )}
      {(kind === 'habits' || kind === 'repeats') && (
        <RecurrenceEditor habit={kind === 'habits'}
          t={t}
          value={editor.rule}
          onChange={(rule) => {
            change({ rule })
          }}
        />
      )}
      {first && (first.ok ? <p className={css.help}>{t('firstOccurrence')} {first.value}</p>
        : <p role="alert">{t('invalidRepeat')}</p>)}
      {(kind === 'todos' || kind === 'times') && (
        <label>
          {t('source')}
          <DesignSelect
            aria-label={t('source')}
            showSearch
            value={editor.source}
            disabled={Boolean(todoSourceLocked)}
            options={[
              { value: '', label: t('none') },
              ...(kind === 'todos'
                ? [...data.goals, ...data.tasks.filter(row => !editor.record || editor.source === `task/${row.id}`)]
                  .map(row => ({
                    value: `${'goalId' in row ? 'task' : 'goal'}/${row.id}`,
                    label: `${t('goalId' in row ? 'task' : 'goal')}: ${row.name}`,
                  }))
                : [
                  ...data.tasks.map(row => ({ value: `task/${row.id}`, label: `${t('task')}: ${row.name}` })),
                  ...data.todos
                    .filter(
                      row =>
                        (row.status === 'todo' && row.planStartTime !== row.planEndTime) ||
                        `todo/${row.id}` === editor.source,
                    )
                    .map(row => ({ value: `todo/${row.id}`, label: `${t('todo')}: ${row.name}` })),
                ]),
              ...(todoSourceLocked && !editor.source.startsWith('goal/') && !editor.source.startsWith('task/')
                ? [{ value: editor.source, label: t('sourceLocked') }]
                : []),
            ]}
            onChange={(source) => {
              change({ source })
            }}
          />
        </label>
      )}
      {kind === 'times' && (
        <label>
          {t('duration')}
          <Input
            type="number"
            min={1}
            step={1}
            required
            value={editor.duration}
            onChange={(event) => {
              change({ duration: event.target.value })
            }}
          />
        </label>
      )}
      <label>
        {t(kind === 'times' || timed ? 'notes' : 'descriptionField')}
        <Textarea
          value={editor.description}
          onChange={(event) => {
            change({ description: event.target.value })
          }}
        />
      </label>
      {(kind === 'tasks' || kind === 'todos' || kind === 'habits' || kind === 'repeats') && (
        <>
          <Checkbox
            label={t('reminder')}
            checked={editor.override}
            onChange={(override) => {
              change({ override })
            }}
          />
          {editor.override && (
            <div className={css.overrideCard}>
              {kind !== 'habits' && (
                <ReminderSlotEditor
                  t={t}
                  label={t('reminderOverdue')}
                  tokens={parseReminderTokens(editor.overdueTimes)}
                  disabled={disabled}
                  onChange={(tokens) => {
                    change({ overdueTimes: tokens.join(', ') })
                  }}
                />
              )}
              {kind !== 'habits' && (kind !== 'tasks' || editor.endAt) && (
                <label>
                  {t(kind === 'tasks' ? 'advanceDays' : 'advanceMinutes')}
                  <Input type="number" min={1} max={kind === 'tasks' ? 365 : 525600}
                    value={editor.beforeEndMinutes ? Number(editor.beforeEndMinutes) / (kind === 'tasks' ? 1440 : 1) : ''}
                    onChange={(event) =>{  change({ beforeEndMinutes: event.target.value
                      ? String(Number(event.target.value) * (kind === 'tasks' ? 1440 : 1)) : '' }) }} />
                </label>
              )}
              <ReminderSlotEditor
                t={t}
                label={t(kind === 'habits' ? 'reminderTimes' : 'reminderToday')}
                tokens={parseReminderTokens(editor.todayTimes)}
                allowPlanStart={kind !== 'habits'}
                disabled={disabled}
                onChange={(tokens) => {
                  change({ todayTimes: tokens.join(', ') })
                }}
              />
            </div>
          )}
        </>
      )}
    </fieldset>
  )
}
