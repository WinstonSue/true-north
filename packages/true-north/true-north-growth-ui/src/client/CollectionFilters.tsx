/** Original goal and todo filters operate on the current streamed records. */
import { Button, DesignDatePicker, DesignSelect } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { GoalFilters, TodoFilters } from './collection-filters.ts'
import css from './Growth.module.css'

type Props = PropsLocale<'trueNorthGrowth'> & { reset: () => void } & (
    | { kind: 'goals'; filters: GoalFilters; change: (filters: GoalFilters) => void }
    | { kind: 'todos'; filters: TodoFilters; change: (filters: TodoFilters) => void }
  )

/**
 * Edit explicit view restrictions, including multi-status goal selection and date-range semantics.
 * @param props - Current restrictions and local change/reset callbacks.
 * @returns labeled Sue Design filter fields that do not submit domain commands.
 */
export function CollectionFilters(props: Props) {
  const { t, filters } = props
  const levelOptions = [
    { value: '', label: t('all') },
    ...[1, 2, 3, 4, 5].map(value => ({ value: String(value), label: String(value) })),
  ]
  const changeCommon = (values: Partial<TodoFilters>) => {
    if (props.kind === 'goals') {
      const { filters: current, change } = props
      change({ ...current, ...values })
    } else props.change({ ...props.filters, ...values })
  }
  const toggleStatus = (value: 'todo' | 'doing' | 'done' | 'abandoned') => {
    if (props.kind !== 'goals') return
    const selected = new Set(props.filters.statuses)
    if (selected.has(value)) selected.delete(value)
    else selected.add(value)
    props.change({
      ...props.filters,
      statuses: (['todo', 'doing', 'done', 'abandoned'] as const).filter(item => selected.has(item)),
    })
  }
  return (
    <div className={css.taskFilters}>
      {props.kind === 'goals' && (
        <>
          <div className={css.filterGroupField}>
            <span className={css.filterFieldLabel}>{t('status')}</span>
            <div className={css.statusChips} role="group" aria-label={t('status')}>
              {(['todo', 'doing', 'done', 'abandoned'] as const).map((value) => {
                const active = props.filters.statuses.includes(value)
                return (
                  <button
                    key={value}
                    type="button"
                    className={active ? `${css.statusChip} ${css.statusChipActive}` : css.statusChip}
                    aria-pressed={active}
                    onClick={() => {
                      toggleStatus(value)
                    }}
                  >
                    {t(value === 'todo' ? 'todoStatus' : value)}
                  </button>
                )
              })}
            </div>
          </div>
          <label>
            {t('type')}
            <DesignSelect
              aria-label={t('type')}
              value={props.filters.type}
              options={[
                { value: '', label: t('all') },
                { value: 'vision', label: t('vision') },
                { value: 'result', label: t('result') },
              ]}
              onChange={(type) => {
                props.change({ ...props.filters, type })
              }}
            />
          </label>
        </>
      )}
      <label>
        {t(props.kind === 'goals' ? 'goalRangeFrom' : 'todoDateFrom')}
        <DesignDatePicker
          aria-label={t(props.kind === 'goals' ? 'goalRangeFrom' : 'todoDateFrom')}
          value={filters.from}
          onChange={(from) => {
            changeCommon({ from })
          }}
        />
      </label>
      <label>
        {t(props.kind === 'goals' ? 'goalRangeThrough' : 'todoDateThrough')}
        <DesignDatePicker
          aria-label={t(props.kind === 'goals' ? 'goalRangeThrough' : 'todoDateThrough')}
          value={filters.through}
          onChange={(through) => {
            changeCommon({ through })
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
            changeCommon({ importance })
          }}
        />
      </label>
      {props.kind === 'goals' ? (
        <label>
          {t('difficulty')}
          <DesignSelect
            aria-label={t('difficulty')}
            value={props.filters.difficulty}
            options={levelOptions}
            onChange={(difficulty) => {
              props.change({ ...props.filters, difficulty })
            }}
          />
        </label>
      ) : (
        <label>
          {t('urgency')}
          <DesignSelect
            aria-label={t('urgency')}
            value={props.filters.urgency}
            options={levelOptions}
            onChange={(urgency) => {
              props.change({ ...props.filters, urgency })
            }}
          />
        </label>
      )}
      <Button size="sm" variant="outline" className={css.filterReset} onClick={props.reset}>
        {t('resetTaskFilters')}
      </Button>
    </div>
  )
}
