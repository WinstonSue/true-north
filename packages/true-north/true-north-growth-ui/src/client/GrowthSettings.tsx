/** Dedicated Growth Settings page hosting structured reminder preferences with CAS conflict review. */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { useEffect, useState } from 'react'
import { Button, InlineNotice, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import type { GrowthRequest } from './store.ts'
import type { GrowthUiActions } from './types.ts'
import type { GrowthLocaleKey } from './locales.ts'
import { ReminderSlotEditor } from './ReminderSlotEditor.tsx'
import css from './Growth.module.css'

const DEFAULT_REMINDERS: G.GrowthReminderSettings = {
  todo: { overdueTimes: ['08:00', '21:00'], todayTimes: ['planStart', '21:00'] },
  task: { overdueTimes: ['08:00', '21:00'], currentTimes: ['planStart'] },
  habit: { times: ['21:00'] },
}

type Props = PropsLocale<'trueNorthGrowth'> &
  GrowthUiActions & {
    readonly data: G.GrowthSnapshot
    readonly busy: boolean
    readonly request: GrowthRequest | null
    readonly error: GrowthLocaleKey | null
  }

function sameSettings(a: G.GrowthReminderSettings, b: G.GrowthReminderSettings): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * Render the standalone Growth settings page with structured reminder cards for todos, tasks, and habits.
 * @param props - Committed reminder snapshot, pending command state, and reviewed command dispatcher.
 * @returns Dedicated settings view rendered inside Growth's `settings` tab.
 */
export function GrowthSettings({ t, data, busy, request, error, dispatch }: Props) {
  const [draft, setDraft] = useState<{ revision: number; settings: G.GrowthReminderSettings }>(() =>
    structuredClone(data.reminderSettings),
  )
  const [savedNotice, setSavedNotice] = useState(false)

  const committed = data.reminderSettings
  const isDirty = !sameSettings(draft.settings, committed.settings)
  const activeSettings = request?.command.kind === 'updateReminders' ? request.command.input : draft.settings
  const locked = busy || request !== null

  useEffect(() => {
    if (!isDirty && request === null && draft.revision !== committed.revision) {
      setDraft(structuredClone(committed))
    }
  }, [committed, draft.revision, isDirty, request])

  const patchSettings = (updater: (current: G.GrowthReminderSettings) => G.GrowthReminderSettings) => {
    setSavedNotice(false)
    setDraft(current => ({
      ...current,
      settings: updater(current.settings),
    }))
  }

  const sendSettings = async () => {
    if (busy) return
    setSavedNotice(false)
    const action = request ?? {
      id: randomUUID() as G.GrowthCommandId,
      command: { kind: 'updateReminders', expectedRevision: draft.revision, input: draft.settings } as const,
    }
    if (await dispatch(action, 'editor', Date.now())) {
      setDraft(current => ({ ...current, revision: current.revision + 1 }))
      setSavedNotice(true)
    }
  }

  const isDefault = sameSettings(activeSettings, DEFAULT_REMINDERS)

  return (
    <form
      className={css.settingsPage}
      aria-label={t('reminderSettings')}
      onSubmit={(event) => {
        event.preventDefault()
        void sendSettings()
      }}
    >
      <div className={css.settingsIntro}>
        <div className={css.settingsIntroHead}>
          <div>
            <h2 className={css.settingsSectionTitle}>{t('reminderSettingsGroup')}</h2>
            <p className={css.settingsSectionDesc}>{t('reminderSettingsSubtitle')}</p>
          </div>
          {isDirty && <Tag tone="warning">{t('reminderUnsaved')}</Tag>}
        </div>
        <InlineNotice tone="info">{t('reminderOverviewHint')}</InlineNotice>
      </div>

      <fieldset className={css.settingsCards} disabled={locked}>
        <section className={css.settingsCard} aria-label={t('todos')}>
          <header className={css.settingsCardHead}>
            <h3 className={css.settingsCardTitle}>{t('todos')}</h3>
          </header>
          <div className={css.settingsCardBody}>
            <ReminderSlotEditor
              t={t}
              label={t('reminderTodoToday')}
              hint={t('reminderTodoTodayHint')}
              tokens={activeSettings.todo.todayTimes}
              allowPlanStart
              disabled={locked}
              onChange={(todayTimes) => {
                patchSettings(current => ({ ...current, todo: { ...current.todo, todayTimes } }))
              }}
            />
            <ReminderSlotEditor
              t={t}
              label={t('reminderOverdue')}
              hint={t('reminderTodoOverdueHint')}
              tokens={activeSettings.todo.overdueTimes}
              disabled={locked}
              onChange={(overdueTimes) => {
                patchSettings(current => ({ ...current, todo: { ...current.todo, overdueTimes } }))
              }}
            />
          </div>
        </section>

        <section className={css.settingsCard} aria-label={t('tasks')}>
          <header className={css.settingsCardHead}>
            <h3 className={css.settingsCardTitle}>{t('tasks')}</h3>
          </header>
          <div className={css.settingsCardBody}>
            <ReminderSlotEditor
              t={t}
              label={t('reminderTaskCurrent')}
              hint={t('reminderTaskCurrentHint')}
              tokens={activeSettings.task.currentTimes}
              allowPlanStart
              disabled={locked}
              onChange={(currentTimes) => {
                patchSettings(current => ({ ...current, task: { ...current.task, currentTimes } }))
              }}
            />
            <ReminderSlotEditor
              t={t}
              label={t('reminderOverdue')}
              hint={t('reminderTaskOverdueHint')}
              tokens={activeSettings.task.overdueTimes}
              disabled={locked}
              onChange={(overdueTimes) => {
                patchSettings(current => ({ ...current, task: { ...current.task, overdueTimes } }))
              }}
            />
          </div>
        </section>

        <section className={css.settingsCard} aria-label={t('habits')}>
          <header className={css.settingsCardHead}>
            <h3 className={css.settingsCardTitle}>{t('habits')}</h3>
          </header>
          <div className={css.settingsCardBody}>
            <ReminderSlotEditor
              t={t}
              label={t('reminderTimes')}
              hint={t('reminderHabitHint')}
              tokens={activeSettings.habit.times}
              disabled={locked}
              onChange={(times) => {
                patchSettings(current => ({ ...current, habit: { times } }))
              }}
            />
          </div>
        </section>
      </fieldset>

      {savedNotice && !isDirty && !error && (
        <InlineNotice tone="success">{t('reminderSaved')}</InlineNotice>
      )}

      {error && (
        <InlineNotice tone="danger" role="alert">
          {t(error)}
        </InlineNotice>
      )}

      {error === 'conflict' && (
        <div className={css.settingsConflict}>
          <p className={css.help}>
            {t('todos')}: {committed.settings.todo.todayTimes.join(', ')} /{' '}
            {committed.settings.todo.overdueTimes.join(', ')}
            <br />
            {t('tasks')}: {committed.settings.task.currentTimes.join(', ')} /{' '}
            {committed.settings.task.overdueTimes.join(', ')}
            <br />
            {t('habits')}: {committed.settings.habit.times.join(', ')}
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setDraft(current => ({ ...current, revision: committed.revision }))
            }}
          >
            {t('reviewLatest')}
          </Button>
        </div>
      )}

      <div className={css.settingsFooter}>
        <Button
          size="sm"
          variant="outline"
          className={css.headerAction}
          disabled={locked || isDefault}
          onClick={() => {
            patchSettings(() => structuredClone(DEFAULT_REMINDERS))
          }}
        >
          {t('reminderResetDefaults')}
        </Button>
        <div className={css.settingsFooterRight}>
          <Button
            size="sm"
            variant="outline"
            className={css.headerAction}
            disabled={locked || !isDirty}
            onClick={() => {
              setSavedNotice(false)
              setDraft(structuredClone(committed))
            }}
          >
            {t('reminderDiscard')}
          </Button>
          <Button
            type="submit"
            size="sm"
            variant="primary"
            className={css.headerAction}
            disabled={busy || (!isDirty && request === null)}
          >
            {t(request ? 'retry' : 'save')}
          </Button>
        </div>
      </div>
    </form>
  )
}
