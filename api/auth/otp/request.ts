import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { getRequestId } from '../../lib/request-id.js';
import { sendJson } from '../../lib/response.js';
import { getSupabaseServerClient } from '../../lib/supabase.js';
import { recordAuthEvent } from '../../lib/auth/audit.js';
import { methodNotAllowed, readJson, sendAuthFailure } from '../../lib/auth/http.js';
import { createAuthClient } from '../../lib/auth/session.js';
import {
  consumeOtpRateLimits,
  getAuthorizedRole,
  normalizeEmail,
} from '../../lib/auth/otp-policy.js';
import { requireCsrf, requireSameOrigin } from '../../lib/auth/security.js';

const schema = z.object({ email: z.string().trim().email().transform(normalizeEmail) });
const genericMessage = 'If this address is authorized, a sign-in code has been sent.';

export default async function requestOtp(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  if (methodNotAllowed(request, response)) return;
  const requestId = getRequestId(request);
  try {
    requireSameOrigin(request, true);
    requireCsrf(request);
    const { email } = schema.parse(await readJson(request));
    const limit = await consumeOtpRateLimits(request, email, 'request');
    if (!limit.allowed) {
      response.setHeader('Retry-After', String(limit.retryAfter));
      sendJson(response, 429, { message: genericMessage, requestId }, requestId);
      return;
    }
    if (getAuthorizedRole(email)) {
      const admin = getSupabaseServerClient();
      let page = 1;
      let identityUser: { id: string; email?: string } | undefined;
      while (!identityUser) {
        const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
        if (error) throw error;
        identityUser = data.users.find(
          (user) => user.email && normalizeEmail(user.email) === email,
        );
        if (identityUser || data.users.length < 1000) break;
        page += 1;
      }
      if (identityUser) {
        const client = createAuthClient(request, response);
        const { error } = await client.client.auth.signInWithOtp({
          email,
          options: { shouldCreateUser: false },
        });
        await recordAuthEvent({
          action: error ? 'login_otp_delivery_failed' : 'login_otp_requested',
          actorUserId: identityUser.id,
          entityId: identityUser.id,
          requestId,
        });
        if (error) console.error(`[api] ${requestId} OTP delivery request failed`);
      }
    }
    sendJson(response, 200, { message: genericMessage, requestId }, requestId);
  } catch (error) {
    sendAuthFailure(response, request, error);
  }
}
