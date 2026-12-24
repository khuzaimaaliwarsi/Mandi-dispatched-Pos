import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDriverPhone, isValidDriverPhone } from '../src/features/stores/storeDispatchFormUtils.js';

test('phone input strips symbols and preserves leading zero', () => {
  assert.equal(normalizeDriverPhone('0300-123 4567'), '03001234567');
  assert.equal(normalizeDriverPhone('03ABC001234567899'), '03001234567');
  assert.equal(normalizeDriverPhone(''), '');
  assert.equal(normalizeDriverPhone(null), '');
});

test('driver phone accepts blank or exactly eleven digits', () => {
  assert.equal(isValidDriverPhone(''), true);
  assert.equal(isValidDriverPhone('03001234567'), true);
  assert.equal(isValidDriverPhone('0300123456'), false);
  assert.equal(isValidDriverPhone('030012345678'), false);
  assert.equal(isValidDriverPhone('0300 1234567'), false);
});
