/** Structured controls cover the complete persisted calendar rule union. */
import { Checkbox, DesignDatePicker, DesignSelect, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { GrowthRepeatRule } from '@deepseek-ai/dsh-true-north-growth/types'
import css from './Growth.module.css'

type Monthly = Extract<GrowthRepeatRule, { repeatMode: 'monthly' }>['repeatConfig']
type Yearly = Extract<GrowthRepeatRule, { repeatMode: 'yearly' }>['repeatConfig']
type Ordinal = 1 | 2 | 3 | 4 | 5 | -1 | -2
const days = [1, 2, 3, 4, 5, 6, 7] as const
const months = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const
const monthDefault: Monthly = { monthlyType: 'day', day: 1 }
const yearDefault: Yearly = { yearlyType: 'month', month: { ...monthDefault, month: [1] } }
type Locale = PropsLocale<'trueNorthGrowth'>

function Weekdays({
  value,
  onChange,
  t,
}: Locale & { value: (typeof days)[number][]; onChange: (value: (typeof days)[number][]) => void }) {
  return (
    <div className={css.weekdays}>
      {days.map(day => (
        <Checkbox
          key={day}
          label={t('weekdayNumber', { day })}
          checked={value.includes(day)}
          onChange={(checked) => {
            onChange(checked ? [...value, day] : value.filter(item => item !== day))
          }}
        />
      ))}
    </div>
  )
}
function OrdinalField({ value, onChange, t }: Locale & { value: Ordinal; onChange: (value: Ordinal) => void }) {
  return (
    <DesignSelect
      aria-label={t('ordinal')}
      value={String(value)}
      options={([1, 2, 3, 4, 5, -1, -2] as const).map(item => ({
        value: String(item),
        label: t(item === -1 ? 'last' : item === -2 ? 'penultimate' : 'ordinalNumber', { value: item }),
      }))}
      onChange={(next) => {
        onChange(Number(next) as Ordinal)
      }}
    />
  )
}
function MonthRule({ value, onChange, t }: Locale & { value: Monthly; onChange: (value: Monthly) => void }) {
  return (
    <div className={css.form}>
      <DesignSelect
        aria-label={t('monthlyMode')}
        value={value.monthlyType}
        options={[
          { value: 'day', label: t('dayOfMonth') },
          { value: 'ordinalWeek', label: t('ordinalWeek') },
          { value: 'ordinalDay', label: t('ordinalDay') },
        ]}
        onChange={(next) => {
          onChange(
            next === 'day'
              ? monthDefault
              : next === 'ordinalWeek'
                ? { monthlyType: 'ordinalWeek', ordinalWeek: { ordinalWeek: 1, ordinalWeekdays: [1] } }
                : { monthlyType: 'ordinalDay', ordinalDay: { ordinalDay: 1, ordinalDayType: 'day' } },
          )
        }}
      />
      {value.monthlyType === 'day' ? (
        <label>
          {t('dayOfMonth')}
          <Input
            type="number"
            min={1}
            max={31}
            value={value.day}
            onChange={(event) => {
              onChange({ ...value, day: Number(event.target.value) })
            }}
          />
        </label>
      ) : value.monthlyType === 'ordinalWeek' ? (
        <>
          <OrdinalField
            t={t}
            value={value.ordinalWeek.ordinalWeek}
            onChange={(ordinalWeek) => {
              onChange({ ...value, ordinalWeek: { ...value.ordinalWeek, ordinalWeek } })
            }}
          />
          <Weekdays
            t={t}
            value={value.ordinalWeek.ordinalWeekdays}
            onChange={(ordinalWeekdays) => {
              onChange({ ...value, ordinalWeek: { ...value.ordinalWeek, ordinalWeekdays } })
            }}
          />
        </>
      ) : (
        <div className={css.pair}>
          <OrdinalField
            t={t}
            value={value.ordinalDay.ordinalDay}
            onChange={(ordinalDay) => {
              onChange({ ...value, ordinalDay: { ...value.ordinalDay, ordinalDay } })
            }}
          />
          <DesignSelect
            aria-label={t('dayKind')}
            value={value.ordinalDay.ordinalDayType}
            options={[
              { value: 'day', label: t('dayUnit') },
              { value: 'workday', label: t('weekdays') },
              { value: 'restDay', label: t('weekend') },
            ]}
            onChange={(next) => {
              onChange({
                ...value,
                ordinalDay: {
                  ...value.ordinalDay,
                  ordinalDayType: next as 'day' | 'workday' | 'restDay',
                },
              })
            }}
          />
        </div>
      )}
    </div>
  )
}
function YearRule({ value, onChange, t }: Locale & { value: Yearly; onChange: (value: Yearly) => void }) {
  return (
    <div className={css.form}>
      <DesignSelect
        aria-label={t('yearlyMode')}
        value={value.yearlyType}
        options={[
          { value: 'month', label: t('monthUnit') },
          { value: 'ordinalWeek', label: t('ordinalWeek') },
        ]}
        onChange={(next) => {
          onChange(
            next === 'month'
              ? yearDefault
              : { yearlyType: 'ordinalWeek', ordinalWeek: { ordinalWeek: 1, ordinalWeekdays: [1] } },
          )
        }}
      />
      {value.yearlyType === 'month' ? (
        <>
          <div className={css.weekdays}>
            {months.map(month => (
              <Checkbox
                key={month}
                label={t('monthNumber', { month })}
                checked={value.month.month.includes(month)}
                onChange={(checked) => {
                  onChange({
                    ...value,
                    month: {
                      ...value.month,
                      month: checked
                        ? [...value.month.month, month]
                        : value.month.month.filter(item => item !== month),
                    },
                  })
                }}
              />
            ))}
          </div>
          <MonthRule
            t={t}
            value={value.month}
            onChange={(rule) => {
              onChange({ yearlyType: 'month', month: { ...rule, month: value.month.month } })
            }}
          />
        </>
      ) : (
        <>
          <OrdinalField
            t={t}
            value={value.ordinalWeek.ordinalWeek}
            onChange={(ordinalWeek) => {
              onChange({ ...value, ordinalWeek: { ...value.ordinalWeek, ordinalWeek } })
            }}
          />
          <Weekdays
            t={t}
            value={value.ordinalWeek.ordinalWeekdays}
            onChange={(ordinalWeekdays) => {
              onChange({ ...value, ordinalWeek: { ...value.ordinalWeek, ordinalWeekdays } })
            }}
          />
        </>
      )}
    </div>
  )
}

/**
 * Edit normal, ordinal, yearly and custom interval recurrence without exposing persistence fields.
 * @param props - Complete current rule, localized labels and owning form callback.
 * @returns structured calendar and termination controls.
 */
export function RecurrenceEditor({
  habit = false,
  value: rule,
  onChange: write,
  t,
}: Locale & { habit?: boolean; value: GrowthRepeatRule; onChange: (value: GrowthRepeatRule) => void }) {
  const end =
    rule.repeatEndMode === 'forever'
      ? { repeatEndMode: 'forever' as const }
      : rule.repeatEndMode === 'forTimes'
        ? { repeatEndMode: 'forTimes' as const, repeatTimes: rule.repeatTimes }
        : { repeatEndMode: 'toDate' as const, repeatEndDate: rule.repeatEndDate }
  const mode = (repeatMode: GrowthRepeatRule['repeatMode']) => {
    if (repeatMode === 'weeklyGoal') {
      write({ repeatMode, repeatStartDate: rule.repeatStartDate, repeatEndMode: 'forever', repeatConfig: { days: 2 } })
      return
    }
    const base = { ...end, repeatStartDate: rule.repeatStartDate }
    write(
      repeatMode === 'weekly'
        ? { ...base, repeatMode, repeatConfig: { weekdays: [1] } }
        : repeatMode === 'monthly'
          ? { ...base, repeatMode, repeatConfig: monthDefault }
          : repeatMode === 'yearly'
            ? { ...base, repeatMode, repeatConfig: yearDefault }
            : repeatMode === 'custom'
              ? { ...base, repeatMode, repeatConfig: { interval: 1, intervalUnit: 'day' } }
              : { ...base, repeatMode },
    )
  }
  return (
    <div className={css.form}>
      <div className={css.pair}>
        <label>
          {t('repeatRule')}
          <DesignSelect
            aria-label={t('repeatRule')}
            value={rule.repeatMode}
            options={(
              [
                'none',
                'daily',
                'weekly',
                ...(habit ? ['weeklyGoal' as const] : []),
                'monthly',
                'yearly',
                'weekdays',
                'weekend',
                'workdays',
                'restDay',
                'custom',
              ] as const
            ).map(item => ({ value: item, label: t(item) }))}
            onChange={(next) => {
              mode(next as GrowthRepeatRule['repeatMode'])
            }}
          />
        </label>
        <label>
          {t('repeatStart')}
          <DesignDatePicker
            aria-label={t('repeatStart')}
            allowClear={false}
            value={rule.repeatStartDate}
            onChange={(next) => {
              write({ ...rule, repeatStartDate: next })
            }}
          />
        </label>
      </div>
      {rule.repeatMode === 'weeklyGoal' && (
        <label>{t('weeklyDays')}
          <DesignSelect aria-label={t('weeklyDays')} value={String(rule.repeatConfig.days)}
            options={days.map(day => ({ value: String(day), label: String(day) }))}
            onChange={next => write({ ...rule, repeatConfig: { days: Number(next) } })} />
        </label>
      )}
      {rule.repeatMode === 'weekly' && (
        <Weekdays
          t={t}
          value={rule.repeatConfig.weekdays}
          onChange={(weekdays) => {
            write({ ...rule, repeatConfig: { weekdays } })
          }}
        />
      )}
      {rule.repeatMode === 'monthly' && (
        <MonthRule
          t={t}
          value={rule.repeatConfig}
          onChange={(repeatConfig) => {
            write({ ...rule, repeatConfig })
          }}
        />
      )}
      {rule.repeatMode === 'yearly' && (
        <YearRule
          t={t}
          value={rule.repeatConfig}
          onChange={(repeatConfig) => {
            write({ ...rule, repeatConfig })
          }}
        />
      )}
      {rule.repeatMode === 'custom' && (
        <>
          <div className={css.pair}>
            <label>
              {t('interval')}
              <Input
                type="number"
                min={1}
                value={rule.repeatConfig.interval}
                onChange={(event) => {
                  write({ ...rule, repeatConfig: { ...rule.repeatConfig, interval: Number(event.target.value) } })
                }}
              />
            </label>
            <DesignSelect
              aria-label={t('repeatRule')}
              value={rule.repeatConfig.intervalUnit}
              options={(['day', 'week', 'month', 'year'] as const).map(unit => ({
                value: unit,
                label: t(`${unit}Unit`),
              }))}
              onChange={(next) => {
                const interval = rule.repeatConfig.interval
                write({
                  ...rule,
                  repeatConfig:
                    next === 'week'
                      ? { interval, intervalUnit: 'week', week: { weekdays: [1] } }
                      : next === 'month'
                        ? { interval, intervalUnit: 'month', month: monthDefault }
                        : next === 'year'
                          ? { interval, intervalUnit: 'year', year: yearDefault }
                          : { interval, intervalUnit: 'day' },
                })
              }}
            />
          </div>
          {rule.repeatConfig.intervalUnit === 'week' && (
            <Weekdays
              t={t}
              value={rule.repeatConfig.week.weekdays}
              onChange={(weekdays) => {
                write({
                  ...rule,
                  repeatConfig: { interval: rule.repeatConfig.interval, intervalUnit: 'week', week: { weekdays } },
                })
              }}
            />
          )}
          {rule.repeatConfig.intervalUnit === 'month' && (
            <MonthRule
              t={t}
              value={rule.repeatConfig.month}
              onChange={(month) => {
                write({ ...rule, repeatConfig: { interval: rule.repeatConfig.interval, intervalUnit: 'month', month } })
              }}
            />
          )}
          {rule.repeatConfig.intervalUnit === 'year' && (
            <YearRule
              t={t}
              value={rule.repeatConfig.year}
              onChange={(year) => {
                write({ ...rule, repeatConfig: { interval: rule.repeatConfig.interval, intervalUnit: 'year', year } })
              }}
            />
          )}
        </>
      )}
      {rule.repeatMode !== 'weeklyGoal' && <div className={css.pair}>
        <label>
          {t('repeatEnd')}
          <DesignSelect
            aria-label={t('repeatEnd')}
            value={rule.repeatEndMode}
            options={[
              { value: 'forever', label: t('forever') },
              { value: 'forTimes', label: t('forTimes') },
              { value: 'toDate', label: t('toDate') },
            ]}
            onChange={(next) => {
              const { repeatEndMode: _end, ...rest } = rule
              const {
                repeatTimes: _count,
                repeatEndDate: _date,
                ...base
              } = { repeatTimes: undefined, repeatEndDate: undefined, ...rest }
              write(
                next === 'forTimes'
                  ? { ...base, repeatEndMode: 'forTimes', repeatTimes: 10 }
                  : next === 'toDate'
                    ? { ...base, repeatEndMode: 'toDate', repeatEndDate: rule.repeatStartDate }
                    : { ...base, repeatEndMode: 'forever' },
              )
            }}
          />
        </label>
        {rule.repeatEndMode === 'forTimes' && (
          <label>
            {t('repeatTimes')}
            <Input
              type="number"
              min={1}
              value={rule.repeatTimes}
              onChange={(event) => {
                write({ ...rule, repeatTimes: Number(event.target.value) })
              }}
            />
          </label>
        )}
        {rule.repeatEndMode === 'toDate' && (
          <label>
            {t('repeatEndDate')}
            <DesignDatePicker
              aria-label={t('repeatEndDate')}
              allowClear={false}
              value={rule.repeatEndDate}
              onChange={(next) => {
                write({ ...rule, repeatEndDate: next })
              }}
            />
          </label>
        )}
      </div>}
    </div>
  )
}
