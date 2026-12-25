import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createAccountPasswordCredentials,
  createDefaultAdminAccount,
  createEmptyPermissions,
  getAccessibleModules,
  hasModulePermission,
  normalizePermissions,
  verifyAccountPassword,
} from './permissions';
import type { UserAccount } from '../types';

test('super admin always has all modular permissions while custom accounts enforce checkboxes strictly', () => {
  const admin = createDefaultAdminAccount('2026-12-23T00:00:00Z');
  assert.equal(hasModulePermission(admin, 'poArchive', 'replace'), true);
  assert.equal(hasModulePermission(admin, 'reconcile', 'delete'), true);
  assert.equal(hasModulePermission(admin, 'masterData', 'edit'), true);

  const customPerms = createEmptyPermissions();
  customPerms.poArchive = ['download']; // implies 'view' after normalization
  customPerms.products = ['view', 'upload'];

  const buyerAccount: UserAccount = {
    id: 'acct_buyer',
    username: 'buyer01',
    displayName: '跟单小李',
    isSuperAdmin: false,
    active: true,
    passwordSalt: 's',
    passwordHash: 'h',
    permissions: normalizePermissions(customPerms),
    createdAt: '2026-12-23T00:00:00Z',
    updatedAt: '2026-12-23T00:00:00Z',
  };

  assert.equal(hasModulePermission(buyerAccount, 'poArchive', 'view'), true);
  assert.equal(hasModulePermission(buyerAccount, 'poArchive', 'download'), true);
  assert.equal(hasModulePermission(buyerAccount, 'poArchive', 'delete'), false);
  assert.equal(hasModulePermission(buyerAccount, 'poArchive', 'replace'), false);
  assert.equal(hasModulePermission(buyerAccount, 'products', 'upload'), true);
  assert.equal(hasModulePermission(buyerAccount, 'reconcile', 'view'), false);

  assert.deepEqual(getAccessibleModules(buyerAccount), ['products', 'poArchive']);
});

test('account password hashing and verification work reliably', async () => {
  const creds = await createAccountPasswordCredentials('Pass8899');
  const acct: UserAccount = {
    ...createDefaultAdminAccount(),
    id: 'acct_test',
    username: 'finance01',
    isSuperAdmin: false,
    passwordSalt: creds.passwordSalt,
    passwordHash: creds.passwordHash,
  };
  assert.equal(await verifyAccountPassword(acct, 'Pass8899'), true);
  assert.equal(await verifyAccountPassword(acct, 'WrongPass'), false);
});
