import assert from 'node:assert/strict';
import test from 'node:test';
import { locationFromTravelUri, travelViewCodec } from '../index.ts';
import { locationFromResource } from '../view-state.ts';

test('hub location round-trips list and detail tabs', () => {
  assert.deepEqual(travelViewCodec.decode({}), { view: 'trips' });
  const encoded = travelViewCodec.encode({ view: 'trip', id: 'trip-1', tab: 'bookings' });
  assert.deepEqual(travelViewCodec.decode(encoded), { view: 'trip', id: 'trip-1', tab: 'bookings' });
});

test('resource URIs deep-link through a resolvable location', () => {
  assert.deepEqual(locationFromTravelUri('tn://travel/trips/trip-1'), { view: 'trip', id: 'trip-1' });
  assert.deepEqual(locationFromTravelUri('tn://travel/actions/action-1'), {
    view: 'linked',
    collection: 'actions',
    id: 'action-1',
    tab: 'actions',
  });
  assert.deepEqual(locationFromResource('costs', 'cost-1'), {
    view: 'linked',
    id: 'cost-1',
    collection: 'costs',
    tab: 'costs',
  });
  assert.equal(locationFromTravelUri('tn://growth/todos/t1'), null);
});
