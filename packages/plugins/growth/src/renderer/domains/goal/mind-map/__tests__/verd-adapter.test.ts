import assert from 'node:assert/strict';
import test from 'node:test';
import type { GoalVo } from '@true-north/vo';
import {
  collectGoalIds,
  findGoalById,
  goalMindAccessors,
} from '../verd-adapter.ts';

function goal(
  id: string,
  name: string,
  children?: GoalVo[],
): GoalVo {
  return {
    id,
    name,
    type: 'vision',
    status: 'todo',
    importance: 3,
    createdAt: '',
    updatedAt: '',
    children,
  } as GoalVo;
}

test('keeps stable ids across multiple roots and subtrees', () => {
  const roots = [
    goal('north', 'North', [goal('child', 'Child')]),
    goal('south', 'South'),
  ];

  assert.deepEqual(collectGoalIds(roots), ['north', 'child', 'south']);
  assert.equal(goalMindAccessors.getId(roots[0]), 'north');
  assert.equal(goalMindAccessors.getLabel(roots[0]), 'North');
  assert.equal(goalMindAccessors.getChildren?.(roots[0])?.[0]?.id, 'child');
  assert.equal(findGoalById(roots, 'child')?.name, 'Child');
  assert.equal(findGoalById(roots, 'south')?.name, 'South');
  assert.equal(findGoalById(roots, 'missing'), undefined);
});
