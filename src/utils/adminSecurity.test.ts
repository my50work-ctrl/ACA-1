import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createAdminPasswordConfig,
  formatDateTimeFull,
  formatVersionLabel,
  verifyAdminPassword,
} from './adminSecurity.ts';

test('createAdminPasswordConfig and verifyAdminPassword validate salted hashes', async () => {
  const cfg = await createAdminPasswordConfig('aca8888');
  assert.ok(cfg.salt.length >= 16);
  assert.ok(cfg.hash.length > 0);
  assert.notEqual(cfg.hash, 'aca8888');

  assert.equal(await verifyAdminPassword('aca8888', cfg), true);
  assert.equal(await verifyAdminPassword('  aca8888  ', cfg), true);
  assert.equal(await verifyAdminPassword('wrong123', cfg), false);
  assert.equal(await verifyAdminPassword('aca8888', null), false);
});

test('createAdminPasswordConfig enforces minimum length', async () => {
  await assert.rejects(() => createAdminPasswordConfig('123'), /4 位/);
});

test('formatVersionLabel and formatDateTimeFull produce clean readable stamps', () => {
  assert.equal(formatVersionLabel(1), 'v1');
  assert.equal(formatVersionLabel(12), 'v12');
  assert.equal(formatVersionLabel(0), 'v1');
  assert.equal(formatVersionLabel(undefined), 'v1');

  const dt = new Date(2026, 11, 21, 9, 5, 3);
  assert.equal(formatDateTimeFull(dt), '2026-12-21 09:05:03');
});
