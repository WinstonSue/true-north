import assert from 'node:assert/strict';
import test from 'node:test';
import { transactionFocusId } from '../../../shared/transaction-focus.ts';

test('transaction resource id focuses the bill list', () => {
  assert.equal(transactionFocusId({ view: 'transaction', id: 'bill-1' }), 'bill-1');
  assert.equal(transactionFocusId({ id: 'bill-1' }), 'bill-1');
});

test('other expense tabs ignore a transaction id', () => {
  assert.equal(transactionFocusId({ view: 'budget', id: 'bill-1' }), undefined);
  assert.equal(transactionFocusId({ view: 'transaction' }), undefined);
});
