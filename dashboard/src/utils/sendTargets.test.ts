import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPlausiblePhone, parsePipeTargets, PHONE_COUNTRIES, toDateTimeLocalValue } from './sendTargets.ts';

test('parses Fonnte pipe lines into phone, name, and positional variables', () => {
  const parsed = parsePipeTargets('081234567890|Budi|Jakarta|Promo\n+62 812-3456-7891|Sari');
  assert.equal(parsed.total, 2);
  assert.equal(parsed.invalid, 0);
  assert.deepEqual(parsed.targets, [
    { phone: '081234567890', name: 'Budi', variables: { var1: 'Jakarta', var2: 'Promo' } },
    { phone: '+62 812-3456-7891', name: 'Sari' },
  ]);
});

test('bare numbers and blank lines are handled', () => {
  const parsed = parsePipeTargets('\n6281234567890\n\n  0812 3456 7892  \n');
  assert.equal(parsed.total, 2);
  assert.deepEqual(parsed.targets, [{ phone: '6281234567890' }, { phone: '0812 3456 7892' }]);
});

test('lines that cannot be phone numbers count as invalid, not as recipients', () => {
  const parsed = parsePipeTargets('hello|Budi\n12345\n081234567890|Ok');
  assert.equal(parsed.total, 3);
  assert.equal(parsed.invalid, 2);
  assert.deepEqual(parsed.targets, [{ phone: '081234567890', name: 'Ok' }]);
});

test('empty variable slots keep their position', () => {
  const parsed = parsePipeTargets('081234567890|Budi||Kedua');
  assert.deepEqual(parsed.targets, [{ phone: '081234567890', name: 'Budi', variables: { var2: 'Kedua' } }]);
});

test('isPlausiblePhone enforces the 8–15 digit window', () => {
  assert.equal(isPlausiblePhone('0812345'), false);
  assert.equal(isPlausiblePhone('08123456'), true);
  assert.equal(isPlausiblePhone('+62 (812) 3456-7890'), true);
  assert.equal(isPlausiblePhone('1234567890123456'), false);
  assert.equal(isPlausiblePhone(''), false);
});

test('the country list defaults to Indonesia first with unique codes', () => {
  assert.equal(PHONE_COUNTRIES[0].code, '62');
  assert.equal(new Set(PHONE_COUNTRIES.map(c => c.code)).size, PHONE_COUNTRIES.length);
});

test('toDateTimeLocalValue renders local wall-clock for datetime-local inputs', () => {
  const local = new Date(2026, 11, 6, 9, 5);
  assert.equal(toDateTimeLocalValue(local.toISOString()), '2026-12-06T09:05');
  assert.equal(toDateTimeLocalValue('not-a-date'), '');
});
