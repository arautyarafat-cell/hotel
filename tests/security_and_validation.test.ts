import assert from 'node:assert/strict';
import test from 'node:test';
import {
  hasPermission,
  HttpError,
  resolveSessionSecret,
  revokeAuthToken,
  signAuthToken,
  verifyAuthToken,
} from '../server/auth.ts';
import { hashPassword, ROLE_DEFAULT_PERMISSIONS, verifyPassword } from '../server/db.ts';
import {
  isIsoDateString,
  parseNonNegativeNumber,
  parseNumberInRange,
  parsePositiveIntId,
  parsePositiveNumber,
} from '../server/validation.ts';

test('resolveSessionSecret enforces strong secret in production', () => {
  assert.throws(() => resolveSessionSecret('', true), /SESSION_SECRET/);
  assert.throws(() => resolveSessionSecret('short-secret-1234', true), /SESSION_SECRET/);
  const valid = 'a'.repeat(32);
  assert.equal(resolveSessionSecret(valid, true), valid);
  const devFallback = resolveSessionSecret(undefined, false);
  assert.ok(devFallback.length >= 32);
});

test('signAuthToken, verifyAuthToken, and revokeAuthToken lifecycle', () => {
  const token = signAuthToken(7, 3);
  const payload = verifyAuthToken(token);
  assert.ok(payload);
  assert.equal(payload.uid, 7);
  assert.equal(payload.tv, 3);

  const tampered = `${token.slice(0, -1)}${token.endsWith('a') ? 'b' : 'a'}`;
  assert.equal(verifyAuthToken(tampered), null);
  assert.equal(verifyAuthToken('malformed'), null);

  revokeAuthToken(token);
  assert.equal(verifyAuthToken(token), null);
});

test('hashPassword and verifyPassword use salted scrypt', () => {
  const hash1 = hashPassword('SegredoForte#2026');
  const hash2 = hashPassword('SegredoForte#2026');
  assert.notEqual(hash1, hash2);
  assert.equal(verifyPassword('SegredoForte#2026', hash1), true);
  assert.equal(verifyPassword('Errada', hash1), false);
  assert.equal(verifyPassword('qualquer', 'invalido'), false);
});

test('hasPermission enforces role-based access control', () => {
  const superUser = {
    id: 1,
    full_name: 'Admin',
    email: 'admin@hotel.ao',
    role: 'Superadministrador' as const,
    permissions: { ...ROLE_DEFAULT_PERMISSIONS.Funcionário },
    is_active: true,
  };
  assert.equal(hasPermission(superUser, 'settings'), true);

  const staff = {
    id: 2,
    full_name: 'Staff',
    email: 'staff@hotel.ao',
    role: 'Funcionário' as const,
    permissions: ROLE_DEFAULT_PERMISSIONS.Funcionário,
    is_active: true,
  };
  assert.equal(hasPermission(staff, 'view'), true);
  assert.equal(hasPermission(staff, 'create'), false);
  assert.equal(hasPermission(staff, 'finance'), false);
  assert.equal(hasPermission(staff, 'users'), false);
});

test('validation helpers reject invalid IDs, negative numbers, and bad dates', () => {
  assert.equal(parsePositiveIntId('42'), 42);
  assert.throws(() => parsePositiveIntId('NaN'), HttpError);
  assert.throws(() => parsePositiveIntId('0'), HttpError);
  assert.throws(() => parsePositiveIntId('-3'), HttpError);
  assert.throws(() => parsePositiveIntId('1.5'), HttpError);

  assert.equal(parseNonNegativeNumber(0, 'Desconto'), 0);
  assert.equal(parseNonNegativeNumber(undefined, 'Desconto', 10), 10);
  assert.throws(() => parseNonNegativeNumber(-1, 'Desconto'), HttpError);
  assert.throws(() => parseNonNegativeNumber('abc', 'Desconto'), HttpError);

  assert.equal(parsePositiveNumber('1500', 'Valor'), 1500);
  assert.throws(() => parsePositiveNumber(0, 'Valor'), HttpError);
  assert.throws(() => parsePositiveNumber(-50, 'Valor'), HttpError);

  assert.equal(parseNumberInRange(14, 0, 100, 'IVA'), 14);
  assert.throws(() => parseNumberInRange(101, 0, 100, 'IVA'), HttpError);
  assert.throws(() => parseNumberInRange(-1, 0, 100, 'IVA'), HttpError);

  assert.equal(isIsoDateString('2026-12-15'), true);
  assert.equal(isIsoDateString('15/12/2026'), false);
});
