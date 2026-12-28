import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getRequestId } from '../lib/request-id.js';
import { recordAuthEvent } from '../lib/auth/audit.js';
import { clearAuthCookies, createAuthClient } from '../lib/auth/session.js';
import { getAuthorizedRole } from '../lib/auth/otp-policy.js';

export default async function callback(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  const code = typeof request.query.code === 'string' ? request.query.code : undefined;
  if (!code) {
    response.status(400).json({
      error: {
        code: 'INVALID_RECOVERY_LINK',
        message: 'The recovery link is invalid or expired.',
      },
    });
    return;
  }
  try {
    const auth = createAuthClient(request, response);
    const { error } = await auth.client.auth.exchangeCodeForSession(code);
    if (error) {
      response.status(400).json({
        error: {
          code: 'INVALID_RECOVERY_LINK',
          message: 'The recovery link is invalid or expired.',
        },
      });
      return;
    }
    const { data: identity, error: identityError } = await auth.client.auth.getUser();
    const email = identity.user?.email;
    const role = email ? getAuthorizedRole(email) : undefined;
    if (identityError || !identity.user || !email || !role) {
      await auth.client.auth.signOut({ scope: 'local' });
      auth.commit();
      clearAuthCookies(request, response);
      response.status(302).setHeader('Location', '/login?auth=denied').end();
      return;
    }
    const { data: memberships, error: membershipError } = await auth.client
      .from('memberships')
      .select('organization_id')
      .eq('user_id', identity.user.id)
      .eq('is_active', true)
      .eq('role', role)
      .limit(1);
    if (membershipError) throw membershipError;
    if (!memberships?.length) {
      await auth.client.auth.signOut({ scope: 'local' });
      auth.commit();
      clearAuthCookies(request, response);
      response.status(302).setHeader('Location', '/login?auth=denied').end();
      return;
    }
    await auth.client.auth.signOut({ scope: 'local' });
    auth.commit();
    clearAuthCookies(request, response);
    await recordAuthEvent({
      action: 'invite_link_accepted',
      actorUserId: identity.user.id,
      entityId: identity.user.id,
      requestId: getRequestId(request),
      organizationId: memberships[0].organization_id,
    });
    response.status(302).setHeader('Location', '/login').end();
  } catch {
    response.status(503).json({
      error: {
        code: 'AUTHENTICATION_ERROR',
        message: 'The authentication service is temporarily unavailable.',
      },
    });
  }
}
