/** Independent Growth suggestions reuse the organizer fields inside Business review. */
import { useState } from 'react'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { BusinessFields } from '@deepseek-ai/dsh-true-north-business/types'
import { isRepeatRule, parseGrowthRepeatRule } from '@deepseek-ai/dsh-true-north-growth/recurrence'
import type { GrowthId } from '@deepseek-ai/dsh-true-north-growth/types'
import { GrowthForm } from './GrowthForm.tsx'
import { editGrowth, editorCommand, localInput, type GrowthEditor } from './model.ts'
import type { GrowthWorkflowPorts } from './workflow.ts'

type Props = PropsRuntime<'business.suggestion.editor'> & PropsLocale<'trueNorthGrowth'> &
  InjectFace<{ workflowLabel: GrowthWorkflowPorts['label'] }>

function strings(value: BusinessFields[string] | undefined): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string')
}

function readEditor(kind: string, input: BusinessFields): GrowthEditor | null {
  const {
    title,
    description,
    importance,
    difficulty,
    goalType,
    parentId,
    startAt,
    endAt,
    goalIds,
    tags,
    rule,
    reminderTimes,
  } = input
  if (kind === 'growth.create-repeat') {
    const { planStartTime, planEndTime, urgency, reminder } = input
    if (
      typeof title !== 'string' ||
      typeof description !== 'string' ||
      !isRepeatRule(rule) ||
      (importance !== null && typeof importance !== 'number') ||
      (urgency !== null && typeof urgency !== 'number') ||
      typeof planStartTime !== 'string' ||
      typeof planEndTime !== 'string'
    )
      return null
    const editor = editGrowth('repeats')
    if (reminder != null) {
      if (
        typeof reminder !== 'object' ||
        Array.isArray(reminder) ||
        (reminder.beforeEndMinutes !== undefined && typeof reminder.beforeEndMinutes !== 'number') ||
        !strings(reminder.todayTimes) ||
        !strings(reminder.overdueTimes)
      )
        return null
      editor.override = true
      editor.beforeEndMinutes = String(reminder.beforeEndMinutes ?? '')
      editor.todayTimes = reminder.todayTimes.join(', ')
      editor.overdueTimes = reminder.overdueTimes.join(', ')
    }
    return {
      ...editor,
      name: title,
      description,
      rule,
      planStartTime,
      planEndTime,
      importance: String(importance ?? ''),
      urgency: String(urgency ?? ''),
    }
  }
  if (
    typeof title !== 'string' ||
    typeof description !== 'string' ||
    typeof importance !== 'number' ||
    typeof difficulty !== 'number'
  )
    return null
  const common = { name: title, description, importance: String(importance), difficulty: String(difficulty) }
  if (kind === 'growth.create-goal') {
    if (
      !(parentId === null || typeof parentId === 'string') ||
      (goalType !== 'vision' && goalType !== 'result') ||
      !(startAt === null || (typeof startAt === 'string' && Number.isFinite(Date.parse(startAt)))) ||
      !(endAt === null || (typeof endAt === 'string' && Number.isFinite(Date.parse(endAt))))
    )
      return null
    return {
      ...editGrowth('goals'),
      ...common,
      goalType,
      parent: parentId ? `goal/${parentId}` : '',
      startAt: localInput(startAt),
      endAt: localInput(endAt),
    }
  }
  const parsed = parseGrowthRepeatRule(rule)
  if (!parsed.ok || !strings(goalIds) || !strings(tags) || !(reminderTimes === null || strings(reminderTimes)))
    return null
  const editor = editGrowth('habits')
  return {
    ...editor,
    ...common,
    rule: parsed.value,
    tags: tags.join(', '),
    goalIds: goalIds.map(id => brandString<GrowthId>(id)),
    override: reminderTimes !== null,
    todayTimes: reminderTimes?.join(', ') ?? editor.todayTimes,
  }
}

function fields(editor: GrowthEditor, previous: GrowthEditor, input: BusinessFields): BusinessFields {
  const command = editorCommand(editor)
  if (command.kind === 'createRepeat') {
    const { importance, urgency, reminder } = command.input
    return {
      title: editor.name,
      description: editor.description,
      rule: editor.rule,
      importance: importance ?? null,
      urgency: urgency ?? null,
      reminder: reminder ? { ...reminder } : null,
      planStartTime: editor.planStartTime,
      planEndTime: editor.planEndTime,
    }
  }
  const common = {
    title: editor.name,
    description: editor.description,
    importance: Number(editor.importance),
    difficulty: Number(editor.difficulty),
  }
  if (command.kind === 'createGoal') {
    return {
      ...common,
      goalType: editor.goalType,
      parentId: command.input.parentId ?? null,
      startAt: editor.startAt === previous.startAt ? (input.startAt ?? null) : (command.input.startAt ?? null),
      endAt: editor.endAt === previous.endAt ? (input.endAt ?? null) : (command.input.endAt ?? null),
    }
  }
  if (command.kind !== 'createHabit') throw new Error('Expected a new goal or habit.')
  return {
    ...common,
    rule: editor.rule,
    goalIds: editor.goalIds,
    tags: editor.tags === previous.tags ? (input.tags ?? []) : (command.input.tags ?? []),
    reminderTimes: command.input.reminder?.times ?? null,
  }
}

/**
 * Keep partially typed values while the review owner holds the corresponding serialized fields.
 * @param props - Current proposal, committed goal choices and Business draft owner.
 * @returns Editable creation fields or a localized resource or input failure.
 */
export function CreationSuggestionEditor({ proposal, input, disabled, onChange, t, useResource, workflowLabel }: Props) {
  const resource = useResource<'true-north-growth'>('dsh-resource://true-north-growth/snapshot')
  const [draft, setDraft] = useState<{ input: BusinessFields; editor: GrowthEditor }>()
  const editor = draft?.input === input ? draft.editor : readEditor(proposal.kind, input)
  if (!editor) return <p role="alert">{t('invalidInput')}</p>
  if (!resource.value) return <p role="status">{t(resource.status === 'failed' ? 'loadFailed' : 'loading')}</p>
  return (
    <GrowthForm
      review
      editor={editor}
      data={resource.value}
      workflowData={undefined}
      workflowFailure={false}
      workflowLabel={workflowLabel}
      disabled={disabled}
      t={t}
      onChange={(next) => {
        const value = fields(next, editor, input)
        setDraft({ input: value, editor: next })
        onChange(value)
      }}
    />
  )
}
