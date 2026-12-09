import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractPlaceholders,
  variablesFromPipeInput,
  variablesFromContacts,
  missingVariables,
} from './templateVariables.ts';

test('extractPlaceholders finds canonical and legacy placeholders once each', () => {
  assert.deepEqual(extractPlaceholders('Hi {{customer}}, status {status}. Again {{customer}}!'), [
    'customer',
    'status',
  ]);
  assert.deepEqual(extractPlaceholders('no variables here'), []);
  assert.deepEqual(extractPlaceholders(''), []);
});

test('variablesFromPipeInput maps pipe fields to name/varN', () => {
  assert.deepEqual(variablesFromPipeInput('628123|Budi|Lunas|Jakarta\n628124|Siti|Belum'), ['name', 'var1', 'var2']);
  assert.deepEqual(variablesFromPipeInput('628123|Budi'), ['name']);
  assert.deepEqual(variablesFromPipeInput('628123\n628124'), []);
  assert.equal(variablesFromPipeInput('  \n '), null);
});

test('variablesFromContacts unions stored variable keys', () => {
  assert.deepEqual(
    variablesFromContacts([{ variables: { customer: 'Budi', status: 'Lunas' } }, { variables: { status: 'X' } }, {}]),
    ['name', 'customer', 'status'],
  );
});

test('missingVariables warns only when the basis is known', () => {
  assert.deepEqual(missingVariables('Hi {{customer}} {{status}}', ['name', 'customer']), ['status']);
  assert.deepEqual(missingVariables('Hi {{customer}}', null), []);
  assert.deepEqual(missingVariables('Hi {{name}}', []), ['name']);
});
