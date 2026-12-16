/** A selected goal's overview uses its real direct associations, not global dashboard totals. */
import { Button, DesignSelect, EmptyState, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { GrowthGoal, GrowthId, GrowthSnapshot } from '@deepseek-ai/dsh-true-north-growth/types'
import { taskWork } from './task-work.ts'
import { taskLocalDay } from './task-agenda.ts'
import { growthStatusTone } from './page-helpers.ts'
import css from './Growth.module.css'

/**
 * Show the selected goal's description, planned dates and direct task/habit counts.
 * @param props - Current selection, authoritative snapshot and explicit navigation/draft callbacks.
 * @returns a goal selector and its overview; opening AI decomposition prepares an unsent draft.
 */
export function GoalOverview({
  data,
  goal,
  timeZone,
  select,
  edit,
  decompose,
  addTask,
  addChild,
  t,
}: PropsLocale<'trueNorthGrowth'> & {
  data: GrowthSnapshot
  goal: GrowthGoal | undefined
  timeZone: string
  select: (id: GrowthId) => void
  edit: (goal: GrowthGoal) => void
  decompose: (goal: GrowthGoal) => void
  addTask: (goal: GrowthGoal) => void
  addChild: (goal: GrowthGoal) => void
}) {
  const seconds = goal ? taskWork(data, data.tasks).sections.find(group => group.goal?.id === goal.id)?.seconds ?? 0 : 0
  return (
    <section className={css.overview} aria-label={t('goalOverview')}>
      <label>
        {t('goal')}
        <DesignSelect
          aria-label={t('goal')}
          showSearch
          value={goal?.id ?? ''}
          options={[
            { value: '', label: t('selectGoal') },
            ...data.goals.map(row => ({ value: row.id, label: row.name })),
          ]}
          onChange={(value) => {
            const selected = data.goals.find(row => row.id === value)
            if (selected) select(selected.id)
          }}
        />
      </label>
      {goal ? (
        <>
          <header className={css.calendarHeader}>
            <h2>{goal.name}</h2>
            <Tag tone="neutral">{t(goal.type)}</Tag>
            <Tag tone={growthStatusTone(goal.status)}>
              {t(goal.status === 'todo' ? 'todoStatus' : goal.status)}
            </Tag>
          </header>
          <p>{goal.description || t('noDescription')}</p>
          <p className={css.help}>
            {t('importance')} {goal.importance} · {t('startAt')} {taskLocalDay(goal.startAt, timeZone) ?? t('unset')} ·{' '}
            {t('endAt')} {taskLocalDay(goal.endAt, timeZone) ?? t('unset')}
          </p>
          <p className={css.help}>{t('focusSpent', { time: t('focusLength', {
            hours: Math.floor(seconds / 3600), minutes: Math.floor(seconds / 60) % 60,
          }) })}</p>
          <div className={css.metrics}>
            <article>
              <h3>{t('relatedTasks')}</h3>
              <strong>{data.tasks.filter(task => task.goalId === goal.id).length}</strong>
            </article>
            <article>
              <h3>{t('relatedHabits')}</h3>
              <strong>{data.habits.filter(habit => habit.goalIds.includes(goal.id)).length}</strong>
            </article>
          </div>
          <div className={css.actions}>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                edit(goal)
              }}
            >
              {t('edit')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                decompose(goal)
              }}
            >
              {t('askDecompose')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                addTask(goal)
              }}
            >
              {t('addItem', { item: t('task') })}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                addChild(goal)
              }}
            >
              {t('addChild')}
            </Button>
          </div>
        </>
      ) : (
        <EmptyState title={t('selectGoal')} />
      )}
    </section>
  )
}
