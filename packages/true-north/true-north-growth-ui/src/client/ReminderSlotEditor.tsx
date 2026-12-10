/** Structured reminder slot editor replacing raw comma-separated clock and `planStart` text inputs. */
import { useState } from 'react'
import { Button, DesignTimePicker, IconCloseOutlineRegular, Switch, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import css from './Growth.module.css'

const CLOCK_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/u

/** Parse a comma-separated reminder slot list into deduplicated `planStart` and sorted `HH:mm` entries. */
export function parseReminderTokens(raw: string): string[] {
  const tokens = raw
    .split(/[,，]/u)
    .map(value => value.trim())
    .filter(Boolean)
  return normalizeReminderTokens(tokens)
}

/** Deduplicate and order reminder slots with `planStart` first followed by ascending `HH:mm` clocks. */
export function normalizeReminderTokens(tokens: readonly string[]): string[] {
  const hasPlanStart = tokens.includes('planStart')
  const clocks = [...new Set(tokens.filter(token => CLOCK_PATTERN.test(token)))].sort()
  return hasPlanStart ? ['planStart', ...clocks] : clocks
}

interface ReminderSlotEditorProps extends PropsLocale<'trueNorthGrowth'> {
  readonly label: string
  readonly hint?: string | undefined
  readonly tokens: readonly string[]
  readonly allowPlanStart?: boolean | undefined
  readonly disabled?: boolean | undefined
  readonly onChange: (next: string[]) => void
}

/**
 * Edit one reminder slot group with an optional `planStart` switch and removable `HH:mm` chips.
 * @param props - Current slot tokens, optional `planStart` support, and localized change callback.
 * @returns Structured reminder slot editor section.
 */
export function ReminderSlotEditor({
  label,
  hint,
  tokens,
  allowPlanStart = false,
  disabled = false,
  onChange,
  t,
}: ReminderSlotEditorProps) {
  const [draftTime, setDraftTime] = useState('')
  const hasPlanStart = allowPlanStart && tokens.includes('planStart')
  const clocks = [...new Set(tokens.filter(token => CLOCK_PATTERN.test(token)))].sort()
  const activeCount = (hasPlanStart ? 1 : 0) + clocks.length

  const update = (planStart: boolean, nextClocks: readonly string[]) => {
    const merged = [...new Set(nextClocks.filter(token => CLOCK_PATTERN.test(token)))].sort()
    onChange(planStart ? ['planStart', ...merged] : merged)
  }

  const addDraft = () => {
    if (disabled || !CLOCK_PATTERN.test(draftTime)) return
    update(hasPlanStart, [...clocks, draftTime])
    setDraftTime('')
  }

  return (
    <div className={css.slotGroup}>
      <div className={css.slotHeader}>
        <div className={css.slotHeading}>
          <span className={css.slotTitle}>{label}</span>
          {hint && <p className={css.slotHint}>{hint}</p>}
        </div>
        <Tag tone={activeCount > 0 ? 'info' : 'neutral'}>
          {activeCount > 0 ? t('reminderEnabledCount', { count: String(activeCount) }) : t('reminderDisabled')}
        </Tag>
      </div>

      {allowPlanStart && (
        <div className={css.slotSwitchRow}>
          <div className={css.slotSwitchText}>
            <span className={css.slotSwitchLabel}>{t('reminderPlanStart')}</span>
            <span className={css.slotSwitchHint}>{t('reminderPlanStartHint')}</span>
          </div>
          <Switch
            label={`${label} — ${t('reminderPlanStart')}`}
            checked={hasPlanStart}
            disabled={disabled}
            onChange={(checked) => {
              update(checked, clocks)
            }}
          />
        </div>
      )}

      <div className={css.slotTimesRow}>
        <span className={css.slotSubLabel}>{t('reminderFixedTimes')}</span>
        <div className={css.slotChips}>
          {clocks.map(clock => (
            <span key={clock} className={css.timeChip}>
              <span>{clock}</span>
              <button
                type="button"
                className={css.timeChipRemove}
                disabled={disabled}
                aria-label={`${label} — ${t('reminderRemoveTime', { time: clock })}`}
                onClick={() => {
                  update(hasPlanStart, clocks.filter(item => item !== clock))
                }}
              >
                <IconCloseOutlineRegular size={11} />
              </button>
            </span>
          ))}
          <div className={css.slotAddControl}>
            <DesignTimePicker
              aria-label={`${label} — ${t('reminderAddTime')}`}
              value={draftTime}
              placeholder={t('reminderTimePlaceholder')}
              disabled={disabled}
              size="small"
              className={css.slotTimePicker}
              onChange={(next) => {
                setDraftTime(next)
              }}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={disabled || !CLOCK_PATTERN.test(draftTime)}
              onClick={addDraft}
            >
              {t('reminderAddTime')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
