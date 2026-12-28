import { describe, expect, it } from 'vitest';
import { getAuthorizedNavigation } from '../../src/lib/permissions/navigation';
import {
  hasAllPermissions,
  hasAnyPermission,
  hasPermission,
} from '../../src/lib/permissions/permission-utils';
import { permissions } from '../../src/lib/permissions/permission-registry';
import { getAuthorizedRole } from '../../api/lib/auth/otp-policy';
import { requireSameOrigin, SecurityError } from '../../api/lib/auth/security';
import type { VercelRequest } from '@vercel/node';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getAuthorizedRoleEntries } from '../../api/lib/auth/otp-policy';

describe('authorization matrix', () => {
  it('maps only the eleven approved email identities to fixed roles', () => {
    expect(getAuthorizedRole('ashik@undergraduatehub.com')).toBe('admin');
    expect(getAuthorizedRole('ashikweb3.o@gmail.com')).toBe('admin');
    expect(getAuthorizedRole('JANNAT@UNDERGRADUATEHUB.COM')).toBe('admin');
    expect(getAuthorizedRole('janant@undergraduatehub.com')).toBe('admin');
    expect(getAuthorizedRole('nishuthetomlover@gmail.com')).toBe('admin');
    expect(getAuthorizedRole('rider@undergraduatehub.com')).toBe('rider');
    expect(getAuthorizedRole('rider@saga.local')).toBe('rider');
    expect(getAuthorizedRole('rider@spudblocks.com')).toBe('rider');
    expect(getAuthorizedRole('mod@undergraduatehub.com')).toBe('moderator');
    expect(getAuthorizedRole('mod@spudblocks.com')).toBe('moderator');
    expect(getAuthorizedRole('moderator@saga.local')).toBe('moderator');
    expect(getAuthorizedRole('unlisted@example.com')).toBeUndefined();
  });

  it('keeps the SQL registry identical to the OTP backend registry', () => {
    const sql = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/20261229124000_authorized_membership_roles.sql'),
      'utf8',
    );
    const sqlEntries = [
      ...sql.matchAll(/when '([^']+)' then '(admin|moderator|rider)'::public\.app_role/gi),
    ].map(([, email, role]) => [email, role]);

    expect(sqlEntries).toHaveLength(11);
    expect(new Map(sqlEntries)).toEqual(new Map(getAuthorizedRoleEntries()));
  });

  it('grants Admin all registered permissions', () => {
    expect(hasPermission('admin', permissions.accountingManage)).toBe(true);
    expect(hasPermission('admin', permissions.usersDeactivate)).toBe(true);
  });

  it('limits Moderator to operational modules', () => {
    expect(hasPermission('moderator', permissions.dashboardView)).toBe(false);
    expect(
      hasAllPermissions('moderator', [
        permissions.productsUpdate,
        permissions.salesCreate,
        permissions.deliveryUpdate,
      ]),
    ).toBe(true);
    expect(
      hasAnyPermission('moderator', [
        permissions.reportsView,
        permissions.accountingView,
        permissions.usersUpdate,
      ]),
    ).toBe(false);
    expect(hasPermission('moderator', permissions.returnsApprove)).toBe(false);
  });

  it('limits Rider to assigned delivery operations', () => {
    expect(hasPermission('rider', permissions.dashboardView)).toBe(false);
    expect(
      hasAllPermissions('rider', [
        permissions.deliveryView,
        permissions.deliveryUpdate,
        permissions.deliveryComplete,
      ]),
    ).toBe(true);
    expect(
      hasAnyPermission('rider', [
        permissions.productsView,
        permissions.salesView,
        permissions.customersView,
        permissions.auditLogsView,
      ]),
    ).toBe(false);
  });

  it('filters navigation by verified role permissions', () => {
    const labels = (role: 'admin' | 'moderator' | 'rider') =>
      getAuthorizedNavigation(role).flatMap((group) => group.items.map((item) => item.label));
    expect(labels('admin')).toContain('Dashboard');
    expect(labels('admin')).toContain('User Management');
    expect(labels('moderator')).toEqual([
      'Products',
      'Categories',
      'Stock Management',
      'Customers',
      'New Sale',
      'Sales History',
      'Packaging',
      'Delivery',
    ]);
    expect(labels('rider')).toEqual(['Delivery']);
  });
});

describe('OTP request origin checks', () => {
  it('requires matching scheme and host, and rejects a missing origin', () => {
    expect(() =>
      requireSameOrigin(
        { headers: { origin: 'http://localhost:5173', host: 'localhost:5173' } } as VercelRequest,
        true,
      ),
    ).not.toThrow();
    expect(() =>
      requireSameOrigin(
        { headers: { origin: 'https://localhost:5173', host: 'localhost:5173' } } as VercelRequest,
        true,
      ),
    ).toThrow(SecurityError);
    expect(() =>
      requireSameOrigin({ headers: { host: 'localhost:5173' } } as VercelRequest, true),
    ).toThrow(SecurityError);
  });
});
