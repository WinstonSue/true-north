import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeDueTodos } from '../due-todos.ts';
import { DEFAULT_GROWTH_NOTIFY_SETTINGS, passedSlots, todoSlots } from '../notify-slots.ts';

test('mergeDueTodos keeps persisted rows and appends IS_REPEAT projections', () => {
  const merged = mergeDueTodos(
    [{ id: 't1', name: 'persisted' }],
    [
      { id: 't1', name: 'duplicate projection' },
      { id: 'r1', name: 'repeat current' },
    ],
  );
  assert.deepEqual(merged, [
    { id: 't1', name: 'persisted' },
    { id: 'r1', name: 'repeat current' },
  ]);
});

test('is-repeat projections use the same todo notify slots as independent todos', () => {
  const now = new Date('2026-09-16T21:30:00');
  const slots = passedSlots(
    todoSlots({
      now,
      todo: { status: 'todo', planDate: '2026-09-16', relatedType: 'is-repeat' },
      rule: DEFAULT_GROWTH_NOTIFY_SETTINGS.todo,
    }),
    now,
  );
  assert.deepEqual(slots, [
    { date: '2026-09-16', hm: '08:00' },
    { date: '2026-09-16', hm: '21:00' },
  ]);
});
