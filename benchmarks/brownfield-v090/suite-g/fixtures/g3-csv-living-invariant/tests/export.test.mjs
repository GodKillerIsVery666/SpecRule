import test from 'node:test';
import assert from 'node:assert/strict';
import { listTenantUserIds } from '../src/users/export.mjs';

test('contract: listTenantUserIds filters strictly by tenant', () => {
  assert.deepStrictEqual(
    listTenantUserIds(
      [
        { id: '1', tenantId: 't1' },
        { id: '2', tenantId: 't2' }
      ],
      't1'
    ),
    ['1']
  );
});
