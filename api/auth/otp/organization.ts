import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';
import { getRequestId } from '../../lib/request-id.js';
import { sendJson } from '../../lib/response.js';
import { recordAuthEvent } from '../../lib/auth/audit.js';
import { methodNotAllowed, readJson, sendAuthFailure } from '../../lib/auth/http.js';
import { getAuthContext } from '../../lib/auth/session.js';
import { getAuthorizedRole, setOrganizationCookie } from '../../lib/auth/otp-policy.js';
import { requireCsrf, requireSameOrigin } from '../../lib/auth/security.js';

const schema = z.object({ organizationId: z.string().uuid() });

export default async function selectOrganization(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  if (methodNotAllowed(request, response)) return;
  const requestId = getRequestId(request);
  try {
    requireSameOrigin(request, true);
    requireCsrf(request);
    const { organizationId } = schema.parse(await readJson(request));
    const { client, context, commit } = await getAuthContext(request, response);
    const expectedRole = context?.user.email ? getAuthorizedRole(context.user.email) : undefined;
    if (!context || !expectedRole) {
      sendJson(
        response,
        401,
        {
          error: { code: 'AUTHENTICATION_FAILED', message: 'Authentication is required.' },
          requestId,
        },
        requestId,
      );
      return;
    }
    const { data: membership, error } = await client
      .from('memberships')
      .select('organization_id, role, organizations(id, name)')
      .eq('user_id', context.user.id)
      .eq('organization_id', organizationId)
      .eq('is_active', true)
      .eq('role', expectedRole)
      .maybeSingle();
    if (error) throw error;
    const organization = Array.isArray(membership?.organizations)
      ? membership.organizations[0]
      : membership?.organizations;
    if (!membership || !organization) {
      sendJson(
        response,
        403,
        {
          error: {
            code: 'ORGANIZATION_NOT_AVAILABLE',
            message: 'That organization is not available.',
          },
          requestId,
        },
        requestId,
      );
      return;
    }
    commit();
    setOrganizationCookie(response, organizationId);
    await recordAuthEvent({
      action: 'login_success',
      actorUserId: context.user.id,
      entityId: context.user.id,
      organizationId,
      requestId,
      metadata: { role: expectedRole, method: 'email_otp' },
    });
    sendJson(response, 200, { authenticated: true, requestId }, requestId);
  } catch (error) {
    sendAuthFailure(response, request, error);
  }
}
