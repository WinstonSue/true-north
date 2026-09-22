import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appendTabOrder,
  isWebTabId,
  neighborId,
  pluginResourceTabId,
  pluginViewTabId,
  upsertPluginViewTab,
  withPluginResourceSnapshot,
  withPluginViewSnapshot,
} from '../tab-state.ts';

test('plugin view tabs reuse a stable id and focus existing entries', () => {
  const viewId = 'growth.todo';
  const id = pluginViewTabId(viewId);
  assert.equal(id, 'plugin-view:growth.todo');

  const first = upsertPluginViewTab([], { id, title: '待办' });
  const focused = upsertPluginViewTab(first, { id, title: '待办事项' });
  assert.equal(focused.length, 1);
  assert.equal(focused[0]?.title, '待办事项');
  assert.deepEqual(appendTabOrder(['web-1'], id), ['web-1', id]);
  assert.deepEqual(appendTabOrder(['web-1', id], id), ['web-1', id]);
});

test('plugin view snapshots update in place and bump revision', () => {
  const id = pluginViewTabId('growth.goal');
  const opened = withPluginViewSnapshot(undefined, { id, title: '目标' }, { id: 'g1' });
  assert.deepEqual(opened.params, { id: 'g1' });
  assert.equal(opened.revision, 1);

  const switched = withPluginViewSnapshot(opened, { id, title: '目标' }, { id: 'g2' });
  assert.deepEqual(switched.params, { id: 'g2' });
  assert.equal(switched.revision, 2);

  const replayed = withPluginViewSnapshot(switched, { id, title: '目标' }, { id: 'g2' });
  assert.deepEqual(replayed.params, { id: 'g2' });
  assert.equal(replayed.revision, 3);

  const preserved = withPluginViewSnapshot(replayed, { id, title: '目标树' });
  assert.equal(preserved.title, '目标树');
  assert.deepEqual(preserved.params, { id: 'g2' });
  assert.equal(preserved.revision, 3);
  assert.equal(upsertPluginViewTab([replayed], switched).length, 1);
});

test('plugin views coexist with web and tool tabs and close to a neighbor', () => {
  const toolId = 'msg-1';
  const pluginId = pluginViewTabId('expense.transaction');
  const webId = 'web-1';
  const order = [webId, toolId, pluginId];
  const toolIds = new Set([toolId]);
  const pluginViewIds = new Set([pluginId]);

  assert.equal(isWebTabId(webId, toolIds, pluginViewIds), true);
  assert.equal(isWebTabId(toolId, toolIds, pluginViewIds), false);
  assert.equal(isWebTabId(pluginId, toolIds, pluginViewIds), false);
  assert.equal(neighborId(order, pluginId), toolId);
});

test('plugin resource tabs reuse one id per plugin and bump location revision', () => {
  const growthId = pluginResourceTabId('growth');
  const expenseId = pluginResourceTabId('expense');
  assert.equal(growthId, 'plugin-resource:growth');
  assert.equal(expenseId, 'plugin-resource:expense');
  assert.notEqual(growthId, expenseId);

  const opened = withPluginResourceSnapshot(undefined, { id: growthId, title: '任务 A' }, {
    view: 'task',
    id: 't1',
  });
  assert.deepEqual(opened.location, { view: 'task', id: 't1' });
  assert.equal(opened.revision, 1);

  const switched = withPluginResourceSnapshot(opened, { id: growthId, title: '任务 B' }, {
    view: 'task',
    id: 't2',
  });
  assert.equal(switched.title, '任务 B');
  assert.deepEqual(switched.location, { view: 'task', id: 't2' });
  assert.equal(switched.revision, 2);
  assert.equal(upsertPluginViewTab([opened], switched).length, 1);
  assert.deepEqual(appendTabOrder(['web-1', growthId], expenseId), ['web-1', growthId, expenseId]);
  assert.equal(isWebTabId(growthId, new Set(), new Set(), new Set([growthId])), false);
  assert.equal(isWebTabId('web-1', new Set(), new Set(), new Set([growthId])), true);
});

test('closing the last plugin view with no other tabs leaves the workbench empty', () => {
  const pluginId = pluginViewTabId('library.search');
  assert.equal(neighborId([pluginId], pluginId), null);
});
