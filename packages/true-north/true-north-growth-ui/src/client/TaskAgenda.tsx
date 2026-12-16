/** Task day sections retain the original selected-day and overdue behavior. */
import type { ReactNode } from 'react'
import { EmptyState } from '@deepseek-ai/dsh-client-ui-primitives'
import type { GrowthTask } from '@deepseek-ai/dsh-true-north-growth/types'
import { TaskCalendar, type TaskCalendarProps } from './TaskCalendar.tsx'
import { taskAgendaGroups } from './task-agenda.ts'
import css from './Growth.module.css'

/**
 * Display today's overdue work and the selected day's unfinished, done and abandoned tasks.
 * @param props - One streamed task list, local calendar selection and native row renderer.
 * @returns read-only date navigation plus existing domain actions on the selected records.
 */
export function TaskAgenda(props: TaskCalendarProps & { renderTask: (task: GrowthTask) => ReactNode }) {
  const groups = taskAgendaGroups(props.tasks, props.day, props.today, props.timeZone).filter(
    group => group.tasks.length,
  )
  return (
    <div className={css.taskAgenda}>
      <TaskCalendar {...props} compact />
      <div className={css.agendaGroups}>
        <h2 className={css.groupTitle}>{props.t('taskSelectedDay', { date: props.day })}</h2>
        {groups.length ? (
          groups.map(group => (
            <section key={group.kind} aria-label={props.t(group.kind === 'scheduled' ? 'taskScheduled' : group.kind)}>
              <h3 className={group.kind === 'overdue' ? css.lateGroup : css.groupTitle}>
                {props.t(group.kind === 'scheduled' ? 'taskScheduled' : group.kind)} ({group.tasks.length})
              </h3>
              {group.tasks.map(props.renderTask)}
            </section>
          ))
        ) : (
          <EmptyState title={props.t('taskDayEmpty')} />
        )}
      </div>
    </div>
  )
}
