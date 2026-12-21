import test from 'node:test';
import assert from 'node:assert/strict';
import { PermissionFlagsBits } from 'discord.js';
import { assertCanControl, canControl } from '../src/utils/permissions.js';
import { PermissionError } from '../src/core/errors.js';

function createMember({ manageGuild = false, roles = [] } = {}) {
  const roleSet = new Set(roles);
  return {
    permissions: {
      has: (bit) => bit === PermissionFlagsBits.ManageGuild && manageGuild,
    },
    roles: {
      cache: {
        has: (roleId) => roleSet.has(roleId),
      },
    },
  };
}

const TEXT = { errors: { djOnly: 'Bu komut yalnızca DJ rolü olan kullanıcılar için.' } };

test('canControl: DJ rolü ayarlı değilse herkes kontrol edebilir', () => {
  const plain = createMember();
  assert.equal(canControl(plain, {}), true);
  assert.equal(canControl(plain, { djRoleId: null }), true);
  assert.equal(canControl(plain, { djRoleId: '' }), true);
  assert.equal(canControl(plain, { djRoleId: undefined }), true);
  assert.equal(canControl(plain, undefined), true);
});

test('canControl: DJ rolü varken normal üye kontrol edemez', () => {
  const member = createMember();
  assert.equal(canControl(member, { djRoleId: 'dj-role' }), false);
});

test('canControl: DJ rolü olan üye kontrol edebilir', () => {
  const member = createMember({ roles: ['dj-role'] });
  assert.equal(canControl(member, { djRoleId: 'dj-role' }), true);
  assert.equal(canControl(member, { djRoleId: 'other-role' }), false);
});

test('canControl: ManageGuild izni olan üye DJ rolü olmadan da kontrol edebilir', () => {
  const member = createMember({ manageGuild: true });
  assert.equal(canControl(member, { djRoleId: 'dj-role' }), true);
});

test('assertCanControl: yetkisiz üyede PermissionError(text.errors.djOnly) fırlatır', () => {
  const member = createMember();
  assert.throws(
    () => assertCanControl(member, { djRoleId: 'dj-role' }, TEXT),
    (err) => {
      assert.ok(err instanceof PermissionError);
      assert.equal(err.message, TEXT.errors.djOnly);
      assert.equal(err.code, 'PERMISSION');
      return true;
    },
  );
});

test('assertCanControl: yetkili üyede hata fırlatmaz', () => {
  assert.doesNotThrow(() =>
    assertCanControl(createMember({ roles: ['dj-role'] }), { djRoleId: 'dj-role' }, TEXT),
  );
  assert.doesNotThrow(() =>
    assertCanControl(createMember({ manageGuild: true }), { djRoleId: 'dj-role' }, TEXT),
  );
  assert.doesNotThrow(() => assertCanControl(createMember(), {}, TEXT));
});
