/** The task month and agenda picker share one streamed record source. */
import { IconPlusOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { GrowthTask } from '@deepseek-ai/dsh-true-north-growth/types'
import { GrowthCalendar } from './Calendar.tsx'
import { taskOnDay } from './task-agenda.ts'
import css from './Growth.module.css'

/** Calendar state contains only view selection and explicit navigation callbacks. */
export interface TaskCalendarProps extends PropsLocale<'trueNorthGrowth'> {
  tasks: readonly GrowthTask[]
  day: string
  month: string
  today: string
  timeZone: string
  compact?: boolean
  select: (day: string) => void
  changeMonth: (month: string) => void
  open: (task: GrowthTask) => void
  add: (day: string) => void
}

/**
 * Render planned task spans and explicit detail/create actions in complete Sunday weeks.
 * @param props - Stream-derived records and the owning page's local selection.
 * @returns a compact date picker or full task month; calendar navigation changes no records.
 */
export function TaskCalendar(props: TaskCalendarProps) {
  const rows = (day: string) =>
    props.tasks.filter(
      task =>
        (!props.compact || task.status === 'todo' || task.status === 'doing') && taskOnDay(task, day, props.timeZone),
    )
  return (
    <GrowthCalendar
      {...props}
      labelKey="taskCalendar"
      dayLabelKey="selectTaskDay"
      count={day => rows(day).length}
      renderDayAction={day => (
        <button
          type="button"
          className={css.calendarAddBtn}
          aria-label={props.t('addTaskOnDay', { date: day })}
          onClick={() => {
            props.select(day)
            props.add(day)
          }}
        >
          <IconPlusOutlineRegular size={12} />
        </button>
      )}
      renderDay={day => (
        <>
          {rows(day).map(task => (
            <button
              type="button"
              className={css.calendarTask}
              data-status={task.status}
              key={task.id}
              title={task.name}
              onClick={() => {
                props.open(task)
              }}
            >
              {task.name}
            </button>
          ))}
        </>
      )}
    />
  )
}
