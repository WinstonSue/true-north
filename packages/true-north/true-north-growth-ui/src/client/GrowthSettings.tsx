/** Categorized Growth settings with left navigation rail and independent agenda/reminder drafts. */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { useEffect, useState } from 'react'
import {
  Button,
  IconAlarmClockOutlineRegular,
  IconCheckCircleOutlineRegular,
  IconChecklistOutlineRegular,
  IconEyeOutlineRegular,
  InlineNotice,
  Input,
  StateDot,
  Switch,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type * as G from '@deepseek-ai/dsh-true-north-growth/types'
import type { GrowthRequest } from './store.ts'
import type { GrowthUiActions } from './types.ts'
import type { GrowthLocaleKey } from './locales.ts'
import { ReminderSlotEditor } from './ReminderSlotEditor.tsx'
import css from './Growth.module.css'

const DEFAULT_AGENDA: G.AgendaSettings = { todo: 3, repeat: null, habit: null }

const DEFAULT_REMINDERS: G.GrowthReminderSettings = {
  todo: { overdueTimes: ['08:00', '21:00'], todayTimes: ['planStart', '21:00'] },
  task: { overdueTimes: ['08:00', '21:00'], currentTimes: ['planStart'] },
  habit: { times: ['21:00'] },
}

type ReminderKind = 'todo' | 'task' | 'habit'
type SettingsCategory = 'agenda' | `reminders-${ReminderKind}`

type Props = PropsLocale<'trueNorthGrowth'> &
  GrowthUiActions & {
    readonly data: G.GrowthSnapshot
    readonly busy: boolean
    readonly request: GrowthRequest | null
    readonly error: GrowthLocaleKey | null
  }

interface NavItemSpec {
  readonly id: SettingsCategory
  readonly nameKey: GrowthLocaleKey
  readonly icon: typeof IconEyeOutlineRegular
}

const NAV_GROUPS: readonly { readonly headingKey: GrowthLocaleKey; readonly items: readonly NavItemSpec[] }[] = [
  {
    headingKey: 'settingsGroupDisplay',
    items: [{ id: 'agenda', nameKey: 'agendaTitle', icon: IconEyeOutlineRegular }],
  },
  {
    headingKey: 'settingsGroupReminders',
    items: [
      { id: 'reminders-todo', nameKey: 'reminderTodoTitle', icon: IconCheckCircleOutlineRegular },
      { id: 'reminders-task', nameKey: 'reminderTaskTitle', icon: IconChecklistOutlineRegular },
      { id: 'reminders-habit', nameKey: 'reminderHabitTitle', icon: IconAlarmClockOutlineRegular },
    ],
  },
]

const AGENDA_ROWS = [
  { kind: 'todo', nameKey: 'todos', hintKey: 'agendaTodoHint' },
  { kind: 'repeat', nameKey: 'repeats', hintKey: 'agendaRepeatHint' },
  { kind: 'habit', nameKey: 'habits', hintKey: 'agendaHabitHint' },
] as const

const REMINDER_META: Record<
  ReminderKind,
  { headingKey: GrowthLocaleKey; descKey: GrowthLocaleKey; regionKey: GrowthLocaleKey }
> = {
  todo: { headingKey: 'reminderTodoTitle', descKey: 'reminderTodoSubtitle', regionKey: 'todos' },
  task: { headingKey: 'reminderTaskTitle', descKey: 'reminderTaskSubtitle', regionKey: 'tasks' },
  habit: { headingKey: 'reminderHabitTitle', descKey: 'reminderHabitSubtitle', regionKey: 'habits' },
}

function sameAgenda(a: G.AgendaSettings, b: G.AgendaSettings): boolean {
  return a.todo === b.todo && a.repeat === b.repeat && a.habit === b.habit
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * Render categorized Growth settings with a left navigation rail and focused right-hand panels.
 * @param props - Committed settings snapshot, pending command state, and reviewed command dispatcher.
 * @returns Dedicated settings workspace rendered inside Growth's `settings` tab.
 */
export function GrowthSettings(props: Props) {
  const { t, data, busy, request, error, dispatch } = props
  const [category, setCategory] = useState<SettingsCategory>('agenda')
  const [savingAgenda, setSavingAgenda] = useState(false)
  const [agendaDraft, setAgendaDraft] = useState<{ revision: number; settings: G.AgendaSettings }>()
  const [agendaSaved, setAgendaSaved] = useState(false)
  const [reminderDraft, setReminderDraft] = useState<{ revision: number; settings: G.GrowthReminderSettings }>(() =>
    structuredClone(data.reminderSettings),
  )
  const [reminderSaved, setReminderSaved] = useState(false)

  const committedAgenda = data.agendaSettings
  const committedReminders = data.reminderSettings
  const agendaPending = request ? request.command.kind === 'updateAgenda' : savingAgenda
  const agendaRequest = agendaPending ? request : null
  const agendaError = agendaPending ? error : null
  const reminderRequest = agendaPending ? null : request
  const reminderError = agendaPending ? null : error

  const currentAgenda = agendaDraft ?? committedAgenda
  const activeAgenda =
    agendaRequest?.command.kind === 'updateAgenda' ? agendaRequest.command.input : currentAgenda.settings
  const agendaDirty = !sameAgenda(activeAgenda, committedAgenda.settings)

  const activeReminders =
    reminderRequest?.command.kind === 'updateReminders' ? reminderRequest.command.input : reminderDraft.settings
  const reminderDirtyByKind: Record<ReminderKind, boolean> = {
    todo: !sameJson(activeReminders.todo, committedReminders.settings.todo),
    task: !sameJson(activeReminders.task, committedReminders.settings.task),
    habit: !sameJson(activeReminders.habit, committedReminders.settings.habit),
  }
  const anyReminderDirty = reminderDirtyByKind.todo || reminderDirtyByKind.task || reminderDirtyByKind.habit

  useEffect(() => {
    if (!anyReminderDirty && reminderRequest === null && reminderDraft.revision !== committedReminders.revision) {
      setReminderDraft(structuredClone(committedReminders))
    }
  }, [anyReminderDirty, committedReminders, reminderDraft.revision, reminderRequest])

  const agendaBusy = busy || (!agendaPending && request !== null)
  const reminderBusy = busy || (agendaPending && request !== null)

  const changeAgenda = (next: G.AgendaSettings) => {
    setAgendaSaved(false)
    setAgendaDraft({ revision: currentAgenda.revision, settings: next })
  }

  const saveAgenda = async () => {
    if (agendaBusy) return
    setSavingAgenda(true)
    setAgendaSaved(false)
    const action = agendaRequest ?? {
      id: randomUUID() as G.GrowthCommandId,
      command: { kind: 'updateAgenda', expectedRevision: currentAgenda.revision, input: activeAgenda } as const,
    }
    if (await dispatch(action, 'editor', Date.now())) {
      setAgendaDraft(undefined)
      setAgendaSaved(true)
    }
  }

  const patchReminders = (updater: (current: G.GrowthReminderSettings) => G.GrowthReminderSettings) => {
    setReminderSaved(false)
    setReminderDraft(current => ({
      ...current,
      settings: updater(current.settings),
    }))
  }

  const saveReminders = async () => {
    if (reminderBusy) return
    setSavingAgenda(false)
    setReminderSaved(false)
    const action = reminderRequest ?? {
      id: randomUUID() as G.GrowthCommandId,
      command: { kind: 'updateReminders', expectedRevision: reminderDraft.revision, input: reminderDraft.settings } as const,
    }
    if (await dispatch(action, 'editor', Date.now())) {
      setReminderDraft(current => ({ ...current, revision: current.revision + 1 }))
      setReminderSaved(true)
    }
  }

  const navDotState = (id: SettingsCategory): 'error' | 'warning' | null => {
    if (id === 'agenda') {
      if (agendaError) return 'error'
      return agendaDirty ? 'warning' : null
    }
    const kind = id.slice('reminders-'.length) as ReminderKind
    if (reminderError && (reminderDirtyByKind[kind] || category === id)) return 'error'
    return reminderDirtyByKind[kind] ? 'warning' : null
  }

  return (
    <div className={css.settingsLayout}>
      <nav className={css.settingsNav} aria-label={t('settingsCategories')}>
        {NAV_GROUPS.map(group => (
          <div key={group.headingKey} className={css.settingsNavGroup}>
            <div className={css.settingsNavGroupTitle}>{t(group.headingKey)}</div>
            <div className={css.settingsNavList}>
              {group.items.map((item) => {
                const Icon = item.icon
                const active = category === item.id
                const dot = navDotState(item.id)
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={css.settingsNavItem}
                    aria-current={active ? 'page' : undefined}
                    onFocus={(event) => {
                      event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' })
                    }}
                    onClick={() => {
                      setCategory(item.id)
                    }}
                  >
                    <span className={css.settingsNavIcon} aria-hidden="true">
                      <Icon size={16} />
                    </span>
                    <span className={css.settingsNavLabel}>{t(item.nameKey)}</span>
                    {dot && <StateDot state={dot} size={8} className={css.settingsNavDot} />}
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </nav>

      {category === 'agenda' ? (
        <AgendaPreferences
          t={t}
          settings={activeAgenda}
          dirty={agendaDirty}
          hasDraft={agendaDraft !== undefined}
          saved={agendaSaved}
          busy={agendaBusy}
          request={agendaRequest}
          error={agendaError}
          onChange={changeAgenda}
          onDiscard={() => {
            setAgendaSaved(false)
            setAgendaDraft(undefined)
          }}
          onSave={saveAgenda}
        />
      ) : (
        <ReminderCategoryPane
          t={t}
          kind={category.slice('reminders-'.length) as ReminderKind}
          activeSettings={activeReminders}
          committed={committedReminders}
          categoryDirty={reminderDirtyByKind[category.slice('reminders-'.length) as ReminderKind]}
          anyDirty={anyReminderDirty}
          saved={reminderSaved}
          busy={reminderBusy}
          request={reminderRequest}
          error={reminderError}
          onPatch={patchReminders}
          onDiscardCategory={(kind) => {
            setReminderSaved(false)
            setReminderDraft(current => ({
              ...current,
              settings: { ...current.settings, [kind]: structuredClone(committedReminders.settings[kind]) },
            }))
          }}
          onReviewLatest={() => {
            setReminderDraft(current => ({ ...current, revision: committedReminders.revision }))
          }}
          onSave={saveReminders}
        />
      )}
    </div>
  )
}

interface AgendaPreferencesProps extends PropsLocale<'trueNorthGrowth'> {
  readonly settings: G.AgendaSettings
  readonly dirty: boolean
  readonly hasDraft: boolean
  readonly saved: boolean
  readonly busy: boolean
  readonly request: GrowthRequest | null
  readonly error: GrowthLocaleKey | null
  readonly onChange: (next: G.AgendaSettings) => void
  readonly onDiscard: () => void
  readonly onSave: () => Promise<void>
}

function AgendaPreferences({
  t,
  settings,
  dirty,
  hasDraft,
  saved,
  busy,
  request,
  error,
  onChange,
  onDiscard,
  onSave,
}: AgendaPreferencesProps) {
  const locked = busy || request !== null
  const isDefault = sameAgenda(settings, DEFAULT_AGENDA)
  const canDiscard = dirty || (error === 'conflict' && hasDraft)

  return (
    <form
      className={css.settingsPane}
      aria-label={t('agendaTitle')}
      onSubmit={(event) => {
        event.preventDefault()
        void onSave()
      }}
    >
      <div className={css.settingsIntro}>
        <div className={css.settingsIntroHead}>
          <div className={css.settingsIntroText}>
            <h2 className={css.settingsSectionTitle}>{t('agendaTitle')}</h2>
            <p className={css.settingsSectionDesc}>{t('agendaHint')}</p>
          </div>
          {dirty && <Tag tone="warning">{t('reminderUnsaved')}</Tag>}
        </div>
      </div>

      <fieldset className={css.settingsCard} disabled={locked}>
        {AGENDA_ROWS.map((row) => {
          const label = t(row.nameKey)
          const days = settings[row.kind]
          return (
            <section key={row.kind} className={css.agendaRow} aria-label={label}>
              <div className={css.agendaRowMain}>
                <div className={css.agendaRowText}>
                  <h3 className={css.agendaRowTitle}>{label}</h3>
                  <p className={css.agendaRowDesc}>{t(row.hintKey)}</p>
                </div>
                <div className={css.agendaRowControl}>
                  {row.kind === 'todo' ? (
                    <label className={css.agendaDaysField}>
                      <span className={css.agendaFieldLabel}>{t('agendaDays')}</span>
                      <Input
                        aria-label={`${label} ${t('agendaDays')}`}
                        type="number"
                        min={0}
                        step={1}
                        required
                        value={Number.isNaN(settings.todo) ? '' : settings.todo}
                        onChange={(event) => {
                          onChange({ ...settings, todo: event.target.valueAsNumber })
                        }}
                      />
                      <span className={css.agendaUnit}>{t('dayUnit')}</span>
                    </label>
                  ) : (
                    <div className={css.agendaToggle}>
                      <span className={css.agendaFieldLabel}>{t('agendaCycle')}</span>
                      <Switch
                        label={`${label} — ${t('agendaCycle')}`}
                        checked={days === null}
                        disabled={locked}
                        onChange={(checked) => {
                          onChange({ ...settings, [row.kind]: checked ? null : settings.todo })
                        }}
                      />
                    </div>
                  )}
                </div>
              </div>
              {row.kind !== 'todo' && days !== null && (
                <div className={css.agendaCustomRow}>
                  <span className={css.agendaFieldLabel}>{t('agendaDays')}</span>
                  <div className={css.agendaDaysField}>
                    <Input
                      aria-label={`${label} ${t('agendaDays')}`}
                      type="number"
                      min={0}
                      step={1}
                      required
                      value={Number.isNaN(days) ? '' : days}
                      onChange={(event) => {
                        onChange({ ...settings, [row.kind]: event.target.valueAsNumber })
                      }}
                    />
                    <span className={css.agendaUnit}>{t('dayUnit')}</span>
                  </div>
                </div>
              )}
            </section>
          )
        })}
      </fieldset>

      {saved && !dirty && !error && <InlineNotice tone="success">{t('agendaSaved')}</InlineNotice>}
      {error && (
        <InlineNotice tone="danger" role="alert">
          {t(error)}
        </InlineNotice>
      )}

      <div className={css.settingsFooter}>
        <Button
          size="sm"
          variant="outline"
          type="button"
          className={css.headerAction}
          disabled={locked || isDefault}
          onClick={() => {
            onChange({ ...DEFAULT_AGENDA })
          }}
        >
          {t('reminderResetDefaults')}
        </Button>
        <div className={css.settingsFooterRight}>
          <Button
            size="sm"
            variant="outline"
            type="button"
            className={css.headerAction}
            disabled={locked || !canDiscard}
            onClick={onDiscard}
          >
            {t(error === 'conflict' ? 'reviewLatest' : 'reminderDiscard')}
          </Button>
          <Button
            size="sm"
            type="submit"
            variant="primary"
            className={css.headerAction}
            disabled={busy || (!dirty && request === null)}
          >
            {t(request ? 'retry' : 'save')}
          </Button>
        </div>
      </div>
    </form>
  )
}

interface ReminderCategoryPaneProps extends PropsLocale<'trueNorthGrowth'> {
  readonly kind: ReminderKind
  readonly activeSettings: G.GrowthReminderSettings
  readonly committed: G.GrowthSnapshot['reminderSettings']
  readonly categoryDirty: boolean
  readonly anyDirty: boolean
  readonly saved: boolean
  readonly busy: boolean
  readonly request: GrowthRequest | null
  readonly error: GrowthLocaleKey | null
  readonly onPatch: (updater: (current: G.GrowthReminderSettings) => G.GrowthReminderSettings) => void
  readonly onDiscardCategory: (kind: ReminderKind) => void
  readonly onReviewLatest: () => void
  readonly onSave: () => Promise<void>
}

function ReminderCategoryPane({
  t,
  kind,
  activeSettings,
  committed,
  categoryDirty,
  anyDirty,
  saved,
  busy,
  request,
  error,
  onPatch,
  onDiscardCategory,
  onReviewLatest,
  onSave,
}: ReminderCategoryPaneProps) {
  const locked = busy || request !== null
  const meta = REMINDER_META[kind]
  const isCategoryDefault = sameJson(activeSettings[kind], DEFAULT_REMINDERS[kind])

  return (
    <form
      className={css.settingsPane}
      aria-label={t('reminderSettings')}
      onSubmit={(event) => {
        event.preventDefault()
        void onSave()
      }}
    >
      <div className={css.settingsIntro}>
        <div className={css.settingsIntroHead}>
          <div className={css.settingsIntroText}>
            <h2 className={css.settingsSectionTitle}>{t(meta.headingKey)}</h2>
            <p className={css.settingsSectionDesc}>{t(meta.descKey)}</p>
          </div>
          {categoryDirty && <Tag tone="warning">{t('reminderUnsaved')}</Tag>}
        </div>
        <InlineNotice tone="info">{t('reminderOverviewHint')}</InlineNotice>
      </div>

      <fieldset className={css.settingsCard} disabled={locked}>
        <section className={css.settingsCardBody} aria-label={t(meta.regionKey)}>
          {kind === 'todo' && (
            <>
              <ReminderSlotEditor
                t={t}
                label={t('reminderTodoToday')}
                hint={t('reminderTodoTodayHint')}
                tokens={activeSettings.todo.todayTimes}
                allowPlanStart
                disabled={locked}
                onChange={(todayTimes) => {
                  onPatch(current => ({ ...current, todo: { ...current.todo, todayTimes } }))
                }}
              />
              <ReminderSlotEditor
                t={t}
                label={t('reminderOverdue')}
                hint={t('reminderTodoOverdueHint')}
                tokens={activeSettings.todo.overdueTimes}
                disabled={locked}
                onChange={(overdueTimes) => {
                  onPatch(current => ({ ...current, todo: { ...current.todo, overdueTimes } }))
                }}
              />
            </>
          )}
          {kind === 'task' && (
            <>
              <ReminderSlotEditor
                t={t}
                label={t('reminderTaskCurrent')}
                hint={t('reminderTaskCurrentHint')}
                tokens={activeSettings.task.currentTimes}
                allowPlanStart
                disabled={locked}
                onChange={(currentTimes) => {
                  onPatch(current => ({ ...current, task: { ...current.task, currentTimes } }))
                }}
              />
              <ReminderSlotEditor
                t={t}
                label={t('reminderOverdue')}
                hint={t('reminderTaskOverdueHint')}
                tokens={activeSettings.task.overdueTimes}
                disabled={locked}
                onChange={(overdueTimes) => {
                  onPatch(current => ({ ...current, task: { ...current.task, overdueTimes } }))
                }}
              />
            </>
          )}
          {kind === 'habit' && (
            <ReminderSlotEditor
              t={t}
              label={t('reminderTimes')}
              hint={t('reminderHabitHint')}
              tokens={activeSettings.habit.times}
              disabled={locked}
              onChange={(times) => {
                onPatch(current => ({ ...current, habit: { times } }))
              }}
            />
          )}
        </section>
      </fieldset>

      {saved && !anyDirty && !error && <InlineNotice tone="success">{t('reminderSaved')}</InlineNotice>}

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
          <Button size="sm" variant="outline" onClick={onReviewLatest}>
            {t('reviewLatest')}
          </Button>
        </div>
      )}

      <div className={css.settingsFooter}>
        <Button
          size="sm"
          variant="outline"
          type="button"
          className={css.headerAction}
          disabled={locked || isCategoryDefault}
          onClick={() => {
            onPatch(current => ({ ...current, [kind]: structuredClone(DEFAULT_REMINDERS[kind]) }))
          }}
        >
          {t('reminderResetDefaults')}
        </Button>
        <div className={css.settingsFooterRight}>
          <Button
            size="sm"
            variant="outline"
            type="button"
            className={css.headerAction}
            disabled={locked || !categoryDirty}
            onClick={() => {
              onDiscardCategory(kind)
            }}
          >
            {t('reminderDiscard')}
          </Button>
          <Button
            type="submit"
            size="sm"
            variant="primary"
            className={css.headerAction}
            disabled={busy || (!anyDirty && request === null)}
          >
            {t(request ? 'retry' : 'save')}
          </Button>
        </div>
      </div>
    </form>
  )
}
