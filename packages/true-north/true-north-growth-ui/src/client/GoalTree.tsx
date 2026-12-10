/** Native expandable goal rows preserve filtered ancestor paths from the authoritative snapshot. */
import type { ReactNode } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { GrowthGoal, GrowthId } from '@deepseek-ai/dsh-true-north-growth/types'
import css from './Growth.module.css'

/**
 * Render available parent-child paths with native disclosure controls and existing row actions.
 * @param props - Filtered goals including their ancestors and the owning page's row renderer.
 * @returns an expandable tree without retaining another set of domain records.
 */
export function GoalTree({
  goals,
  renderGoal,
  t,
}: PropsLocale<'trueNorthGrowth'> & { goals: readonly GrowthGoal[]; renderGoal: (goal: GrowthGoal) => ReactNode }) {
  const available = new Set(goals.map(goal => goal.id)),
    children = new Map<GrowthId | null, GrowthGoal[]>()
  for (const goal of goals) {
    const parent = goal.parentId && available.has(goal.parentId) ? goal.parentId : null
    const siblings = children.get(parent) ?? []
    siblings.push(goal)
    children.set(parent, siblings)
  }
  const branch = (parent: GrowthId | null): ReactNode => (
    <ul className={css.goalBranch}>
      {(children.get(parent) ?? []).map(goal => (
        <li key={goal.id}>
          {renderGoal(goal)}
          {children.has(goal.id) && (
            <details open>
              <summary>{t('childGoals', { count: children.get(goal.id)?.length ?? 0 })}</summary>
              {branch(goal.id)}
            </details>
          )}
        </li>
      ))}
    </ul>
  )
  return (
    <nav className={css.goalTree} aria-label={t('goalHierarchy')}>
      {branch(null)}
    </nav>
  )
}
