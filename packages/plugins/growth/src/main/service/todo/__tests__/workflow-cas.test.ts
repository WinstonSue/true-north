import assert from 'node:assert/strict';
import test from 'node:test';
import { decideCompleteTodo, decideDeleteTodo, decideUpdateTodo } from '../workflow-cas.ts';

test('completeTodo conflicts on stale revision', () => {
  const result = decideCompleteTodo(
    { id: 't1', name: '买米', status: 'todo', revision: 3 },
    { uri: 'tn://growth/todos/t1', expectedRevision: '1' },
  );
  assert.equal('proceed' in result, false);
  if (!('proceed' in result)) assert.equal(result.status, 'conflict');
});

test('completeTodo is noop when already done', () => {
  const result = decideCompleteTodo(
    { id: 't1', name: '买米', status: 'done', revision: 2 },
    { uri: 'tn://growth/todos/t1', expectedRevision: '2' },
  );
  assert.equal('proceed' in result, false);
  if (!('proceed' in result)) assert.equal(result.status, 'noop');
});

test('updateTodo conflicts on a stale revision and rejects system todos', () => {
  const conflict = decideUpdateTodo(
    { id: 't1', name: '买票', status: 'todo', revision: 2, relatedType: 'none' },
    { uri: 'tn://growth/todos/t1', expectedRevision: '1', name: '改时间' },
  );
  assert.equal('proceed' in conflict, false);
  if (!('proceed' in conflict)) assert.equal(conflict.status, 'conflict');
  const system = decideUpdateTodo(
    { id: 't1', name: '习惯', status: 'todo', revision: 1, relatedType: 'habit' },
    { uri: 'tn://growth/todos/t1', expectedRevision: '1', planDate: '2026-10-01' },
  );
  assert.equal('proceed' in system, false);
  if (!('proceed' in system)) assert.equal(system.status, 'rejected');
});

test('deleteTodo is noop after soft delete and rejects task todos', () => {
  const gone = decideDeleteTodo(
    { id: 't1', name: '买票', status: 'todo', revision: 2, deletedAt: new Date(), relatedType: 'none' },
    { uri: 'tn://growth/todos/t1', expectedRevision: '2' },
  );
  assert.equal('proceed' in gone, false);
  if (!('proceed' in gone)) assert.equal(gone.status, 'noop');
  const task = decideDeleteTodo(
    { id: 't1', name: '任务', status: 'todo', revision: 1, relatedType: 'task' },
    { uri: 'tn://growth/todos/t1', expectedRevision: '1' },
  );
  assert.equal('proceed' in task, false);
  if (!('proceed' in task)) assert.equal(task.status, 'rejected');
});

test('completeTodo proceeds for a matching pending todo', () => {
  const result = decideCompleteTodo(
    { id: 't1', name: '买米', status: 'todo', revision: 1 },
    { uri: 'tn://growth/todos/t1', expectedRevision: '1' },
  );
  assert.equal('proceed' in result, true);
});
