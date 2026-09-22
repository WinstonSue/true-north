import type { MindAccessors } from '@board/react-mind';
import type { GoalVo } from '@true-north/vo';

export const goalMindAccessors: MindAccessors<GoalVo> = {
  getId: (goal) => goal.id,
  getLabel: (goal) => goal.name,
  getChildren: (goal) => goal.children,
};

export const GOAL_MIND_POLICY = [
  'select',
  'pan',
  'zoom',
  'collapse',
] as const;

export function collectGoalIds(goals: readonly GoalVo[]): string[] {
  const ids: string[] = [];
  const walk = (goal: GoalVo) => {
    ids.push(goalMindAccessors.getId(goal));
    (goalMindAccessors.getChildren?.(goal) ?? []).forEach(walk);
  };
  goals.forEach(walk);
  return ids;
}

export function findGoalById(
  goals: readonly GoalVo[],
  id: string,
): GoalVo | undefined {
  for (const goal of goals) {
    if (goalMindAccessors.getId(goal) === id) return goal;
    const found = findGoalById(goalMindAccessors.getChildren?.(goal) ?? [], id);
    if (found) return found;
  }
}
