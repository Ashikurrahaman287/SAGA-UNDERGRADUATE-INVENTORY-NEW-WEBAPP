import { randomBytes } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { stringifySetCookie } from 'cookie';

const csrfCookie = 'saga_csrf';
const isProduction = process.env.NODE_ENV === 'production';

export function getCookie(request: VercelRequest, name: string): string | undefined {
  return request.cookies?.[name];
}

export function setCsrfCookie(
  response: VercelResponse,
  token = randomBytes(24).toString('hex'),
): string {
  response.setHeader(
    'Set-Cookie',
    stringifySetCookie({
      name: csrfCookie,
      value: token,
      httpOnly: false,
      secure: isProduction,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 8,
    }),
  );
  return token;
}

export function requireCsrf(request: VercelRequest): void {
  const cookie = getCookie(request, csrfCookie);
  const header = request.headers['x-csrf-token'];
  if (!cookie || typeof header !== 'string' || cookie !== header)
    throw new SecurityError('CSRF validation failed.', 'CSRF_FAILED');
}

export function requireSameOrigin(request: VercelRequest, required = false): void {
  const origin = request.headers.origin;
  if (!origin) {
    if (required) throw new SecurityError('Invalid request origin.', 'INVALID_ORIGIN');
    return;
  }
  const host = request.headers.host;
  const forwardedProto = request.headers['x-forwarded-proto'];
  const protocol =
    typeof forwardedProto === 'string'
      ? forwardedProto.split(',')[0].trim()
      : process.env.NODE_ENV === 'production'
        ? 'https'
        : 'http';
  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    throw new SecurityError('Invalid request origin.', 'INVALID_ORIGIN');
  }
  if (!host || originUrl.origin !== `${protocol}://${host}`)
    throw new SecurityError('Invalid request origin.', 'INVALID_ORIGIN');
}

export function getClientIp(request: VercelRequest): string {
  const forwarded = request.headers['x-forwarded-for'];
  return (
    typeof forwarded === 'string'
      ? forwarded.split(',')[0]
      : request.socket.remoteAddress || 'unknown'
  ).trim();
}

export class SecurityError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
  }
}
