/** Native domain forms expose published choices and exact association navigation. */
import { useState } from 'react'
import { Button, DesignSelect } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type * as W from '@deepseek-ai/dsh-true-north-workflow/types'
import {
  workflowDefinitionTitle,
  type GrowthWorkflowSelection,
  type GrowthWorkflowPorts,
  type GrowthAssociationRequest,
} from './workflow.ts'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import css from './Growth.module.css'

/**
 * Choose or clear a published definition without running a domain operation.
 * @param props - Current committed choices, explicit user selection and original association revision.
 * @returns a native localized select with visible read and missing-definition states.
 */
export function WorkflowSelectionField({
  data,
  failure,
  value,
  revision,
  disabled,
  onChange,
  label,
  t,
}: PropsLocale<'trueNorthGrowth'> & {
  data: W.WorkflowSnapshot | undefined
  failure: boolean
  value: W.WorkflowDefinitionId | null
  revision: number | null
  disabled: boolean
  onChange: (selection: GrowthWorkflowSelection) => void
  label: GrowthWorkflowPorts['label']
}) {
  const definitions = data?.definitions.filter(value => value.status === 'published') ?? []
  const missing = value !== null && !definitions.some(definition => definition.id === value)
  return (
    <div className={css.form}>
      <label>
        {t('workflowOnCompletion')}
        <DesignSelect
          aria-label={t('workflowOnCompletion')}
          showSearch
          value={value ?? ''}
          disabled={disabled || !data || failure}
          options={[
            { value: '', label: t('workflowNone') },
            ...(missing ? [{ value, label: t('workflowMissing') }] : []),
            ...definitions.map(definition => ({
              value: definition.id,
              label: data ? workflowDefinitionTitle(definition, data, label) : definition.title,
            })),
          ]}
          onChange={(next) => {
            onChange({
              definitionId: definitions.find(definition => definition.id === next)?.id ?? null,
              expectedRevision: revision,
            })
          }}
        />
      </label>
      {(!data || failure || missing) && (
        <p className={failure || missing ? css.notice : css.help} role={failure || missing ? 'alert' : 'status'}>
          {t(failure ? 'workflowReadFailed' : missing ? 'workflowMissing' : 'workflowLoading')}
        </p>
      )}
      <p className={css.help}>{t('workflowChoiceHelp')}</p>
    </div>
  )
}

/**
 * Re-review only a definitely refused association; domain fields and any unknown request remain frozen.
 * @param props - Confirmed native first-stage receipt, latest association facts and explicit review callback.
 * @returns an independent second-stage review action, without another domain submission.
 */
export function AssociationRecovery({
  association,
  command,
  data,
  review,
  label,
  t,
}: PropsLocale<'trueNorthGrowth'> & {
  association: GrowthAssociationRequest
  command: G.GrowthCommand
  data: W.WorkflowSnapshot
  review: (selection: GrowthWorkflowSelection) => void
  label: GrowthWorkflowPorts['label']
}) {
  const current = data.associations.find(
    value =>
      value.owner.namespace === association.input.owner.namespace &&
      value.owner.kind === association.input.owner.kind &&
      value.owner.id === association.input.owner.id,
  )
  const [selection, setSelection] = useState<GrowthWorkflowSelection>({
    definitionId: association.input.definitionId,
    expectedRevision: current?.revision ?? null,
  })
  const removingRepeat = command.kind === 'delete' && command.collection === 'repeats'
  return (
    <div className={css.form}>
      {removingRepeat ? (
        <p className={css.help}>{t('workflowRepeatDelete')}</p>
      ) : (
        <WorkflowSelectionField
          data={data}
          failure={false}
          value={selection.definitionId}
          revision={current?.revision ?? null}
          disabled={false}
          onChange={setSelection}
          label={label}
          t={t}
        />
      )}
      <div className={css.actions}>
        <Button
          onClick={() => {
            review({
              definitionId: removingRepeat ? null : selection.definitionId,
              expectedRevision: current?.revision ?? null,
            })
          }}
        >
          {t('workflowReviewAssociation')}
        </Button>
      </div>
    </div>
  )
}

/**
 * Show a current association using the original native Workflow page.
 * @param props - Exact committed association and explicit navigation action.
 * @returns its visible state and an entity link that never confirms a business write.
 */
export function WorkflowAssociationSummary({
  association,
  data,
  open,
  label,
  t,
}: PropsLocale<'trueNorthGrowth'> & {
  association: W.WorkflowAssociation | undefined
  data: W.WorkflowSnapshot | undefined
  open: (id: W.WorkflowAssociationId) => void
  label: GrowthWorkflowPorts['label']
}) {
  const definition = data?.definitions.find(value => value.id === association?.definitionId)
  return (
    <div className={css.form}>
      <h3>{t('workflow')}</h3>
      <p className={css.help}>
        {association?.enabled
          ? definition && data
            ? workflowDefinitionTitle(definition, data, label)
            : t('workflowMissing')
          : t('workflowNone')}
      </p>
      {association && (
        <div className={css.actions}>
          <Button
            size="sm"
            onClick={() => {
              open(association.id)
            }}
          >
            {t('workflowOpenAssociation')}
          </Button>
        </div>
      )}
    </div>
  )
}
