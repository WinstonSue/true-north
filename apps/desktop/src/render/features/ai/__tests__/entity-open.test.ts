import assert from 'node:assert/strict';
import test from 'node:test';
import {
  hrefFromLocation,
  hrefFromOpenRequest,
  hrefFromSnapshot,
  locationFromSearchParams,
  parsePluginResourceUri,
} from '@true-north/plugin-sdk';
import { pluginResourceTabId } from '../../workbench/tab-state.ts';

test('maps a resource location to a plugin page href', () => {
  const location = locationFromSearchParams(new URLSearchParams('view=goal&id=g1'));
  assert.deepEqual(location, { view: 'goal', id: 'g1' });
  assert.equal(hrefFromLocation('growth', location), '/plugins/growth?view=goal&id=g1');
});

test('plugin page adapter keeps opaque query keys', () => {
  assert.deepEqual(locationFromSearchParams(new URLSearchParams()), {});
  assert.deepEqual(locationFromSearchParams(new URLSearchParams('view=habit&id=h1')), {
    view: 'habit',
    id: 'h1',
  });
  assert.equal(
    hrefFromSnapshot('growth', { viewId: 'growth.task', params: { tab: 'all' } }),
    '/plugins/growth?view=task&tab=all',
  );
  assert.equal(
    hrefFromLocation('expense', { view: 'budget' }),
    '/plugins/expense?view=budget',
  );
  assert.equal(hrefFromLocation('expense', { view: 'overview' }), '/plugins/expense?view=overview');
});

test('resource URIs map to a Hub location for the plugin page', () => {
  const parsed = parsePluginResourceUri('tn://growth/goals/g1');
  assert.deepEqual(parsed, { pluginId: 'growth', collection: 'goals', id: 'g1' });
  const request = { pluginId: 'growth', location: { view: 'goal', tab: 'tree', id: parsed?.id || '' } };
  assert.equal(hrefFromOpenRequest(request), '/plugins/growth?view=goal&tab=tree&id=g1');
  assert.equal(hrefFromLocation(request.pluginId, request.location), '/plugins/growth?view=goal&tab=tree&id=g1');
});

test('resource URIs share one workbench tab per plugin', () => {
  const parsed = parsePluginResourceUri('tn://growth/tasks/t1');
  assert.deepEqual(parsed, { pluginId: 'growth', collection: 'tasks', id: 't1' });
  assert.equal(pluginResourceTabId(parsed?.pluginId || ''), 'plugin-resource:growth');
  assert.equal(pluginResourceTabId('expense'), 'plugin-resource:expense');
});

test('todo resource locations keep the record id', () => {
  const parsed = parsePluginResourceUri('tn://growth/todos/todo-1');
  assert.deepEqual(parsed, { pluginId: 'growth', collection: 'todos', id: 'todo-1' });
  const request = { pluginId: 'growth', location: { view: 'todo', id: parsed?.id || '' } };
  assert.deepEqual(request.location, { view: 'todo', id: 'todo-1' });
});
