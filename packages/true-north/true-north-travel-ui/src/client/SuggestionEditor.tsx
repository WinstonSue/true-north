/** Travel-owned fields within native Session proposal confirmation. */
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-true-north-business-ui/client'
import { TripDraftFields } from './Fields.tsx'
import css from './Travel.module.css'
/**
 * Edit the complete native itinerary proposal before shared Business confirmation.
 * @param props - Native proposal values and explicit user editing authority.
 * @returns complete itinerary review; shared Business owns confirm and dismiss.
 */
export function TripSuggestionEditor({ proposal, input, disabled, onChange, t }:
  Pick<PropsRuntime<'business.suggestion.editor'>, 'proposal' | 'input' | 'disabled' | 'onChange'> &
  PropsLocale<'trueNorthTravel'>) {
  if (proposal.phase === 'applied') return null

  return <div
    className={css.form}
  ><p
      className={css.help}
    >{t('proposalHelp')}</p><fieldset
      disabled={disabled}
    ><TripDraftFields
        input={input}
        t={t}
        disabled={disabled}
        onChange={onChange}
      /></fieldset></div>
}
