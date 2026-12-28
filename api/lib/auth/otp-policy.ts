import { createHash } from 'node:crypto';
import type { VercelRequest } from '@vercel/node';
import type { VercelResponse } from '@vercel/node';
import { stringifySetCookie } from 'cookie';
import { getSupabaseServerClient } from '../supabase.js';
import { getClientIp } from './security.js';

const authorizedRoles = new Map<string, 'admin' | 'moderator' | 'rider'>([
  ['ashik@undergraduatehub.com', 'admin'],
  ['ashikweb3.o@gmail.com', 'admin'],
  ['jannat@undergraduatehub.com', 'admin'],
  ['janant@undergraduatehub.com', 'admin'],
  ['nishuthetomlover@gmail.com', 'admin'],
  ['rider@undergraduatehub.com', 'rider'],
  ['rider@saga.local', 'rider'],
  ['rider@spudblocks.com', 'rider'],
  ['mod@undergraduatehub.com', 'moderator'],
  ['mod@spudblocks.com', 'moderator'],
  ['moderator@saga.local', 'moderator'],
]);

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function getAuthorizedRole(email: string): 'admin' | 'moderator' | 'rider' | undefined {
  return authorizedRoles.get(normalizeEmail(email));
}

export function getAuthorizedRoleEntries(): Array<[string, 'admin' | 'moderator' | 'rider']> {
  return [...authorizedRoles.entries()];
}

export function setOrganizationCookie(response: VercelResponse, organizationId: string): void {
  const current = response.getHeader('Set-Cookie');
  const existing = Array.isArray(current) ? current.map(String) : current ? [String(current)] : [];
  response.setHeader('Set-Cookie', [
    ...existing,
    stringifySetCookie({
      name: 'saga_org_id',
      value: organizationId,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 8,
    }),
  ]);
}

export async function consumeOtpRateLimits(
  request: VercelRequest,
  email: string,
  purpose: 'request' | 'verify',
): Promise<{ allowed: boolean; retryAfter: number }> {
  const normalizedEmail = normalizeEmail(email);
  const ip = getClientIp(request);
  const limits =
    purpose === 'request'
      ? [
          { key: `${purpose}:ip:${ip}`, limit: 12, window: 3600 },
          { key: `${purpose}:email:${normalizedEmail}`, limit: 3, window: 3600 },
          { key: `${purpose}:cooldown:${normalizedEmail}`, limit: 1, window: 60 },
        ]
      : [
          { key: `${purpose}:ip:${ip}`, limit: 30, window: 3600 },
          { key: `${purpose}:email:${normalizedEmail}`, limit: 8, window: 900 },
          { key: `${purpose}:pair:${ip}:${normalizedEmail}`, limit: 8, window: 900 },
        ];
  let allowed = true;
  let retryAfter = 1;
  const admin = getSupabaseServerClient();
  for (const limit of limits) {
    const rateKey = createHash('sha256').update(limit.key).digest('hex');
    const { data, error } = await admin.rpc('consume_auth_rate_limit', {
      p_rate_key: rateKey,
      p_limit: limit.limit,
      p_window_seconds: limit.window,
    });
    if (error || !data?.[0]) return { allowed: false, retryAfter: 60 };
    if (!data[0].allowed) {
      allowed = false;
      retryAfter = Math.max(retryAfter, data[0].retry_after_seconds);
    }
  }
  return { allowed, retryAfter };
}
