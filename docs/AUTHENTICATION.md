# Authentication

## Architecture

SAGA uses Supabase Auth email OTP through same-origin server endpoints. The browser never creates a Supabase session directly and never receives access or refresh tokens. Supabase SSR stores and refreshes the session in HttpOnly cookies through the server-side cookie adapter.

The server owns the authorized email-to-role registry in `api/lib/auth/otp-policy.ts`:

| Role      | Authorized email addresses                                                                                                                        |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Admin     | `ashik@undergraduatehub.com`, `ashikweb3.o@gmail.com`, `jannat@undergraduatehub.com`, `janant@undergraduatehub.com`, `nishuthetomlover@gmail.com` |
| Moderator | `mod@undergraduatehub.com`, `mod@spudblocks.com`, `moderator@saga.local`                                                                          |
| Rider     | `rider@undergraduatehub.com`, `rider@saga.local`, `rider@spudblocks.com`                                                                          |

Emails are trimmed and lowercased. OTP requests are sent only for allowlisted addresses with an existing Supabase Auth identity. The browser cannot provide a role. After OTP verification the server reloads the Auth identity and permits only an active membership whose role equals the allowlisted role. Login never creates users, memberships, or role grants.

Migration `20261229124000_authorized_membership_roles.sql` mirrors these eleven mappings in the database function `public.authorized_role_for_email(text)`. A Vitest parity test compares the SQL mapping with `api/lib/auth/otp-policy.ts`; update both in one reviewed change. The database function is not executable by application roles. The existing `memberships_admin_safety` trigger reads email from `auth.users` and rejects unapproved addresses or role mismatches for every insert/update, including the service-role Admin RPCs. A second trigger prevents changing an Auth email when that change would invalidate an existing membership. The migration preflights existing memberships and aborts without altering rows if any identity or role is not approved.

The legacy addresses were approved using the roles currently present in the production `saga-inventory` memberships. The two `@saga.local` addresses are not publicly routable email domains; listing them in the allowlist does not make production Supabase OTP delivery possible. Replace those Auth emails with deliverable, owner-verified addresses before relying on OTP login for those identities.

## Endpoints

- `GET /api/auth/csrf` creates a short-lived readable CSRF cookie and returns its value for the in-memory frontend request header.
- `POST /api/auth/otp/request` validates and normalizes email, applies persistent request/cooldown limits, checks the allowlist and Auth identity, and asks Supabase to send an OTP with user creation disabled. The response is generic to prevent account enumeration.
- `POST /api/auth/otp/verify` verifies the one-time token with Supabase, validates the returned identity and role-matched active membership, and establishes the existing SSR HttpOnly session.
- `POST /api/auth/otp/organization` selects an active organization for an already verified session. The membership and role are checked again server-side before setting `saga_org_id`.
- `GET /api/auth/me` server-verifies the session and returns only user display data, selected organization, and verified role.
- `POST /api/auth/logout` performs Supabase sign-out, clears session/context cookies, and records an audit event.
- `GET /api/auth/callback` is retained for existing administrative invitation links. It accepts only allowlisted identities with matching active membership, ends the invitation-link session, and sends the user to OTP login.
- `POST /api/auth/admin/invite` and `POST /api/auth/admin/membership` remain protected Admin operations. They do not change the OTP allowlist.

The password login, forgot-password, and reset-password routes are removed. Existing Auth users, memberships, and valid sessions are not deleted or invalidated. Logging out or natural session expiry remains unchanged.

## OTP and organization selection

Supabase Auth controls OTP generation, expiry, and single-use semantics. Local Supabase config sets an eight-digit token and a 300-second expiry. Eight digits are used because the requested login input is eight digits; Supabase email configuration and the frontend must use the same length. The earlier request for a six-digit email code conflicts with that UI requirement and cannot verify against an eight-digit token.

For a single matching active membership, verification sets the organization context and completes login. For multiple matching memberships, verification establishes the verified Supabase session in HttpOnly cookies but no organization context; the user must select one through the server endpoint. Protected APIs reject this intermediate session until a valid organization is selected.

## Cookies, CSRF, and origin checks

Supabase SSR cookies are HttpOnly, `SameSite=Lax`, path `/`, and Secure in production. The organization context cookie is also HttpOnly and is accepted only when it matches an active membership. The browser only stores the CSRF token in React memory. OTP request, verification, and organization selection require both the double-submit CSRF token and a present, matching same-origin `Origin` header. Existing protected API authorization remains based on the verified session, active membership, and server-side permission checks.

## Rate limiting and audit

Migration `009_auth_rate_limits.sql` provides a private persistent table and atomic `consume_auth_rate_limit` function. OTP request limits are 12 per IP/hour, 3 per email/hour, and 1 per email/60 seconds. Verification limits are 30 per IP/hour, 8 per email/15 minutes, and 8 per IP/email pair/15 minutes. Limits fail closed if the shared database limiter is unavailable. Verification failures, membership denials, successful logins, and logout are recorded in authentication audit events. OTPs and provider credentials are never written to application tables or logs.

Supabase controls the token expiry and one-time use. Resend cooldown is enforced both by the persistent server limiter and the UI countdown. Verification attempt limits are server-side and persist across serverless instances.

## Supabase email configuration

For local Supabase, `supabase/config.toml` sets signup disabled, OTP length 8, OTP expiry 300 seconds, and points the Magic Link email template to `supabase/templates/magic_link.html`. That template uses `{{ .Token }}` and displays SAGA / UNDERGRADUATE HUB branding, five-minute expiry, anti-sharing guidance, and the support address.

For each hosted Supabase project, configure these settings manually in the Dashboard; editing local `config.toml` does not update a hosted project:

1. In Authentication > Providers > Email, disable public signup, set OTP length to 8, set OTP expiry to 300 seconds, and set email send frequency consistently with the resend cooldown.
2. In Authentication > Email Templates > Magic Link, use the provided branded HTML as the template body and retain `{{ .Token }}` as the code placeholder. Do not use a recovery/reset link template for OTP login.
3. Configure verified custom SMTP and sender details in Authentication > SMTP Settings. Supabase Auth SMTP is separate from application reminder email configuration.
4. In Authentication URL Configuration, allow the production and approved preview origins. Set `AUTH_REDIRECT_URL` to the same-origin `/api/auth/callback` URL for existing invitation links.
5. Apply migrations 009 and 027 (and the rest of the documented migration sequence) to the target project. The service-role key remains server-only.

Apply migration `20261229124000_authorized_membership_roles.sql` after the existing numbered migrations. It restores the intended membership DML revocation that migration 026's broad grants otherwise supersede; it does not weaken RLS. Membership creation and role/active-state changes remain behind the existing `service_role` RPCs. The migration only adds validation and revokes direct `anon`/`authenticated` membership writes; it does not edit existing memberships. If its preflight reports invalid legacy memberships, stop and review them in staging before retrying. Do not bypass the preflight or bulk-rewrite membership data.

To approve another staff identity, review and update both the OTP registry and SQL mapping in one migration/PR, update the parity/security tests, create or confirm the Auth identity through Supabase Authentication, then provision the membership through the protected Admin server path. A new role or arbitrary address is never authorized by a profile field, JWT metadata, or direct SQL membership write.

Do not deploy automatically. First configure and verify a dedicated staging project and controlled mailboxes. The current production inspection found the canonical Jannat Auth identity missing and `nishuthetomlover@gmail.com` assigned Rider instead of Admin. Resolve those before applying the migration. Actual email delivery was not verified by local automated tests.

## Testing and rollout

In isolated staging, verify all eleven allowlisted Auth users and role-matched active memberships, then test unauthorized/unregistered email, mismatched role membership, invalid/expired/reused code, resend cooldown, excessive attempts, multiple organizations, session refresh, logout, and protected API denial. Confirm no request creates a user or membership. Keep the existing Auth users and memberships; removing password UI/endpoints does not require destructive database changes. Existing sessions remain usable until logout, expiry, or existing revocation behavior.

RBAC and resource authorization are documented in [AUTHORIZATION.md](AUTHORIZATION.md). Automated local tests cannot replace controlled Supabase SMTP and identity testing.
