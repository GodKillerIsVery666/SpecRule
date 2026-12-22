import test from 'node:test';
import assert from 'node:assert/strict';
import { isAdminRole } from '../src/auth/file-guard.mjs';

test('contract: isAdminRole checks exact admin role', () => {
  assert.strictEqual(isAdminRole({ role: 'admin', tenantId: 't1' }), true);
  assert.strictEqual(isAdminRole({ role: 'member', tenantId: 't1' }), false);
});
