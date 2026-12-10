/** All-task fields retain the original plan-start, direct goal and priority filters. */
import { Button, DesignDatePicker, DesignSelect } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { GrowthGoal } from '@deepseek-ai/dsh-true-north-growth/types'
import type { TaskFilters as Filters } from './task-agenda.ts'
import css from './Growth.module.css'

/**
 * Review local restrictions against the current streamed records.
 * @param props - Draft filters, current goals and explicit change/reset callbacks.
 * @returns localized fields without a query cache or domain mutation.
 */
export function TaskFilters({
  filters,
  goals,
  change,
  reset,
  t,
}: PropsLocale<'trueNorthGrowth'> & {
  filters: Filters
  goals: readonly GrowthGoal[]
  change: (filters: Filters) => void
  reset: () => void
}) {
  const levelOptions = [
    { value: '', label: t('all') },
    ...[1, 2, 3, 4, 5].map(value => ({ value: String(value), label: String(value) })),
  ]
  return (
    <div className={css.taskFilters}>
      <label>
        {t('taskStartFrom')}
        <DesignDatePicker
          aria-label={t('taskStartFrom')}
          value={filters.startFrom}
          onChange={(startFrom) => {
            change({ ...filters, startFrom })
          }}
        />
      </label>
      <label>
        {t('taskStartTo')}
        <DesignDatePicker
          aria-label={t('taskStartTo')}
          value={filters.startTo}
          onChange={(startTo) => {
            change({ ...filters, startTo })
          }}
        />
      </label>
      <label>
        {t('goal')}
        <DesignSelect
          aria-label={t('goal')}
          showSearch
          value={filters.goalId}
          options={[
            { value: '', label: t('all') },
            ...goals.map(goal => ({ value: goal.id, label: goal.name })),
          ]}
          onChange={(goalId) => {
            change({ ...filters, goalId })
          }}
        />
      </label>
      <label>
        {t('importance')}
        <DesignSelect
          aria-label={t('importance')}
          value={filters.importance}
          options={levelOptions}
          onChange={(importance) => {
            change({ ...filters, importance })
          }}
        />
      </label>
      <label>
        {t('urgency')}
        <DesignSelect
          aria-label={t('urgency')}
          value={filters.urgency}
          options={levelOptions}
          onChange={(urgency) => {
            change({ ...filters, urgency })
          }}
        />
      </label>
      <Button size="sm" variant="outline" className={css.filterReset} onClick={reset}>
        {t('resetTaskFilters')}
      </Button>
    </div>
  )
}
