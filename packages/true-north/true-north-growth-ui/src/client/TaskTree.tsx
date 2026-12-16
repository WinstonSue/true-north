/** Select another task in the same hierarchy without changing the active Growth view. */
import type { ReactNode } from 'react'
import { Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { GrowthId, GrowthTask } from '@deepseek-ai/dsh-true-north-growth/types'
import { growthStatusTone } from './page-helpers.ts'
import css from './Growth.module.css'

type Props = PropsLocale<'trueNorthGrowth'> & {
  tasks: readonly GrowthTask[]
  selected: GrowthTask
  select: (id: GrowthId) => void
}

/**
 * @param props - Current selection, committed tasks and same-view selection callback.
 * @returns Expandable navigation for the root that contains the selected task.
 */
export function TaskTree({ tasks, selected, select, t }: Props) {
  const byId = new Map(tasks.map(task => [task.id, task]))
  const children = new Map<GrowthId, GrowthTask[]>()
  for (const task of tasks) {
    if (!task.parentId) continue
    const siblings = children.get(task.parentId) ?? []
    siblings.push(task)
    children.set(task.parentId, siblings)
  }
  const ancestors = new Set<GrowthId>()
  let root = selected
  while (root.parentId) {
    const parent = byId.get(root.parentId)
    if (!parent) break
    ancestors.add(parent.id)
    root = parent
  }
  const branch = (items: readonly GrowthTask[]): ReactNode => (
    <ul className={css.goalBranch}>
      {items.toSorted((left, right) => left.name.localeCompare(right.name)).map((task) => {
        const nested = children.get(task.id)
        return (
          <li key={task.id}>
            <button
              className={css.taskTreeNode}
              type="button"
              aria-current={task.id === selected.id || undefined}
              onClick={() => {
                select(task.id)
              }}
            >
              <span>{task.name}</span>
              <Tag tone={growthStatusTone(task.status)}>{t(task.status === 'todo' ? 'todoStatus' : task.status)}</Tag>
            </button>
            {nested && (
              <details open={ancestors.has(task.id) || task.id === selected.id}>
                <summary>{t('childTasks', { count: nested.length })}</summary>
                {branch(nested)}
              </details>
            )}
          </li>
        )
      })}
    </ul>
  )
  return (
    <nav className={css.goalTree} aria-label={t('taskHierarchy')}>
      {branch([root])}
    </nav>
  )
}
