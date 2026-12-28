import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { getRequestId } from '../../lib/request-id.js';
import { sendJson } from '../../lib/response.js';
import { recordAuthEvent } from '../../lib/auth/audit.js';
import { methodNotAllowed, readJson, sendAuthFailure } from '../../lib/auth/http.js';
import { clearAuthCookies, createAuthClient } from '../../lib/auth/session.js';
import {
  consumeOtpRateLimits,
  getAuthorizedRole,
  normalizeEmail,
  setOrganizationCookie,
} from '../../lib/auth/otp-policy.js';
import { requireCsrf, requireSameOrigin } from '../../lib/auth/security.js';

const schema = z.object({
  email: z.string().trim().email().transform(normalizeEmail),
  token: z.string().regex(/^\d{8}$/),
});
const genericFailure = 'The code is invalid or expired. Request a new code and try again.';

export default async function verifyOtp(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  if (methodNotAllowed(request, response)) return;
  const requestId = getRequestId(request);
  try {
    requireSameOrigin(request, true);
    requireCsrf(request);
    const { email, token } = schema.parse(await readJson(request));
    const limit = await consumeOtpRateLimits(request, email, 'verify');
    if (!limit.allowed) {
      response.setHeader('Retry-After', String(limit.retryAfter));
      sendJson(
        response,
        429,
        { error: { code: 'RATE_LIMITED', message: genericFailure }, requestId },
        requestId,
      );
      return;
    }
    const expectedRole = getAuthorizedRole(email);
    const auth = createAuthClient(request, response);
    if (expectedRole) {
      const { error } = await auth.client.auth.verifyOtp({ email, token, type: 'email' });
      if (!error) {
        const { data: identity, error: identityError } = await auth.client.auth.getUser();
        if (
          !identityError &&
          identity.user?.email &&
          normalizeEmail(identity.user.email) === email
        ) {
          const { data: rows, error: membershipError } = await auth.client
            .from('memberships')
            .select('organization_id, role, organizations(id, name)')
            .eq('user_id', identity.user.id)
            .eq('is_active', true)
            .eq('role', expectedRole);
          if (membershipError) throw membershipError;
          const organizations = (rows || []).flatMap((row) => {
            const organization = Array.isArray(row.organizations)
              ? row.organizations[0]
              : row.organizations;
            return organization
              ? [{ id: row.organization_id, name: organization.name, role: expectedRole }]
              : [];
          });
          if (organizations.length) {
            auth.commit();
            await recordAuthEvent({
              action: 'login_otp_verified',
              actorUserId: identity.user.id,
              entityId: identity.user.id,
              requestId,
            });
            if (organizations.length > 1) {
              sendJson(
                response,
                200,
                { organizationSelectionRequired: true, organizations, requestId },
                requestId,
              );
              return;
            }
            const organization = organizations[0];
            setOrganizationCookie(response, organization.id);
            await recordAuthEvent({
              action: 'login_success',
              actorUserId: identity.user.id,
              entityId: identity.user.id,
              organizationId: organization.id,
              requestId,
              metadata: { role: expectedRole, method: 'email_otp' },
            });
            sendJson(response, 200, { authenticated: true, requestId }, requestId);
            return;
          }
          await recordAuthEvent({
            action: 'login_membership_denied',
            entityId: identity.user.id,
            requestId,
          });
        }
      }
    }
    await auth.client.auth.signOut({ scope: 'local' });
    clearAuthCookies(request, response);
    await recordAuthEvent({ action: 'login_failed', requestId });
    sendJson(
      response,
      401,
      { error: { code: 'AUTHENTICATION_FAILED', message: genericFailure }, requestId },
      requestId,
    );
  } catch (error) {
    sendAuthFailure(response, request, error);
  }
}
