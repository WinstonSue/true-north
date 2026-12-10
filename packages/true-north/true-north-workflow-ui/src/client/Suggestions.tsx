/** Immutable recommendations open the existing, explicitly submitted conflict review. */
import { useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { WorkflowActions } from './types.ts'
import type { ConflictSuggestionNode } from './conflict-suggestion-definition.ts'
import { ConflictForm } from './Dialogs.tsx'
import css from './Workflow.module.css'

/** Human review operations shared with the main conflict panel. */
export type ConflictReviewActions = Pick<WorkflowActions, 'resolve' | 'investigate' | 'label'>
/** Native per-turn index, owned by the existing conversation target. */
export interface ConflictSuggestionActions extends ConflictReviewActions {
  keyedHooks: { suggestions: (turn: string) => ObservableSnapshot<readonly ConflictSuggestionNode[]> }
}
type ReviewProps = Pick<PropsRuntime<'conversation.chat.turnTail'>, 'useProjection' | 'useResource'> &
  PropsLocale<'trueNorthWorkflow'> &
  InjectFace<ConflictReviewActions> &
  ConflictSuggestionNode

/**
 * Show a suggestion only with its current binding, ticket version and human review action.
 * @param props - Immutable result, native observed Workflow and Session authority.
 * @returns current review controls or an explicit unavailable state; never applies on render.
 */
function Recommendation(props: ReviewProps) {
  const [open, setOpen] = useState(false)
  const binding = props.useProjection('trueNorthWorkflowAssist')
  const resource = props.useResource<'true-north-workflow'>('dsh-resource://true-north-workflow/snapshot')
  const suggestion = props.suggestion
  const ticket = resource.value?.tickets.find(value => value.id === suggestion.ticketId)
  const allowed = Boolean(
    ticket &&
      ticket.status === 'open' &&
      ticket.revision === suggestion.ticketRevision &&
      ticket.allowedActions.includes(suggestion.action) &&
      !binding?.failure &&
      binding?.binding?.ticketId === ticket.id,
  )
  return (
    <article className={css.form} aria-label={props.t('suggestedDecision')}>
      <p>
        {props.t('suggestedDecision')}: {props.t(suggestion.action)}
      </p>
      <p className={css.help}>{suggestion.reason}</p>
      <p className={css.help}>{props.t(allowed ? 'suggestionPending' : 'suggestionUnavailable')}</p>
      <div className={css.footer}>
        <Button
          disabled={!allowed}
          onClick={() => {
            setOpen(true)
          }}
        >
          {props.t('reviewSuggestion')}
        </Button>
      </div>
      {open && ticket && (
        <ConflictForm
          {...props}
          ticket={ticket}
          suggestion={suggestion}
          close={() => {
            setOpen(false)
          }}
        />
      )}
    </article>
  )
}

/**
 * Keep each recommendation visible independently of its collapsed tool process.
 * @param props - Native same-turn index and explicit human decision operations.
 * @returns independent recommendation cards in their original invocation order.
 */
export function ConflictSuggestions(
  props: PropsRuntime<'conversation.chat.turnTail'> &
    PropsLocale<'trueNorthWorkflow'> &
    InjectFace<ConflictSuggestionActions>,
) {
  const suggestions = props.useSuggestions(String(props.turn.turn))
  if (!suggestions?.length) return null
  return (
    <div className={css.form}>
      {suggestions.map(value => (
        <Recommendation key={value.id} {...props} {...value} />
      ))}
    </div>
  )
}

/**
 * Render one indexed recommendation at its native transcript location.
 * @param props - Native Chat node and human review operations.
 * @returns the same immutable recommendation and observed current-ticket checks.
 */
export function ConflictSuggestion(
  props: PropsRuntime<'conversation.chat.node', 'workflow-conflict-suggestion'> &
    PropsLocale<'trueNorthWorkflow'> &
    InjectFace<ConflictReviewActions>,
) {
  return <Recommendation {...props} {...props.node.data} />
}
