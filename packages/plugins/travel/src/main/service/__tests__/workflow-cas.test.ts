import assert from 'node:assert/strict';
import test from 'node:test';
import { validatePublishedGraph } from '@true-north/plugin-contract';
import { todoCompletionGraph } from '../../../contract/todo-completion-graph.ts';
import { completionPlan, restoreTargets } from '../../../shared/domain.ts';
import { decideCompleteAction, decideRestoreAction } from '../workflow-cas.ts';

const pending = { id: 'a1', status: 'pending', revision: 2, todoUri: 'tn://growth/todos/t1' };

function statusOf(result: object) {
  return 'status' in result ? result.status : undefined;
}

test('todo completion is idempotent and rejects a mismatched or finished action', () => {
  assert.equal(statusOf(decideCompleteAction(null, {})), 'rejected');
  assert.equal(statusOf(decideCompleteAction(null, { todoId: 't1' })), 'notFound');
  assert.equal(statusOf(decideCompleteAction({ ...pending, status: 'done' }, { todoId: 't1' })), 'noop');
  assert.equal(statusOf(decideCompleteAction({ ...pending, status: 'skipped' }, { todoId: 't1' })), 'rejected');
  assert.equal('proceed' in decideCompleteAction(pending, { todoId: 't1' }), true);
});

test('restore conflicts on a newer revision and is a noop without an effect snapshot', () => {
  const conflict = decideRestoreAction(pending, { uri: 'tn://travel/actions/a1', expectedRevision: '1' });
  assert.equal(statusOf(conflict), 'conflict');
  const noop = decideRestoreAction({ ...pending, status: 'done', effectSnapshot: undefined }, {
    uri: 'tn://travel/actions/a1',
    expectedRevision: '2',
  });
  assert.equal(statusOf(noop), 'noop');
});

test('compensation restores only the automatic effect and leaves a later user edit', () => {
  const plan = completionPlan({
    actionStatus: 'pending',
    effect: 'complete_itinerary',
    completedAt: '2026-10-02T00:00:00.000Z',
    item: { id: 'i1', status: 'planned' },
  });
  assert.equal(plan.itemStatus, 'done');
  const edited = restoreTargets({ snapshot: plan.snapshot, item: { id: 'i1', status: 'skipped' } });
  assert.equal(edited.itemStatus, undefined);
  const untouched = restoreTargets({ snapshot: plan.snapshot, item: { id: 'i1', status: 'done' } });
  assert.equal(untouched.itemStatus, 'planned');
});

test('the sealed completion template can be published', () => {
  const issues = validatePublishedGraph(todoCompletionGraph, {
    events: new Set(['growth.todoCompleted']),
    commands: new Map([
      ['travel.completeActionFromTodo', { compensate: 'restoreActionFromTodo' }],
      ['travel.restoreActionFromTodo', {}],
    ]),
    interactions: new Set(),
    workspaces: new Set(),
  });
  assert.deepEqual(issues, []);
});
