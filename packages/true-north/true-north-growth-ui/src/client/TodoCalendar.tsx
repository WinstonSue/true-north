/** Todo month cells open real occurrences and prepare explicitly reviewed day-prefilled drafts. */
import type { ReactNode } from 'react'
import { EmptyState, IconPlusOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { GrowthSnapshot, GrowthTodo } from '@deepseek-ai/dsh-true-north-growth/types'
import { GrowthCalendar } from './Calendar.tsx'
import { todoAgendaGroups, type TodoAgendaGroup } from './todo-agenda.ts'
import css from './Growth.module.css'

/** Current records and local selection shared by the todo month and day agenda. */
export interface TodoCalendarProps extends PropsLocale<'trueNorthGrowth'> {
  todos: readonly GrowthTodo[]
  day: string
  month: string
  today: string
  timeZone: string
  compact?: boolean
  select: (day: string) => void
  changeMonth: (month: string) => void
  open: (todo: GrowthTodo) => void
  add: (day: string) => void
}

/**
 * Display planned occurrences on a full Sunday-first month or compact agenda picker.
 * @param props - Streamed occurrences and read-only view navigation.
 * @returns explicit detail and draft actions; no cell writes a business record.
 */
export function TodoCalendar(props: TodoCalendarProps) {
  const rows = (day: string) =>
    props.todos.filter(todo => (!props.compact || todo.status === 'todo') && todo.planDate === day)
  return (
    <GrowthCalendar
      {...props}
      labelKey="todoCalendar"
      dayLabelKey="selectTodoDay"
      count={day => rows(day).length}
      renderDayAction={day => (
        <button
          type="button"
          className={css.calendarAddBtn}
          aria-label={props.t('addTodoOnDay', { date: day })}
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
          {rows(day).map(todo => (
            <button
              type="button"
              className={css.calendarTask}
              data-status={todo.status}
              key={todo.id}
              title={todo.name}
              onClick={() => {
                props.open(todo)
              }}
            >
              {todo.name}
            </button>
          ))}
        </>
      )}
    />
  )
}

/**
 * Display selected-day unfinished, done and abandoned occurrences and today's overdue work.
 * @param props - Shared calendar props and the existing manually confirmed row actions.
 * @returns the original day groups derived directly from the streamed records.
 */
export function TodoAgenda(props: TodoCalendarProps & {
  data: GrowthSnapshot
  weekly?: ReactNode[]
  renderTodo: (todo: GrowthTodo) => ReactNode
}) {
  const label = (kind: TodoAgendaGroup['kind']) =>
    props.t(kind === 'scheduled' ? (props.day === props.today ? 'today' : 'taskScheduled') : kind)
  const groups = todoAgendaGroups(props.todos, props.day, props.today, props.timeZone, props.data).filter(
    group => group.todos.length,
  )
  return (
    <div className={css.taskAgenda}>
      <TodoCalendar {...props} compact />
      <div className={css.agendaGroups}>
        <h2 className={css.groupTitle}>{props.day === props.today ? props.t('scheduleView') : props.t('todoSelectedDay', { date: props.day })}</h2>
        {!!props.weekly?.length && <section>
          <h3 className={css.groupTitle}>{props.t('thisWeek')} ({props.weekly.length})</h3>
          {props.weekly}
        </section>}
        {groups.length || props.weekly?.length ? (
          groups.map(group => (
            <section key={group.kind} aria-label={label(group.kind)}>
              <h3 className={group.kind === 'overdue' ? css.lateGroup : css.groupTitle}>
                {label(group.kind)} ({group.todos.length})
              </h3>
              {group.todos.map(props.renderTodo)}
            </section>
          ))
        ) : (
          <EmptyState title={props.t('todoDayEmpty')} />
        )}
      </div>
    </div>
  )
}
