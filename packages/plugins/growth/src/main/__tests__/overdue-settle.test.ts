import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldSettleHabitCycle, shouldSettleRepeat } from '../overdue-settle-rules.ts';

test('repeat currentDate before today should settle once', () => {
  assert.equal(shouldSettleRepeat('2026-09-18', '2026-09-20'), true);
  assert.equal(shouldSettleRepeat('2026-09-20', '2026-09-20'), false);
  assert.equal(shouldSettleRepeat('2026-09-21', '2026-09-20'), false);
});

test('habit cycle only settles open todos older than today', () => {
  assert.equal(shouldSettleHabitCycle({ status: 'todo', planDate: '2026-09-19' }, '2026-09-20'), true);
  assert.equal(shouldSettleHabitCycle({ status: 'todo', planDate: '2026-09-20' }, '2026-09-20'), false);
  assert.equal(shouldSettleHabitCycle({ status: 'done', planDate: '2026-09-19' }, '2026-09-20'), false);
  assert.equal(shouldSettleHabitCycle(undefined, '2026-09-20'), false);
});
