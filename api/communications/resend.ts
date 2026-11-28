import type { VercelRequest, VercelResponse } from '@vercel/node';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getRequestId } from '../lib/request-id.js';
import { sendJson } from '../lib/response.js';
import { readJson, sendAuthFailure, methodNotAllowed } from '../lib/auth/http.js';
import { requirePermission } from '../lib/auth/authorization-context.js';
import { requireCsrf, requireSameOrigin } from '../lib/auth/security.js';
import { permissions } from '../../src/lib/permissions/permission-registry.js';
import { normalizeBangladeshPhone, sendSwiftSms } from '../_lib/swiftsms.js';
import { renderCommunicationEmail, sendEmail } from '../_lib/email.js';

const schema = z.object({ logId: z.string().uuid() }).strict();

export default async function resendCommunication(
  request: VercelRequest,
  response: VercelResponse,
): Promise<void> {
  if (methodNotAllowed(request, response)) return;
  try {
    requireSameOrigin(request);
    requireCsrf(request);
    const context = await requirePermission(request, response, permissions.communicationsManage);
    if (!context) return;
    const { logId } = schema.parse(await readJson(request));
    const original = await context.client
      .from('communication_logs')
      .select(
        'id, channel, label, template_type, recipient, customer_id, delivery_status, message_content',
      )
      .eq('organization_id', context.organization.id)
      .eq('id', logId)
      .maybeSingle();
    if (original.error) throw original.error;
    if (!original.data) {
      sendJson(
        response,
        404,
        { error: { code: 'NOT_FOUND', message: 'Send log not found.' } },
        getRequestId(request),
      );
      return;
    }
    if (original.data.delivery_status !== 'failed') {
      sendJson(
        response,
        409,
        { error: { code: 'NOT_FAILED', message: 'Only failed messages can be resent.' } },
        getRequestId(request),
      );
      return;
    }
    if (!original.data.message_content) {
      sendJson(
        response,
        409,
        {
          error: {
            code: 'RESEND_UNAVAILABLE',
            message: 'This failed message does not have saved content and cannot be resent.',
          },
        },
        getRequestId(request),
      );
      return;
    }

    let customerId = original.data.customer_id;
    if (original.data.channel === 'email') {
      if (!customerId) {
        sendJson(
          response,
          403,
          {
            error: {
              code: 'EMAIL_CONSENT_REQUIRED',
              message: 'Email resend requires a customer with granted email consent.',
            },
          },
          getRequestId(request),
        );
        return;
      }
      const customer = await context.client
        .from('customers')
        .select('id, email')
        .eq('organization_id', context.organization.id)
        .eq('id', customerId)
        .maybeSingle();
      if (customer.error) throw customer.error;
      if (
        !customer.data ||
        customer.data.email?.trim().toLowerCase() !== original.data.recipient.toLowerCase()
      ) {
        sendJson(
          response,
          403,
          {
            error: {
              code: 'EMAIL_CONSENT_REQUIRED',
              message: 'The original customer email is no longer available.',
            },
          },
          getRequestId(request),
        );
        return;
      }
      customerId = customer.data.id;
      const consent = await context.client
        .from('communication_consents')
        .select('consent_status')
        .eq('organization_id', context.organization.id)
        .eq('customer_id', customerId)
        .eq('channel', 'email')
        .maybeSingle();
      if (consent.error) throw consent.error;
      if (consent.data?.consent_status !== 'granted') {
        sendJson(
          response,
          403,
          {
            error: {
              code: 'EMAIL_CONSENT_REQUIRED',
              message: 'Email resend requires currently granted email consent.',
            },
          },
          getRequestId(request),
        );
        return;
      }
    } else if (customerId) {
      const consent = await context.client
        .from('communication_consents')
        .select('consent_status')
        .eq('organization_id', context.organization.id)
        .eq('customer_id', customerId)
        .eq('channel', 'sms')
        .maybeSingle();
      if (consent.error) throw consent.error;
      if (consent.data?.consent_status !== 'granted') {
        sendJson(
          response,
          403,
          {
            error: {
              code: 'SMS_CONSENT_REQUIRED',
              message: 'SMS resend requires currently granted SMS consent.',
            },
          },
          getRequestId(request),
        );
        return;
      }
    }

    let smsPhone = '';
    if (original.data.channel === 'sms') {
      smsPhone = normalizeBangladeshPhone(original.data.recipient) || '';
      if (!smsPhone) {
        sendJson(
          response,
          400,
          { error: { code: 'INVALID_RECIPIENT', message: 'The saved phone number is invalid.' } },
          getRequestId(request),
        );
        return;
      }
    }

    const rateLimit = await context.client.rpc('consume_auth_rate_limit', {
      p_rate_key: `communication:${context.organization.id}:${context.auth.user.id}`,
      p_limit: 20,
      p_window_seconds: 3600,
    });
    if (rateLimit.error) throw rateLimit.error;
    if (rateLimit.data?.[0]?.allowed === false) {
      sendJson(
        response,
        429,
        {
          error: {
            code: 'RATE_LIMITED',
            message: 'Communication sending is temporarily rate limited.',
          },
        },
        getRequestId(request),
      );
      return;
    }

    const organization = await context.client
      .from('organizations')
      .select('name')
      .eq('id', context.organization.id)
      .maybeSingle();
    if (organization.error) throw organization.error;
    const businessName = organization.data?.name || 'SAGA Inventory';
    const reserved = await context.client.rpc('reserve_communication_send', {
      p_organization_id: context.organization.id,
      p_idempotency_key: `resend:${original.data.id}:${randomUUID()}`,
      p_channel: original.data.channel,
      p_label: original.data.label,
      p_template_type: original.data.template_type,
      p_recipient: original.data.recipient,
      p_customer_id: customerId,
      p_related_entity_type: null,
      p_related_entity_id: null,
      p_message_content: original.data.message_content,
    });
    if (reserved.error) throw reserved.error;
    if (!reserved.data) throw new Error('Could not reserve a communication resend attempt.');

    let status: 'sent' | 'failed';
    let providerErrorCode: string | null = null;
    let providerMessageId: string | null = null;
    let providerResponse: Record<string, unknown>;
    if (original.data.channel === 'sms') {
      const result = await sendSwiftSms({
        recipients: [smsPhone],
        message: original.data.message_content,
        label: original.data.label,
      });
      status = result.status;
      providerErrorCode = result.providerErrorCode;
      providerMessageId = result.providerMessageId;
      providerResponse = {
        redacted: true,
        redactedUrl: result.redactedUrl,
        providerMessage: result.providerMessage,
      };
    } else {
      const title = original.data.template_type.replaceAll('_', ' ');
      const result = await sendEmail({
        to: original.data.recipient,
        subject: `${businessName} - ${title}`,
        html: renderCommunicationEmail({
          businessName,
          message: original.data.message_content,
        }),
        text: original.data.message_content,
      });
      status = result.sent ? 'sent' : 'failed';
      providerMessageId = result.messageId || null;
      providerErrorCode = result.sent ? null : 'EMAIL_SEND_FAILED';
      providerResponse = { provider: result.provider, error: result.error || null };
    }

    const completed = await context.client.rpc('complete_communication_send', {
      p_organization_id: context.organization.id,
      p_log_id: reserved.data,
      p_status: status,
      p_provider_error_code: providerErrorCode,
      p_provider_message_id: providerMessageId,
      p_provider_response: providerResponse,
    });
    if (completed.error) throw completed.error;
    if (!completed.data) throw new Error('Could not update the communication resend log.');
    sendJson(
      response,
      200,
      { data: { status, logId: reserved.data }, requestId: getRequestId(request) },
      getRequestId(request),
    );
  } catch (error) {
    sendAuthFailure(response, request, error);
  }
}
