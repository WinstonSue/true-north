/** Review the actual completion time for an overdue todo. */
import { DesignDateTimePicker } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { GrowthEditor } from './model.ts'
import css from './Growth.module.css'

/**
 * Choose planned-end, current or custom completion time before one existing todo command is admitted.
 * @param props - Captured occurrence and editable local review; unknown requests disable every choice.
 * @returns the original overdue completion choices without changing any domain record.
 */
export function CompletionTime({
  editor,
  disabled,
  change,
  t,
}: PropsLocale<'trueNorthGrowth'> & {
  editor: GrowthEditor
  disabled: boolean
  change: (editor: GrowthEditor) => void
}) {
  return (
    <fieldset className={css.form} disabled={disabled}>
      <legend>{t('completionTime')}</legend>
      {editor.collection === 'todos' && <p className={css.help}>{t('completionTimeHelp', { date: editor.planDate, time: editor.planEndTime })}</p>}
      {(['planned', 'now', 'custom'] as const).filter(mode => mode !== 'planned' || editor.collection === 'todos').map(mode => (
        <label key={mode} className={css.radioChoice}>
          <input
            type="radio"
            name="completion-time"
            value={mode}
            checked={editor.completionTime === mode}
            onChange={() => {
              change({
                ...editor,
                completionTime: mode,
                doneAt:
                  mode === 'planned'
                    ? `${editor.planDate}T${editor.planEndTime}`
                    : mode === 'now'
                      ? new Date().toISOString()
                      : '',
              })
            }}
          />
          {t(mode === 'planned' ? 'completedOnTime' : mode === 'now' ? 'completedNow' : 'completedCustom')}
        </label>
      ))}
      {editor.completionTime === 'custom' && (
        <label>
          {t('completionTime')}
          <DesignDateTimePicker
            aria-label={t('completionTime')}
            showSeconds
            value={editor.doneAt}
            onChange={(doneAt) => {
              change({ ...editor, doneAt })
            }}
          />
        </label>
      )}
    </fieldset>
  )
}
