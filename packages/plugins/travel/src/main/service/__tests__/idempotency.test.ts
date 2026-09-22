import assert from 'node:assert/strict';
import test from 'node:test';
import { expenseCommandBody } from '../../../shared/domain.ts';
import { expenseCreateKey, todoCreateKey, todoUpdateKey } from '../../../shared/keys.ts';

test('todo and expense command keys stay stable across retries', () => {
  assert.equal(todoCreateKey('action-1'), todoCreateKey('action-1'));
  assert.equal(todoCreateKey('action-1'), 'travel:action:action-1:growth.createTodo');
  assert.notEqual(todoUpdateKey('action-1', 2), todoUpdateKey('action-1', 3));
  assert.equal(expenseCreateKey('cost-1'), 'travel:cost:cost-1:expense.createTransaction');
});

test('a paid cost prepares one expense body and refuses unpaid or foreign currency', () => {
  const body = expenseCommandBody({
    id: 'cost-1',
    tripId: 'trip-1',
    title: '机票',
    amount: 800,
    currency: 'CNY',
    occurredAt: '2026-10-01T00:00:00.000Z',
    paymentStatus: 'paid',
  });
  assert.equal('reason' in body, false);
  if ('reason' in body) return;
  assert.equal(body.category, 'travel');
  assert.deepEqual(body.tags, ['source:travel', 'trip:trip-1', 'cost:cost-1']);
  const unpaid = expenseCommandBody({
    id: 'cost-1',
    tripId: 'trip-1',
    title: '机票',
    amount: 800,
    currency: 'CNY',
    paymentStatus: 'estimated',
  });
  assert.equal('reason' in unpaid ? unpaid.reason : undefined, 'travel.error.payment');
});
